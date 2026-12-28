import { supabase } from '@/lib/supabase'
import { MemberService } from './member.service'

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
]

const MONTH_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
]

export interface MemberSessionAnalytics {
  userId: string
  name: string
  totalMeals: number
  totalBazar: number
  totalDeposit: number
  paidOther: number
  mealCost: number
  otherCostShare: number
  totalCost: number // Meal Cost + Shared Other Expense (Room Rent excluded)
  totalGiven: number // Deposit + Bazar + Other Exp paid out of pocket
  balance: number
}

export interface ShopperMealRate {
  userId: string
  name: string
  totalBazar: number
  matchedBazar: number
  allocatedMeals: number
  effectiveMealRate: number
  bazarDays: number
  unmatchedBazar: number
}

export interface DailyMealEntry {
  date: string
  day: number
  totalMeals: number
}

export interface DailyUserMealEntry {
  date: string
  day: number
  userId: string
  mealCount: number
}

export interface DailyBazarEntry {
  date: string
  day: number
  userId: string
  amount: number
}

export interface BazarTurnContributor {
  userId: string
  name: string
  amount: number
  days: number
  isOwner: boolean
}

export interface BazarTurnMemberMeal {
  userId: string
  name: string
  meals: number
}

export interface BazarTurnSlot {
  slotIndex: number
  startDay: number
  endDay: number
  daysCount: number
  label: string
  ownerId: string
  ownerName: string
  totalBazar: number
  totalMeals: number
  mealRate: number
  otherBazar: number
  contributors: BazarTurnContributor[]
  memberMeals: BazarTurnMemberMeal[]
}

export interface SessionAnalytics {
  sessionId: string
  sessionName: string
  shortName: string
  year: number
  month: number // 0-indexed
  daysInMonth: number
  status: 'open' | 'closed'
  startDate: string
  sortKey: number
  totalBazar: number
  totalMeals: number
  mealRate: number
  totalOtherExp: number
  totalCost: number // Total Bazar + Total Other Exp (Room Rent excluded)
  totalDeposit: number
  activeDays: number
  avgDailyBazar: number
  avgDailyMeals: number
  activeMembersCount: number
  perPersonOtherExp: number
  members: MemberSessionAnalytics[]
  shopperMealRates: ShopperMealRate[]
  dailyMeals: DailyMealEntry[]
  dailyUserMeals: DailyUserMealEntry[]
  dailyBazar: DailyBazarEntry[]
}

function getSessionSortKey(session: any): { sortKey: number; shortName: string; year: number; month: number; daysInMonth: number } {
  const parts = String(session.session_name || '').trim().split(/\s+/)
  if (parts.length >= 2) {
    const mIdx = MONTH_NAMES.findIndex(m => m.toLowerCase() === parts[0].toLowerCase())
    const year = parseInt(parts[1], 10)
    if (mIdx !== -1 && !Number.isNaN(year)) {
      return {
        sortKey: year * 100 + mIdx,
        shortName: `${MONTH_SHORT[mIdx]} '${String(year).slice(-2)}`,
        year,
        month: mIdx,
        daysInMonth: new Date(year, mIdx + 1, 0).getDate()
      }
    }
  }

  const d = new Date(session.start_date || Date.now())
  const year = d.getFullYear()
  const mIdx = d.getMonth()
  return {
    sortKey: year * 100 + mIdx,
    shortName: `${MONTH_SHORT[mIdx]} '${String(year).slice(-2)}`,
    year,
    month: mIdx,
    daysInMonth: new Date(year, mIdx + 1, 0).getDate()
  }
}

/**
 * Builds bazar turn ranges for a session.
 * Standard mess rule: 6 days per turn for 5 members (1-6, 7-12, 13-18, 19-24, 25-30/31 so last gets 7 days in 31-day months).
 */
export function buildTurnRanges(memberCount: number, daysInMonth: number): { startDay: number; endDay: number }[] {
  const count = Math.max(memberCount, 1)
  if (count === 5 && daysInMonth >= 25) {
    return [
      { startDay: 1, endDay: 6 },
      { startDay: 7, endDay: 12 },
      { startDay: 13, endDay: 18 },
      { startDay: 19, endDay: 24 },
      { startDay: 25, endDay: daysInMonth }
    ]
  }

  const baseLen = Math.max(1, Math.floor(daysInMonth / count))
  const ranges: { startDay: number; endDay: number }[] = []
  let start = 1
  for (let i = 0; i < count; i++) {
    const end = i === count - 1 ? daysInMonth : Math.min(daysInMonth, start + baseLen - 1)
    if (start <= daysInMonth) {
      ranges.push({ startDay: start, endDay: end })
    }
    start = end + 1
  }
  return ranges
}

/**
 * Computes per-turn meal rate.
 * Any bazar done within a turn's date range counts toward that turn owner's slot,
 * while keeping a full contributor breakdown so helper shoppers are visible on hover.
 */
export function computeBazarTurnSlots(
  session: SessionAnalytics,
  customOwnerIds?: string[]
): BazarTurnSlot[] {
  const memberList = session.members || []
  const ranges = buildTurnRanges(memberList.length || 5, session.daysInMonth)
  const memberNameMap = new Map<string, string>(memberList.map(m => [m.userId, m.name]))

  // Sum bazar per (slotIndex, userId)
  const slotUserTotals = ranges.map(r => {
    const totals = new Map<string, number>()
    for (const entry of session.dailyBazar) {
      if (entry.day >= r.startDay && entry.day <= r.endDay) {
        totals.set(entry.userId, (totals.get(entry.userId) || 0) + entry.amount)
        if (!memberNameMap.has(entry.userId)) {
          memberNameMap.set(entry.userId, 'Member')
        }
      }
    }
    return totals
  })

  // Determine slot owners: use custom override if provided, else auto-assign uniquely by highest bazar in each slot
  const assignedOwnerIds: string[] = new Array(ranges.length).fill('')
  const usedOwners = new Set<string>()

  if (customOwnerIds && customOwnerIds.length === ranges.length) {
    customOwnerIds.forEach((id, i) => {
      if (id) {
        assignedOwnerIds[i] = id
        usedOwners.add(id)
      }
    })
  }

  // Greedy auto-assign for unassigned slots based on highest slot spend
  for (let i = 0; i < ranges.length; i++) {
    if (assignedOwnerIds[i]) continue
    const candidates = Array.from(slotUserTotals[i].entries())
      .sort((a, b) => b[1] - a[1])

    const pickUnused = candidates.find(([uid]) => !usedOwners.has(uid))
    if (pickUnused) {
      assignedOwnerIds[i] = pickUnused[0]
      usedOwners.add(pickUnused[0])
    } else if (candidates.length > 0) {
      assignedOwnerIds[i] = candidates[0][0]
    }
  }

  // Fallback for slots with no bazar yet (e.g., future dates of an open month)
  const remainingMembers = memberList.filter(m => !usedOwners.has(m.userId))
  let remIdx = 0
  for (let i = 0; i < ranges.length; i++) {
    if (!assignedOwnerIds[i] && remIdx < remainingMembers.length) {
      assignedOwnerIds[i] = remainingMembers[remIdx].userId
      usedOwners.add(remainingMembers[remIdx].userId)
      remIdx++
    }
  }

  return ranges.map((r, slotIndex) => {
    const ownerId = assignedOwnerIds[slotIndex] || ''
    const ownerName = ownerId ? (memberNameMap.get(ownerId) || 'Unassigned') : `Turn ${slotIndex + 1}`

    // Meals for this turn's date range
    const totalMeals = session.dailyMeals
      .filter(m => m.day >= r.startDay && m.day <= r.endDay)
      .reduce((sum, m) => sum + m.totalMeals, 0)

    // Bazar entries for this turn's date range grouped by contributor
    const contribMap = new Map<string, { amount: number; daySet: Set<number> }>()
    let totalBazar = 0

    for (const b of session.dailyBazar) {
      if (b.day >= r.startDay && b.day <= r.endDay) {
        totalBazar += b.amount
        const existing = contribMap.get(b.userId)
        if (existing) {
          existing.amount += b.amount
          existing.daySet.add(b.day)
        } else {
          contribMap.set(b.userId, { amount: b.amount, daySet: new Set([b.day]) })
        }
      }
    }

    const contributors: BazarTurnContributor[] = Array.from(contribMap.entries())
      .map(([userId, info]) => ({
        userId,
        name: memberNameMap.get(userId) || 'Member',
        amount: info.amount,
        days: info.daySet.size,
        isOwner: userId === ownerId
      }))
      .sort((a, b) => {
        if (a.isOwner && !b.isOwner) return -1
        if (!a.isOwner && b.isOwner) return 1
        return b.amount - a.amount
      })

    const otherBazar = contributors
      .filter(c => !c.isOwner)
      .reduce((sum, c) => sum + c.amount, 0)

    // Per-member meal breakdown for this turn's date range
    const mealsPerUserMap = new Map<string, number>()
    for (const m of memberList) {
      mealsPerUserMap.set(m.userId, 0)
    }
    for (const um of session.dailyUserMeals || []) {
      if (um.day >= r.startDay && um.day <= r.endDay) {
        mealsPerUserMap.set(um.userId, (mealsPerUserMap.get(um.userId) || 0) + um.mealCount)
        if (!memberNameMap.has(um.userId)) {
          memberNameMap.set(um.userId, 'Member')
        }
      }
    }
    const memberMeals: BazarTurnMemberMeal[] = Array.from(mealsPerUserMap.entries())
      .map(([userId, meals]) => ({
        userId,
        name: memberNameMap.get(userId) || 'Member',
        meals
      }))
      .sort((a, b) => b.meals - a.meals)

    return {
      slotIndex,
      startDay: r.startDay,
      endDay: r.endDay,
      daysCount: r.endDay - r.startDay + 1,
      label: `${r.startDay}–${r.endDay}`,
      ownerId,
      ownerName,
      totalBazar,
      totalMeals,
      mealRate: totalMeals > 0 ? totalBazar / totalMeals : 0,
      otherBazar,
      contributors,
      memberMeals
    }
  })
}

async function fetchAllBySessionIds(
  table: string,
  columns: string,
  sessionIds: string[]
): Promise<any[]> {
  if (sessionIds.length === 0) return []
  const pageSize = 1000
  let from = 0
  let all: any[] = []

  while (true) {
    const { data, error } = await supabase
      .from(table)
      .select(columns)
      .in('session_id', sessionIds)
      .range(from, from + pageSize - 1)

    if (error) {
      console.error(`Error fetching analytics from ${table}:`, error)
      throw new Error(error.message)
    }

    const rows = data || []
    all = all.concat(rows)
    if (rows.length < pageSize) break
    from += pageSize
  }

  return all
}

export const AnalyticsService = {
  /**
   * Get comprehensive analytics for a single member in a specific month
   */
  async getMemberAnalytics(sessionId: string, memberId: string, monthStr: string) {
    // monthStr is expected to be in "YYYY-MM" format
    const [year, month] = monthStr.split('-').map(Number)
    const startDate = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0)).toISOString()
    const endDate = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999)).toISOString()

    // 1. Fetch session status and ALL members in the mess
    const [sessionRes, allUsers] = await Promise.all([
      supabase.from('sessions').select('status').eq('id', sessionId).single(),
      MemberService.getAllMembers()
    ])
    const sessionStatus = sessionRes.data?.status || 'open'

    // 2. Fetch all meals for the mess in this month
    const { data: allMeals } = await supabase
      .from('daily_meals')
      .select('meal_count, breakfast, lunch, dinner, user_id, date, created_at')
      .eq('session_id', sessionId)
      .order('date', { ascending: false })

    // 3. Fetch all bazar for the mess in this month
    const { data: allBazar } = await supabase
      .from('bazar_expenses')
      .select('amount, user_id, date, item_name, created_at')
      .eq('session_id', sessionId)
      .order('date', { ascending: false })

    // 4. Fetch all fixed expenses for the mess in this month
    const { data: allFixedExpenses } = await supabase
      .from('fixed_expenses')
      .select('amount, user_id, item_name, date, created_at')
      .eq('session_id', sessionId)
      .order('created_at', { ascending: false })

    // 5. Fetch ALL deposits in this month (not just member's)
    const { data: allDeposits } = await supabase
      .from('deposits')
      .select('amount, user_id, date, created_at')
      .eq('session_id', sessionId)
      .order('date', { ascending: false })

    // --- Calculations ---
    const allOtherExpenses = allFixedExpenses?.filter(f => f.item_name !== 'Room Rent') || []
    const roomRents = allFixedExpenses?.filter(f => f.item_name === 'Room Rent') || []

    const totalMessMeals = allMeals?.reduce((sum, item) => sum + Number(item.meal_count), 0) || 0
    const totalMessBazar = allBazar?.reduce((sum, item) => sum + Number(item.amount), 0) || 0
    const totalSharedFixedExpense = allOtherExpenses.reduce((sum, item) => sum + Number(item.amount), 0)
    
    // Determine number of relevant members (same logic as Summary)
    let relevantUsers = (allUsers || []).map(u => {
      const hasMeals = allMeals?.some(m => m.user_id === u.id)
      const hasBazar = allBazar?.some(m => m.user_id === u.id)
      const hasDeposits = allDeposits?.some(d => d.user_id === u.id)
      const hasRoomRent = roomRents?.some(m => m.user_id === u.id)
      const hasPaidFixed = allOtherExpenses?.some(m => m.user_id === u.id)
      
      const hasActivity = hasMeals || hasBazar || hasDeposits || hasRoomRent || hasPaidFixed
      return { ...u, hasActivity }
    })
    
    if (sessionStatus === 'closed') {
      relevantUsers = relevantUsers.filter(u => u.hasActivity)
    } else {
      relevantUsers = relevantUsers.filter(u => {
        if (u.hasActivity) return true
        if (u.status !== 'active') return false
        
        const memberCreatedDate = new Date(u.created_at)
        const endOfMonth = new Date(year, month, 0, 23, 59, 59)
        return memberCreatedDate <= endOfMonth
      })
    }
    
    const numMembers = relevantUsers.length || 1

    const mealRate = totalMessMeals > 0 ? (totalMessBazar / totalMessMeals) : 0
    const sharedExpensePerMember = totalSharedFixedExpense / numMembers

    // Member specific calculations and lists
    const memberMealsList = allMeals?.filter(m => m.user_id === memberId) || []
    const memberBazarList = allBazar?.filter(m => m.user_id === memberId) || []
    const memberDepositList = allDeposits?.filter(m => m.user_id === memberId) || []
    
    const memberRoomRentList = roomRents.filter(m => m.user_id === memberId)
    const memberPaidFixedList = allOtherExpenses.filter(m => m.user_id === memberId)

    const memberMeals = memberMealsList.reduce((sum, item) => sum + Number(item.meal_count), 0)
    const memberBazar = memberBazarList.reduce((sum, item) => sum + Number(item.amount), 0)
    const memberTotalDeposit = memberDepositList.reduce((sum, item) => sum + Number(item.amount), 0)
    
    const memberRoomRentCost = memberRoomRentList.reduce((sum, item) => sum + Number(item.amount), 0)
    const memberPaidFixedCost = memberPaidFixedList.reduce((sum, item) => sum + Number(item.amount), 0)

    const memberTotalGiven = memberTotalDeposit + memberBazar + memberPaidFixedCost
    
    const isMemberRelevant = relevantUsers.some(u => u.id === memberId)
    const effectiveSharedExpense = isMemberRelevant ? sharedExpensePerMember : 0

    const memberMealCost = memberMeals * mealRate
    const memberTotalCost = memberMealCost + effectiveSharedExpense + memberRoomRentCost
    
    const balance = memberTotalGiven - memberTotalCost

    return {
      totalMessMeals,
      totalMessBazar,
      totalMessFixedExpense: totalSharedFixedExpense,
      mealRate,
      sharedExpensePerMember: effectiveSharedExpense,
      messSharedExpensePerMember: sharedExpensePerMember,
      isMemberRelevant,
      member: {
        totalMeals: memberMeals,
        totalDeposit: memberTotalDeposit,
        totalBazarPaid: memberBazar,
        memberRoomRentCost,
        memberPaidFixedCost,
        totalGiven: memberTotalGiven,
        mealCost: memberMealCost,
        totalCost: memberTotalCost,
        balance: balance,
        lists: {
          meals: memberMealsList,
          bazar: memberBazarList,
          deposits: memberDepositList,
          fixedExpenses: memberPaidFixedList
        }
      }
    }
  },

  /**
   * Get activity logs for a specific member in a specific month
   */
  async getMemberActivityLogs(memberId: string, monthStr: string) {
    const [year, month] = monthStr.split('-').map(Number)
    const startDate = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0)).toISOString()
    const endDate = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999)).toISOString()

    const { data, error } = await supabase
      .from('activity_logs')
      .select('*, users(name, email)')
      .eq('user_id', memberId)
      .gte('created_at', startDate)
      .lte('created_at', endDate)
      .order('created_at', { ascending: false })

    if (error) throw new Error(error.message)
    return data || []
  },

  /**
   * Get aggregated multi-month analytics for dashboard charts (Room Rent excluded)
   */
  async getAllSessionsAnalytics(sessions: any[], members: any[]): Promise<SessionAnalytics[]> {
    if (!sessions || sessions.length === 0) return []

    const sessionIds = sessions.map(s => s.id)

    const [mealsData, bazarData, fixedData, depositsData] = await Promise.all([
      fetchAllBySessionIds('daily_meals', 'session_id, user_id, meal_count, date', sessionIds),
      fetchAllBySessionIds('bazar_expenses', 'session_id, user_id, amount, date', sessionIds),
      fetchAllBySessionIds('fixed_expenses', 'session_id, user_id, item_name, amount', sessionIds),
      fetchAllBySessionIds('deposits', 'session_id, user_id, amount', sessionIds)
    ])

    const groupBySession = (rows: any[]) => {
      const map = new Map<string, any[]>()
      for (const row of rows) {
        const list = map.get(row.session_id)
        if (list) list.push(row)
        else map.set(row.session_id, [row])
      }
      return map
    }

    const mealsBySession = groupBySession(mealsData)
    const bazarBySession = groupBySession(bazarData)
    const fixedBySession = groupBySession(fixedData)
    const depositsBySession = groupBySession(depositsData)

    const results: SessionAnalytics[] = sessions.map(session => {
      const sMeals = mealsBySession.get(session.id) || []
      const sBazar = bazarBySession.get(session.id) || []
      const sFixed = fixedBySession.get(session.id) || []
      const sDeposits = depositsBySession.get(session.id) || []

      // Room Rent is strictly excluded from analytics comparisons
      const otherExpenses = sFixed.filter(f => f.item_name !== 'Room Rent')
      const roomRents = sFixed.filter(f => f.item_name === 'Room Rent')

      const totalMeals = sMeals.reduce((sum, m) => sum + Number(m.meal_count || 0), 0)
      const totalBazar = sBazar.reduce((sum, b) => sum + Number(b.amount || 0), 0)
      const totalOtherExp = otherExpenses.reduce((sum, f) => sum + Number(f.amount || 0), 0)
      const totalDeposit = sDeposits.reduce((sum, d) => sum + Number(d.amount || 0), 0)
      const totalCost = totalBazar + totalOtherExp
      const mealRate = totalMeals > 0 ? totalBazar / totalMeals : 0

      // Track distinct active days to compare running months fairly
      const daySet = new Set<string>()
      for (const m of sMeals) if (m.date && Number(m.meal_count) > 0) daySet.add(m.date)
      for (const b of sBazar) if (b.date && Number(b.amount) > 0) daySet.add(b.date)
      const activeDays = daySet.size

      const sessionDate = new Date(session.start_date)
      const endOfMonth = new Date(sessionDate.getFullYear(), sessionDate.getMonth() + 1, 0, 23, 59, 59)

      const memberWithActivity = members.map(member => {
        const mMeals = sMeals.filter(m => m.user_id === member.id).reduce((sum, m) => sum + Number(m.meal_count || 0), 0)
        const mBazar = sBazar.filter(b => b.user_id === member.id).reduce((sum, b) => sum + Number(b.amount || 0), 0)
        const mDeposit = sDeposits.filter(d => d.user_id === member.id).reduce((sum, d) => sum + Number(d.amount || 0), 0)
        const mPaidOther = otherExpenses.filter(f => f.user_id === member.id).reduce((sum, f) => sum + Number(f.amount || 0), 0)
        const mRoomRent = roomRents.filter(f => f.user_id === member.id).reduce((sum, f) => sum + Number(f.amount || 0), 0)

        const hasActivity = mMeals > 0 || mDeposit !== 0 || mBazar > 0 || mPaidOther > 0 || mRoomRent > 0
        return {
          member,
          mMeals,
          mBazar,
          mDeposit,
          mPaidOther,
          hasActivity
        }
      })

      const relevant = memberWithActivity.filter(item => {
        if (session.status === 'closed') return item.hasActivity
        if (item.hasActivity) return true
        if (item.member.status !== 'active') return false
        return new Date(item.member.created_at) <= endOfMonth
      })

      const activeMembersCount = relevant.length
      const perPersonOtherExp = activeMembersCount > 0 ? totalOtherExp / activeMembersCount : 0

      const memberStats: MemberSessionAnalytics[] = relevant.map(item => {
        const mealCost = item.mMeals * mealRate
        const totalMemberCost = mealCost + perPersonOtherExp
        const totalGiven = item.mDeposit + item.mBazar + item.mPaidOther
        return {
          userId: item.member.id,
          name: item.member.name,
          totalMeals: item.mMeals,
          totalBazar: item.mBazar,
          totalDeposit: item.mDeposit,
          paidOther: item.mPaidOther,
          mealCost,
          otherCostShare: perPersonOtherExp,
          totalCost: totalMemberCost,
          totalGiven,
          balance: totalGiven - totalMemberCost
        }
      })

      // Effective meal rate per shopper based on mess meals on their bazar dates
      const mealsByDate = new Map<string, number>()
      for (const m of sMeals) {
        if (!m.date) continue
        const key = String(m.date).slice(0, 10)
        mealsByDate.set(key, (mealsByDate.get(key) || 0) + Number(m.meal_count || 0))
      }

      const bazarByDate = new Map<string, number>()
      const bazarByUserDate = new Map<string, Map<string, number>>()
      for (const b of sBazar) {
        if (!b.date || !b.user_id) continue
        const amt = Number(b.amount || 0)
        if (amt <= 0) continue
        const key = String(b.date).slice(0, 10)
        bazarByDate.set(key, (bazarByDate.get(key) || 0) + amt)

        let userMap = bazarByUserDate.get(b.user_id)
        if (!userMap) {
          userMap = new Map<string, number>()
          bazarByUserDate.set(b.user_id, userMap)
        }
        userMap.set(key, (userMap.get(key) || 0) + amt)
      }

      const memberNameMap = new Map<string, string>(members.map(m => [m.id, m.name]))
      const shopperMealRates: ShopperMealRate[] = []

      for (const [userId, dateMap] of bazarByUserDate.entries()) {
        let totalShopperBazar = 0
        let matchedBazar = 0
        let unmatchedBazar = 0
        let allocatedMeals = 0

        for (const [dateKey, amt] of dateMap.entries()) {
          totalShopperBazar += amt
          const dayMeals = mealsByDate.get(dateKey) || 0
          const dayTotalBazar = bazarByDate.get(dateKey) || 0

          if (dayMeals > 0 && dayTotalBazar > 0) {
            matchedBazar += amt
            // Split the day's meals proportionally if multiple members shopped on the same day
            allocatedMeals += dayMeals * (amt / dayTotalBazar)
          } else {
            unmatchedBazar += amt
          }
        }

        shopperMealRates.push({
          userId,
          name: memberNameMap.get(userId) || 'Unknown',
          totalBazar: totalShopperBazar,
          matchedBazar,
          allocatedMeals,
          effectiveMealRate: allocatedMeals > 0 ? matchedBazar / allocatedMeals : 0,
          bazarDays: dateMap.size,
          unmatchedBazar
        })
      }

      shopperMealRates.sort((a, b) => b.effectiveMealRate - a.effectiveMealRate)

      const { sortKey, shortName, year, month, daysInMonth } = getSessionSortKey(session)

      // Preserve daily entries (clamped to session daysInMonth) for 6-day turn computation
      const dailyMeals: DailyMealEntry[] = Array.from(mealsByDate.entries())
        .map(([date, totalMeals]) => {
          const parsedDay = parseInt(date.slice(8, 10), 10)
          const day = Number.isNaN(parsedDay) ? 1 : Math.min(Math.max(parsedDay, 1), daysInMonth)
          return { date, day, totalMeals }
        })
        .sort((a, b) => a.day - b.day)

      const dailyUserMeals: DailyUserMealEntry[] = []
      for (const m of sMeals) {
        if (!m.date || !m.user_id) continue
        const mealCount = Number(m.meal_count || 0)
        if (mealCount <= 0) continue
        const date = String(m.date).slice(0, 10)
        const parsedDay = parseInt(date.slice(8, 10), 10)
        const day = Number.isNaN(parsedDay) ? 1 : Math.min(Math.max(parsedDay, 1), daysInMonth)
        dailyUserMeals.push({ date, day, userId: m.user_id, mealCount })
      }

      const dailyBazar: DailyBazarEntry[] = []
      for (const b of sBazar) {
        if (!b.date || !b.user_id) continue
        const amount = Number(b.amount || 0)
        if (amount <= 0) continue
        const date = String(b.date).slice(0, 10)
        const parsedDay = parseInt(date.slice(8, 10), 10)
        const day = Number.isNaN(parsedDay) ? 1 : Math.min(Math.max(parsedDay, 1), daysInMonth)
        dailyBazar.push({ date, day, userId: b.user_id, amount })
      }

      return {
        sessionId: session.id,
        sessionName: session.session_name,
        shortName,
        year,
        month,
        daysInMonth,
        status: session.status === 'closed' ? 'closed' : 'open',
        startDate: session.start_date,
        sortKey,
        totalBazar,
        totalMeals,
        mealRate,
        totalOtherExp,
        totalCost,
        totalDeposit,
        activeDays,
        avgDailyBazar: activeDays > 0 ? totalBazar / activeDays : 0,
        avgDailyMeals: activeDays > 0 ? totalMeals / activeDays : 0,
        activeMembersCount,
        perPersonOtherExp,
        members: memberStats,
        shopperMealRates,
        dailyMeals,
        dailyUserMeals,
        dailyBazar
      }
    })

    return results.sort((a, b) => a.sortKey - b.sortKey)
  }
}
