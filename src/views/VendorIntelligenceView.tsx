import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  ShieldCheck,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../services/api';
import type { AnomalyFlag, InvoiceRecord, Vendor, VendorMemory } from '../types/ap';
import { formatCompactINR, formatCurrency, formatDate, getRiskClasses, getStatusLabel } from '../utils/format';

interface VendorIntelligenceViewProps {
  onOpenInvoice: (invoiceId: string) => void;
}

export function VendorIntelligenceView({ onOpenInvoice }: VendorIntelligenceViewProps) {
  const [vendors, setVendors] = useState<(Vendor & { open_alerts: number })[]>([]);
  const [selectedVendorId, setSelectedVendorId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{
    vendor: Vendor;
    invoices: InvoiceRecord[];
    anomalies: (AnomalyFlag & { invoice_no?: string })[];
    memories: VendorMemory[];
    price_history: Array<{ invoice_no: string; invoice_date: string; unit_price: number; total_amount: number }>;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    api
      .getVendors()
      .then((res) => {
        setVendors(res.items);
        if (res.items.length > 0 && !selectedVendorId) {
          setSelectedVendorId(res.items[0].id);
        }
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load vendors');
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!selectedVendorId) return;
    setDetailLoading(true);
    api
      .getVendorDetail(selectedVendorId)
      .then(setDetail)
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load vendor details');
      })
      .finally(() => setDetailLoading(false));
  }, [selectedVendorId]);

  if (loading) {
    return <div className="h-64 rounded-xl border border-slate-200 bg-white animate-pulse dark:border-slate-800/80 dark:bg-[#0F172A]" />;
  }

  if (error) {
    return (
      <div className="rounded-xl border border-red-200 bg-white p-6 text-xs text-red-700 dark:border-red-900/70 dark:bg-[#0F172A] dark:text-red-400">
        <div className="font-semibold mb-1">Unable to load Vendor Intelligence</div>
        <p>{error}</p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Vendor Selector List */}
      <div className="lg:col-span-4 rounded-xl border border-slate-200 bg-white overflow-hidden dark:border-slate-800/80 dark:bg-[#0F172A]">
        <div className="border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Monitored Suppliers ({vendors.length})
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">Select a vendor to inspect historical baselines</p>
        </div>
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {vendors.map((v) => {
            const active = selectedVendorId === v.id;
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => setSelectedVendorId(v.id)}
                className={`w-full px-4 py-3.5 text-left transition-colors ${
                  active ? 'bg-teal-50/80 dark:bg-teal-950/30' : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">{v.name}</span>
                  {v.open_alerts > 0 ? (
                    <span className="font-mono text-[11px] font-semibold text-red-600 dark:text-red-400">
                      {v.open_alerts} alert{v.open_alerts > 1 ? 's' : ''}
                    </span>
                  ) : (
                    <span className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">Verified</span>
                  )}
                </div>
                <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  <span>{v.approved_bank_ref}</span>
                  <span>{formatCompactINR(v.total_spend)}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Vendor Profile Detail */}
      <div className="lg:col-span-8 space-y-5">
        {detailLoading || !detail ? (
          <div className="h-96 rounded-xl border border-slate-200 bg-white animate-pulse dark:border-slate-800/80 dark:bg-[#0F172A]" />
        ) : (
          <>
            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/80 dark:bg-[#0F172A]">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-900 text-white dark:bg-teal-700">
                    <Building2 className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                        {detail.vendor.name}
                      </h3>
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                        <ShieldCheck className="h-3.5 w-3.5" /> Verified
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono">
                      GSTIN: {detail.vendor.gstin} · {detail.vendor.category}
                    </div>
                  </div>
                </div>

                <div className="text-right">
                  <div className="text-xs text-slate-500">Approved Bank Reference</div>
                  <div className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                    {detail.vendor.approved_bank_ref}
                  </div>
                </div>
              </div>

              <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
                <div>
                  <div className="text-[11px] text-slate-500">Avg Invoice</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
                    {formatCurrency(detail.vendor.avg_invoice_amount)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Median Unit Price</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
                    {formatCurrency(detail.vendor.median_unit_price)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Typical Quantity</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-white">
                    {detail.vendor.typical_qty_min}–{detail.vendor.typical_qty_max} units
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Payment Terms</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 dark:text-white">
                    {detail.vendor.standard_payment_terms}
                  </div>
                </div>
              </div>
            </div>

            {/* Historical Price & Spend Chart */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/80 dark:bg-[#0F172A]">
              <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white mb-3">
                Historical Unit Price Timeline
              </h4>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={detail.price_history}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" opacity={0.5} />
                    <XAxis dataKey="invoice_no" tick={{ fontSize: 10, fill: '#94A3B8' }} stroke="#334155" />
                    <YAxis tick={{ fontSize: 11, fill: '#94A3B8' }} stroke="#334155" />
                    <Tooltip
                      formatter={(v: unknown) => formatCurrency(Number(v))}
                      contentStyle={{
                        backgroundColor: '#0F172A',
                        border: '1px solid #1E293B',
                        borderRadius: 8,
                        color: '#F8FAFC',
                        fontSize: 12,
                      }}
                    />
                    <Line type="monotone" dataKey="unit_price" name="Unit Price" stroke="#2DD4BF" strokeWidth={2.5} dot={{ r: 3 }} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Vendor Memory Timeline & Anomalies */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-[#0F172A]">
                <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white mb-3">
                  Vendor Memory Timeline ({detail.memories.length})
                </h4>
                <div className="space-y-2.5 max-h-72 overflow-y-auto">
                  {detail.memories.map((m) => (
                    <div
                      key={m.id}
                      className="rounded-lg border border-slate-200 p-2.5 text-xs dark:border-slate-800"
                    >
                      <div className="flex items-center justify-between font-semibold text-slate-900 dark:text-white">
                        <span>{m.source_tag} · {m.kind}</span>
                        <span className="font-mono text-[10px] text-slate-500">{m.memory_type}</span>
                      </div>
                      <p className="mt-1 text-slate-600 dark:text-slate-300">{m.summary}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-[#0F172A]">
                <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white mb-3">
                  Vendor Invoices ({detail.invoices.length})
                </h4>
                <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto dark:divide-slate-800">
                  {detail.invoices.map((inv) => (
                    <button
                      key={inv.id}
                      type="button"
                      onClick={() => onOpenInvoice(inv.id)}
                      className="flex w-full items-center justify-between py-2 text-left text-xs hover:bg-slate-50 px-1.5 rounded dark:hover:bg-slate-800/40"
                    >
                      <div>
                        <div className="font-mono font-semibold text-slate-900 dark:text-white">{inv.invoice_no}</div>
                        <div className="text-[11px] text-slate-500">
                          {formatDate(inv.invoice_date)} · {getStatusLabel(inv.status)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-mono tabular-nums font-medium text-slate-900 dark:text-white">
                          {formatCurrency(inv.total_amount)}
                        </div>
                        <span className={`inline-block rounded border px-1.5 py-0.5 font-mono text-[10px] ${getRiskClasses(inv.risk_level)}`}>
                          {inv.risk_score}/100
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
