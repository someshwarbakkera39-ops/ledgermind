import React, { useState } from 'react';
import { Bell, Brain, ChevronDown, LogOut, Menu, Moon, Search, ShieldCheck, Sun } from 'lucide-react';
import { NAV_ITEMS, type NavTab } from './Sidebar';
import type { AnomalyFlag } from '../types/ap';
import { useAuth } from '../contexts/AuthContext';

interface TopBarProps {
  activeTab: NavTab;
  onOpenMobileMenu: () => void;
  globalSearch: string;
  onGlobalSearchChange: (val: string) => void;
  onGlobalSearchSubmit: () => void;
  memoryEnabled: boolean;
  onToggleMemory: () => void;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  alerts: Array<AnomalyFlag & { invoice_no?: string; vendor_name?: string }>;
  onSelectInvoice: (invoiceId: string) => void;
}

export function TopBar({
  activeTab,
  onOpenMobileMenu,
  globalSearch,
  onGlobalSearchChange,
  onGlobalSearchSubmit,
  memoryEnabled,
  onToggleMemory,
  darkMode,
  onToggleDarkMode,
  alerts,
  onSelectInvoice,
}: TopBarProps) {
  const { user, logout } = useAuth();
  const [notifOpen, setNotifOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const currentItem = NAV_ITEMS.find((n) => n.id === activeTab);
  const openAlerts = alerts.filter((a) => a.status === 'open');

  const displayName = user?.displayName || user?.email?.split('@')[0] || 'Finance Reviewer';
  const email = user?.email || '';
  const initials = displayName
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-2 sm:gap-4 border-b border-slate-200 bg-white px-2.5 sm:px-4 lg:px-6 dark:border-slate-800/80 dark:bg-[#0B1222]/95">
      <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          <Menu className="h-4 w-4" />
        </button>
        <div className="flex items-center gap-2 text-sm min-w-0">
          <span className="hidden sm:inline text-slate-500 dark:text-slate-400 whitespace-nowrap">LedgerMind</span>
          <span className="hidden sm:inline text-slate-300 dark:text-slate-700">/</span>
          <h1 className="font-display text-xs sm:text-base font-semibold text-slate-900 dark:text-white truncate">
            {currentItem ? `${currentItem.index}. ${currentItem.label}` : 'Executive Dashboard'}
          </h1>
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          onGlobalSearchSubmit();
        }}
        className="hidden md:flex flex-1 max-w-md items-center relative"
      >
        <Search className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400" />
        <input
          type="search"
          value={globalSearch}
          onChange={(e) => onGlobalSearchChange(e.target.value)}
          placeholder="Search invoice #, vendor, or PO..."
          aria-label="Search invoices and vendors"
          className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:outline-none dark:border-slate-700/80 dark:bg-[#11192C] dark:text-slate-100 dark:focus:border-teal-400"
        />
      </form>

      <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
        <button
          type="button"
          onClick={onToggleMemory}
          aria-pressed={memoryEnabled}
          className={`flex items-center gap-1.5 sm:gap-2 rounded-lg border px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
            memoryEnabled
              ? 'border-teal-600 bg-teal-50 text-teal-800 hover:bg-teal-100 dark:border-teal-500/50 dark:bg-teal-500/15 dark:text-teal-300 dark:hover:bg-teal-500/25'
              : 'border-slate-300 bg-slate-100 text-slate-600 hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400'
          }`}
        >
          <Brain className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden sm:inline">Hindsight Memory: {memoryEnabled ? 'ON' : 'OFF'}</span>
          <span className="sm:hidden">{memoryEnabled ? 'Mem ON' : 'Mem OFF'}</span>
        </button>

        <button
          type="button"
          onClick={onToggleDarkMode}
          aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 transition-colors dark:border-slate-700/80 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>

        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setNotifOpen((prev) => !prev);
              setUserMenuOpen(false);
            }}
            aria-label="Toggle alerts notifications"
            className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 transition-colors dark:border-slate-700/80 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Bell className="h-4 w-4" />
            {openAlerts.length > 0 && (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded bg-red-600 px-1 font-mono text-[10px] font-semibold text-white tabular-nums">
                {openAlerts.length}
              </span>
            )}
          </button>

          {notifOpen && (
            <div className="absolute right-0 mt-2 w-72 sm:w-80 rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700/80 dark:bg-[#0F172A] z-50">
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5 dark:border-slate-800">
                <span className="text-xs font-semibold text-slate-900 dark:text-white">
                  Open Anomaly Alerts ({openAlerts.length})
                </span>
                <button
                  type="button"
                  onClick={() => setNotifOpen(false)}
                  className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
                >
                  Close
                </button>
              </div>
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
                {openAlerts.length === 0 ? (
                  <div className="p-4 text-xs text-slate-500">All anomaly alerts have been reviewed.</div>
                ) : (
                  openAlerts.slice(0, 6).map((alert) => (
                    <button
                      key={alert.id}
                      type="button"
                      onClick={() => {
                        onSelectInvoice(alert.invoice_id);
                        setNotifOpen(false);
                      }}
                      className="w-full px-4 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
                    >
                      <div className="flex items-center justify-between text-xs font-medium">
                        <span className="text-slate-900 dark:text-slate-100">{alert.category}</span>
                        <span
                          className={`font-mono ${
                            alert.severity === 'HIGH'
                              ? 'text-red-600 dark:text-red-400'
                              : alert.severity === 'MEDIUM'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-500'
                          }`}
                        >
                          {alert.severity}
                        </span>
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                        {alert.invoice_no} · {alert.vendor_name}
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        <div className="relative pl-1 sm:pl-2 border-l border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => {
              setUserMenuOpen((prev) => !prev);
              setNotifOpen(false);
            }}
            aria-label="Open account menu"
            className="flex items-center gap-1.5 sm:gap-2 rounded-lg px-1 py-1 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer"
          >
            {user?.photoURL ? (
              <img
                src={user.photoURL}
                alt={displayName}
                referrerPolicy="no-referrer"
                className="h-8 w-8 rounded-lg object-cover border border-teal-500/30 shrink-0"
              />
            ) : (
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-xs font-semibold text-white dark:bg-teal-500/20 dark:text-teal-300 dark:border dark:border-teal-500/30">
                {initials}
              </div>
            )}
            <div className="hidden sm:block text-left leading-tight max-w-[150px]">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {displayName}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{email}</div>
            </div>
            <ChevronDown className="hidden sm:block h-3.5 w-3.5 text-slate-400" />
          </button>

          {userMenuOpen && (
            <div className="absolute right-0 mt-2 w-64 rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700/80 dark:bg-[#0F172A] z-50 overflow-hidden">
              <div className="p-3.5 border-b border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-2.5">
                  {user?.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt={displayName}
                      referrerPolicy="no-referrer"
                      className="h-9 w-9 rounded-lg object-cover border border-teal-500/30 shrink-0"
                    />
                  ) : (
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-teal-500/20 text-xs font-semibold text-teal-300">
                      {initials}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {displayName}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{email}</div>
                  </div>
                </div>
                <div className="mt-2.5 flex items-center gap-1.5 text-[11px] text-emerald-500 font-medium">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>Verified Google Account</span>
                </div>
              </div>
              <div className="p-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setUserMenuOpen(false);
                    void logout();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30 transition-colors cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Logout</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
