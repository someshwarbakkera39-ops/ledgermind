import React from 'react';
import {
  Activity,
  Brain,
  Building2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  FileSearch,
  History,
  LayoutDashboard,
  MessageSquareText,
  Microscope,
  Network,
  Settings,
  ShieldAlert,
  X,
} from 'lucide-react';

export type NavTab =
  | 'overview'
  | 'invoices'
  | 'investigation'
  | 'vendors'
  | 'anomalies'
  | 'memory'
  | 'assistant'
  | 'review'
  | 'audit'
  | 'network'
  | 'settings';

export const NAV_ITEMS: Array<{
  id: NavTab;
  index: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'overview', index: '01', label: 'Executive Dashboard', icon: LayoutDashboard },
  { id: 'invoices', index: '02', label: 'Invoice Intelligence', icon: FileSearch },
  { id: 'investigation', index: '03', label: 'Invoice Investigation', icon: Microscope },
  { id: 'vendors', index: '04', label: 'Vendor Intelligence', icon: Building2 },
  { id: 'anomalies', index: '05', label: 'Risk & Anomaly Center', icon: ShieldAlert },
  { id: 'memory', index: '06', label: 'Hindsight Memory', icon: Brain },
  { id: 'assistant', index: '07', label: 'AI Finance Assistant', icon: MessageSquareText },
  { id: 'review', index: '08', label: 'Review & Approvals', icon: ClipboardCheck },
  { id: 'audit', index: '09', label: 'Audit History', icon: History },
  { id: 'network', index: '10', label: 'Vendor Network 3D', icon: Network },
  { id: 'settings', index: '11', label: 'Settings', icon: Settings },
];

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  openAlertsCount: number;
}

export function Sidebar({
  activeTab,
  onSelectTab,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  openAlertsCount,
}: SidebarProps) {
  const navContent = (
    <div className="flex h-full flex-col bg-[#091020] text-slate-200 select-none">
      <div className="flex h-14 items-center justify-between border-b border-slate-800/80 px-4">
        <div className="flex items-center gap-2.5 overflow-hidden">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-teal-500/15 border border-teal-500/30 text-teal-400">
            <Activity className="h-4 w-4" />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <span className="font-display block text-sm font-semibold tracking-tight text-white whitespace-nowrap">
                LedgerMind
              </span>
              <span className="block text-[10px] text-slate-400 whitespace-nowrap">
                Hindsight AP Agent
              </span>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="hidden lg:flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-1" aria-label="Primary Navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                onCloseMobile();
              }}
              title={collapsed ? item.label : undefined}
              className={`group flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-teal-500/15 text-teal-300 border border-teal-500/25'
                  : 'border border-transparent text-slate-300 hover:bg-slate-800/70 hover:text-white'
              }`}
            >
              <Icon
                className={`h-4 w-4 shrink-0 ${
                  active ? 'text-teal-400' : 'text-slate-400 group-hover:text-slate-200'
                }`}
              />
              {!collapsed && (
                <>
                  <span className="flex-1 truncate text-left">{item.label}</span>
                  {item.id === 'anomalies' && openAlertsCount > 0 && (
                    <span className="font-mono text-[11px] tabular-nums text-amber-300">
                      {openAlertsCount}
                    </span>
                  )}
                </>
              )}
            </button>
          );
        })}
      </nav>

      {!collapsed && (
        <div className="border-t border-slate-800/80 px-4 py-3 text-xs text-slate-400">
          <div className="font-medium text-slate-300">SmartTech Solutions AP</div>
          <div className="mt-0.5 text-[11px] text-slate-500 truncate">
            Verified Session · MongoDB + Auth
          </div>
        </div>
      )}
    </div>
  );

  return (
    <>
      <aside
        className={`hidden lg:block shrink-0 border-r border-slate-800/80 transition-[width] duration-200 ${
          collapsed ? 'w-16' : 'w-60'
        }`}
      >
        {navContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-slate-950/75" onClick={onCloseMobile} />
          <div className="relative z-10 w-64 max-w-[82vw] h-full shadow-2xl">{navContent}</div>
        </div>
      )}
    </>
  );
}
