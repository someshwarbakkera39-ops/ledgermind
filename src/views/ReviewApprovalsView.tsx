import React, { useEffect, useState } from 'react';
import { CheckCircle2, ClipboardCheck, HelpCircle, PauseCircle, XCircle } from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import type { InvoiceRecord, ReviewCase } from '../types/ap';
import { formatCurrency, formatDateTime, getRiskClasses, getStatusLabel } from '../utils/format';

interface ReviewApprovalsViewProps {
  onOpenInvoice: (invoiceId: string) => void;
  onToast: (type: 'success' | 'error' | 'info', title: string, detail?: string) => void;
  onDataChanged: () => void;
}

export function ReviewApprovalsView({ onOpenInvoice, onToast, onDataChanged }: ReviewApprovalsViewProps) {
  const { user } = useAuth();
  const [queue, setQueue] = useState<(InvoiceRecord & { open_flags: number })[]>([]);
  const [decisions, setDecisions] = useState<(ReviewCase & { invoice_no: string; vendor_name: string })[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedForModal, setSelectedForModal] = useState<InvoiceRecord | null>(null);
  const [actionType, setActionType] = useState<'approve' | 'reject' | 'hold' | 'clarification' | 'resolve'>('approve');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getReviewQueue();
      setQueue(res.queue);
      setDecisions(res.recent_decisions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load review queue');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleSubmitDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedForModal) return;
    setSubmitting(true);
    const reviewerLabel = user?.displayName
      ? `${user.displayName} (${user.email || ''})`
      : user?.email || 'Verified Finance Manager';
    const finalReason = reason.trim() || `Reviewer selected ${actionType}`;
    try {
      await api.submitReview(selectedForModal.id, {
        action: actionType,
        reason: finalReason,
        reviewer: reviewerLabel,
        resolve_anomalies: actionType === 'approve' || actionType === 'resolve',
      });
      onToast(
        'success',
        `Review Recorded (${actionType.toUpperCase()})`,
        `${selectedForModal.invoice_no} workflow updated and persisted to audit log.`
      );
      setSelectedForModal(null);
      setReason('');
      await load();
      onDataChanged();
    } catch (err) {
      onToast('error', 'Review submission failed', err instanceof Error ? err.message : undefined);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-xl border border-red-200 bg-white p-4 text-xs text-red-700 dark:border-red-900/70 dark:bg-[#0F172A] dark:text-red-400">
          {error}
        </div>
      )}
      {/* Review Queue */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden dark:border-slate-800/80 dark:bg-[#0F172A]">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Human Review & Approval Queue ({queue.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Internal AP workflow actions only — approvals persist to audit history and verified vendor memory
            </p>
          </div>
        </div>

        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">Loading review queue...</div>
        ) : queue.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <ClipboardCheck className="mx-auto h-6 w-6 text-emerald-600" />
            <div className="text-sm font-medium text-slate-700 dark:text-slate-300">Review queue is clear</div>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {queue.map((inv) => (
              <div
                key={inv.id}
                className="flex flex-wrap items-center justify-between gap-4 p-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
              >
                <div className="space-y-1 min-w-[240px] flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenInvoice(inv.id)}
                      className="font-mono text-xs font-bold text-teal-700 hover:underline dark:text-teal-400"
                    >
                      {inv.invoice_no}
                    </button>
                    <span className="text-xs font-semibold text-slate-900 dark:text-white">{inv.vendor_name}</span>
                    <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${getRiskClasses(inv.risk_level)}`}>
                      Risk {inv.risk_score}/100 · {inv.risk_level}
                    </span>
                    <span className="text-xs text-slate-500">· {getStatusLabel(inv.status)}</span>
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-400">
                    {inv.ai_explanation || `${inv.open_flags} open flag(s)`}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <span className="font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-white mr-2">
                    {formatCurrency(inv.total_amount, inv.currency)}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedForModal(inv);
                      setActionType('approve');
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-400"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedForModal(inv);
                      setActionType('hold');
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-300 px-2.5 py-1 text-xs font-medium text-amber-700 hover:bg-amber-50 dark:border-amber-800 dark:text-amber-400"
                  >
                    <PauseCircle className="h-3.5 w-3.5" /> Hold
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedForModal(inv);
                      setActionType('clarification');
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
                  >
                    <HelpCircle className="h-3.5 w-3.5" /> Clarify
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedForModal(inv);
                      setActionType('reject');
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-300 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-400"
                  >
                    <XCircle className="h-3.5 w-3.5" /> Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Recent Persisted Review Decisions */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden dark:border-slate-800/80 dark:bg-[#0F172A]">
        <div className="border-b border-slate-200 px-5 py-3 dark:border-slate-800">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Persisted Review Cases ({decisions.length})
          </h3>
        </div>
        {decisions.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No manual review decisions recorded yet in this session.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {decisions.map((d) => (
              <div key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs">
                <div>
                  <span className="font-mono font-semibold text-slate-900 dark:text-white">{d.invoice_no}</span>
                  <span className="mx-1.5 text-slate-400">·</span>
                  <span className="text-slate-700 dark:text-slate-300">{d.vendor_name}</span>
                  <span className="mx-1.5 text-slate-400">·</span>
                  <span className="font-mono text-teal-700 dark:text-teal-400">
                    {d.previous_status} → {d.new_status}
                  </span>
                  <div className="mt-0.5 text-slate-500 dark:text-slate-400">{d.reason}</div>
                </div>
                <div className="text-right font-mono text-[11px] text-slate-500">
                  <div>{d.reviewer}</div>
                  <div>{formatDateTime(d.created_at)}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Review Decision Dialog */}
      {selectedForModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <form
            onSubmit={handleSubmitDecision}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl space-y-4 dark:border-slate-700 dark:bg-slate-900"
          >
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Confirm Review Action: {actionType.toUpperCase()}
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {selectedForModal.invoice_no} · {selectedForModal.vendor_name} ·{' '}
                {formatCurrency(selectedForModal.total_amount, selectedForModal.currency)}
              </p>
            </div>

            <label className="block text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300">Investigation Notes / Reason</span>
              <textarea
                rows={3}
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Document supporting verification evidence or hold reason..."
                className="mt-1.5 w-full rounded-lg border border-slate-200 p-2.5 text-xs focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </label>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSelectedForModal(null)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 dark:border-slate-700 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-teal-600"
              >
                {submitting ? 'Persisting...' : 'Submit Decision'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
