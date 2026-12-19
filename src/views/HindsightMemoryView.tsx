import React, { useEffect, useState } from 'react';
import { BookOpen, Brain, CheckCircle2, Layers, Plus, Search, Shield } from 'lucide-react';
import { api } from '../services/api';
import type { MemoryType, Vendor, VendorMemory } from '../types/ap';
import { formatDateTime } from '../utils/format';

interface HindsightMemoryViewProps {
  onToast: (type: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}

const STANDARD_GL_ACCOUNTS = [
  '1540-IT Equipment',
  '5120-Raw Components',
  '5310-Inbound Freight',
  '6100-Operations',
  '6190-Special Procurement',
  '6210-Office Fixtures',
  '6300-Professional Services',
  '6410-Software Subscriptions',
  '6420-Cloud Infrastructure',
];

function parseGlRulePreview(
  memoryValue: string
): Array<{ keywords: string[]; gl_account: string }> {
  try {
    const parsed = JSON.parse(memoryValue) as {
      keywords?: unknown;
      gl_account?: unknown;
      rules?: Array<{ keywords?: unknown; gl_account?: unknown }>;
    };
    if (Array.isArray(parsed.rules)) {
      return parsed.rules
        .filter((r) => Array.isArray(r.keywords) && typeof r.gl_account === 'string')
        .map((r) => ({
          keywords: (r.keywords as unknown[]).map((k) => String(k)),
          gl_account: String(r.gl_account),
        }));
    }
    if (Array.isArray(parsed.keywords) && typeof parsed.gl_account === 'string') {
      return [
        {
          keywords: parsed.keywords.map((k) => String(k)),
          gl_account: parsed.gl_account,
        },
      ];
    }
  } catch {
    const arrow = memoryValue.match(/^(.+?)\s*->\s*(.+)$/);
    if (arrow) {
      return [
        {
          keywords: arrow[1].split(',').map((k) => k.trim()).filter(Boolean),
          gl_account: arrow[2].trim(),
        },
      ];
    }
  }
  return [];
}

export function HindsightMemoryView({ onToast }: HindsightMemoryViewProps) {
  const [activeType, setActiveType] = useState<'all' | MemoryType>('all');
  const [vendorId, setVendorId] = useState('all');
  const [search, setSearch] = useState('');
  const [memories, setMemories] = useState<VendorMemory[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showAddRule, setShowAddRule] = useState(false);
  const [ruleMode, setRuleMode] = useState<'gl_mapping' | 'procedure'>('gl_mapping');
  const [ruleVendorId, setRuleVendorId] = useState('GLOBAL');
  const [ruleKey, setRuleKey] = useState('');
  const [ruleKeywords, setRuleKeywords] = useState('');
  const [ruleGlAccount, setRuleGlAccount] = useState('6420-Cloud Infrastructure');
  const [applyToExisting, setApplyToExisting] = useState(true);
  const [ruleSummary, setRuleSummary] = useState('');
  const [savingRule, setSavingRule] = useState(false);

  const loadMemories = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getMemories({
        type: activeType === 'all' ? undefined : activeType,
        vendorId,
        search,
      });
      setMemories(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load memories');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    api
      .getVendors()
      .then((res) => setVendors(res.items))
      .catch(() => {});
  }, []);

  useEffect(() => {
    void loadMemories();
  }, [activeType, vendorId, search]);

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanKey = ruleKey.trim().toUpperCase();
    if (!cleanKey) {
      onToast('error', 'Missing Rule Key', 'Enter a unique Rule ID such as RULE-GL-CLOUD.');
      return;
    }

    const selectedVendor = vendors.find((v) => v.id === ruleVendorId);
    const resolvedVendorName =
      ruleVendorId === 'GLOBAL' ? 'All Vendors (AP Policy)' : selectedVendor?.name || ruleVendorId;

    if (ruleMode === 'gl_mapping') {
      const kwList = ruleKeywords
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean);
      if (kwList.length === 0 || !ruleGlAccount.trim()) {
        onToast(
          'error',
          'Missing GL Mapping Fields',
          'Provide at least one description keyword and target GL account.'
        );
        return;
      }

      setSavingRule(true);
      try {
        const res = await api.createProceduralMemory({
          vendor_id: ruleVendorId,
          vendor_name: resolvedVendorName,
          rule_key: cleanKey,
          kind: 'gl_mapping',
          keywords: kwList,
          gl_account: ruleGlAccount.trim(),
          summary: ruleSummary.trim() || undefined,
          apply_to_existing: applyToExisting,
          actor: 'Meera Nair (Finance Manager)',
        });
        setRuleKey('');
        setRuleKeywords('');
        setRuleSummary('');
        setShowAddRule(false);
        const recodedText =
          res.updated_invoices_count && res.updated_invoices_count > 0
            ? ` Auto-coded ${res.updated_invoices_count} open invoice(s).`
            : '';
        onToast(
          'success',
          'GL Auto-Assignment Rule Saved',
          `Procedural rule ${cleanKey} active for ${resolvedVendorName}.${recodedText}`
        );
        void loadMemories();
      } catch (err) {
        onToast('error', 'Failed to add GL rule', err instanceof Error ? err.message : undefined);
      } finally {
        setSavingRule(false);
      }
      return;
    }

    if (!ruleSummary.trim()) return;
    setSavingRule(true);
    try {
      await api.createProceduralMemory({
        vendor_id: ruleVendorId,
        vendor_name: resolvedVendorName,
        rule_key: cleanKey,
        rule_value: 'ENFORCED',
        kind: 'procedure',
        summary: ruleSummary.trim(),
        actor: 'Meera Nair (Finance Manager)',
      });
      setRuleKey('');
      setRuleSummary('');
      setShowAddRule(false);
      onToast('success', 'Procedural Memory Added', 'New verified AP governance rule stored in Hindsight Memory.');
      void loadMemories();
    } catch (err) {
      onToast('error', 'Failed to add rule', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingRule(false);
    }
  };

  const tabs: Array<{ id: 'all' | MemoryType; label: string; desc: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'all', label: 'All Memories', desc: 'Complete Hindsight graph', icon: Brain },
    { id: 'semantic', label: 'Semantic Memory', desc: 'Verified vendor baselines & learned exceptions', icon: Layers },
    { id: 'episodic', label: 'Episodic Memory', desc: 'Historical invoices, settlements & review events', icon: BookOpen },
    { id: 'procedural', label: 'Procedural Memory', desc: 'GL auto-coding & AP governance rules', icon: Shield },
  ];

  return (
    <div className="space-y-5">
      {/* Memory Architecture Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeType === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveType(tab.id)}
              className={`rounded-xl border p-4 text-left transition-colors ${
                active
                  ? 'border-teal-600 bg-teal-50/60 dark:border-teal-500 dark:bg-teal-950/30'
                  : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800/80 dark:bg-[#0F172A]'
              }`}
            >
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
                <Icon className={`h-4 w-4 ${active ? 'text-teal-600' : 'text-slate-400'}`} />
                <span>{tab.label}</span>
              </div>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{tab.desc}</p>
            </button>
          );
        })}
      </div>

      {/* Filters & Add Procedural Rule */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-[#0F172A]">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search memory facts, vendors, keys..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs focus:border-teal-600 focus:outline-none dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
            />
          </div>

          <select
            value={vendorId}
            onChange={(e) => setVendorId(e.target.value)}
            aria-label="Filter memory by vendor"
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
          >
            <option value="all">All Vendors & Global Policies</option>
            {vendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={() => setShowAddRule((s) => !s)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:bg-teal-600 whitespace-nowrap"
        >
          <Plus className="h-3.5 w-3.5" /> Add Verified Policy Rule
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-white p-4 text-xs text-red-700 dark:border-red-900/70 dark:bg-[#0F172A] dark:text-red-400">
          {error}
        </div>
      )}

      {showAddRule && (
        <form
          onSubmit={handleAddRule}
          className="rounded-xl border border-teal-200 bg-white p-4 space-y-3 dark:border-teal-900/80 dark:bg-[#0F172A]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-900 dark:text-white">
              Create New Procedural Memory Rule
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] dark:border-slate-700/80 dark:bg-[#0B1222]">
              <button
                type="button"
                onClick={() => setRuleMode('gl_mapping')}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  ruleMode === 'gl_mapping'
                    ? 'bg-teal-600 text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                Auto GL Assignment Rule
              </button>
              <button
                type="button"
                onClick={() => setRuleMode('procedure')}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  ruleMode === 'procedure'
                    ? 'bg-teal-600 text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                General Policy Rule
              </button>
            </div>
          </div>

          {ruleMode === 'gl_mapping' ? (
            <>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Vendor Scope
                  </label>
                  <select
                    value={ruleVendorId}
                    onChange={(e) => setRuleVendorId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
                  >
                    <option value="GLOBAL">All Vendors (Global Rule)</option>
                    {vendors.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Rule ID
                  </label>
                  <input
                    type="text"
                    value={ruleKey}
                    onChange={(e) => setRuleKey(e.target.value)}
                    placeholder="RULE-GL-CLOUD"
                    className="w-full rounded-lg border border-slate-200 px-3 py-1.5 font-mono dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Target GL Account
                  </label>
                  <input
                    type="text"
                    list="ledgermind-gl-accounts"
                    value={ruleGlAccount}
                    onChange={(e) => setRuleGlAccount(e.target.value)}
                    placeholder="6420-Cloud Infrastructure"
                    className="w-full rounded-lg border border-slate-200 px-3 py-1.5 font-mono dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
                  />
                  <datalist id="ledgermind-gl-accounts">
                    {STANDARD_GL_ACCOUNTS.map((gl) => (
                      <option key={gl} value={gl} />
                    ))}
                  </datalist>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Line Item Description Keywords (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={ruleKeywords}
                    onChange={(e) => setRuleKeywords(e.target.value)}
                    placeholder="kubernetes, gpu, cloud cluster, aws, gcp"
                    className="w-full rounded-lg border border-slate-200 px-3 py-1.5 dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Rule Summary (optional, auto-generated if empty)
                  </label>
                  <input
                    type="text"
                    value={ruleSummary}
                    onChange={(e) => setRuleSummary(e.target.value)}
                    placeholder="Auto-assign Cloud Infrastructure GL for cloud workloads..."
                    className="w-full rounded-lg border border-slate-200 px-3 py-1.5 dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
                  />
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={applyToExisting}
                  onChange={(e) => setApplyToExisting(e.target.checked)}
                  className="rounded border-slate-400 text-teal-600 focus:ring-teal-500"
                />
                <span>Re-evaluate and auto-assign matching open/pending invoices immediately</span>
              </label>
            </>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
              <select
                value={ruleVendorId}
                onChange={(e) => setRuleVendorId(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
              >
                <option value="GLOBAL">All Vendors (Global Policy)</option>
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={ruleKey}
                onChange={(e) => setRuleKey(e.target.value)}
                placeholder="Rule ID (e.g. RULE-GST-CHECK)"
                className="rounded-lg border border-slate-200 px-3 py-1.5 font-mono dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
              />
              <input
                type="text"
                value={ruleSummary}
                onChange={(e) => setRuleSummary(e.target.value)}
                placeholder="Policy procedure description..."
                className="md:col-span-2 rounded-lg border border-slate-200 px-3 py-1.5 dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
              />
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddRule(false)}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingRule}
              className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-500 disabled:opacity-50"
            >
              {savingRule ? 'Saving...' : ruleMode === 'gl_mapping' ? 'Save GL Auto-Assign Rule' : 'Persist Policy Rule'}
            </button>
          </div>
        </form>
      )}

      {/* Memories Feed */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {loading ? (
          <div className="col-span-2 p-8 text-center text-xs text-slate-500">Loading Hindsight Memory...</div>
        ) : memories.length === 0 ? (
          <div className="col-span-2 rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500 dark:border-slate-800/80 dark:bg-[#0F172A]">
            No memory entries match your current filter.
          </div>
        ) : (
          memories.map((m) => {
            const glEntries = m.kind === 'gl_mapping' ? parseGlRulePreview(m.memory_value) : [];
            return (
              <div
                key={m.id}
                className={`rounded-xl border p-4 ${
                  m.source_tag === 'LEARNED FROM REVIEWER'
                    ? 'border-indigo-200 bg-indigo-50/40 dark:border-indigo-900/70 dark:bg-indigo-950/20'
                    : m.memory_type === 'procedural'
                    ? 'border-teal-200 bg-teal-50/30 dark:border-teal-900/60 dark:bg-teal-950/20'
                    : 'border-slate-200 bg-white dark:border-slate-800/80 dark:bg-[#0F172A]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span
                    className={`font-semibold ${
                      m.source_tag === 'LEARNED FROM REVIEWER'
                        ? 'text-indigo-700 dark:text-indigo-300'
                        : m.memory_type === 'procedural'
                        ? 'text-teal-700 dark:text-teal-300'
                        : 'text-sky-700 dark:text-sky-300'
                    }`}
                  >
                    {m.source_tag} · {m.memory_type.toUpperCase()}
                    {m.kind === 'gl_mapping' ? ' · GL CODING' : ''}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                    {m.verification_status}
                  </span>
                </div>

                <div className="mt-1.5 text-xs font-bold text-slate-900 dark:text-white">
                  {m.vendor_name} · <span className="font-mono font-medium">{m.memory_key}</span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-700 dark:text-slate-300">{m.summary}</p>

                {glEntries.length > 0 && (
                  <div className="mt-2.5 space-y-1.5 rounded-lg border border-slate-200/80 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-[#0B1222]/80">
                    {glEntries.map((entry, idx) => (
                      <div
                        key={`${m.id}-gl-${idx}`}
                        className="flex flex-wrap items-center justify-between gap-2 text-[11px]"
                      >
                        <span className="text-slate-600 dark:text-slate-300">
                          {entry.keywords.slice(0, 5).join(', ')}
                          {entry.keywords.length > 5 ? ` +${entry.keywords.length - 5}` : ''}
                        </span>
                        <span className="rounded border border-teal-500/40 bg-teal-500/10 px-1.5 py-0.5 font-mono font-semibold text-teal-700 dark:text-teal-300">
                          → {entry.gl_account}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="mt-2 flex items-center justify-between font-mono text-[10px] text-slate-400">
                  <span>Source: {m.source_ref}</span>
                  <span>{formatDateTime(m.updated_at)}</span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
