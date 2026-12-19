import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowRight, ArrowUp, ArrowUpDown, Search, ShieldAlert } from 'lucide-react';
import { api } from '../services/api';
import type { AnomalyFlag } from '../types/ap';
import { formatCurrency, getRiskClasses } from '../utils/format';

interface RiskAnomalyCenterViewProps {
  onOpenInvoice: (invoiceId: string) => void;
}

type SortBy = 'severity' | 'risk_score' | 'total_amount' | 'invoice_no';

export function RiskAnomalyCenterView({ onOpenInvoice }: RiskAnomalyCenterViewProps) {
  const [items, setItems] = useState<
    (AnomalyFlag & { invoice_no: string; vendor_name: string; total_amount: number; risk_score: number; verdict: string })[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [severity, setSeverity] = useState('all');
  const [category, setCategory] = useState('all');
  const [status, setStatus] = useState('all');
  const [sortBy, setSortBy] = useState<SortBy>('severity');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getAnomalies({ search, severity, category, status });
      setItems(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load anomalies');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [search, severity, category, status]);

  const sortedItems = useMemo(() => {
    const rank: Record<string, number> = { HIGH: 3, MEDIUM: 2, LOW: 1 };
    const copy = [...items];
    copy.sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'severity') {
        cmp = (rank[a.severity] || 0) - (rank[b.severity] || 0);
      } else if (sortBy === 'risk_score' || sortBy === 'total_amount') {
        cmp = Number(a[sortBy] || 0) - Number(b[sortBy] || 0);
      } else {
        cmp = String(a.invoice_no || '').localeCompare(String(b.invoice_no || ''));
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return copy;
  }, [items, sortBy, sortDir]);

  const toggleSort = (field: SortBy) => {
    if (sortBy === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(field);
      setSortDir('desc');
    }
  };

  const renderIcon = (field: SortBy) => {
    if (sortBy !== field) return <ArrowUpDown className="h-3 w-3 opacity-40" />;
    return sortDir === 'asc' ? <ArrowUp className="h-3 w-3 text-teal-400" /> : <ArrowDown className="h-3 w-3 text-teal-400" />;
  };

  return (
    <div className="space-y-4">
      {error && (
        <div className="rounded-xl border border-red-200 bg-white p-4 text-xs text-red-700 dark:border-red-900/70 dark:bg-[#0F172A] dark:text-red-400">
          {error}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-[#0F172A]">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search invoice, vendor, or rule..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs focus:border-teal-500 focus:outline-none dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
            />
          </div>

          <select
            value={severity}
            onChange={(e) => setSeverity(e.target.value)}
            aria-label="Filter by severity"
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
          >
            <option value="all">All Severities</option>
            <option value="HIGH">HIGH</option>
            <option value="MEDIUM">MEDIUM</option>
            <option value="LOW">LOW</option>
          </select>

          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            aria-label="Filter by anomaly category"
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
          >
            <option value="all">All Categories</option>
            <option value="duplicate">Duplicate Invoices</option>
            <option value="bank">Bank-Detail Mismatch</option>
            <option value="price">Unit Price Anomaly</option>
            <option value="terms">Payment-Term Change</option>
            <option value="tax">Tax & Calculation</option>
            <option value="three_way_match">Quantity / PO Mismatch</option>
            <option value="vendor">Vendor Verification</option>
          </select>

          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            aria-label="Filter by anomaly status"
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
          >
            <option value="all">All Statuses</option>
            <option value="open">Open</option>
            <option value="approved_exception">Approved Exception</option>
            <option value="rejected_hold">Rejected / Hold</option>
            <option value="resolved">Resolved</option>
          </select>
        </div>

        <div className="flex items-center gap-2 font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          <button
            type="button"
            onClick={() => toggleSort('severity')}
            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 hover:text-white dark:border-slate-700"
          >
            Severity {renderIcon('severity')}
          </button>
          <button
            type="button"
            onClick={() => toggleSort('risk_score')}
            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 hover:text-white dark:border-slate-700"
          >
            Risk {renderIcon('risk_score')}
          </button>
          <button
            type="button"
            onClick={() => toggleSort('total_amount')}
            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 hover:text-white dark:border-slate-700"
          >
            Amount {renderIcon('total_amount')}
          </button>
          <span className="ml-1">{sortedItems.length} exceptions</span>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden dark:border-slate-800/80 dark:bg-[#0F172A]">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">Loading detected anomalies...</div>
        ) : sortedItems.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <ShieldAlert className="mx-auto h-6 w-6 text-slate-400" />
            <div className="text-sm font-medium text-slate-700 dark:text-slate-300">No anomalies match your filters</div>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {sortedItems.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-4 p-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
              >
                <div className="space-y-1 flex-1 min-w-[260px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${getRiskClasses(item.severity)}`}>
                      {item.severity}
                    </span>
                    <span className="text-xs font-bold text-slate-900 dark:text-white">{item.category}</span>
                    <span className="text-xs text-slate-400">·</span>
                    <span className="font-mono text-xs font-semibold text-teal-600 dark:text-teal-400">
                      {item.invoice_no}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400">{item.vendor_name}</span>
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300">{item.explanation}</p>
                  <div className="flex flex-wrap gap-4 text-[11px] text-slate-500 font-mono">
                    <span>Observed: {item.observed_value}</span>
                    <span>Expected: {item.expected_value}</span>
                    <span>Status: {item.status.replace(/_/g, ' ')}</span>
                  </div>
                </div>

                <div className="flex items-center gap-4 shrink-0">
                  <div className="text-right">
                    <div className="font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-white">
                      {formatCurrency(item.total_amount)}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500">Risk {item.risk_score}/100</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenInvoice(item.invoice_id)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-teal-600 dark:hover:bg-teal-500 whitespace-nowrap"
                  >
                    Investigate <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
