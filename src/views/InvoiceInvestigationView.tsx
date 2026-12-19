import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Brain,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileText,
  HelpCircle,
  History,
  MessageSquareText,
  PauseCircle,
  RotateCcw,
  Save,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api, type ChatHistoryTurn } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { MarkdownMessage } from '../components/MarkdownMessage';
import type { AnomalyFlag, InvoiceRecord, Vendor, VendorMemory } from '../types/ap';
import { formatCurrency, formatDate, getRiskClasses, getStatusLabel } from '../utils/format';

interface InvoiceInvestigationViewProps {
  selectedInvoiceId: string;
  onSelectInvoiceId: (id: string) => void;
  onBackToLedger: () => void;
  memoryEnabled: boolean;
  onToggleMemory: () => void;
  onToast: (type: 'success' | 'error' | 'info', title: string, detail?: string) => void;
  onDataChanged: () => void;
}

const QUICK_SCENARIOS = [
  { id: 'SCEN-01-CLEAN', label: '1. Clean (INV-3001)' },
  { id: 'SCEN-02-SUSPICIOUS', label: '2. Suspicious (INV-2001)' },
  { id: 'SCEN-03-SAME-PRICE', label: '3. Same Price Again (INV-2002)' },
  { id: 'SCEN-04-DUPLICATE', label: '4. Duplicate (INV-1003)' },
];

const ALL_SCENARIOS = [
  { id: 'SCEN-01-CLEAN', label: '01 · Clean Baseline Invoice (INV-3001 · ABC Tech)' },
  { id: 'SCEN-02-SUSPICIOUS', label: '02 · Suspicious Price + Bank + Terms (INV-2001 · ABC Tech)' },
  { id: 'SCEN-03-SAME-PRICE', label: '03 · Same Price Again — Memory Test (INV-2002 · ABC Tech)' },
  { id: 'SCEN-04-DUPLICATE', label: '04 · Exact Duplicate Paid Invoice (INV-1003 · ABC Tech)' },
  { id: 'SCEN-05-FORGEWORKS', label: '05 · Multi-Signal Anomaly (FW-INV1025 · ForgeWorks)' },
  { id: 'SCEN-06-NEAR-DUP', label: '06 · Near-Duplicate Invoice (NF-205B · Nova)' },
  { id: 'SCEN-07-TAX-ERR', label: '07 · GST Tax Calculation Error (CS-319 · CloudSoft)' },
  { id: 'SCEN-08-QTY-MISMATCH', label: '08 · 3-Way Match PO/GRN Mismatch (APX-502 · Apex)' },
  { id: 'SCEN-09-NEW-VENDOR', label: '09 · Unregistered New Vendor (ZQS-001 · Zenith)' },
  { id: 'SCEN-10-VERIFIED-CHANGE', label: '10 · Legitimate Price Change Post-Audit (CS-340 · CloudSoft)' },
];

export function InvoiceInvestigationView({
  selectedInvoiceId,
  onSelectInvoiceId,
  onBackToLedger,
  memoryEnabled,
  onToggleMemory,
  onToast,
  onDataChanged,
}: InvoiceInvestigationViewProps) {
  const { user } = useAuth();
  const [invoice, setInvoice] = useState<InvoiceRecord | null>(null);
  const [vendorBaseline, setVendorBaseline] = useState<Vendor | null>(null);
  const [priceHistory, setPriceHistory] = useState<Array<{ invoice_no: string; invoice_date: string; unit_price: number }>>([]);
  const [vendorMedianPrice, setVendorMedianPrice] = useState<number>(0);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(100);
  const [previewTab, setPreviewTab] = useState<'formatted' | 'raw'>('formatted');
  const [protectedDocBlobUrl, setProtectedDocBlobUrl] = useState<string | null>(null);
  const [savingFields, setSavingFields] = useState(false);
  const [decidingFlagId, setDecidingFlagId] = useState<string | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);
  const [resetting, setResetting] = useState(false);

  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatHistory, setChatHistory] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([]);

  const [editForm, setEditForm] = useState({
    vendor_name: '',
    invoice_no: '',
    invoice_date: '',
    due_date: '',
    payment_terms: '',
    currency: 'INR',
    bank_reference: '',
    po_number: '',
    quantity: 1,
    unit_price: 0,
    tax_amount: 0,
    total_amount: 0,
  });

  const loadDetail = async (id: string, memOn: boolean) => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getInvoice(id, memOn);
      setInvoice(data);
      setPreviewTab('formatted');
      const primaryItem = data.line_items?.[0];
      setEditForm({
        vendor_name: data.vendor_name || '',
        invoice_no: data.invoice_no || '',
        invoice_date: data.invoice_date || '',
        due_date: data.due_date || '',
        payment_terms: data.payment_terms || '',
        currency: data.currency || 'INR',
        bank_reference: data.bank_reference || '',
        po_number: data.po_number || '',
        quantity: primaryItem?.quantity || 1,
        unit_price: primaryItem?.unit_price || 0,
        tax_amount: data.tax_amount || 0,
        total_amount: data.total_amount || 0,
      });

      if (data.vendor_id || data.vendor_name) {
        const hist = await api.getVendorHistory(data.vendor_id || data.vendor_name);
        setVendorBaseline(hist.vendor);
        setPriceHistory(hist.history || []);
        setVendorMedianPrice(hist.median_unit_price || hist.avg_unit_price || 0);
      } else {
        setVendorBaseline(null);
        setPriceHistory([]);
        setVendorMedianPrice(0);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load invoice');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDetail(selectedInvoiceId, memoryEnabled);
  }, [selectedInvoiceId, memoryEnabled]);

  useEffect(() => {
    let revoked = false;
    let createdUrl: string | null = null;
    setProtectedDocBlobUrl(null);
    if (previewTab === 'raw' && invoice?.document_url) {
      api
        .fetchProtectedBlobUrl(invoice.document_url)
        .then((url) => {
          if (revoked) {
            URL.revokeObjectURL(url);
            return;
          }
          createdUrl = url;
          setProtectedDocBlobUrl(url);
        })
        .catch(() => setProtectedDocBlobUrl(null));
    }
    return () => {
      revoked = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [previewTab, invoice?.document_url]);

  const handleSaveFields = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoice) return;
    setSavingFields(true);
    try {
      const lineItems = invoice.line_items?.length
        ? invoice.line_items.map((li, idx) =>
            idx === 0
              ? {
                  ...li,
                  quantity: Number(editForm.quantity),
                  unit_price: Number(editForm.unit_price),
                  amount: Math.round(Number(editForm.quantity) * Number(editForm.unit_price) * 100) / 100,
                }
              : li
          )
        : [
            {
              description: 'Invoice Line Item',
              gl_account: '6100-Operations',
              quantity: Number(editForm.quantity),
              unit_price: Number(editForm.unit_price),
              amount: Math.round(Number(editForm.quantity) * Number(editForm.unit_price) * 100) / 100,
              tax_rate: invoice.tax_rate || 18,
            },
          ];

      const updated = await api.updateInvoiceFields(invoice.id, {
        vendor_name: editForm.vendor_name,
        invoice_no: editForm.invoice_no,
        invoice_date: editForm.invoice_date,
        due_date: editForm.due_date,
        payment_terms: editForm.payment_terms,
        currency: editForm.currency,
        bank_reference: editForm.bank_reference,
        po_number: editForm.po_number || null,
        tax_amount: Number(editForm.tax_amount),
        total_amount: Number(editForm.total_amount),
        line_items: lineItems,
        memory_enabled: memoryEnabled,
      });
      setInvoice(updated);
      onToast('success', 'Fields updated & re-audited', `Risk score recalculated: ${updated.risk_score}/100`);
      onDataChanged();
    } catch (err) {
      onToast('error', 'Failed to update fields', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingFields(false);
    }
  };

  const handleDecideFlag = async (flag: AnomalyFlag, approved: boolean) => {
    if (!invoice) return;
    setDecidingFlagId(flag.id);
    const reviewerLabel = user?.displayName
      ? `${user.displayName} (${user.email || ''})`
      : user?.email || 'Verified Finance Manager';
    try {
      const note =
        reviewNote.trim() ||
        (approved
          ? `Verified legitimate ${flag.category.toLowerCase()} exception by ${reviewerLabel}`
          : `Rejected ${flag.category.toLowerCase()} (${flag.observed_value}) — placed on payment hold`);
      const res = await api.decideFlag({
        invoice_id: invoice.id,
        flag_id: flag.id,
        approved,
        note,
        reviewer: reviewerLabel,
        memory_enabled: memoryEnabled,
      });
      setInvoice(res.invoice);
      onToast(
        'success',
        'Saved to Hindsight Memory',
        approved
          ? `Approved ${flag.category} exception. Future invoices with this value will remember your decision.`
          : `Rejected ${flag.category}. Payment hold persisted in Hindsight Memory.`
      );
      onDataChanged();
    } catch (err) {
      onToast('error', 'Decision failed', err instanceof Error ? err.message : undefined);
    } finally {
      setDecidingFlagId(null);
    }
  };

  const handleOverallReview = async (action: 'approve' | 'hold' | 'clarification' | 'reject') => {
    if (!invoice) return;
    setSubmittingReview(true);
    const reviewerLabel = user?.displayName
      ? `${user.displayName} (${user.email || ''})`
      : user?.email || 'Verified Finance Manager';
    const reason = reviewNote.trim() || `Finance reviewer selected ${action.toUpperCase()} during investigation`;
    try {
      const res = await api.submitReview(invoice.id, {
        action,
        reason,
        reviewer: reviewerLabel,
        resolve_anomalies: action === 'approve',
      });
      setInvoice(res.invoice);
      setReviewNote('');
      onToast(
        'success',
        `Workflow Updated (${action.toUpperCase()})`,
        `${res.invoice.invoice_no} status persisted to MongoDB Atlas audit history.`
      );
      onDataChanged();
    } catch (err) {
      onToast('error', 'Review submission failed', err instanceof Error ? err.message : undefined);
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleInlineAsk = async (promptText?: string) => {
    const q = (promptText ?? chatInput).trim();
    if (!q || !invoice || chatLoading) return;
    const history: ChatHistoryTurn[] = chatHistory
      .filter((m) => m.text.trim().length > 0)
      .slice(-20)
      .map((m) => ({ role: m.role, content: m.text }));
    setChatError(null);
    setChatHistory((prev) => [...prev, { role: 'user', text: q }, { role: 'assistant', text: '' }]);
    if (!promptText) setChatInput('');
    setChatLoading(true);
    try {
      const fullText = await api.streamAssistantChat({
        message: q,
        history,
        invoice_id: invoice.id,
        memory_enabled: memoryEnabled,
        onDelta: (chunk) => {
          setChatHistory((prev) => {
            const copy = [...prev];
            const last = copy[copy.length - 1];
            if (last && last.role === 'assistant') {
              copy[copy.length - 1] = { ...last, text: last.text + chunk };
            }
            return copy;
          });
        },
      });
      setChatHistory((prev) => {
        const copy = [...prev];
        const last = copy[copy.length - 1];
        if (last && last.role === 'assistant') {
          copy[copy.length - 1] = { ...last, text: fullText };
        }
        return copy;
      });
    } catch (err) {
      setChatHistory((prev) => prev.slice(0, -1));
      setChatError(err instanceof Error ? err.message : 'Unable to stream Gemini response.');
    } finally {
      setChatLoading(false);
    }
  };

  const handleResetDemo = async () => {
    setResetting(true);
    try {
      await api.resetAndSeedDemo();
      await loadDetail(selectedInvoiceId, memoryEnabled);
      onToast('info', 'Demo Reset Complete', 'Restored unified baselines and cleared temporary exceptions.');
      onDataChanged();
    } catch (err) {
      onToast('error', 'Reset failed', err instanceof Error ? err.message : undefined);
    } finally {
      setResetting(false);
    }
  };

  const vendorHistMemories = (invoice?.recalled_memories || []).filter((m) => m.source_tag !== 'LEARNED FROM REVIEWER');
  const learnedMemories = (invoice?.recalled_memories || []).filter((m) => m.source_tag === 'LEARNED FROM REVIEWER');
  const primaryItem = invoice?.line_items?.[0];

  return (
    <div className="space-y-4">
      {/* Investigation Top Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800/80 dark:bg-[#0F172A]">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onBackToLedger}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Ledger
          </button>

          <div className="flex flex-wrap items-center gap-1.5">
            {QUICK_SCENARIOS.map((sc) => {
              const active = selectedInvoiceId === sc.id;
              return (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => onSelectInvoiceId(sc.id)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-teal-500 bg-teal-500/15 text-teal-700 dark:text-teal-300'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-teal-500/60 dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-slate-300'
                  }`}
                >
                  {sc.label}
                </button>
              );
            })}
            <select
              aria-label="Select investigation scenario"
              value={ALL_SCENARIOS.some((s) => s.id === selectedInvoiceId) ? selectedInvoiceId : ''}
              onChange={(e) => {
                if (e.target.value) onSelectInvoiceId(e.target.value);
              }}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-teal-500 focus:outline-none dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-slate-200"
            >
              <option value="" disabled>
                All 10 Scenarios...
              </option>
              {ALL_SCENARIOS.map((sc) => (
                <option key={sc.id} value={sc.id}>
                  {sc.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {invoice && (
            <span className="hidden xl:inline font-mono text-xs text-slate-500 dark:text-slate-400">
              Investigating <strong className="text-slate-900 dark:text-white">{invoice.invoice_no}</strong>
            </span>
          )}
          <button
            type="button"
            onClick={handleResetDemo}
            disabled={resetting}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <RotateCcw className={`h-3.5 w-3.5 ${resetting ? 'animate-spin' : ''}`} />
            Reset Demo
          </button>
        </div>
      </div>

      {loading && !invoice ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <div className="xl:col-span-4 h-[520px] rounded-xl border border-slate-200 bg-white dark:border-slate-800/80 dark:bg-[#0F172A]" />
          <div className="xl:col-span-4 h-[520px] rounded-xl border border-slate-200 bg-white dark:border-slate-800/80 dark:bg-[#0F172A]" />
          <div className="xl:col-span-4 h-[520px] rounded-xl border border-slate-200 bg-white dark:border-slate-800/80 dark:bg-[#0F172A]" />
        </div>
      ) : error || !invoice ? (
        <div className="rounded-xl border border-red-200 bg-white p-6 text-xs text-red-600 dark:border-red-900/70 dark:bg-[#0F172A]">
          {error || 'Invoice not found'}
        </div>
      ) : (
        <>
          {/* THREE-PANEL INVESTIGATION LAYOUT */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            {/* LEFT PANEL: Invoice Document Preview */}
            <section
              aria-label="Invoice Document Preview"
              className="xl:col-span-4 rounded-xl border border-slate-200 bg-white overflow-hidden dark:border-slate-800/80 dark:bg-[#0F172A]"
            >
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5 bg-slate-50 dark:border-slate-800/80 dark:bg-[#0B1222]">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <FileText className="h-4 w-4 text-teal-500" />
                  <span>1. Document Preview</span>
                </div>
                <div className="flex items-center gap-1">
                  {invoice.document_url && (
                    <div className="flex items-center rounded-md border border-slate-200 bg-white p-0.5 mr-1 dark:border-slate-700 dark:bg-slate-900">
                      <button
                        type="button"
                        onClick={() => setPreviewTab('formatted')}
                        className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                          previewTab === 'formatted' ? 'bg-slate-900 text-white dark:bg-teal-600' : 'text-slate-500'
                        }`}
                      >
                        Parsed
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewTab('raw')}
                        className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                          previewTab === 'raw' ? 'bg-slate-900 text-white dark:bg-teal-600' : 'text-slate-500'
                        }`}
                      >
                        Original
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    aria-label="Zoom out invoice preview"
                    onClick={() => setZoom((z) => Math.max(75, z - 10))}
                    className="rounded p-1 text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                  >
                    <ZoomOut className="h-3.5 w-3.5" />
                  </button>
                  <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 w-9 text-center">
                    {zoom}%
                  </span>
                  <button
                    type="button"
                    aria-label="Zoom in invoice preview"
                    onClick={() => setZoom((z) => Math.min(125, z + 10))}
                    className="rounded p-1 text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {previewTab === 'raw' && invoice.document_url ? (
                <div className="p-4 bg-slate-100 dark:bg-[#070D1A] min-h-[440px] flex flex-col items-center justify-center">
                  {!protectedDocBlobUrl ? (
                    <div className="text-xs text-slate-400">Loading authenticated document preview...</div>
                  ) : invoice.document_mime?.startsWith('image/') ? (
                    <img
                      src={protectedDocBlobUrl}
                      alt={invoice.document_filename || 'Uploaded invoice'}
                      className="max-w-full rounded border border-slate-700"
                      style={{ transform: `scale(${zoom / 100})`, transformOrigin: 'top center' }}
                    />
                  ) : invoice.document_mime === 'application/pdf' ? (
                    <iframe
                      title="Uploaded PDF preview"
                      src={protectedDocBlobUrl}
                      className="w-full h-[460px] rounded border border-slate-700 bg-white"
                    />
                  ) : (
                    <div className="text-center space-y-2">
                      <div className="text-xs font-medium text-slate-200">
                        Uploaded File: {invoice.document_filename}
                      </div>
                      <a
                        href={protectedDocBlobUrl}
                        download={invoice.document_filename || 'invoice-document'}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-medium text-white"
                      >
                        <Download className="h-3.5 w-3.5" /> Open Stored File
                      </a>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-4 overflow-x-auto bg-slate-50/70 dark:bg-[#070D1A]/60">
                  <div
                    className="rounded-lg border border-slate-200 bg-white p-5 text-slate-900 transition-transform dark:border-slate-800 dark:bg-[#0B1222] dark:text-slate-100"
                    style={{ transform: `scale(${zoom / 100})`, transformOrigin: 'top center' }}
                  >
                    <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
                      <div>
                        <div className="font-display text-sm font-bold text-slate-900 dark:text-white">
                          {invoice.vendor_name}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          GSTIN: {invoice.gstin || 'Not Provided'}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Tax Invoice</div>
                        <div className="font-mono text-sm font-bold text-teal-600 dark:text-teal-400">
                          {invoice.invoice_no}
                        </div>
                        <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          {formatDate(invoice.invoice_date)} · Due {formatDate(invoice.due_date)}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3 py-3 text-[11px] border-b border-slate-100 dark:border-slate-800">
                      <div>
                        <div className="text-[10px] font-semibold text-slate-400">BILL TO</div>
                        <div className="mt-0.5 font-semibold text-slate-800 dark:text-slate-200">
                          SmartTech Solutions Pvt Ltd
                        </div>
                        <div className="text-slate-500 dark:text-slate-400">Accounts Payable HQ</div>
                      </div>
                      <div className="text-right">
                        <div className="text-[10px] font-semibold text-slate-400">TERMS & PO REF</div>
                        <div className="mt-0.5 font-mono text-slate-800 dark:text-slate-200">
                          {invoice.payment_terms || 'Standard'} · {invoice.currency}
                        </div>
                        <div className="font-mono text-slate-500 dark:text-slate-400">
                          PO: {invoice.po_number || 'None'}
                        </div>
                      </div>
                    </div>

                    <table className="w-full text-left text-[11px] my-3">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                          <th className="py-1.5 font-semibold">Item</th>
                          <th className="py-1.5 font-semibold text-right">Qty</th>
                          <th className="py-1.5 font-semibold text-right">Rate</th>
                          <th className="py-1.5 font-semibold text-right">Amt</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {invoice.line_items.map((item, idx) => (
                          <tr key={idx}>
                            <td className="py-2 pr-2">
                              <div className="font-medium text-slate-800 dark:text-slate-200">{item.description}</div>
                              <div className="font-mono text-[10px] text-slate-400">{item.gl_account}</div>
                            </td>
                            <td className="py-2 text-right font-mono tabular-nums">{item.quantity}</td>
                            <td className="py-2 text-right font-mono tabular-nums">
                              {formatCurrency(item.unit_price, invoice.currency)}
                            </td>
                            <td className="py-2 text-right font-mono tabular-nums font-medium">
                              {formatCurrency(item.amount, invoice.currency)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    <div className="border-t border-slate-200 pt-2.5 space-y-1 text-xs dark:border-slate-800">
                      <div className="flex justify-between text-slate-500 dark:text-slate-400">
                        <span>Subtotal</span>
                        <span className="font-mono tabular-nums">{formatCurrency(invoice.subtotal, invoice.currency)}</span>
                      </div>
                      <div className="flex justify-between text-slate-500 dark:text-slate-400">
                        <span>GST ({invoice.tax_rate}%)</span>
                        <span className="font-mono tabular-nums">{formatCurrency(invoice.tax_amount, invoice.currency)}</span>
                      </div>
                      <div className="flex justify-between border-t border-slate-200 pt-2 text-sm font-bold text-slate-900 dark:border-slate-800 dark:text-white">
                        <span>Total Due</span>
                        <span className="font-mono tabular-nums">{formatCurrency(invoice.total_amount, invoice.currency)}</span>
                      </div>
                    </div>

                    <div className="mt-3 rounded-lg bg-slate-100 p-2.5 text-[11px] text-slate-600 dark:bg-slate-800/70 dark:text-slate-300">
                      <span className="font-semibold text-slate-800 dark:text-slate-100">Remittance Bank: </span>
                      <span className="font-mono font-semibold text-teal-600 dark:text-teal-300">
                        {invoice.bank_reference || 'Not specified'}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </section>

            {/* CENTER PANEL: Extracted Invoice Info + Historical Vendor Comparison */}
            <section
              aria-label="Extracted Information and Historical Comparison"
              className="xl:col-span-4 space-y-4"
            >
              {/* Historical Vendor Comparison Matrix */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-[#0F172A]">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <History className="h-4 w-4 text-teal-500" />
                    <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                      2. Historical Baseline Comparison
                    </h2>
                  </div>
                  <span className="font-mono text-[11px] text-slate-400">
                    {vendorBaseline ? `${vendorBaseline.invoice_count} settled` : 'Unregistered'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="rounded-lg border border-slate-200 p-2.5 dark:border-slate-800 dark:bg-[#0B1222]">
                    <div className="text-[10px] text-slate-400">Bank Account</div>
                    <div className="mt-1 font-mono font-semibold text-slate-900 dark:text-white">
                      {invoice.bank_reference || '—'}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                      Baseline: {vendorBaseline?.approved_bank_ref || 'None'}
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 p-2.5 dark:border-slate-800 dark:bg-[#0B1222]">
                    <div className="text-[10px] text-slate-400">Unit Price</div>
                    <div className="mt-1 font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                      {primaryItem ? formatCurrency(primaryItem.unit_price, invoice.currency) : '—'}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                      Median: {vendorMedianPrice ? formatCurrency(vendorMedianPrice, invoice.currency) : 'N/A'}
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 p-2.5 dark:border-slate-800 dark:bg-[#0B1222]">
                    <div className="text-[10px] text-slate-400">Payment Terms</div>
                    <div className="mt-1 font-mono font-semibold text-slate-900 dark:text-white">
                      {invoice.payment_terms || '—'}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                      MSA: {vendorBaseline?.standard_payment_terms || 'N/A'}
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 p-2.5 dark:border-slate-800 dark:bg-[#0B1222]">
                    <div className="text-[10px] text-slate-400">3-Way Match</div>
                    <div
                      className={`mt-1 font-mono font-semibold text-[11px] ${
                        invoice.three_way_match?.status === 'MATCHED'
                          ? 'text-emerald-500'
                          : 'text-amber-400'
                      }`}
                    >
                      {invoice.three_way_match?.status.replace(/_/g, ' ') || 'N/A'}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                      PO {invoice.three_way_match?.ordered_qty ?? '—'} · GRN {invoice.three_way_match?.received_qty ?? '—'} · Billed {invoice.three_way_match?.billed_qty ?? '—'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Editable Extracted Invoice Fields */}
              <form
                onSubmit={handleSaveFields}
                className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 dark:border-slate-800/80 dark:bg-[#0F172A]"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-teal-500" />
                    <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                      Extracted Invoice Fields
                    </h3>
                  </div>
                  <span className="font-mono text-[11px] text-teal-600 dark:text-teal-400">
                    {Math.round((invoice.extraction_confidence || 0.96) * 100)}% conf
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <label className="block col-span-2">
                    <span className="text-[11px] text-slate-400">Supplier Name</span>
                    <input
                      type="text"
                      value={editForm.vendor_name}
                      onChange={(e) => setEditForm({ ...editForm, vendor_name: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] text-slate-400">Invoice #</span>
                    <input
                      type="text"
                      value={editForm.invoice_no}
                      onChange={(e) => setEditForm({ ...editForm, invoice_no: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] text-slate-400">Bank Reference</span>
                    <input
                      type="text"
                      value={editForm.bank_reference}
                      onChange={(e) => setEditForm({ ...editForm, bank_reference: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] text-slate-400">Payment Terms</span>
                    <input
                      type="text"
                      value={editForm.payment_terms}
                      onChange={(e) => setEditForm({ ...editForm, payment_terms: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] text-slate-400">PO Number</span>
                    <input
                      type="text"
                      value={editForm.po_number}
                      onChange={(e) => setEditForm({ ...editForm, po_number: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] text-slate-400">Unit Price</span>
                    <input
                      type="number"
                      step="0.01"
                      value={editForm.unit_price}
                      onChange={(e) => setEditForm({ ...editForm, unit_price: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] text-slate-400">Quantity</span>
                    <input
                      type="number"
                      step="1"
                      value={editForm.quantity}
                      onChange={(e) => setEditForm({ ...editForm, quantity: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] text-slate-400">Tax Amount</span>
                    <input
                      type="number"
                      step="0.01"
                      value={editForm.tax_amount}
                      onChange={(e) => setEditForm({ ...editForm, tax_amount: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] text-slate-400">Total Amount</span>
                    <input
                      type="number"
                      step="0.01"
                      value={editForm.total_amount}
                      onChange={(e) => setEditForm({ ...editForm, total_amount: Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
                    />
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={savingFields}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-teal-600 dark:hover:bg-teal-500"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingFields ? 'Re-auditing...' : 'Save Corrections & Re-Audit'}
                </button>
              </form>

              {/* Historical Unit Price Chart */}
              {priceHistory.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-[#0F172A]">
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-display text-xs font-semibold text-slate-900 dark:text-white">
                      Historical Unit Price Trend
                    </span>
                    <span className="font-mono text-[11px] text-slate-400">
                      Median {formatCurrency(vendorMedianPrice, invoice.currency)}
                    </span>
                  </div>
                  <div className="h-40 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={priceHistory}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" opacity={0.5} />
                        <XAxis dataKey="invoice_no" tick={{ fontSize: 9, fill: '#94A3B8' }} stroke="#334155" />
                        <YAxis tick={{ fontSize: 10, fill: '#94A3B8' }} stroke="#334155" />
                        <Tooltip
                          formatter={(val: unknown) => formatCurrency(Number(val), invoice.currency)}
                          contentStyle={{
                            backgroundColor: '#0F172A',
                            border: '1px solid #1E293B',
                            borderRadius: 8,
                            color: '#F8FAFC',
                            fontSize: 11,
                          }}
                        />
                        {vendorMedianPrice > 0 && (
                          <ReferenceLine y={vendorMedianPrice} stroke="#10B981" strokeDasharray="4 4" />
                        )}
                        <Line type="monotone" dataKey="unit_price" stroke="#2DD4BF" strokeWidth={2} dot={{ r: 2.5 }} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}
            </section>

            {/* RIGHT PANEL: Risk Score, Anomaly Findings, Hindsight Memory & AI Explanation */}
            <section
              aria-label="Risk Score, Anomaly Findings, and Hindsight Memory"
              className="xl:col-span-4 space-y-4"
            >
              {/* Risk Score & Grounded AI Explanation */}
              <div
                className={`rounded-xl border p-4 ${
                  invoice.verdict === 'HOLD_PAYMENT'
                    ? 'border-red-500/40 bg-red-50/70 dark:border-red-500/35 dark:bg-red-950/25'
                    : 'border-emerald-500/40 bg-emerald-50/70 dark:border-emerald-500/35 dark:bg-emerald-950/25'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    {invoice.verdict === 'HOLD_PAYMENT' ? (
                      <ShieldAlert className="h-6 w-6 shrink-0 text-red-500" />
                    ) : (
                      <ShieldCheck className="h-6 w-6 shrink-0 text-emerald-500" />
                    )}
                    <div>
                      <div className="font-display text-sm font-bold text-slate-900 dark:text-white">
                        {invoice.verdict === 'HOLD_PAYMENT' ? 'HOLD PAYMENT' : 'CLEAR TO PAY'}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-300">
                        3. Audit Verdict · {getStatusLabel(invoice.status)}
                      </div>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] text-slate-400">Risk Score</div>
                    <div
                      className={`font-mono text-2xl font-bold tabular-nums ${
                        invoice.risk_score >= 60
                          ? 'text-red-500'
                          : invoice.risk_score >= 30
                          ? 'text-amber-400'
                          : 'text-emerald-400'
                      }`}
                    >
                      {invoice.risk_score}/100
                    </div>
                  </div>
                </div>

                {invoice.ai_explanation && (
                  <p className="mt-3 border-t border-slate-200/70 pt-2.5 text-xs leading-relaxed text-slate-700 dark:border-slate-800 dark:text-slate-200">
                    {invoice.ai_explanation}
                  </p>
                )}
              </div>

              {/* What Hindsight Remembered */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-[#0F172A]">
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <div className="flex items-center gap-2">
                    <Brain className="h-4 w-4 text-teal-400" />
                    <h3 className="font-display text-xs font-semibold text-slate-900 dark:text-white">
                      What Hindsight Remembered
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={onToggleMemory}
                    className="text-[11px] font-medium text-teal-600 hover:underline dark:text-teal-400"
                  >
                    {memoryEnabled ? 'Memory ON' : 'Memory OFF'}
                  </button>
                </div>

                {!memoryEnabled ? (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-300">
                    Stateless evaluation active. Turn Hindsight Memory ON to apply learned exceptions.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-48 overflow-y-auto">
                    {learnedMemories.map((m: VendorMemory) => (
                      <div
                        key={m.id}
                        className="rounded-lg border border-indigo-500/30 bg-indigo-500/10 p-2.5 text-xs"
                      >
                        <div className="flex items-center justify-between font-semibold text-indigo-300">
                          <span>LEARNED · {m.kind.toUpperCase()}</span>
                          <span className="font-mono text-[10px]">{m.verification_status.toUpperCase()}</span>
                        </div>
                        <p className="mt-1 text-slate-200 leading-relaxed">{m.summary}</p>
                      </div>
                    ))}
                    {vendorHistMemories.slice(0, 3).map((m: VendorMemory) => (
                      <div
                        key={m.id}
                        className="rounded-lg border border-sky-500/25 bg-sky-500/10 p-2.5 text-xs"
                      >
                        <div className="flex items-center justify-between font-semibold text-sky-300">
                          <span>VENDOR HISTORY · {m.kind}</span>
                          <span className="font-mono text-[10px]">{m.memory_type.toUpperCase()}</span>
                        </div>
                        <p className="mt-1 text-slate-300 leading-relaxed">{m.summary}</p>
                      </div>
                    ))}
                    {learnedMemories.length === 0 && vendorHistMemories.length === 0 && (
                      <div className="text-xs text-slate-500">No historical vendor memories found.</div>
                    )}
                  </div>
                )}
              </div>

              {/* Anomaly Findings with Per-Flag Learning Controls */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-[#0F172A]">
                <h3 className="font-display text-xs font-semibold text-slate-900 dark:text-white mb-2.5">
                  Anomaly Findings ({invoice.anomalies?.length || 0})
                </h3>

                {!invoice.anomalies || invoice.anomalies.length === 0 ? (
                  <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-400">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>All checks passed against vendor history & PO/GRN.</span>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {invoice.anomalies.map((flag) => {
                      const isSuppressed = Boolean(flag.suppressed_by_memory);
                      const isApproved = flag.status === 'approved_exception';
                      const isRejected = flag.status === 'rejected_hold';
                      return (
                        <div
                          key={flag.id}
                          className={`rounded-lg border p-3 text-xs ${
                            isSuppressed || isApproved
                              ? 'border-emerald-500/30 bg-emerald-500/10'
                              : flag.severity === 'HIGH'
                              ? 'border-red-500/30 bg-red-500/10'
                              : 'border-amber-500/30 bg-amber-500/10'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 font-bold text-slate-900 dark:text-white">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                              <span>{flag.category}</span>
                            </div>
                            <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${getRiskClasses(flag.severity)}`}>
                              {flag.severity} · +{flag.risk_points}
                            </span>
                          </div>

                          {isSuppressed && (
                            <div className="mt-1 font-mono text-[10px] font-semibold text-indigo-400">
                              SUPPRESSED BY HINDSIGHT MEMORY
                            </div>
                          )}

                          <p className="mt-1.5 text-slate-700 dark:text-slate-300 leading-relaxed">
                            {flag.explanation}
                          </p>

                          <div className="mt-2 grid grid-cols-2 gap-2 text-[11px] font-mono border-t border-slate-800/60 pt-1.5">
                            <div className="truncate text-slate-400">
                              Obs: <span className="text-slate-200">{flag.observed_value}</span>
                            </div>
                            <div className="truncate text-slate-400">
                              Exp: <span className="text-slate-200">{flag.expected_value}</span>
                            </div>
                          </div>

                          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={decidingFlagId === flag.id || isApproved}
                              onClick={() => handleDecideFlag(flag, true)}
                              className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-45 whitespace-nowrap"
                            >
                              <CheckCircle2 className="h-3 w-3" /> Approve Exception
                            </button>
                            <button
                              type="button"
                              disabled={decidingFlagId === flag.id || isRejected}
                              onClick={() => handleDecideFlag(flag, false)}
                              className="inline-flex items-center gap-1 rounded-md border border-red-500/40 bg-red-500/10 px-2 py-1 text-[11px] font-medium text-red-300 hover:bg-red-500/20 disabled:opacity-45 whitespace-nowrap"
                            >
                              <XCircle className="h-3 w-3" /> Reject & Hold
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* BOTTOM INTERACTIVE REVIEW PANEL + INLINE ASK HINDSIGHT AI */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-4 space-y-3 dark:border-slate-800/80 dark:bg-[#0F172A]">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ClipboardCheck className="h-4 w-4 text-teal-400" />
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Interactive Review Decision & Audit Sign-Off
                  </h3>
                </div>
                <span className="font-mono text-xs text-slate-400">
                  Status: {getStatusLabel(invoice.status)}
                </span>
              </div>

              <textarea
                rows={2}
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder="Optional investigation notes or verification evidence (saved to Hindsight Memory & Audit History)..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs focus:border-teal-500 focus:outline-none dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
              />

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={submittingReview}
                  onClick={() => handleOverallReview('approve')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 whitespace-nowrap"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> Approve Invoice
                </button>
                <button
                  type="button"
                  disabled={submittingReview}
                  onClick={() => handleOverallReview('hold')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/50 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-500/25 disabled:opacity-50 whitespace-nowrap"
                >
                  <PauseCircle className="h-3.5 w-3.5" /> Place on Hold
                </button>
                <button
                  type="button"
                  disabled={submittingReview}
                  onClick={() => handleOverallReview('clarification')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap"
                >
                  <HelpCircle className="h-3.5 w-3.5" /> Request Clarification
                </button>
                <button
                  type="button"
                  disabled={submittingReview}
                  onClick={() => handleOverallReview('reject')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/50 bg-red-500/15 px-3.5 py-2 text-xs font-semibold text-red-300 hover:bg-red-500/25 disabled:opacity-50 whitespace-nowrap"
                >
                  <XCircle className="h-3.5 w-3.5" /> Reject Invoice
                </button>
              </div>
            </div>

            <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-4 space-y-3 dark:border-slate-800/80 dark:bg-[#0F172A]">
              <div className="flex items-center gap-2">
                <MessageSquareText className="h-4 w-4 text-teal-400" />
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                  Ask Hindsight AI About {invoice.invoice_no}
                </h3>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {[
                  'Why was this invoice flagged?',
                  'What did we decide last time?',
                  'Compare price vs history',
                ].map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => handleInlineAsk(q)}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-700 hover:border-teal-500 dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-slate-300"
                  >
                    {q}
                  </button>
                ))}
              </div>

              {chatHistory.length > 0 && (
                <div className="max-h-48 overflow-y-auto space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-[#0B1222]">
                  {chatHistory.map((msg, i) => (
                    <div
                      key={i}
                      className={`text-xs leading-relaxed ${
                        msg.role === 'user' ? 'font-semibold text-teal-400' : 'text-slate-200'
                      }`}
                    >
                      {msg.role === 'user' ? (
                        `You: ${msg.text}`
                      ) : msg.text ? (
                        <MarkdownMessage content={msg.text} />
                      ) : (
                        <span className="text-slate-400">Streaming Gemini analysis...</span>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {chatError && (
                <div className="rounded-lg border border-red-500/40 bg-red-950/30 p-2 text-[11px] text-red-200">
                  {chatError}
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleInlineAsk();
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Ask about anomalies, vendor baseline, or past overrides..."
                  className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs focus:border-teal-500 focus:outline-none dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
                />
                <button
                  type="submit"
                  disabled={chatLoading || !chatInput.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-teal-600"
                >
                  <Send className="h-3.5 w-3.5" /> Ask
                </button>
              </form>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
