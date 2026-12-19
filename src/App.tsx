import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Sidebar, type NavTab } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { ToastContainer, type ToastMessage } from './components/Toast';
import { OverviewView } from './views/OverviewView';
import { InvoiceIntelligenceView } from './views/InvoiceIntelligenceView';
import { InvoiceInvestigationView } from './views/InvoiceInvestigationView';
import { VendorIntelligenceView } from './views/VendorIntelligenceView';
import { RiskAnomalyCenterView } from './views/RiskAnomalyCenterView';
import { HindsightMemoryView } from './views/HindsightMemoryView';
import { AssistantView } from './views/AssistantView';
import { ReviewApprovalsView } from './views/ReviewApprovalsView';
import { AuditHistoryView } from './views/AuditHistoryView';
import { VendorNetwork3DView } from './views/VendorNetwork3DView';
import { SettingsView } from './views/SettingsView';
import { Activity, Loader2 } from 'lucide-react';
import { useAuth } from './contexts/AuthContext';
import { LoginPage } from './components/LoginPage';
import { api } from './services/api';
import type { AnomalyFlag } from './types/ap';

export default function App() {
  const { user, loading: authLoading } = useAuth();
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string>('SCEN-02-SUSPICIOUS');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [memoryEnabled, setMemoryEnabled] = useState(true);
  const [darkMode, setDarkMode] = useState(true);
  const [globalSearch, setGlobalSearch] = useState('');
  const [ledgerFilter, setLedgerFilter] = useState<
    { riskLevel?: string; status?: string; vendorId?: string; search?: string } | undefined
  >(undefined);
  const [alerts, setAlerts] = useState<Array<AnomalyFlag & { invoice_no?: string; vendor_name?: string }>>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const addToast = (type: 'success' | 'error' | 'info', title: string, detail?: string) => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((prev) => [...prev, { id, type, title, detail }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  };

  const refreshAlerts = () => {
    if (!user) return;
    api
      .getAnomalies({ status: 'open' })
      .then((res) => setAlerts(res.items))
      .catch(() => {});
  };

  useEffect(() => {
    if (user) {
      refreshAlerts();
    } else {
      setAlerts([]);
    }
  }, [user?.uid]);

  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [darkMode]);

  const handleOpenInvoice = (invoiceId: string) => {
    setSelectedInvoiceId(invoiceId);
    setLedgerFilter(undefined);
    setActiveTab('investigation');
  };

  const handleNavigateFilteredInvoices = (filter: { riskLevel?: string; status?: string; vendorId?: string }) => {
    setLedgerFilter(filter);
    setActiveTab('invoices');
  };

  const handleGlobalSearchSubmit = () => {
    setLedgerFilter({ search: globalSearch });
    setActiveTab('invoices');
  };

  if (authLoading) {
    return (
      <div className="min-h-[100dvh] flex flex-col items-center justify-center bg-[#070D1A] text-slate-200 gap-3">
        <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-teal-500/15 border border-teal-500/30 text-teal-400">
          <Activity className="h-6 w-6" />
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin text-teal-400" />
          <span>Verifying secure LedgerMind session...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return <LoginPage />;
  }

  const openAlertsCount = alerts.filter((a) => a.status === 'open').length;
  const isAssistantView = activeTab === 'assistant';

  return (
    <div
      className={`flex bg-slate-50 text-slate-900 dark:bg-[#070D1A] dark:text-slate-100 ${
        isAssistantView ? 'h-[100dvh] overflow-hidden' : 'min-h-screen'
      }`}
    >
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        openAlertsCount={openAlertsCount}
      />

      <div className={`flex flex-1 flex-col min-w-0 ${isAssistantView ? 'h-full min-h-0 overflow-hidden' : ''}`}>
        <TopBar
          activeTab={activeTab}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          globalSearch={globalSearch}
          onGlobalSearchChange={setGlobalSearch}
          onGlobalSearchSubmit={handleGlobalSearchSubmit}
          memoryEnabled={memoryEnabled}
          onToggleMemory={() => {
            setMemoryEnabled((m) => {
              const next = !m;
              addToast(
                'info',
                `Hindsight Memory turned ${next ? 'ON' : 'OFF'}`,
                next
                  ? 'Evaluating invoices with historical baselines and learned reviewer exceptions.'
                  : 'Stateless evaluation mode active — learned reviewer overrides disabled.'
              );
              return next;
            });
          }}
          darkMode={darkMode}
          onToggleDarkMode={() => setDarkMode((d) => !d)}
          alerts={alerts}
          onSelectInvoice={handleOpenInvoice}
        />

        <main
          className={
            isAssistantView
              ? 'flex-1 min-h-0 flex flex-col p-2 sm:p-4 lg:p-6 overflow-hidden'
              : 'flex-1 p-4 lg:p-6'
          }
        >
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16 }}
              className={isAssistantView ? 'flex-1 min-h-0 flex flex-col h-full' : undefined}
            >
              {activeTab === 'overview' && (
                <OverviewView
                  onOpenInvoice={handleOpenInvoice}
                  onNavigateFilteredInvoices={handleNavigateFilteredInvoices}
                />
              )}
              {activeTab === 'invoices' && (
                <InvoiceIntelligenceView
                  selectedInvoiceId={selectedInvoiceId}
                  onOpenInvestigation={handleOpenInvoice}
                  memoryEnabled={memoryEnabled}
                  initialFilter={ledgerFilter}
                  onToast={addToast}
                  onDataChanged={refreshAlerts}
                />
              )}
              {activeTab === 'investigation' && (
                <InvoiceInvestigationView
                  selectedInvoiceId={selectedInvoiceId}
                  onSelectInvoiceId={setSelectedInvoiceId}
                  onBackToLedger={() => setActiveTab('invoices')}
                  memoryEnabled={memoryEnabled}
                  onToggleMemory={() => setMemoryEnabled((m) => !m)}
                  onToast={addToast}
                  onDataChanged={refreshAlerts}
                />
              )}
              {activeTab === 'vendors' && <VendorIntelligenceView onOpenInvoice={handleOpenInvoice} />}
              {activeTab === 'anomalies' && <RiskAnomalyCenterView onOpenInvoice={handleOpenInvoice} />}
              {activeTab === 'memory' && <HindsightMemoryView onToast={addToast} />}
              {activeTab === 'assistant' && (
                <AssistantView
                  activeInvoiceId={selectedInvoiceId}
                  memoryEnabled={memoryEnabled}
                  onOpenInvoice={handleOpenInvoice}
                />
              )}
              {activeTab === 'review' && (
                <ReviewApprovalsView
                  onOpenInvoice={handleOpenInvoice}
                  onToast={addToast}
                  onDataChanged={refreshAlerts}
                />
              )}
              {activeTab === 'audit' && <AuditHistoryView />}
              {activeTab === 'network' && <VendorNetwork3DView onOpenInvoice={handleOpenInvoice} />}
              {activeTab === 'settings' && (
                <SettingsView
                  darkMode={darkMode}
                  onToggleDarkMode={() => setDarkMode((d) => !d)}
                  onToast={addToast}
                  onDataChanged={refreshAlerts}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}
