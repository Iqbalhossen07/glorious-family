'use client'

import React, { useEffect, useMemo, useState } from 'react'
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine
} from 'recharts'
import {
  TrendingDown,
  TrendingUp,
  ShoppingCart,
  Utensils,
  Calculator,
  Award,
  BarChart3,
  PieChart as PieChartIcon,
  ArrowLeftRight,
  Users
} from 'lucide-react'
import {
  AnalyticsService,
  SessionAnalytics,
  computeBazarTurnSlots,
  BazarTurnSlot
} from '@/services/analytics.service'

const TURN_ORDER_STORAGE_KEY = 'gf_bazar_turn_orders_v1'

interface DashboardAnalyticsProps {
  sessions: any[]
  members: any[]
  selectedSessionId?: string
  dataVersion?: number
}

type TrendMetric = 'totalCost' | 'totalBazar' | 'totalMeals' | 'mealRate' | 'totalOtherExp'
type MemberMetric = 'totalBazar' | 'totalMeals' | 'totalCost' | 'costVsGiven'
type CompareView = 'overview' | 'members'

const TREND_OPTIONS: { key: TrendMetric; label: string; isCurrency: boolean; color: string }[] = [
  { key: 'totalCost', label: 'Total Cost', isCurrency: true, color: '#0CAD79' },
  { key: 'totalBazar', label: 'Bazar', isCurrency: true, color: '#10b981' },
  { key: 'totalMeals', label: 'Meals', isCurrency: false, color: '#3b82f6' },
  { key: 'mealRate', label: 'Meal Rate', isCurrency: true, color: '#8b5cf6' },
  { key: 'totalOtherExp', label: 'Other Exp.', isCurrency: true, color: '#f59e0b' }
]

const MEMBER_OPTIONS: { key: MemberMetric; label: string }[] = [
  { key: 'totalBazar', label: 'Bazar' },
  { key: 'totalMeals', label: 'Meals' },
  { key: 'totalCost', label: 'Total Cost' },
  { key: 'costVsGiven', label: 'Cost vs Paid' }
]

const fmtMoney = (n: number) => `৳ ${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: 0 })}`
const fmtNum = (n: number) => Number(n || 0).toFixed(2)
const fmtAxis = (n: number) => {
  if (Math.abs(n) >= 1000) return `${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1)}k`
  return `${Number(n.toFixed(0))}`
}

const pctDiff = (curr: number, prev: number) => {
  if (prev === 0) return curr === 0 ? 0 : null
  return ((curr - prev) / prev) * 100
}

export default function DashboardAnalytics({
  sessions,
  members,
  selectedSessionId,
  dataVersion = 0
}: DashboardAnalyticsProps) {
  const [analytics, setAnalytics] = useState<SessionAnalytics[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [trendMetric, setTrendMetric] = useState<TrendMetric>('totalCost')
  const [memberMetric, setMemberMetric] = useState<MemberMetric>('totalBazar')
  const [compareView, setCompareView] = useState<CompareView>('overview')
  const [compareMemberMetric, setCompareMemberMetric] = useState<'totalMeals' | 'totalCost' | 'totalBazar'>('totalCost')

  const [monthAId, setMonthAId] = useState<string>('')
  const [monthBId, setMonthBId] = useState<string>('')
  const [memberSessionId, setMemberSessionId] = useState<string>('')

  const [turnOverrides, setTurnOverrides] = useState<Record<string, string[]>>({})
  const [editingTurns, setEditingTurns] = useState(false)
  const [turnTableView, setTurnTableView] = useState<'summary' | 'meals'>('summary')

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(TURN_ORDER_STORAGE_KEY)
      if (saved) setTurnOverrides(JSON.parse(saved))
    } catch {
      // Ignore storage read issues
    }
  }, [])

  useEffect(() => {
    let active = true
    const load = async () => {
      if (!sessions || sessions.length === 0) {
        setAnalytics([])
        setLoading(false)
        return
      }
      try {
        setLoading(true)
        setError(null)
        const data = await AnalyticsService.getAllSessionsAnalytics(sessions, members)
        if (!active) return
        setAnalytics(data)
      } catch (err: any) {
        if (!active) return
        setError(err?.message || 'Failed to load analytics')
      } finally {
        if (active) setLoading(false)
      }
    }
    load()
    return () => { active = false }
  }, [sessions, members, dataVersion])

  // Sync default month selectors once analytics loads or dashboard session changes
  useEffect(() => {
    if (analytics.length === 0) return

    const targetIdx = selectedSessionId
      ? analytics.findIndex(a => a.sessionId === selectedSessionId)
      : analytics.length - 1
    const safeIdx = targetIdx >= 0 ? targetIdx : analytics.length - 1

    setMemberSessionId(analytics[safeIdx].sessionId)
    setMonthAId(analytics[safeIdx].sessionId)

    if (analytics.length >= 2) {
      const prevIdx = safeIdx > 0 ? safeIdx - 1 : 1
      setMonthBId(analytics[prevIdx].sessionId)
    } else {
      setMonthBId(analytics[safeIdx].sessionId)
    }
  }, [analytics, selectedSessionId])

  const monthA = useMemo(
    () => analytics.find(a => a.sessionId === monthAId) || analytics[analytics.length - 1] || null,
    [analytics, monthAId]
  )
  const monthB = useMemo(
    () => analytics.find(a => a.sessionId === monthBId) || (analytics.length > 1 ? analytics[analytics.length - 2] : monthA),
    [analytics, monthBId, monthA]
  )
  const activeMemberSession = useMemo(
    () => analytics.find(a => a.sessionId === memberSessionId) || analytics[analytics.length - 1] || null,
    [analytics, memberSessionId]
  )

  // All-time high / low insights (excluding Room Rent)
  const insights = useMemo(() => {
    const withCost = analytics.filter(a => a.totalCost > 0)
    const closedWithCost = withCost.filter(a => a.status === 'closed')
    const pool = closedWithCost.length > 0 ? closedWithCost : withCost

    const lowestCostMonth = pool.length > 0
      ? [...pool].sort((a, b) => a.totalCost - b.totalCost)[0]
      : null
    const highestCostMonth = pool.length > 0
      ? [...pool].sort((a, b) => b.totalCost - a.totalCost)[0]
      : null

    const withRate = analytics.filter(a => a.mealRate > 0)
    const closedWithRate = withRate.filter(a => a.status === 'closed')
    const ratePool = closedWithRate.length > 0 ? closedWithRate : withRate
    const lowestRateMonth = ratePool.length > 0
      ? [...ratePool].sort((a, b) => a.mealRate - b.mealRate)[0]
      : null
    const highestRateMonth = ratePool.length > 0
      ? [...ratePool].sort((a, b) => b.mealRate - a.mealRate)[0]
      : null

    const usingClosedOnly = closedWithCost.length > 0 && analytics.some(a => a.status === 'open')

    // Selected month member records
    const mems = activeMemberSession?.members || []
    const topBazar = mems.length > 0 ? [...mems].sort((a, b) => b.totalBazar - a.totalBazar)[0] : null
    const lowBazar = mems.length > 0 ? [...mems].sort((a, b) => a.totalBazar - b.totalBazar)[0] : null
    const topMeals = mems.length > 0 ? [...mems].sort((a, b) => b.totalMeals - a.totalMeals)[0] : null
    const lowMeals = mems.length > 0 ? [...mems].sort((a, b) => a.totalMeals - b.totalMeals)[0] : null
    const topCost = mems.length > 0 ? [...mems].sort((a, b) => b.totalCost - a.totalCost)[0] : null
    const lowCost = mems.length > 0 ? [...mems].sort((a, b) => a.totalCost - b.totalCost)[0] : null

    return {
      lowestCostMonth,
      highestCostMonth,
      lowestRateMonth,
      highestRateMonth,
      usingClosedOnly,
      topBazar,
      lowBazar,
      topMeals,
      lowMeals,
      topCost,
      lowCost
    }
  }, [analytics, activeMemberSession])

  // Trend chart data with min/max highlighting (match insights: prefer closed months)
  const trendConfig = TREND_OPTIONS.find(o => o.key === trendMetric) || TREND_OPTIONS[0]
  const trendBounds = useMemo(() => {
    const valid = analytics.filter(a => Number(a[trendMetric] || 0) > 0)
    const closedValid = valid.filter(a => a.status === 'closed')
    const pool = closedValid.length >= 2 ? closedValid : valid
    const vals = pool.map(a => Number(a[trendMetric] || 0))
    if (vals.length < 2) return { min: -1, max: -1, closedOnly: false }
    return { min: Math.min(...vals), max: Math.max(...vals), closedOnly: closedValid.length >= 2 }
  }, [analytics, trendMetric])

  const trendData = useMemo(() => {
    return analytics.map(a => ({
      name: a.status === 'open' ? `${a.shortName}*` : a.shortName,
      fullName: a.sessionName,
      status: a.status,
      value: Number(Number(a[trendMetric] || 0).toFixed(2)),
      activeDays: a.activeDays,
      avgDailyBazar: Number(a.avgDailyBazar.toFixed(2))
    }))
  }, [analytics, trendMetric])

  // Month A vs Month B chart data
  const compareOverviewData = useMemo(() => {
    if (!monthA || !monthB) return []
    return [
      {
        metric: 'Total Bazar',
        [monthB.shortName]: Number(monthB.totalBazar.toFixed(2)),
        [monthA.shortName]: Number(monthA.totalBazar.toFixed(2))
      },
      {
        metric: 'Other Exp.',
        [monthB.shortName]: Number(monthB.totalOtherExp.toFixed(2)),
        [monthA.shortName]: Number(monthA.totalOtherExp.toFixed(2))
      },
      {
        metric: 'Total Cost',
        [monthB.shortName]: Number(monthB.totalCost.toFixed(2)),
        [monthA.shortName]: Number(monthA.totalCost.toFixed(2))
      }
    ]
  }, [monthA, monthB])

  const compareMembersData = useMemo(() => {
    if (!monthA || !monthB) return []
    const namesMap = new Map<string, { name: string; a: number; b: number }>()
    for (const m of monthB.members) {
      namesMap.set(m.userId, { name: m.name, b: Number(m[compareMemberMetric].toFixed(2)), a: 0 })
    }
    for (const m of monthA.members) {
      const existing = namesMap.get(m.userId)
      if (existing) existing.a = Number(m[compareMemberMetric].toFixed(2))
      else namesMap.set(m.userId, { name: m.name, b: 0, a: Number(m[compareMemberMetric].toFixed(2)) })
    }
    return Array.from(namesMap.values())
      .sort((x, y) => y.a - x.a)
      .map(item => ({
        name: item.name,
        [monthB.shortName]: item.b,
        [monthA.shortName]: item.a
      }))
  }, [monthA, monthB, compareMemberMetric])

  // Member comparison data (sorted high -> low)
  const memberCostVsGivenData = useMemo(() => {
    const list = activeMemberSession?.members || []
    return [...list]
      .sort((a, b) => b.totalCost - a.totalCost)
      .map(m => ({
        name: m.name,
        cost: Number(m.totalCost.toFixed(2)),
        paid: Number(m.totalGiven.toFixed(2))
      }))
  }, [activeMemberSession])

  const memberSingleData = useMemo(() => {
    const list = activeMemberSession?.members || []
    const metricKey: 'totalBazar' | 'totalMeals' | 'totalCost' =
      memberMetric === 'costVsGiven' ? 'totalCost' : memberMetric
    return [...list]
      .sort((a, b) => b[metricKey] - a[metricKey])
      .map(m => ({
        name: m.name,
        value: Number(m[metricKey].toFixed(2))
      }))
  }, [activeMemberSession, memberMetric])

  const memberMetricRank = useMemo(() => {
    const list = activeMemberSession?.members || []
    if (list.length === 0) return { high: null, low: null }
    const key = memberMetric === 'costVsGiven' ? 'totalCost' : memberMetric
    const sorted = [...list].sort((a, b) => b[key] - a[key])
    return {
      high: { name: sorted[0].name, value: sorted[0][key] },
      low: { name: sorted[sorted.length - 1].name, value: sorted[sorted.length - 1][key] }
    }
  }, [activeMemberSession, memberMetric])

  // Expense split Pie Chart (Bazar vs Other Exp. — NO Room Rent)
  const pieData = useMemo(() => {
    if (!activeMemberSession) return []
    const items = [
      { name: 'Bazar (Meal)', value: Number(activeMemberSession.totalBazar.toFixed(2)), color: '#0CAD79' },
      { name: 'Other Expenses', value: Number(activeMemberSession.totalOtherExp.toFixed(2)), color: '#f59e0b' }
    ].filter(i => i.value > 0)
    return items
  }, [activeMemberSession])

  const statusCounts = useMemo(() => {
    const list = activeMemberSession?.members || []
    let receivable = 0
    let payable = 0
    let clear = 0
    for (const m of list) {
      if (m.balance > 0.05) receivable++
      else if (m.balance < -0.05) payable++
      else clear++
    }
    return { receivable, payable, clear, total: list.length }
  }, [activeMemberSession])

  // 6-day bazar turn meal rate calculation (all bazar in a turn counts to that turn owner)
  const turnSlots: BazarTurnSlot[] = useMemo(() => {
    if (!activeMemberSession) return []
    const custom = turnOverrides[activeMemberSession.sessionId]
    return computeBazarTurnSlots(activeMemberSession, custom)
  }, [activeMemberSession, turnOverrides])

  const activeTurnChartData = useMemo(() => {
    return turnSlots
      .filter(s => s.totalBazar > 0 && s.totalMeals > 0)
      .map(s => ({
        ...s,
        axisLabel: `${s.ownerName} (${s.label})`,
        rate: Number(s.mealRate.toFixed(2))
      }))
  }, [turnSlots])

  const turnRateBounds = useMemo(() => {
    if (activeTurnChartData.length < 2) return { high: null, low: null }
    const sorted = [...activeTurnChartData].sort((a, b) => b.rate - a.rate)
    return { high: sorted[0], low: sorted[sorted.length - 1] }
  }, [activeTurnChartData])

  // Member x Turn meal count matrix for the Member Meals tab
  const memberTurnMealsMatrix = useMemo(() => {
    const membersList = activeMemberSession?.members || []
    return membersList
      .map(member => {
        const perTurn = turnSlots.map(slot => {
          const found = slot.memberMeals.find(mm => mm.userId === member.userId)
          return found ? found.meals : 0
        })
        const total = perTurn.reduce((sum, n) => sum + n, 0)
        return {
          userId: member.userId,
          name: member.name,
          perTurn,
          total
        }
      })
      .sort((a, b) => b.total - a.total)
  }, [activeMemberSession, turnSlots])

  const handleTurnOwnerChange = (slotIdx: number, newUserId: string) => {
    if (!activeMemberSession) return
    const sessionKey = activeMemberSession.sessionId
    const nextOrder = turnSlots.map((s, idx) => (idx === slotIdx ? newUserId : s.ownerId))
    const nextAll = { ...turnOverrides, [sessionKey]: nextOrder }
    setTurnOverrides(nextAll)
    try {
      window.localStorage.setItem(TURN_ORDER_STORAGE_KEY, JSON.stringify(nextAll))
    } catch {
      // Ignore storage write issues
    }
  }

  const handleResetTurnOrder = () => {
    if (!activeMemberSession) return
    const nextAll = { ...turnOverrides }
    delete nextAll[activeMemberSession.sessionId]
    setTurnOverrides(nextAll)
    try {
      window.localStorage.setItem(TURN_ORDER_STORAGE_KEY, JSON.stringify(nextAll))
    } catch {
      // Ignore storage write issues
    }
  }

  const renderDiffBadge = (curr: number, prev: number, invertGood = true) => {
    const diff = pctDiff(curr, prev)
    if (diff === null) return <span style={{ fontSize: '0.7rem', color: '#64748b' }}>N/A</span>
    if (Math.abs(diff) < 0.05) {
      return <span style={{ fontSize: '0.7rem', color: '#64748b', fontWeight: 700 }}>0%</span>
    }
    const isUp = diff > 0
    const isGood = invertGood ? !isUp : isUp
    return (
      <span
        style={{
          fontSize: '0.72rem',
          fontWeight: 700,
          padding: '0.15rem 0.45rem',
          borderRadius: '999px',
          background: isGood ? 'rgba(12, 173, 121, 0.12)' : 'rgba(239, 68, 68, 0.12)',
          color: isGood ? '#047857' : '#dc2626',
          whiteSpace: 'nowrap'
        }}
      >
        {isUp ? '▲' : '▼'} {Math.abs(diff).toFixed(1)}%
      </span>
    )
  }

  if (loading) {
    return (
      <div className="minimal-card" style={{ marginTop: '2.5rem', padding: '2rem', textAlign: 'center', color: '#64748b' }}>
        Loading analytics &amp; comparisons...
      </div>
    )
  }

  if (error) {
    return (
      <div className="minimal-card" style={{ marginTop: '2.5rem', padding: '1.5rem', color: '#ef4444' }}>
        Could not load analytics: {error}
      </div>
    )
  }

  if (analytics.length === 0) return null

  return (
    <section className="analytics-section" style={{ marginTop: '3rem' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1.25rem' }}>
        <div>
          <h2 style={{ fontSize: '1.3rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '0.5rem', margin: 0 }}>
            <BarChart3 size={22} color="var(--primary)" /> Analytics &amp; Comparison
          </h2>
          <p style={{ fontSize: '0.82rem', color: '#64748b', marginTop: '0.25rem' }}>
            Month-wise &amp; member-wise comparison (excluding Room Rent: Bazar + Other Exp. only)
          </p>
        </div>
        {insights.usingClosedOnly && (
          <span style={{ fontSize: '0.72rem', fontWeight: 600, background: 'rgba(245, 158, 11, 0.12)', color: '#b45309', padding: '0.3rem 0.7rem', borderRadius: '999px', border: '1px solid rgba(245, 158, 11, 0.25)' }}>
            * Min/Max calculated from closed months only (excluding ongoing months)
          </span>
        )}
      </div>

      {/* 1. Quick Insight Cards */}
      <div className="analytics-insights-grid">
        {insights.lowestCostMonth && (
          <div className="minimal-card insight-card">
            <div className="insight-header">
              <span className="insight-icon" style={{ background: 'rgba(12, 173, 121, 0.12)', color: '#047857' }}>
                <TrendingDown size={15} />
              </span>
              <span className="insight-label">Lowest Cost Month</span>
            </div>
            <div className="insight-title" style={{ color: '#047857' }}>{insights.lowestCostMonth.sessionName}</div>
            <div className="insight-value">{fmtMoney(insights.lowestCostMonth.totalCost)}</div>
          </div>
        )}

        {insights.highestCostMonth && (
          <div className="minimal-card insight-card">
            <div className="insight-header">
              <span className="insight-icon" style={{ background: 'rgba(239, 68, 68, 0.12)', color: '#dc2626' }}>
                <TrendingUp size={15} />
              </span>
              <span className="insight-label">Highest Cost Month</span>
            </div>
            <div className="insight-title" style={{ color: '#dc2626' }}>{insights.highestCostMonth.sessionName}</div>
            <div className="insight-value">{fmtMoney(insights.highestCostMonth.totalCost)}</div>
          </div>
        )}

        {insights.lowestRateMonth && insights.highestRateMonth && (
          <div className="minimal-card insight-card">
            <div className="insight-header">
              <span className="insight-icon" style={{ background: 'rgba(139, 92, 246, 0.12)', color: '#7c3aed' }}>
                <Calculator size={15} />
              </span>
              <span className="insight-label">Meal Rate Record</span>
            </div>
            <div className="insight-subrow">
              <span>Low: <strong>{insights.lowestRateMonth.shortName}</strong></span>
              <span style={{ color: '#047857', fontWeight: 700 }}>৳ {fmtNum(insights.lowestRateMonth.mealRate)}</span>
            </div>
            <div className="insight-subrow">
              <span>High: <strong>{insights.highestRateMonth.shortName}</strong></span>
              <span style={{ color: '#dc2626', fontWeight: 700 }}>৳ {fmtNum(insights.highestRateMonth.mealRate)}</span>
            </div>
          </div>
        )}

        {insights.topBazar && insights.lowBazar && (
          <div className="minimal-card insight-card">
            <div className="insight-header">
              <span className="insight-icon" style={{ background: 'rgba(16, 185, 129, 0.12)', color: '#059669' }}>
                <ShoppingCart size={15} />
              </span>
              <span className="insight-label">Bazar ({activeMemberSession?.shortName})</span>
            </div>
            <div className="insight-subrow">
              <span>Max: <strong>{insights.topBazar.name}</strong></span>
              <span style={{ color: '#047857', fontWeight: 700 }}>{fmtMoney(insights.topBazar.totalBazar)}</span>
            </div>
            <div className="insight-subrow">
              <span>Min: <strong>{insights.lowBazar.name}</strong></span>
              <span style={{ color: '#64748b', fontWeight: 700 }}>{fmtMoney(insights.lowBazar.totalBazar)}</span>
            </div>
          </div>
        )}

        {insights.topMeals && insights.lowMeals && (
          <div className="minimal-card insight-card">
            <div className="insight-header">
              <span className="insight-icon" style={{ background: 'rgba(59, 130, 246, 0.12)', color: '#2563eb' }}>
                <Utensils size={15} />
              </span>
              <span className="insight-label">Meals ({activeMemberSession?.shortName})</span>
            </div>
            <div className="insight-subrow">
              <span>Max: <strong>{insights.topMeals.name}</strong></span>
              <span style={{ color: '#2563eb', fontWeight: 700 }}>{fmtNum(insights.topMeals.totalMeals)}</span>
            </div>
            <div className="insight-subrow">
              <span>Min: <strong>{insights.lowMeals.name}</strong></span>
              <span style={{ color: '#64748b', fontWeight: 700 }}>{fmtNum(insights.lowMeals.totalMeals)}</span>
            </div>
          </div>
        )}

        {insights.topCost && insights.lowCost && (
          <div className="minimal-card insight-card">
            <div className="insight-header">
              <span className="insight-icon" style={{ background: 'rgba(245, 158, 11, 0.14)', color: '#d97706' }}>
                <Award size={15} />
              </span>
              <span className="insight-label">Total Cost ({activeMemberSession?.shortName})</span>
            </div>
            <div className="insight-subrow">
              <span>Max: <strong>{insights.topCost.name}</strong></span>
              <span style={{ color: '#dc2626', fontWeight: 700 }}>{fmtMoney(insights.topCost.totalCost)}</span>
            </div>
            <div className="insight-subrow">
              <span>Min: <strong>{insights.lowCost.name}</strong></span>
              <span style={{ color: '#047857', fontWeight: 700 }}>{fmtMoney(insights.lowCost.totalCost)}</span>
            </div>
          </div>
        )}
      </div>

      {/* 2. Month A vs Month B Direct Comparison */}
      <div className="minimal-card analytics-card">
        <div className="analytics-card-header">
          <div>
            <h3 className="analytics-card-title">
              <ArrowLeftRight size={18} color="var(--primary)" /> Two-Month Comparison
            </h3>
            <p className="analytics-card-sub">Compare bazar, other expenses, meals, and meal rate side by side for any two months</p>
          </div>

          <div className="analytics-controls">
            <select
              value={monthBId}
              onChange={(e) => setMonthBId(e.target.value)}
              className="analytics-select"
              aria-label="Compare base month"
            >
              {analytics.map(a => (
                <option key={a.sessionId} value={a.sessionId}>
                  {a.sessionName}{a.status === 'open' ? ' (Running)' : ''}
                </option>
              ))}
            </select>
            <span style={{ fontSize: '0.8rem', fontWeight: 700, color: '#64748b' }}>vs</span>
            <select
              value={monthAId}
              onChange={(e) => setMonthAId(e.target.value)}
              className="analytics-select"
              aria-label="Compare target month"
            >
              {analytics.map(a => (
                <option key={a.sessionId} value={a.sessionId}>
                  {a.sessionName}{a.status === 'open' ? ' (Running)' : ''}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="analytics-tabs-row">
          <div className="analytics-tabs">
            <button
              type="button"
              onClick={() => setCompareView('overview')}
              className={`analytics-tab ${compareView === 'overview' ? 'active' : ''}`}
            >
              Month Summary
            </button>
            <button
              type="button"
              onClick={() => setCompareView('members')}
              className={`analytics-tab ${compareView === 'members' ? 'active' : ''}`}
            >
              Member by Member
            </button>
          </div>

          {compareView === 'members' && (
            <div className="analytics-tabs">
              {([
                { k: 'totalCost', l: 'Total Cost' },
                { k: 'totalBazar', l: 'Bazar' },
                { k: 'totalMeals', l: 'Meals' }
              ] as const).map(opt => (
                <button
                  key={opt.k}
                  type="button"
                  onClick={() => setCompareMemberMetric(opt.k)}
                  className={`analytics-tab small ${compareMemberMetric === opt.k ? 'active' : ''}`}
                >
                  {opt.l}
                </button>
              ))}
            </div>
          )}
        </div>

        {analytics.length < 2 ? (
          <div style={{ padding: '2rem', textAlign: 'center', color: '#64748b', fontSize: '0.9rem' }}>
            At least 2 sessions are required to compare two months.
          </div>
        ) : monthA && monthB ? (
          <>
            {compareView === 'overview' && (
              <div className="compare-summary-strip">
                <div className="compare-pill">
                  <span className="compare-pill-label">Total Cost</span>
                  <div className="compare-pill-vals">
                    <span>{fmtMoney(monthB.totalCost)} → <strong>{fmtMoney(monthA.totalCost)}</strong></span>
                    {renderDiffBadge(monthA.totalCost, monthB.totalCost, true)}
                  </div>
                </div>
                <div className="compare-pill">
                  <span className="compare-pill-label">Meal Rate</span>
                  <div className="compare-pill-vals">
                    <span>৳ {fmtNum(monthB.mealRate)} → <strong>৳ {fmtNum(monthA.mealRate)}</strong></span>
                    {renderDiffBadge(monthA.mealRate, monthB.mealRate, true)}
                  </div>
                </div>
                <div className="compare-pill">
                  <span className="compare-pill-label">Total Meals</span>
                  <div className="compare-pill-vals">
                    <span>{fmtNum(monthB.totalMeals)} → <strong>{fmtNum(monthA.totalMeals)}</strong></span>
                    {renderDiffBadge(monthA.totalMeals, monthB.totalMeals, false)}
                  </div>
                </div>
                <div className="compare-pill">
                  <span className="compare-pill-label">Daily Avg Bazar</span>
                  <div className="compare-pill-vals">
                    <span>{fmtMoney(monthB.avgDailyBazar)} → <strong>{fmtMoney(monthA.avgDailyBazar)}</strong></span>
                    {renderDiffBadge(monthA.avgDailyBazar, monthB.avgDailyBazar, true)}
                  </div>
                </div>
              </div>
            )}

            <div className="chart-box">
              <ResponsiveContainer width="100%" height={280}>
                {compareView === 'overview' ? (
                  <BarChart data={compareOverviewData} margin={{ top: 10, right: 12, left: 0, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.25)" />
                    <XAxis dataKey="metric" tick={{ fontSize: 12, fill: '#334155' }} />
                    <YAxis tickFormatter={fmtAxis} tick={{ fontSize: 11, fill: '#64748b' }} width={46} />
                    <Tooltip
                      formatter={(val: any, name: any) => [fmtMoney(Number(val)), name]}
                      contentStyle={{ borderRadius: '10px', border: '1px solid #e2e8f0', boxShadow: '0 8px 24px rgba(0,0,0,0.08)', fontSize: '0.82rem' }}
                    />
                    <Legend wrapperStyle={{ fontSize: '0.8rem' }} />
                    <Bar dataKey={monthB.shortName} fill="#94a3b8" radius={[6, 6, 0, 0]} maxBarSize={52} />
                    {monthA.sessionId !== monthB.sessionId && (
                      <Bar dataKey={monthA.shortName} fill="#0CAD79" radius={[6, 6, 0, 0]} maxBarSize={52} />
                    )}
                  </BarChart>
                ) : (
                  <BarChart data={compareMembersData} margin={{ top: 10, right: 12, left: 0, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.25)" />
                    <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#334155' }} />
                    <YAxis tickFormatter={fmtAxis} tick={{ fontSize: 11, fill: '#64748b' }} width={46} />
                    <Tooltip
                      formatter={(val: any, name: any) => [
                        compareMemberMetric === 'totalMeals' ? `${fmtNum(Number(val))} meals` : fmtMoney(Number(val)),
                        name
                      ]}
                      contentStyle={{ borderRadius: '10px', border: '1px solid #e2e8f0', boxShadow: '0 8px 24px rgba(0,0,0,0.08)', fontSize: '0.82rem' }}
                    />
                    <Legend wrapperStyle={{ fontSize: '0.8rem' }} />
                    <Bar dataKey={monthB.shortName} fill="#94a3b8" radius={[6, 6, 0, 0]} maxBarSize={42} />
                    {monthA.sessionId !== monthB.sessionId && (
                      <Bar dataKey={monthA.shortName} fill="#0CAD79" radius={[6, 6, 0, 0]} maxBarSize={42} />
                    )}
                  </BarChart>
                )}
              </ResponsiveContainer>
            </div>
          </>
        ) : null}
      </div>

      {/* 3. All-Time Monthly Trend */}
      <div className="minimal-card analytics-card">
        <div className="analytics-card-header">
          <div>
            <h3 className="analytics-card-title">
              <TrendingUp size={18} color="var(--primary)" /> All-Time Monthly Trend
            </h3>
            <p className="analytics-card-sub">
              All-time monthly overview — <span style={{ color: '#047857', fontWeight: 700 }}>Green = Lowest</span>, <span style={{ color: '#dc2626', fontWeight: 700 }}>Red = Highest</span>, <span style={{ color: '#b45309', fontWeight: 700 }}>* = Running</span>
            </p>
          </div>
          <div className="analytics-tabs">
            {TREND_OPTIONS.map(opt => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setTrendMetric(opt.key)}
                className={`analytics-tab ${trendMetric === opt.key ? 'active' : ''}`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="chart-box">
          <ResponsiveContainer width="100%" height={280}>
            {trendMetric === 'mealRate' ? (
              <LineChart data={trendData} margin={{ top: 12, right: 16, left: 0, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.25)" />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#334155' }} />
                <YAxis tickFormatter={(v) => `৳${v}`} tick={{ fontSize: 11, fill: '#64748b' }} width={48} domain={['auto', 'auto']} />
                <Tooltip
                  labelFormatter={(_, payload) => payload?.[0]?.payload?.fullName || ''}
                  formatter={(val: any) => [`৳ ${fmtNum(Number(val))}`, 'Meal Rate']}
                  contentStyle={{ borderRadius: '10px', border: '1px solid #e2e8f0', boxShadow: '0 8px 24px rgba(0,0,0,0.08)', fontSize: '0.82rem' }}
                />
                <Line
                  type="monotone"
                  dataKey="value"
                  stroke="#8b5cf6"
                  strokeWidth={3}
                  dot={(props: any) => {
                    const { cx, cy, payload } = props
                    let fill = payload.status === 'open' ? '#f59e0b' : '#8b5cf6'
                    const eligible = !trendBounds.closedOnly || payload.status === 'closed'
                    if (eligible && payload.value > 0 && payload.value === trendBounds.min) fill = '#0CAD79'
                    else if (eligible && payload.value > 0 && payload.value === trendBounds.max) fill = '#ef4444'
                    return <circle key={`dot-${payload.fullName}`} cx={cx} cy={cy} r={6} fill={fill} stroke="#fff" strokeWidth={2} />
                  }}
                  activeDot={{ r: 8 }}
                />
              </LineChart>
            ) : (
              <BarChart data={trendData} margin={{ top: 12, right: 12, left: 0, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.25)" />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#334155' }} />
                <YAxis tickFormatter={fmtAxis} tick={{ fontSize: 11, fill: '#64748b' }} width={48} />
                <Tooltip
                  labelFormatter={(_, payload) => {
                    const p = payload?.[0]?.payload
                    return p ? `${p.fullName}${p.status === 'open' ? ' (Running)' : ''}` : ''
                  }}
                  formatter={(val: any) => [
                    trendConfig.isCurrency ? fmtMoney(Number(val)) : `${fmtNum(Number(val))} meals`,
                    trendConfig.label
                  ]}
                  contentStyle={{ borderRadius: '10px', border: '1px solid #e2e8f0', boxShadow: '0 8px 24px rgba(0,0,0,0.08)', fontSize: '0.82rem' }}
                />
                <Bar dataKey="value" radius={[6, 6, 0, 0]} maxBarSize={52}>
                  {trendData.map((entry, idx) => {
                    let fill = trendConfig.color
                    if (entry.status === 'open') {
                      fill = '#f59e0b'
                    } else if (entry.value > 0 && entry.value === trendBounds.min) {
                      fill = '#0CAD79'
                    } else if (entry.value > 0 && entry.value === trendBounds.max) {
                      fill = '#ef4444'
                    }
                    if (!trendBounds.closedOnly && entry.status === 'open') {
                      if (entry.value > 0 && entry.value === trendBounds.min) fill = '#0CAD79'
                      else if (entry.value > 0 && entry.value === trendBounds.max) fill = '#ef4444'
                    }
                    return <Cell key={`cell-${idx}`} fill={fill} fillOpacity={entry.status === 'open' ? 0.85 : 1} />
                  })}
                </Bar>
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>
      </div>

      {/* 4. Member Comparison + Expense Breakdown */}
      <div className="analytics-two-col">
        {/* Left: Member Ranking Bar Chart */}
        <div className="minimal-card analytics-card" style={{ marginTop: 0 }}>
          <div className="analytics-card-header">
            <div>
              <h3 className="analytics-card-title">
                <Users size={18} color="var(--primary)" /> Member Comparison
              </h3>
              <p className="analytics-card-sub">Sorted from highest to lowest</p>
            </div>
            <select
              value={memberSessionId}
              onChange={(e) => setMemberSessionId(e.target.value)}
              className="analytics-select"
              aria-label="Member comparison month"
            >
              {analytics.map(a => (
                <option key={a.sessionId} value={a.sessionId}>
                  {a.sessionName}
                </option>
              ))}
            </select>
          </div>

          <div className="analytics-tabs" style={{ marginBottom: '1rem' }}>
            {MEMBER_OPTIONS.map(opt => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setMemberMetric(opt.key)}
                className={`analytics-tab ${memberMetric === opt.key ? 'active' : ''}`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="chart-box">
            <ResponsiveContainer width="100%" height={270}>
              {memberMetric === 'costVsGiven' ? (
                <BarChart data={memberCostVsGivenData} margin={{ top: 10, right: 12, left: 0, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.25)" />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#334155' }} />
                  <YAxis tickFormatter={fmtAxis} tick={{ fontSize: 11, fill: '#64748b' }} width={46} />
                  <Tooltip
                    formatter={(val: any, name: any) => [fmtMoney(Number(val)), name === 'cost' ? 'Total Cost' : 'Total Paid']}
                    contentStyle={{ borderRadius: '10px', border: '1px solid #e2e8f0', boxShadow: '0 8px 24px rgba(0,0,0,0.08)', fontSize: '0.82rem' }}
                  />
                  <Legend formatter={(v) => (v === 'cost' ? 'Total Cost' : 'Total Paid')} wrapperStyle={{ fontSize: '0.8rem' }} />
                  <Bar dataKey="cost" fill="#ef4444" radius={[6, 6, 0, 0]} maxBarSize={32} />
                  <Bar dataKey="paid" fill="#0CAD79" radius={[6, 6, 0, 0]} maxBarSize={32} />
                </BarChart>
              ) : (
                <BarChart data={memberSingleData} margin={{ top: 10, right: 12, left: 0, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.25)" />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#334155' }} />
                  <YAxis tickFormatter={fmtAxis} tick={{ fontSize: 11, fill: '#64748b' }} width={46} />
                  <Tooltip
                    formatter={(val: any) => [
                      memberMetric === 'totalMeals' ? `${fmtNum(Number(val))} meals` : fmtMoney(Number(val)),
                      MEMBER_OPTIONS.find(o => o.key === memberMetric)?.label
                    ]}
                    contentStyle={{ borderRadius: '10px', border: '1px solid #e2e8f0', boxShadow: '0 8px 24px rgba(0,0,0,0.08)', fontSize: '0.82rem' }}
                  />
                  <Bar dataKey="value" radius={[6, 6, 0, 0]} maxBarSize={46}>
                    {memberSingleData.map((_, idx) => {
                      let color = '#0CAD79'
                      if (memberMetric === 'totalCost') {
                        color = idx === 0 ? '#ef4444' : idx === memberSingleData.length - 1 ? '#0CAD79' : '#64748b'
                      } else if (memberMetric === 'totalMeals') {
                        color = idx === 0 ? '#3b82f6' : idx === memberSingleData.length - 1 ? '#94a3b8' : '#60a5fa'
                      } else {
                        color = idx === 0 ? '#0CAD79' : idx === memberSingleData.length - 1 ? '#f59e0b' : '#34d399'
                      }
                      return <Cell key={`mcell-${idx}`} fill={color} />
                    })}
                  </Bar>
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>

          {memberMetricRank.high && memberMetricRank.low && (
            <div className="rank-footer">
              <span className="rank-chip high">
                Highest: <strong>{memberMetricRank.high.name}</strong> ({memberMetric === 'totalMeals' ? fmtNum(memberMetricRank.high.value) : fmtMoney(memberMetricRank.high.value)})
              </span>
              <span className="rank-chip low">
                Lowest: <strong>{memberMetricRank.low.name}</strong> ({memberMetric === 'totalMeals' ? fmtNum(memberMetricRank.low.value) : fmtMoney(memberMetricRank.low.value)})
              </span>
            </div>
          )}
        </div>

        {/* Right: Pie / Donut Chart (Expense Split) */}
        <div className="minimal-card analytics-card" style={{ marginTop: 0 }}>
          <div className="analytics-card-header">
            <div>
              <h3 className="analytics-card-title">
                <PieChartIcon size={18} color="var(--primary)" /> Expense Breakdown
              </h3>
              <p className="analytics-card-sub">{activeMemberSession?.sessionName} — Bazar vs Other Exp.</p>
            </div>
          </div>

          {pieData.length === 0 ? (
            <div style={{ padding: '3rem 1rem', textAlign: 'center', color: '#64748b', fontSize: '0.88rem' }}>
              No expenses recorded for this month yet.
            </div>
          ) : (
            <>
              <div className="chart-box" style={{ position: 'relative' }}>
                <ResponsiveContainer width="100%" height={230}>
                  <PieChart>
                    <Pie
                      data={pieData}
                      cx="50%"
                      cy="50%"
                      innerRadius={58}
                      outerRadius={88}
                      paddingAngle={4}
                      dataKey="value"
                    >
                      {pieData.map((entry, idx) => (
                        <Cell key={`pcell-${idx}`} fill={entry.color} stroke="#fff" strokeWidth={2} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(val: any, name: any) => {
                        const total = activeMemberSession?.totalCost || 1
                        const pct = ((Number(val) / total) * 100).toFixed(1)
                        return [`${fmtMoney(Number(val))} (${pct}%)`, name]
                      }}
                      contentStyle={{ borderRadius: '10px', border: '1px solid #e2e8f0', boxShadow: '0 8px 24px rgba(0,0,0,0.08)', fontSize: '0.82rem' }}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="donut-center">
                  <div style={{ fontSize: '0.68rem', color: '#64748b', fontWeight: 600 }}>Total Cost</div>
                  <div style={{ fontSize: '0.95rem', fontWeight: 800, color: '#0f172a' }}>
                    {fmtMoney(activeMemberSession?.totalCost || 0)}
                  </div>
                </div>
              </div>

              <div className="pie-legend">
                {pieData.map(item => {
                  const pct = activeMemberSession && activeMemberSession.totalCost > 0
                    ? ((item.value / activeMemberSession.totalCost) * 100).toFixed(1)
                    : '0.0'
                  return (
                    <div key={item.name} className="pie-legend-row">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <span style={{ width: 10, height: 10, borderRadius: '50%', background: item.color, display: 'inline-block' }} />
                        <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>{item.name}</span>
                      </div>
                      <span style={{ fontSize: '0.82rem', fontWeight: 700 }}>
                        {fmtMoney(item.value)} <span style={{ color: '#64748b', fontWeight: 500 }}>({pct}%)</span>
                      </span>
                    </div>
                  )
                })}
              </div>
            </>
          )}

          {/* Member Settlement Status Ratio */}
          {statusCounts.total > 0 && (
            <div style={{ marginTop: '1.25rem', paddingTop: '1rem', borderTop: '1px solid rgba(148,163,184,0.2)' }}>
              <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#475569', marginBottom: '0.45rem' }}>
                Member Balance Status ({statusCounts.total})
              </div>
              <div style={{ display: 'flex', height: 10, borderRadius: '999px', overflow: 'hidden', background: '#e2e8f0' }}>
                {statusCounts.payable > 0 && (
                  <div style={{ width: `${(statusCounts.payable / statusCounts.total) * 100}%`, background: '#ef4444' }} />
                )}
                {statusCounts.receivable > 0 && (
                  <div style={{ width: `${(statusCounts.receivable / statusCounts.total) * 100}%`, background: '#0CAD79' }} />
                )}
                {statusCounts.clear > 0 && (
                  <div style={{ width: `${(statusCounts.clear / statusCounts.total) * 100}%`, background: '#94a3b8' }} />
                )}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.4rem', marginTop: '0.45rem', fontSize: '0.72rem', fontWeight: 600 }}>
                <span style={{ color: '#dc2626' }}>Payable: {statusCounts.payable}</span>
                <span style={{ color: '#047857' }}>Receivable: {statusCounts.receivable}</span>
                {statusCounts.clear > 0 && <span style={{ color: '#64748b' }}>Clear: {statusCounts.clear}</span>}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 5. Meal Rate by Bazar Turn (6-Day Roster) */}
      <div className="minimal-card analytics-card">
        <div className="analytics-card-header">
          <div>
            <h3 className="analytics-card-title">
              <Calculator size={18} color="var(--primary)" /> Meal Rate by Bazar Turn
            </h3>
            <p className="analytics-card-sub">
              6-day turn schedule (last turn gets extra days in 31-day months) — any bazar within a turn counts to its owner
            </p>
          </div>
          <div className="analytics-controls">
            <button
              type="button"
              onClick={() => setEditingTurns(v => !v)}
              className={`analytics-tab ${editingTurns ? 'active' : ''}`}
            >
              {editingTurns ? 'Done Editing' : 'Edit Turn Order'}
            </button>
            <select
              value={memberSessionId}
              onChange={(e) => setMemberSessionId(e.target.value)}
              className="analytics-select"
              aria-label="Bazar turn meal rate month"
            >
              {analytics.map(a => (
                <option key={a.sessionId} value={a.sessionId}>
                  {a.sessionName}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Inline Turn Order Editor */}
        {editingTurns && activeMemberSession && (
          <div className="turn-editor-box">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.65rem' }}>
              <span style={{ fontSize: '0.76rem', fontWeight: 700, color: '#334155' }}>
                Assign turn owner for {activeMemberSession.sessionName}
              </span>
              {turnOverrides[activeMemberSession.sessionId] && (
                <button
                  type="button"
                  onClick={handleResetTurnOrder}
                  className="analytics-tab small"
                >
                  Reset to Auto
                </button>
              )}
            </div>
            <div className="turn-editor-grid">
              {turnSlots.map(slot => (
                <div key={slot.slotIndex} className="turn-editor-item">
                  <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#64748b' }}>
                    Days {slot.label} ({slot.daysCount}d)
                  </span>
                  <select
                    value={slot.ownerId}
                    onChange={(e) => handleTurnOwnerChange(slot.slotIndex, e.target.value)}
                    className="analytics-select"
                    style={{ width: '100%' }}
                  >
                    {activeMemberSession.members.map(m => (
                      <option key={m.userId} value={m.userId}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTurnChartData.length === 0 ? (
          <div style={{ padding: '2rem 1rem', textAlign: 'center', color: '#64748b', fontSize: '0.88rem' }}>
            No matching bazar and meal records found for this month yet.
          </div>
        ) : (
          <>
            <div className="chart-box">
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={activeTurnChartData} margin={{ top: 18, right: 20, left: 0, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.25)" />
                  <XAxis dataKey="axisLabel" tick={{ fontSize: 11, fill: '#334155' }} />
                  <YAxis tickFormatter={(v) => `৳${v}`} tick={{ fontSize: 11, fill: '#64748b' }} width={52} />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload || payload.length === 0) return null
                      const d = payload[0].payload as BazarTurnSlot & { rate: number }
                      const avg = activeMemberSession?.mealRate || 0
                      const diff = d.rate - avg
                      return (
                        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '0.7rem 0.9rem', boxShadow: '0 8px 24px rgba(0,0,0,0.08)', fontSize: '0.79rem', color: '#0f172a', minWidth: '215px' }}>
                          <div style={{ fontWeight: 800, fontSize: '0.85rem', marginBottom: '0.15rem' }}>
                            {d.ownerName}
                          </div>
                          <div style={{ fontSize: '0.72rem', color: '#64748b', marginBottom: '0.45rem' }}>
                            Days {d.label} ({d.daysCount} days)
                          </div>
                          <div>Turn Meal Rate: <strong>৳ {fmtNum(d.rate)}</strong></div>
                          <div>Total Turn Bazar: <strong>{fmtMoney(d.totalBazar)}</strong></div>
                          <div>Total Turn Meals: <strong>{fmtNum(d.totalMeals)}</strong></div>
                          {avg > 0 && (
                            <div style={{ marginTop: '0.25rem', color: diff > 0.01 ? '#dc2626' : '#047857', fontWeight: 700 }}>
                              {diff > 0.01 ? `+৳ ${fmtNum(diff)}` : `-৳ ${fmtNum(Math.abs(diff))}`} vs Avg (৳ {fmtNum(avg)})
                            </div>
                          )}

                          {d.contributors.length > 0 && (
                            <div style={{ marginTop: '0.5rem', paddingTop: '0.45rem', borderTop: '1px solid #e2e8f0' }}>
                              <div style={{ fontSize: '0.7rem', fontWeight: 700, color: '#475569', marginBottom: '0.25rem' }}>
                                Shopped during this turn:
                              </div>
                              {d.contributors.map(c => (
                                <div
                                  key={c.userId}
                                  style={{
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    gap: '0.75rem',
                                    fontSize: '0.75rem',
                                    fontWeight: c.isOwner ? 600 : 700,
                                    color: c.isOwner ? '#0f172a' : '#b45309',
                                    marginTop: '0.15rem'
                                  }}
                                >
                                  <span>
                                    {c.name}{c.isOwner ? ' (Owner)' : ` (for ${d.ownerName})`}
                                  </span>
                                  <span>{fmtMoney(c.amount)}</span>
                                </div>
                              ))}
                            </div>
                          )}

                          {d.memberMeals && d.memberMeals.length > 0 && (
                            <div style={{ marginTop: '0.5rem', paddingTop: '0.45rem', borderTop: '1px solid #e2e8f0' }}>
                              <div style={{ fontSize: '0.7rem', fontWeight: 700, color: '#475569', marginBottom: '0.25rem' }}>
                                Meals in this turn:
                              </div>
                              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.2rem 0.85rem' }}>
                                {d.memberMeals.map(mm => (
                                  <div
                                    key={mm.userId}
                                    style={{
                                      display: 'flex',
                                      justifyContent: 'space-between',
                                      gap: '0.4rem',
                                      fontSize: '0.74rem',
                                      color: mm.meals > 0 ? '#0f172a' : '#94a3b8'
                                    }}
                                  >
                                    <span>{mm.name}</span>
                                    <strong style={{ color: mm.meals > 0 ? '#2563eb' : '#94a3b8' }}>{fmtNum(mm.meals)}</strong>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )
                    }}
                  />
                  {activeMemberSession && activeMemberSession.mealRate > 0 && (
                    <ReferenceLine
                      y={Number(activeMemberSession.mealRate.toFixed(2))}
                      stroke="#7c3aed"
                      strokeDasharray="5 5"
                      strokeWidth={2}
                      label={{
                        value: `Avg ৳${fmtNum(activeMemberSession.mealRate)}`,
                        position: 'insideTopRight',
                        fill: '#7c3aed',
                        fontSize: 11,
                        fontWeight: 700
                      }}
                    />
                  )}
                  <Bar dataKey="rate" radius={[6, 6, 0, 0]} maxBarSize={56}>
                    {activeTurnChartData.map((entry) => {
                      const avg = activeMemberSession?.mealRate || 0
                      let fill = entry.rate <= avg ? '#0CAD79' : '#f59e0b'
                      if (turnRateBounds.high && entry.slotIndex === turnRateBounds.high.slotIndex) fill = '#ef4444'
                      else if (turnRateBounds.low && entry.slotIndex === turnRateBounds.low.slotIndex) fill = '#0CAD79'
                      return <Cell key={`trcell-${entry.slotIndex}`} fill={fill} />
                    })}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            {turnRateBounds.high && turnRateBounds.low && (
              <div className="rank-footer">
                <span className="rank-chip low">
                  Lowest Rate: <strong>{turnRateBounds.low.ownerName}</strong> ({turnRateBounds.low.label}) — ৳ {fmtNum(turnRateBounds.low.rate)}
                </span>
                <span className="rank-chip high" style={{ background: 'rgba(239, 68, 68, 0.1)', color: '#dc2626' }}>
                  Highest Rate: <strong>{turnRateBounds.high.ownerName}</strong> ({turnRateBounds.high.label}) — ৳ {fmtNum(turnRateBounds.high.rate)}
                </span>
              </div>
            )}

            <div className="analytics-tabs" style={{ marginTop: '1rem' }}>
              <button
                type="button"
                onClick={() => setTurnTableView('summary')}
                className={`analytics-tab ${turnTableView === 'summary' ? 'active' : ''}`}
              >
                Turn Summary
              </button>
              <button
                type="button"
                onClick={() => setTurnTableView('meals')}
                className={`analytics-tab ${turnTableView === 'meals' ? 'active' : ''}`}
              >
                Member Meals by Turn
              </button>
            </div>

            {turnTableView === 'summary' ? (
              <div className="shopper-table-wrap">
                <table className="shopper-table">
                  <thead>
                    <tr>
                      <th style={{ textAlign: 'left' }}>Turn Owner</th>
                      <th style={{ textAlign: 'center' }}>Dates</th>
                      <th style={{ textAlign: 'right' }}>Total Bazar</th>
                      <th style={{ textAlign: 'right' }}>Meals</th>
                      <th style={{ textAlign: 'right' }}>Rate</th>
                      <th style={{ textAlign: 'right' }}>vs Avg</th>
                    </tr>
                  </thead>
                  <tbody>
                    {turnSlots.map(slot => {
                      const avg = activeMemberSession?.mealRate || 0
                      const hasData = slot.totalBazar > 0 && slot.totalMeals > 0
                      const diff = slot.mealRate - avg
                      const helpers = slot.contributors.filter(c => !c.isOwner)
                      return (
                        <tr key={slot.slotIndex}>
                          <td style={{ textAlign: 'left' }}>
                            <div style={{ fontWeight: 700 }}>{slot.ownerName}</div>
                            {helpers.length > 0 && (
                              <div style={{ fontSize: '0.68rem', color: '#b45309', fontWeight: 600, marginTop: '0.12rem' }}>
                                Also by {helpers.map(h => `${h.name} (${fmtMoney(h.amount)})`).join(', ')}
                              </div>
                            )}
                          </td>
                          <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                            Days {slot.label} <span style={{ color: '#64748b', fontSize: '0.7rem' }}>({slot.daysCount}d)</span>
                          </td>
                          <td style={{ textAlign: 'right' }}>{fmtMoney(slot.totalBazar)}</td>
                          <td style={{ textAlign: 'right' }}>{fmtNum(slot.totalMeals)}</td>
                          <td style={{ textAlign: 'right', fontWeight: 700 }}>
                            {hasData ? `৳ ${fmtNum(slot.mealRate)}` : '—'}
                          </td>
                          <td style={{ textAlign: 'right', fontWeight: 700, color: !hasData ? '#94a3b8' : diff > 0.01 ? '#dc2626' : diff < -0.01 ? '#047857' : '#64748b' }}>
                            {!hasData ? '—' : diff > 0.01 ? `+৳ ${fmtNum(diff)}` : diff < -0.01 ? `-৳ ${fmtNum(Math.abs(diff))}` : 'Avg'}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="shopper-table-wrap">
                <table className="shopper-table">
                  <thead>
                    <tr>
                      <th style={{ textAlign: 'left' }}>Member</th>
                      {turnSlots.map(slot => (
                        <th key={slot.slotIndex} style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <div>{slot.ownerName}</div>
                          <div style={{ fontSize: '0.65rem', fontWeight: 600, color: '#94a3b8' }}>Days {slot.label}</div>
                        </th>
                      ))}
                      <th style={{ textAlign: 'right', color: '#0f172a' }}>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {memberTurnMealsMatrix.map(row => (
                      <tr key={row.userId}>
                        <td style={{ textAlign: 'left', fontWeight: 700 }}>{row.name}</td>
                        {row.perTurn.map((val, idx) => (
                          <td key={idx} style={{ textAlign: 'right', color: val > 0 ? '#1e293b' : '#94a3b8' }}>
                            {fmtNum(val)}
                          </td>
                        ))}
                        <td style={{ textAlign: 'right', fontWeight: 800, color: '#2563eb' }}>
                          {fmtNum(row.total)}
                        </td>
                      </tr>
                    ))}
                    <tr style={{ background: 'rgba(12, 173, 121, 0.06)' }}>
                      <td style={{ textAlign: 'left', fontWeight: 800 }}>Turn Total</td>
                      {turnSlots.map(slot => (
                        <td key={slot.slotIndex} style={{ textAlign: 'right', fontWeight: 800, color: '#047857' }}>
                          {fmtNum(slot.totalMeals)}
                        </td>
                      ))}
                      <td style={{ textAlign: 'right', fontWeight: 800, color: '#047857' }}>
                        {fmtNum(activeMemberSession?.totalMeals || 0)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}

            <p style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '0.75rem' }}>
              Note: Turn owners are auto-detected from the highest bazar spender in each window. Click <strong>Edit Turn Order</strong> to adjust any month&apos;s schedule. Hover any bar to see if someone else shopped on that member&apos;s turn.
            </p>
          </>
        )}
      </div>

      <style jsx>{`
        .analytics-insights-grid {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 1rem;
          margin-bottom: 1.5rem;
        }
        .insight-card {
          padding: 1rem !important;
          display: flex;
          flex-direction: column;
          gap: 0.35rem;
        }
        .insight-header {
          display: flex;
          align-items: center;
          gap: 0.45rem;
          margin-bottom: 0.15rem;
        }
        .insight-icon {
          width: 26px;
          height: 26px;
          border-radius: 7px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
        }
        .insight-label {
          font-size: 0.74rem;
          font-weight: 700;
          color: #475569;
        }
        .insight-title {
          font-size: 0.95rem;
          font-weight: 800;
        }
        .insight-value {
          font-size: 1.15rem;
          font-weight: 700;
          color: #0f172a;
        }
        .insight-subrow {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 0.5rem;
          font-size: 0.78rem;
          color: #334155;
        }

        .analytics-card {
          padding: 1.25rem !important;
          margin-top: 1.5rem;
        }
        .analytics-card-header {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          flex-wrap: wrap;
          gap: 0.75rem;
          margin-bottom: 1rem;
        }
        .analytics-card-title {
          font-size: 1.02rem;
          font-weight: 800;
          display: flex;
          align-items: center;
          gap: 0.45rem;
          margin: 0;
        }
        .analytics-card-sub {
          font-size: 0.76rem;
          color: #64748b;
          margin-top: 0.2rem;
        }
        .analytics-controls {
          display: flex;
          align-items: center;
          gap: 0.5rem;
          flex-wrap: wrap;
        }
        .analytics-select {
          padding: 0.4rem 0.65rem;
          border-radius: 8px;
          border: 1px solid #cbd5e1;
          background: rgba(255, 255, 255, 0.9);
          color: #0f172a;
          font-family: inherit;
          font-size: 0.78rem;
          font-weight: 600;
          cursor: pointer;
          outline: none;
        }
        .analytics-select:focus {
          border-color: var(--primary);
        }
        .analytics-tabs-row {
          display: flex;
          justify-content: space-between;
          align-items: center;
          flex-wrap: wrap;
          gap: 0.6rem;
          margin-bottom: 1rem;
        }
        .analytics-tabs {
          display: flex;
          flex-wrap: wrap;
          gap: 0.4rem;
        }
        .analytics-tab {
          border: 1px solid rgba(148, 163, 184, 0.35);
          background: rgba(255, 255, 255, 0.65);
          color: #334155;
          font-family: inherit;
          font-size: 0.75rem;
          font-weight: 600;
          padding: 0.35rem 0.75rem;
          border-radius: 999px;
          cursor: pointer;
          transition: all 0.2s ease;
        }
        .analytics-tab.small {
          padding: 0.25rem 0.6rem;
          font-size: 0.7rem;
        }
        .analytics-tab:hover {
          border-color: var(--primary);
          color: var(--primary);
        }
        .analytics-tab.active {
          background: var(--primary);
          border-color: var(--primary);
          color: #fff;
          box-shadow: 0 3px 10px rgba(12, 173, 121, 0.25);
        }

        .compare-summary-strip {
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: 0.75rem;
          margin-bottom: 1rem;
        }
        .compare-pill {
          background: rgba(255, 255, 255, 0.65);
          border: 1px solid rgba(226, 232, 240, 0.9);
          border-radius: 10px;
          padding: 0.6rem 0.75rem;
          display: flex;
          flex-direction: column;
          gap: 0.25rem;
        }
        .compare-pill-label {
          font-size: 0.7rem;
          font-weight: 700;
          color: #64748b;
        }
        .compare-pill-vals {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 0.4rem;
          flex-wrap: wrap;
          font-size: 0.76rem;
          color: #334155;
        }

        .chart-box {
          width: 100%;
          min-width: 0;
        }

        .analytics-two-col {
          display: grid;
          grid-template-columns: 1.45fr 1fr;
          gap: 1.5rem;
          margin-top: 1.5rem;
        }

        .rank-footer {
          display: flex;
          justify-content: space-between;
          flex-wrap: wrap;
          gap: 0.5rem;
          margin-top: 0.75rem;
          padding-top: 0.75rem;
          border-top: 1px solid rgba(148, 163, 184, 0.2);
        }
        .rank-chip {
          font-size: 0.74rem;
          padding: 0.25rem 0.6rem;
          border-radius: 6px;
        }
        .rank-chip.high {
          background: rgba(12, 173, 121, 0.1);
          color: #047857;
        }
        .rank-chip.low {
          background: rgba(148, 163, 184, 0.15);
          color: #475569;
        }

        .donut-center {
          position: absolute;
          top: 50%;
          left: 50%;
          transform: translate(-50%, -50%);
          text-align: center;
          pointer-events: none;
        }
        .pie-legend {
          display: flex;
          flex-direction: column;
          gap: 0.5rem;
          margin-top: 0.5rem;
        }
        .pie-legend-row {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 0.45rem 0.65rem;
          border-radius: 8px;
          background: rgba(255, 255, 255, 0.6);
          border: 1px solid rgba(226, 232, 240, 0.8);
        }

        .shopper-table-wrap {
          margin-top: 1rem;
          overflow-x: auto;
        }
        .shopper-table {
          width: 100%;
          min-width: 460px;
          border-collapse: collapse;
          font-size: 0.78rem;
        }
        .shopper-table th {
          padding: 0.5rem 0.6rem;
          color: #64748b;
          font-weight: 700;
          border-bottom: 1px solid rgba(148, 163, 184, 0.25);
        }
        .shopper-table td {
          padding: 0.55rem 0.6rem;
          color: #1e293b;
          border-bottom: 1px solid rgba(148, 163, 184, 0.12);
        }

        .turn-editor-box {
          background: rgba(255, 255, 255, 0.72);
          border: 1px solid rgba(203, 213, 225, 0.8);
          border-radius: 10px;
          padding: 0.85rem;
          margin-bottom: 1rem;
        }
        .turn-editor-grid {
          display: grid;
          grid-template-columns: repeat(5, 1fr);
          gap: 0.65rem;
        }
        .turn-editor-item {
          display: flex;
          flex-direction: column;
          gap: 0.3rem;
        }

        @media (max-width: 1024px) {
          .turn-editor-grid {
            grid-template-columns: repeat(3, 1fr);
          }
          .analytics-insights-grid {
            grid-template-columns: repeat(2, 1fr);
          }
          .compare-summary-strip {
            grid-template-columns: repeat(2, 1fr);
          }
          .analytics-two-col {
            grid-template-columns: 1fr;
          }
        }
        @media (max-width: 640px) {
          .turn-editor-grid {
            grid-template-columns: repeat(2, 1fr);
          }
          .analytics-insights-grid {
            grid-template-columns: 1fr;
            gap: 0.65rem;
          }
          .compare-summary-strip {
            grid-template-columns: 1fr;
          }
          .analytics-card {
            padding: 0.9rem !important;
          }
        }
      `}</style>
    </section>
  )
}
