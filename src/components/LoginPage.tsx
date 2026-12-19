import React from 'react';
import { Activity, AlertCircle, Loader2, ShieldCheck } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

export function LoginPage() {
  const { signInWithGoogle, signingIn, error, clearError } = useAuth();

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#070D1A] text-slate-100 px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-slate-800/90 bg-[#0F172A] p-8 shadow-2xl">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-500/15 border border-teal-500/30 text-teal-400">
            <Activity className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-display text-xl font-bold tracking-tight text-white">LedgerMind</h1>
            <p className="text-xs text-slate-400">Hindsight AP Agent</p>
          </div>
        </div>

        <div className="mt-6 border-t border-slate-800/80 pt-6">
          <h2 className="font-display text-base font-semibold text-white">Sign in to your audit workspace</h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
            AI-powered invoice extraction, persistent vendor memory, and explainable anomaly detection for finance teams.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-5 flex items-start gap-2.5 rounded-xl border border-red-500/40 bg-red-950/30 p-3.5 text-xs text-red-200"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-red-400 mt-0.5" />
            <div className="flex-1 leading-relaxed">{error}</div>
            <button
              type="button"
              onClick={clearError}
              className="text-[11px] font-medium text-red-300 hover:text-white"
            >
              Dismiss
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={() => void signInWithGoogle()}
          disabled={signingIn}
          className="mt-6 flex w-full items-center justify-center gap-3 rounded-xl border border-slate-700 bg-white px-4 py-3 text-sm font-semibold text-slate-900 shadow-sm hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500/60 disabled:opacity-60 transition-colors cursor-pointer"
        >
          {signingIn ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin text-slate-700" />
              <span>Verifying Google Account...</span>
            </>
          ) : (
            <>
              <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-8.97z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
                />
              </svg>
              <span>Continue with Google</span>
            </>
          )}
        </button>

        <div className="mt-6 flex items-center gap-2 rounded-lg border border-slate-800/80 bg-[#091020] px-3 py-2.5 text-[11px] text-slate-400">
          <ShieldCheck className="h-4 w-4 shrink-0 text-teal-400" />
          <span>Access requires a verified Google email address and server-verified session token.</span>
        </div>
      </div>
    </div>
  );
}
