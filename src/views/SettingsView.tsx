import React, { useEffect, useState } from 'react';
import { CheckCircle2, Database, RefreshCw, RotateCcw, Save, Sparkles, XCircle } from 'lucide-react';
import { api } from '../services/api';
import type { RiskWeightsConfig } from '../types/ap';

interface SettingsViewProps {
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onToast: (type: 'success' | 'error' | 'info', title: string, detail?: string) => void;
  onDataChanged: () => void;
}

export function SettingsView({ darkMode, onToggleDarkMode, onToast, onDataChanged }: SettingsViewProps) {
  const [weights, setWeights] = useState<RiskWeightsConfig | null>(null);
  const [statusInfo, setStatusInfo] = useState<{
    mongodb_configured: boolean;
    mongodb_db: string;
    gemini_configured: boolean;
    gemini_model: string;
    groq_configured: boolean;
    hindsight_configured: boolean;
  } | null>(null);
  const [dbHealth, setDbHealth] = useState<{ ok: boolean; latencyMs?: number; error?: string } | null>(null);
  const [aiHealth, setAiHealth] = useState<{ ok: boolean; model?: string; latencyMs?: number; error?: string } | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);

  const runHealthChecks = async () => {
    setCheckingHealth(true);
    try {
      const [dbRes, aiRes] = await Promise.all([api.getDbHealth(), api.getAiHealth()]);
      setDbHealth(dbRes);
      setAiHealth(aiRes);
    } finally {
      setCheckingHealth(false);
    }
  };

  useEffect(() => {
    api
      .getSettings()
      .then((res) => {
        setWeights(res.risk_weights);
        setStatusInfo({
          mongodb_configured: Boolean(res.mongodb_configured),
          mongodb_db: res.mongodb_db || 'ledgermind',
          gemini_configured: res.gemini_configured,
          gemini_model: res.gemini_model || 'gemini-3.5-flash-lite',
          groq_configured: Boolean(res.groq_configured),
          hindsight_configured: res.hindsight_configured,
        });
      })
      .catch((err) => {
        onToast('error', 'Failed to load settings', err instanceof Error ? err.message : undefined);
      });
    void runHealthChecks();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!weights) return;
    setSaving(true);
    try {
      await api.updateSettings(weights);
      onToast('success', 'Risk Scoring Updated', 'New configurable risk weights saved to MongoDB Atlas.');
      onDataChanged();
    } catch (err) {
      onToast('error', 'Failed to save settings', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleResetDemo = async () => {
    setResetting(true);
    try {
      await api.resetAndSeedDemo();
      onToast('info', 'Demo Database Reset', 'Unified dataset and Hindsight memories restored in MongoDB Atlas.');
      onDataChanged();
    } catch (err) {
      onToast('error', 'Reset failed', err instanceof Error ? err.message : undefined);
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/80 dark:bg-[#0F172A]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Appearance &amp; Runtime Configuration
          </h2>
          <button
            type="button"
            onClick={() => void runHealthChecks()}
            disabled={checkingHealth}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#0B1222] dark:text-slate-200 cursor-pointer"
          >
            <RefreshCw className={`h-3 w-3 ${checkingHealth ? 'animate-spin' : ''}`} />
            Run Health Checks
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-4 text-xs dark:border-slate-800">
          <div>
            <div className="font-semibold text-slate-900 dark:text-white">Workspace Theme</div>
            <div className="text-slate-500 dark:text-slate-400">
              Dark Midnight Navy default or crisp light workspace
            </div>
          </div>
          <button
            type="button"
            onClick={onToggleDarkMode}
            className="rounded-lg border border-slate-200 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#0B1222] dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Current: {darkMode ? 'Dark Midnight Navy' : 'Light Mode'}
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-4 text-xs dark:border-slate-800">
          <div>
            <div className="font-semibold text-slate-900 dark:text-white">AI &amp; Persistence Providers</div>
            <div className="mt-0.5 text-slate-500 dark:text-slate-400 font-mono">
              MongoDB Atlas: {statusInfo?.mongodb_configured ? statusInfo.mongodb_db : 'Not configured'} · Gemini:{' '}
              {statusInfo?.gemini_configured ? statusInfo.gemini_model : 'Missing Key'} · Hindsight Cloud:{' '}
              {statusInfo?.hindsight_configured ? 'Synced' : 'MongoDB Stored'}
            </div>
          </div>
          <button
            type="button"
            disabled={resetting}
            onClick={() => void handleResetDemo()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-[#0B1222] dark:text-slate-200 cursor-pointer"
          >
            <RotateCcw className={`h-3.5 w-3.5 ${resetting ? 'animate-spin' : ''}`} />
            {resetting ? 'Resetting...' : 'Reset Demo Data'}
          </button>
        </div>

        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3 border-t border-slate-100 pt-4 text-xs dark:border-slate-800">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-[#0B1222]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                <Database className="h-3.5 w-3.5 text-teal-400" />
                <span>MongoDB Atlas (`/api/db-health`)</span>
              </div>
              {dbHealth?.ok ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              ) : (
                <XCircle className="h-4 w-4 text-red-400" />
              )}
            </div>
            <p className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400 break-words">
              {dbHealth === null
                ? 'Checking connection...'
                : dbHealth.ok
                ? `Connected (${dbHealth.latencyMs}ms)`
                : dbHealth.error}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-[#0B1222]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                <Sparkles className="h-3.5 w-3.5 text-teal-400" />
                <span>Gemini AI (`/api/ai-health`)</span>
              </div>
              {aiHealth?.ok ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              ) : (
                <XCircle className="h-4 w-4 text-red-400" />
              )}
            </div>
            <p className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400 break-words">
              {aiHealth === null
                ? 'Checking Gemini model...'
                : aiHealth.ok
                ? `${aiHealth.model} OK (${aiHealth.latencyMs}ms)`
                : aiHealth.error}
            </p>
          </div>
        </div>
      </div>

      {weights && (
        <form
          onSubmit={handleSave}
          className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 dark:border-slate-800/80 dark:bg-[#0F172A]"
        >
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Explainable Risk Engine Weights
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Configurable deterministic scoring weights (risk signals requiring verification, not fraud probabilities)
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            {(
              [
                ['bank_mismatch', 'Bank Mismatch Weight'],
                ['duplicate_invoice', 'Duplicate Invoice Weight'],
                ['amount_anomaly', 'Price / Amount Weight'],
                ['payment_term_deviation', 'Payment Terms Weight'],
                ['calculation_discrepancy', 'Tax / Math Weight'],
                ['vendor_verification', 'Unknown Vendor Weight'],
                ['po_grn_mismatch', '3-Way Match Weight'],
                ['medium_risk_threshold', 'Medium Threshold'],
                ['high_risk_threshold', 'High Threshold'],
              ] as Array<[keyof RiskWeightsConfig, string]>
            ).map(([key, label]) => (
              <label key={key} className="block">
                <span className="text-slate-600 dark:text-slate-400">{label}</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={weights[key]}
                  onChange={(e) => setWeights({ ...weights, [key]: Number(e.target.value) })}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 font-mono dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
                />
              </label>
            ))}
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-teal-600 dark:hover:bg-teal-500"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : 'Save Risk Weights'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
