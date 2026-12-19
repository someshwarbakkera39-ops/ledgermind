import React, { useEffect, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { api } from '../services/api';
import type { DashboardSummary, RiskLevel } from '../types/ap';
import { formatCompactINR, formatCurrency, getRiskClasses, getStatusLabel } from '../utils/format';

interface OverviewViewProps {
  onOpenInvoice: (invoiceId: string) => void;
  onNavigateFilteredInvoices: (filter: { riskLevel?: string; status?: string; vendorId?: string }) => void;
}

const RISK_COLORS: Record<RiskLevel, string> = {
  LOW: '#10B981',
  MEDIUM: '#F59E0B',
  HIGH: '#EF4444',
};

function AnimatedMetric({
  value,
  formatter,
}: {
  value: number;
  formatter: (v: number) => string;
}) {
  const [displayVal, setDisplayVal] = useState(value);
  const prevRef = useRef(0);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      setDisplayVal(value);
      prevRef.current = value;
      return;
    }

    const startVal = prevRef.current;
    const diff = value - startVal;
    const duration = 520;
    const startTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const progress = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplayVal(startVal + diff * eased);
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        prevRef.current = value;
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value]);

  return <>{formatter(displayVal)}</>;
}

const CHART_TOOLTIP_STYLE = {
  backgroundColor: '#0F172A',
  border: '1px solid #1E293B',
  borderRadius: '8px',
  color: '#F8FAFC',
  fontSize: '12px',
};

export function OverviewView({ onOpenInvoice, onNavigateFilteredInvoices }: OverviewViewProps) {
  const [dateRange, setDateRange] = useState<'all' | 'q4' | '90d' | '30d'>('all');
  const [trendMode, setTrendMode] = useState<'spend' | 'volume'>('spend');
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = async (range: string) => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getDashboardSummary(range);
      setSummary(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard metrics');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData(dateRange);
  }, [dateRange]);

  if (loading && !summary) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="h-24 rounded-xl border border-slate-200 bg-white dark:border-slate-800/80 dark:bg-[#0F172A]"
            />
          ))}
        </div>
        <div className="h-72 rounded-xl border border-slate-200 bg-white dark:border-slate-800/80 dark:bg-[#0F172A]" />
      </div>
    );
  }

  if (error || !summary) {
    const isMongoMissing = Boolean(error && error.includes('MONGODB_URI'));
    return (
      <div className="rounded-xl border border-amber-200 bg-white p-6 dark:border-amber-900/70 dark:bg-[#0F172A]">
        <div className="text-sm font-semibold text-amber-700 dark:text-amber-300">
          {isMongoMissing ? 'MongoDB Atlas Connection Not Configured' : 'Unable to load Executive Dashboard'}
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">{error}</p>
        {isMongoMissing && (
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            In Vercel Project Settings (or local <code className="font-mono">.env</code>), set{' '}
            <code className="font-mono">MONGODB_URI</code> and <code className="font-mono">MONGODB_DB</code>. Once
            configured, your LedgerMind workspace seeds automatically on login. You can also use the{' '}
            <span className="font-semibold text-teal-600 dark:text-teal-400">AI Finance Assistant</span> tab right away.
          </p>
        )}
        <button
          type="button"
          onClick={() => loadData(dateRange)}
          className="mt-3 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-teal-600 cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Retry
        </button>
      </div>
    );
  }

  const m = summary.metrics;

  const kpis = [
    {
      label: 'Total Invoices',
      raw: m.total_invoices,
      fmt: (v: number) => String(Math.round(v)),
      sub: `${m.vendors_monitored} vendors monitored`,
      onClick: () => onNavigateFilteredInvoices({}),
    },
    {
      label: 'Total Invoice Value',
      raw: m.total_invoice_value,
      fmt: (v: number) => formatCompactINR(v),
      sub: formatCurrency(m.total_invoice_value),
      onClick: () => onNavigateFilteredInvoices({}),
    },
    {
      label: 'Pending Review',
      raw: m.pending_invoices,
      fmt: (v: number) => String(Math.round(v)),
      sub: `${m.approved_invoices} approved / settled`,
      onClick: () => onNavigateFilteredInvoices({ status: 'pending' }),
    },
    {
      label: 'On-Hold / Rejected',
      raw: m.on_hold_invoices,
      fmt: (v: number) => String(Math.round(v)),
      sub: `${m.potential_duplicates} duplicate candidates`,
      onClick: () => onNavigateFilteredInvoices({ status: 'on_hold' }),
    },
    {
      label: 'High-Risk Invoices',
      raw: m.high_risk_invoices,
      fmt: (v: number) => String(Math.round(v)),
      sub: 'Requires human sign-off',
      danger: m.high_risk_invoices > 0,
      onClick: () => onNavigateFilteredInvoices({ riskLevel: 'HIGH' }),
    },
    {
      label: 'Financial Exposure',
      raw: m.potential_financial_exposure,
      fmt: (v: number) => formatCompactINR(v),
      sub: 'Flagged or on-hold spend',
      warn: m.potential_financial_exposure > 0,
      onClick: () => onNavigateFilteredInvoices({ riskLevel: 'HIGH' }),
    },
  ];

  const totalStatusCount = Math.max(
    1,
    summary.status_distribution.reduce((s, x) => s + x.count, 0)
  );

  return (
    <div className="space-y-6">
      {/* Command Center Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Accounts Payable Intelligence Command Center
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Persistent Hindsight telemetry · Click any KPI, chart segment, or alert to investigate
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-1 dark:border-slate-800/80 dark:bg-[#0F172A]">
          {(
            [
              { id: 'all', label: 'All Time' },
              { id: 'q4', label: 'Q4 2026' },
              { id: '90d', label: '90 Days' },
              { id: '30d', label: '30 Days' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setDateRange(opt.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                dateRange === opt.id
                  ? 'bg-slate-900 text-white dark:bg-teal-500/20 dark:text-teal-300'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* KPI Grid with Animated Count-Up */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
        {kpis.map((kpi) => (
          <button
            key={kpi.label}
            type="button"
            onClick={kpi.onClick}
            className="group text-left rounded-xl border border-slate-200 bg-white p-4 hover:border-teal-500/70 transition-colors dark:border-slate-800/80 dark:bg-[#0F172A] dark:hover:border-teal-400/60"
          >
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400 group-hover:text-slate-700 dark:group-hover:text-slate-300">
              {kpi.label}
            </div>
            <div
              className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${
                kpi.danger
                  ? 'text-red-600 dark:text-red-400'
                  : kpi.warn
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-900 dark:text-white'
              }`}
            >
              <AnimatedMetric value={kpi.raw} formatter={kpi.fmt} />
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 truncate font-mono tabular-nums">
              {kpi.sub}
            </div>
          </button>
        ))}
      </div>

      {/* Charts Row 1: Invoice Trend / Monthly Expenditure + Risk Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/80 dark:bg-[#0F172A]">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                {trendMode === 'spend' ? 'Spending Analytics & Flagged Exposure' : 'Invoice Processing Volume Trend'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {trendMode === 'spend'
                  ? 'Monthly AP expenditure vs high-risk value held for review'
                  : 'Monthly processed invoice volume across all monitored suppliers'}
              </p>
            </div>
            <div className="flex items-center gap-1 rounded-lg border border-slate-200 p-0.5 dark:border-slate-800 dark:bg-[#0B1222]">
              <button
                type="button"
                onClick={() => setTrendMode('spend')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                  trendMode === 'spend'
                    ? 'bg-slate-900 text-white dark:bg-teal-500/20 dark:text-teal-300'
                    : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
                }`}
              >
                Spend Analytics
              </button>
              <button
                type="button"
                onClick={() => setTrendMode('volume')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                  trendMode === 'volume'
                    ? 'bg-slate-900 text-white dark:bg-teal-500/20 dark:text-teal-300'
                    : 'text-slate-500 hover:text-slate-900 dark:text-slate-400'
                }`}
              >
                Invoice Trend
              </button>
            </div>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              {trendMode === 'spend' ? (
                <AreaChart data={summary.monthly_expenditure}>
                  <defs>
                    <linearGradient id="spendFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#14B8A6" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#14B8A6" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" opacity={0.5} />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#94A3B8' }} stroke="#334155" />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#94A3B8' }}
                    stroke="#334155"
                    tickFormatter={(v) => `₹${Math.round(Number(v) / 100000)}L`}
                  />
                  <Tooltip
                    formatter={(value: unknown) => formatCurrency(Number(value))}
                    contentStyle={CHART_TOOLTIP_STYLE}
                  />
                  <Area
                    type="monotone"
                    dataKey="spend"
                    name="Total Spend"
                    stroke="#2DD4BF"
                    strokeWidth={2.5}
                    fill="url(#spendFill)"
                  />
                  <Area
                    type="monotone"
                    dataKey="flagged_value"
                    name="Flagged Exposure"
                    stroke="#EF4444"
                    strokeWidth={2}
                    fill="transparent"
                  />
                </AreaChart>
              ) : (
                <BarChart data={summary.monthly_expenditure}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" opacity={0.5} />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#94A3B8' }} stroke="#334155" />
                  <YAxis tick={{ fontSize: 11, fill: '#94A3B8' }} stroke="#334155" />
                  <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                  <Bar dataKey="invoice_count" name="Invoices Processed" fill="#38BDF8" radius={[5, 5, 0, 0]} />
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/80 dark:bg-[#0F172A]">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Risk Distribution
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
            Click a risk tier to filter matching invoices
          </p>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={summary.risk_distribution}
                  dataKey="count"
                  nameKey="level"
                  cx="50%"
                  cy="50%"
                  innerRadius={48}
                  outerRadius={76}
                  paddingAngle={3}
                  onClick={(entry) => {
                    const lvl =
                      (entry as unknown as { level?: string; payload?: { level?: string } })?.level ||
                      (entry as unknown as { payload?: { level?: string } })?.payload?.level;
                    if (lvl) onNavigateFilteredInvoices({ riskLevel: lvl });
                  }}
                  className="cursor-pointer"
                >
                  {summary.risk_distribution.map((entry) => (
                    <Cell key={entry.level} fill={RISK_COLORS[entry.level]} />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(val: unknown, name: unknown) => [`${val} invoices`, `${name} Risk`]}
                  contentStyle={CHART_TOOLTIP_STYLE}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 grid grid-cols-3 gap-2 text-center">
            {summary.risk_distribution.map((r) => (
              <button
                key={r.level}
                type="button"
                onClick={() => onNavigateFilteredInvoices({ riskLevel: r.level })}
                className="rounded-lg border border-slate-200 px-2 py-1.5 hover:border-teal-500 transition-colors dark:border-slate-800 dark:bg-[#0B1222]"
              >
                <div className="text-[11px] font-semibold" style={{ color: RISK_COLORS[r.level] }}>
                  {r.level}
                </div>
                <div className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
                  {r.count}
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Charts Row 2: Vendor Spend, Workflow Status & High-Priority Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/80 dark:bg-[#0F172A]">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Vendor Spending Comparison
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            Click a vendor bar to inspect their invoices
          </p>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={summary.vendor_comparison} layout="vertical" margin={{ left: 10 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" opacity={0.5} />
                <XAxis
                  type="number"
                  tick={{ fontSize: 11, fill: '#94A3B8' }}
                  stroke="#334155"
                  tickFormatter={(v) => `₹${Math.round(Number(v) / 100000)}L`}
                />
                <YAxis
                  type="category"
                  dataKey="vendor_name"
                  width={150}
                  tick={{ fontSize: 11, fill: '#CBD5E1' }}
                  stroke="#334155"
                />
                <Tooltip
                  formatter={(value: unknown) => formatCurrency(Number(value))}
                  contentStyle={CHART_TOOLTIP_STYLE}
                />
                <Bar
                  dataKey="total_spend"
                  name="Total Spend"
                  fill="#0D9488"
                  radius={[0, 6, 6, 0]}
                  className="cursor-pointer"
                  onClick={(entry) => {
                    const vid =
                      (entry as unknown as { vendor_id?: string; payload?: { vendor_id?: string } })?.vendor_id ||
                      (entry as unknown as { payload?: { vendor_id?: string } })?.payload?.vendor_id;
                    if (vid) onNavigateFilteredInvoices({ vendorId: vid });
                  }}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-3 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/80 dark:bg-[#0F172A]">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Workflow Pipeline
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
            Invoice status breakdown
          </p>
          <div className="space-y-3">
            {summary.status_distribution.map((s) => {
              const pct = Math.round((s.count / totalStatusCount) * 100);
              return (
                <button
                  key={s.status}
                  type="button"
                  onClick={() => onNavigateFilteredInvoices({ status: s.status })}
                  className="w-full text-left group"
                >
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-slate-700 dark:text-slate-300 group-hover:text-teal-400">
                      {getStatusLabel(s.status)}
                    </span>
                    <span className="font-mono tabular-nums text-slate-900 dark:text-white font-semibold">
                      {s.count}
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        s.status === 'on_hold' || s.status === 'rejected'
                          ? 'bg-red-500'
                          : s.status === 'pending'
                          ? 'bg-amber-400'
                          : 'bg-teal-500'
                      }`}
                      style={{ width: `${Math.max(4, pct)}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/80 dark:bg-[#0F172A]">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                High-Priority Alerts & Recent Activity
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Click any alert to open Three-Panel Investigation
              </p>
            </div>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {summary.recent_anomalies.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">No anomalies detected.</div>
            ) : (
              summary.recent_anomalies.slice(0, 5).map((anom) => (
                <button
                  key={anom.id}
                  type="button"
                  onClick={() => onOpenInvoice(anom.invoice_id)}
                  className="flex w-full items-center justify-between gap-3 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 rounded-lg px-2 transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                      <span className="truncate">{anom.category}</span>
                      <span
                        className={`inline-block rounded border px-1.5 py-0.5 font-mono text-[10px] ${getRiskClasses(
                          anom.severity
                        )}`}
                      >
                        {anom.severity}
                      </span>
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                      {anom.invoice_no} · {anom.vendor_name} · {anom.comparison_result}
                    </div>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-slate-400" />
                </button>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
