import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Download,
  FileSpreadsheet,
  Loader2,
  RotateCcw,
  Search,
  Upload,
} from 'lucide-react';
import { api } from '../services/api';
import type { InvoiceRecord } from '../types/ap';
import { formatCurrency, formatDate, getRiskClasses, getStatusLabel } from '../utils/format';

interface InvoiceIntelligenceViewProps {
  selectedInvoiceId: string;
  onOpenInvestigation: (id: string) => void;
  memoryEnabled: boolean;
  initialFilter?: { riskLevel?: string; status?: string; vendorId?: string; search?: string };
  onToast: (type: 'success' | 'error' | 'info', title: string, detail?: string) => void;
  onDataChanged: () => void;
}

const QUICK_SCENARIOS = [
  { id: 'SCEN-01-CLEAN', label: '1. Clean Invoice (INV-3001)' },
  { id: 'SCEN-02-SUSPICIOUS', label: '2. Suspicious Invoice (INV-2001)' },
  { id: 'SCEN-03-SAME-PRICE', label: '3. Same Price Again (INV-2002)' },
  { id: 'SCEN-04-DUPLICATE', label: '4. Duplicate Invoice (INV-1003)' },
];

type SortField = 'invoice_no' | 'vendor_name' | 'invoice_date' | 'total_amount' | 'risk_score' | 'status';

export function InvoiceIntelligenceView({
  selectedInvoiceId,
  onOpenInvestigation,
  memoryEnabled,
  initialFilter,
  onToast,
  onDataChanged,
}: InvoiceIntelligenceViewProps) {
  const [ledgerItems, setLedgerItems] = useState<(InvoiceRecord & { open_anomaly_count?: number })[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [resetting, setResetting] = useState(false);

  const [search, setSearch] = useState(initialFilter?.search || '');
  const [status, setStatus] = useState(initialFilter?.status || 'all');
  const [riskLevel, setRiskLevel] = useState(initialFilter?.riskLevel || 'all');
  const [vendorId, setVendorId] = useState(initialFilter?.vendorId || 'all');
  const [sortField, setSortField] = useState<SortField>('risk_score');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (initialFilter) {
      if (initialFilter.riskLevel !== undefined) setRiskLevel(initialFilter.riskLevel);
      if (initialFilter.status !== undefined) setStatus(initialFilter.status);
      if (initialFilter.vendorId !== undefined) setVendorId(initialFilter.vendorId);
      if (initialFilter.search !== undefined) setSearch(initialFilter.search);
    }
  }, [initialFilter]);

  const loadLedger = async () => {
    setLoading(true);
    try {
      const res = await api.getInvoices({
        search,
        status,
        riskLevel,
        vendorId,
        limit: 120,
      });
      setLedgerItems(res.items);
    } catch (err) {
      onToast('error', 'Failed to load invoices', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLedger();
  }, [search, status, riskLevel, vendorId]);

  const sortedItems = useMemo(() => {
    const copy = [...ledgerItems];
    copy.sort((a, b) => {
      let cmp = 0;
      if (sortField === 'total_amount' || sortField === 'risk_score') {
        cmp = Number(a[sortField] || 0) - Number(b[sortField] || 0);
      } else {
        cmp = String(a[sortField] || '').localeCompare(String(b[sortField] || ''));
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return copy;
  }, [ledgerItems, sortField, sortDir]);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(field === 'risk_score' || field === 'total_amount' ? 'desc' : 'asc');
    }
  };

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) return <ArrowUpDown className="h-3 w-3 opacity-40" />;
    return sortDir === 'asc' ? <ArrowUp className="h-3 w-3 text-teal-400" /> : <ArrowDown className="h-3 w-3 text-teal-400" />;
  };

  const handleUploadFile = async (file: File) => {
    setUploading(true);
    try {
      const res = await api.uploadInvoice(file, memoryEnabled);
      onToast(
        'success',
        `Extracted ${res.invoice.invoice_no}`,
        `Method: ${res.extraction_method} (${Math.round(res.extraction_confidence * 100)}% confidence)`
      );
      onDataChanged();
      onOpenInvestigation(res.invoice.id);
    } catch (err) {
      onToast('error', 'Upload failed', err instanceof Error ? err.message : 'Unable to process file');
    } finally {
      setUploading(false);
    }
  };

  const handleDownloadSampleCsv = () => {
    const csvContent =
      'vendor,invoice_no,invoice_date,due_date,payment_terms,currency,bank_account,po_number,description,gl_account,quantity,unit_price,tax_rate\n' +
      'ABC Technologies,INV-UPLOAD-901,2026-12-17,2026-12-24,Net 7,INR,XXXX9824,PO-INV-2001,Laptop,1540-IT Equipment,10,85000,18\n';
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sample_abc_suspicious_invoice.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleResetDemo = async () => {
    setResetting(true);
    try {
      await api.resetAndSeedDemo();
      await loadLedger();
      onToast('info', 'Demo Reset Complete', 'Restored 5 unified vendors, 52 historical invoices, and 10 test scenarios.');
      onDataChanged();
    } catch (err) {
      onToast('error', 'Reset failed', err instanceof Error ? err.message : undefined);
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Quick Scenarios & Upload Header */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            const file = e.dataTransfer.files?.[0];
            if (file) handleUploadFile(file);
          }}
          className={`lg:col-span-6 rounded-xl border border-dashed p-4 flex flex-wrap items-center justify-between gap-3 transition-colors ${
            dragActive
              ? 'border-teal-500 bg-teal-500/10'
              : 'border-slate-300 bg-white dark:border-slate-700/80 dark:bg-[#0F172A]'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-teal-400">
              {uploading ? <Loader2 className="h-4 w-4 animate-spin text-teal-500" /> : <Upload className="h-4 w-4" />}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                {uploading ? 'Extracting & auditing document...' : 'Upload Invoice Document to Extract & Audit'}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Drop PDF, PNG, JPG, CSV, or TXT (max 10 MB)
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDownloadSampleCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" /> Sample CSV
            </button>
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-teal-600 dark:hover:bg-teal-500 whitespace-nowrap"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" /> Upload Invoice
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.csv,.txt"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleUploadFile(f);
                e.target.value = '';
              }}
            />
          </div>
        </div>

        {/* Quick Demo Scenario Pills */}
        <div className="lg:col-span-6 rounded-xl border border-slate-200 bg-white p-4 flex flex-col justify-between gap-2.5 dark:border-slate-800/80 dark:bg-[#0F172A]">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Quick-Load Test Scenarios (Opens Three-Panel Investigation)
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Evaluate clean, suspicious, learned-memory, and duplicate workflows
              </div>
            </div>
            <button
              type="button"
              onClick={handleResetDemo}
              disabled={resetting}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <RotateCcw className={`h-3 w-3 ${resetting ? 'animate-spin' : ''}`} />
              Reset Demo
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {QUICK_SCENARIOS.map((sc) => {
              const active = selectedInvoiceId === sc.id;
              return (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => onOpenInvestigation(sc.id)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-teal-500 bg-teal-500/15 text-teal-700 dark:text-teal-300'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-teal-500/60 dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  {sc.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Searchable, Filterable, Sortable Invoice Queue Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden dark:border-slate-800/80 dark:bg-[#0F172A]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4 dark:border-slate-800/80">
          <div className="flex flex-wrap items-center gap-2 flex-1">
            <div className="relative flex-1 min-w-[200px] max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search invoice #, vendor, or PO..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs focus:border-teal-500 focus:outline-none dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
              />
            </div>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              aria-label="Filter by invoice status"
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
            >
              <option value="all">All Statuses</option>
              <option value="pending">Pending Review</option>
              <option value="on_hold">Payment Hold</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
              <option value="needs_clarification">Needs Clarification</option>
              <option value="paid">Settled / Paid</option>
            </select>
            <select
              value={riskLevel}
              onChange={(e) => setRiskLevel(e.target.value)}
              aria-label="Filter by risk level"
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
            >
              <option value="all">All Risk Tiers</option>
              <option value="HIGH">HIGH Risk</option>
              <option value="MEDIUM">MEDIUM Risk</option>
              <option value="LOW">LOW Risk</option>
            </select>
            {(vendorId !== 'all' || status !== 'all' || riskLevel !== 'all' || search) && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setStatus('all');
                  setRiskLevel('all');
                  setVendorId('all');
                }}
                className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Reset Filters
              </button>
            )}
          </div>
          <div className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {sortedItems.length} invoices
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800/80 dark:bg-[#0B1222] dark:text-slate-400">
              <tr>
                <th className="px-4 py-3 font-semibold">
                  <button type="button" onClick={() => handleSort('invoice_no')} className="inline-flex items-center gap-1 hover:text-white">
                    Invoice # {renderSortIcon('invoice_no')}
                  </button>
                </th>
                <th className="px-4 py-3 font-semibold">
                  <button type="button" onClick={() => handleSort('vendor_name')} className="inline-flex items-center gap-1 hover:text-white">
                    Vendor {renderSortIcon('vendor_name')}
                  </button>
                </th>
                <th className="px-4 py-3 font-semibold">
                  <button type="button" onClick={() => handleSort('invoice_date')} className="inline-flex items-center gap-1 hover:text-white">
                    Date {renderSortIcon('invoice_date')}
                  </button>
                </th>
                <th className="px-4 py-3 font-semibold text-right">
                  <button type="button" onClick={() => handleSort('total_amount')} className="inline-flex items-center gap-1 hover:text-white ml-auto">
                    Amount {renderSortIcon('total_amount')}
                  </button>
                </th>
                <th className="px-4 py-3 font-semibold text-right">
                  <button type="button" onClick={() => handleSort('risk_score')} className="inline-flex items-center gap-1 hover:text-white ml-auto">
                    Risk Score {renderSortIcon('risk_score')}
                  </button>
                </th>
                <th className="px-4 py-3 font-semibold">Verdict</th>
                <th className="px-4 py-3 font-semibold">
                  <button type="button" onClick={() => handleSort('status')} className="inline-flex items-center gap-1 hover:text-white">
                    Status {renderSortIcon('status')}
                  </button>
                </th>
                <th className="px-4 py-3 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    Loading invoice intelligence ledger...
                  </td>
                </tr>
              ) : sortedItems.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    No invoices match the current filter.
                  </td>
                </tr>
              ) : (
                sortedItems.map((row) => (
                  <tr
                    key={row.id}
                    onClick={() => onOpenInvestigation(row.id)}
                    className={`cursor-pointer transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                      selectedInvoiceId === row.id ? 'bg-teal-50/40 dark:bg-teal-500/10' : ''
                    }`}
                  >
                    <td className="px-4 py-2.5 font-mono font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                      {row.invoice_no}
                    </td>
                    <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">
                      {row.vendor_name}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {formatDate(row.invoice_date)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-white whitespace-nowrap">
                      {formatCurrency(row.total_amount, row.currency)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                      <span className={`inline-block rounded border px-1.5 py-0.5 text-[11px] font-semibold ${getRiskClasses(row.risk_level)}`}>
                        {row.risk_score}/100 · {row.risk_level}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {row.verdict}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {getStatusLabel(row.status)}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenInvestigation(row.id);
                        }}
                        className="inline-flex items-center gap-1 font-medium text-teal-600 hover:text-teal-500 dark:text-teal-400"
                      >
                        Investigate <ArrowRight className="h-3 w-3" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
