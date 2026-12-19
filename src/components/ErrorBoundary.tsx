import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let display = error.message || 'An unexpected application error occurred.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string; path?: string };
      if (parsed && parsed.error) {
        display = `${parsed.error}${parsed.path ? ` (${parsed.operationType || 'op'} on ${parsed.path})` : ''}`;
      }
    } catch {
      // Plain error message
    }
    return { hasError: true, message: display };
  }

  componentDidCatch(error: Error) {
    console.error('Uncaught UI Error:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#070D1A] text-slate-100 p-6">
          <div className="max-w-md w-full rounded-2xl border border-red-500/30 bg-[#0F172A] p-6 space-y-4">
            <div className="flex items-center gap-2.5 text-red-400">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <h2 className="font-display text-base font-semibold text-white">Workspace Error</h2>
            </div>
            <p className="text-xs leading-relaxed text-slate-300">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-500"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Reload LedgerMind
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
