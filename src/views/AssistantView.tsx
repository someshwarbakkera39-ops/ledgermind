import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Brain,
  FileText,
  Loader2,
  MessageSquarePlus,
  MessageSquareText,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  api,
  type AssistantEvidenceItem,
  type ChatHistoryTurn,
  type StoredChatThread,
} from '../services/api';
import type { InvoiceRecord } from '../types/ap';
import { MarkdownMessage } from '../components/MarkdownMessage';

interface AssistantViewProps {
  activeInvoiceId: string | null;
  memoryEnabled: boolean;
  onOpenInvoice: (invoiceId: string) => void;
}

interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  streaming?: boolean;
  evidence?: AssistantEvidenceItem[];
  tools_used?: string[];
}

const STARTER_PROMPTS = [
  'Why was this invoice flagged?',
  'Summarize vendor risk',
  'Explain three-way matching',
  'Which invoices need review?',
];

export function AssistantView({ activeInvoiceId, memoryEnabled, onOpenInvoice }: AssistantViewProps) {
  const { user } = useAuth();
  const [threads, setThreads] = useState<StoredChatThread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [loadingThreads, setLoadingThreads] = useState(false);

  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [selectedContextInvoiceId, setSelectedContextInvoiceId] = useState<string>(activeInvoiceId || '');
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);

  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [errorState, setErrorState] = useState<{ message: string; retryText: string } | null>(null);

  // Track exact mobile visual viewport height so soft keyboard never hides composer
  const [viewportStyleHeight, setViewportStyleHeight] = useState<number | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLFormElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setSelectedContextInvoiceId(activeInvoiceId || '');
  }, [activeInvoiceId]);

  useEffect(() => {
    api
      .getInvoices({ limit: 50 })
      .then((res) => setInvoices(res.items))
      .catch(() => {});
  }, []);

  // visualViewport listener for iOS & Android virtual keyboard resize
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;

    const updateViewport = () => {
      // Subtract header height (56px) + outer main padding (~16px on mobile, 32-48px desktop)
      const isDesktop = window.innerWidth >= 1024;
      const chromeOffset = isDesktop ? 104 : window.innerWidth >= 640 ? 88 : 72;
      const available = Math.max(260, Math.floor(vv.height - chromeOffset));
      setViewportStyleHeight(available);

      // Keep newest message & composer visible whenever keyboard opens
      if (vv.height < window.innerHeight - 80) {
        requestAnimationFrame(() => {
          messagesEndRef.current?.scrollIntoView({ block: 'end' });
          composerRef.current?.scrollIntoView({ block: 'nearest' });
        });
      }
    };

    updateViewport();
    vv.addEventListener('resize', updateViewport);
    vv.addEventListener('scroll', updateViewport);
    window.addEventListener('resize', updateViewport);
    return () => {
      vv.removeEventListener('resize', updateViewport);
      vv.removeEventListener('scroll', updateViewport);
      window.removeEventListener('resize', updateViewport);
    };
  }, []);

  const refreshThreads = async () => {
    if (!user) return;
    setLoadingThreads(true);
    try {
      const res = await api.getChats();
      setThreads(res.items);
    } catch (err) {
      console.warn('Unable to load saved chat threads:', err instanceof Error ? err.message : err);
    } finally {
      setLoadingThreads(false);
    }
  };

  useEffect(() => {
    if (user?.uid) {
      void refreshThreads();
    }
  }, [user?.uid]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
    messagesEndRef.current?.scrollIntoView({ block: 'end' });
  }, [turns, streaming, errorState]);

  // Auto-grow textarea up to ~4 lines (max 112px)
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [input]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleComposerFocus = () => {
    setTimeout(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      }
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      composerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 150);
  };

  const handleSelectThread = async (thread: StoredChatThread) => {
    if (!user || streaming) return;
    setErrorState(null);
    setActiveThreadId(thread.id);
    setMobilePanelOpen(false);
    if (thread.activeInvoiceId) {
      setSelectedContextInvoiceId(thread.activeInvoiceId);
    }
    try {
      const detail = await api.getChat(thread.id);
      setTurns(
        detail.messages.map((m) => ({
          id: m.id,
          role: m.role,
          text: m.content,
        }))
      );
    } catch (err) {
      setErrorState({
        message: err instanceof Error ? err.message : 'Unable to load conversation messages.',
        retryText: '',
      });
    }
  };

  const handleNewChat = () => {
    abortRef.current?.abort();
    setStreaming(false);
    setActiveThreadId(null);
    setTurns([]);
    setErrorState(null);
    setMobilePanelOpen(false);
  };

  const handleDeleteThread = async (e: React.MouseEvent, threadId: string) => {
    e.stopPropagation();
    if (!user || streaming) return;
    try {
      await api.deleteChat(threadId);
      setThreads((prev) => prev.filter((t) => t.id !== threadId));
      if (activeThreadId === threadId) {
        setActiveThreadId(null);
        setTurns([]);
      }
    } catch (err) {
      setErrorState({
        message: err instanceof Error ? err.message : 'Failed to delete chat thread.',
        retryText: '',
      });
    }
  };

  const sendMessage = async (overrideText?: string, isRetry = false) => {
    const q = (overrideText ?? input).trim();
    if (!q || streaming || !user) return;
    if (!overrideText && !isRetry) setInput('');
    setErrorState(null);
    setMobilePanelOpen(false);

    const historyForRequest: ChatHistoryTurn[] = turns
      .filter((t) => !t.streaming && t.text.trim().length > 0)
      .slice(-20)
      .map((t) => ({ role: t.role, content: t.text }));

    const userTurnId = `u-${Date.now()}`;
    const assistantTurnId = `a-${Date.now() + 1}`;
    const priorTurnCount = turns.length;

    setTurns((prev) => {
      const base = isRetry ? prev.filter((t) => t.id !== prev[prev.length - 1]?.id || t.role !== 'user') : prev;
      return [
        ...base,
        { id: userTurnId, role: 'user', text: q },
        { id: assistantTurnId, role: 'assistant', text: '', streaming: true },
      ];
    });

    setStreaming(true);
    const controller = new AbortController();
    abortRef.current = controller;

    let streamMeta: { evidence: AssistantEvidenceItem[]; tools_used: string[] } = {
      evidence: [],
      tools_used: [],
    };

    try {
      const fullAnswer = await api.streamAssistantChat({
        message: q,
        history: historyForRequest,
        invoice_id: selectedContextInvoiceId || null,
        memory_enabled: memoryEnabled,
        signal: controller.signal,
        onMeta: (meta) => {
          streamMeta = meta;
          setTurns((prev) =>
            prev.map((t) =>
              t.id === assistantTurnId ? { ...t, evidence: meta.evidence, tools_used: meta.tools_used } : t
            )
          );
        },
        onDelta: (chunk) => {
          setTurns((prev) =>
            prev.map((t) => (t.id === assistantTurnId ? { ...t, text: t.text + chunk } : t))
          );
        },
      });

      setTurns((prev) =>
        prev.map((t) =>
          t.id === assistantTurnId
            ? {
                ...t,
                text: fullAnswer,
                streaming: false,
                evidence: streamMeta.evidence,
                tools_used: streamMeta.tools_used,
              }
            : t
        )
      );

      // Persist completed turn to MongoDB Atlas chats collection
      try {
        let threadId = activeThreadId;
        if (!threadId) {
          const created = await api.createChat({
            title: q.slice(0, 70),
            activeInvoiceId: selectedContextInvoiceId || null,
          });
          threadId = created.id;
          setActiveThreadId(created.id);
        }
        await api.saveChatTurn(threadId, {
          userText: q,
          assistantText: fullAnswer,
          invoiceId: selectedContextInvoiceId || null,
          newTitle: priorTurnCount === 0 ? q.slice(0, 70) : undefined,
        });
        void refreshThreads();
      } catch (saveErr) {
        console.warn('Chat thread persistence skipped:', saveErr instanceof Error ? saveErr.message : saveErr);
      }
    } catch (err) {
      // Remove empty streaming placeholder turn and expose Retry UI (never show fake answer)
      setTurns((prev) => prev.filter((t) => t.id !== assistantTurnId));
      setErrorState({
        message: err instanceof Error ? err.message : 'Unable to reach Gemini AI Assistant.',
        retryText: q,
      });
    } finally {
      setStreaming(false);
    }
  };

  const sidebarContent = (
    <div className="space-y-3 sm:space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4 dark:border-slate-800/80 dark:bg-[#0F172A] space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <FileText className="h-4 w-4 text-teal-500" />
            <span>Invoice Context</span>
          </div>
          <button
            type="button"
            onClick={handleNewChat}
            className="inline-flex items-center gap-1.5 rounded-lg border border-teal-500/40 bg-teal-500/10 px-2.5 py-1 text-xs font-medium text-teal-700 hover:bg-teal-500/20 dark:text-teal-300 cursor-pointer"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            New chat
          </button>
        </div>

        <label className="block">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Attach an invoice for targeted audit questions
          </span>
          <select
            aria-label="Select invoice context"
            value={selectedContextInvoiceId}
            onChange={(e) => setSelectedContextInvoiceId(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs text-slate-800 focus:border-teal-500 focus:outline-none dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-slate-200"
          >
            <option value="">Auto (Highest-Risk / Latest Pending Invoice)</option>
            {invoices.map((inv) => (
              <option key={inv.id} value={inv.id}>
                {inv.invoice_no} · {inv.vendor_name} (₹{Number(inv.total_amount).toLocaleString('en-IN')} · Risk{' '}
                {inv.risk_score})
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4 dark:border-slate-800/80 dark:bg-[#0F172A]">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
          <Brain className="h-4 w-4 text-teal-500" />
          <span>Starter Prompts</span>
        </div>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Grounded in your live AP ledger, Hindsight Memory, and Gemini reasoning.
        </p>
        <div className="mt-3 space-y-2">
          {STARTER_PROMPTS.map((q) => (
            <button
              key={q}
              type="button"
              disabled={streaming}
              onClick={() => void sendMessage(q)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs font-medium text-slate-700 hover:border-teal-500 hover:bg-teal-50/40 disabled:opacity-50 transition-colors dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-200 cursor-pointer"
            >
              {q}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4 dark:border-slate-800/80 dark:bg-[#0F172A]">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-semibold text-slate-900 dark:text-white">Saved Chat History</span>
          {loadingThreads && <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-500" />}
        </div>
        {threads.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No saved chats yet. Your conversations are stored privately under your verified account.
          </p>
        ) : (
          <div className="space-y-1.5 max-h-52 overflow-y-auto">
            {threads.map((thread) => {
              const active = activeThreadId === thread.id;
              return (
                <div
                  key={thread.id}
                  onClick={() => void handleSelectThread(thread)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') void handleSelectThread(thread);
                  }}
                  className={`group flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs transition-colors cursor-pointer ${
                    active
                      ? 'border-teal-500/50 bg-teal-500/10 text-teal-800 dark:text-teal-200'
                      : 'border-slate-200/80 bg-slate-50/70 text-slate-700 hover:border-teal-500/40 dark:border-slate-800 dark:bg-[#0B1222] dark:text-slate-300'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-medium truncate">{thread.title}</div>
                    <div className="text-[10px] text-slate-500 truncate">{thread.messageCount} msgs</div>
                  </div>
                  <button
                    type="button"
                    aria-label={`Delete chat ${thread.title}`}
                    onClick={(e) => void handleDeleteThread(e, thread.id)}
                    className="rounded p-1 text-slate-400 hover:bg-red-500/15 hover:text-red-400 transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div
      className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-6 h-full min-h-0 flex-1"
      style={viewportStyleHeight ? { height: `${viewportStyleHeight}px`, maxHeight: `${viewportStyleHeight}px` } : undefined}
    >
      {/* Desktop Context & History Sidebar */}
      <div className="hidden lg:block lg:col-span-4 overflow-y-auto pr-1 min-h-0">
        {sidebarContent}
      </div>

      {/* Main Conversational Column (100dvh flex column, scrollable messages, sticky safe-area bottom composer) */}
      <div className="lg:col-span-8 flex flex-col min-h-0 h-full rounded-xl border border-slate-200 bg-white dark:border-slate-800/80 dark:bg-[#0F172A] overflow-hidden">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200 px-3 sm:px-4 py-2.5 sm:py-3 dark:border-slate-800">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobilePanelOpen((o) => !o)}
              aria-label="Toggle invoice context and chat history"
              className="lg:hidden flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {mobilePanelOpen ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
            </button>
            <MessageSquareText className="h-4 w-4 text-teal-500 shrink-0" />
            <span className="font-display text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate">
              AI Finance Assistant
            </span>
          </div>
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <span className="hidden sm:inline font-mono text-[11px] text-slate-500">
              Memory: {memoryEnabled ? 'ON' : 'OFF'}
            </span>
            <button
              type="button"
              onClick={handleNewChat}
              className="inline-flex items-center gap-1 rounded-lg border border-teal-500/30 bg-teal-500/10 px-2.5 py-1 text-xs font-medium text-teal-600 hover:bg-teal-500/20 dark:text-teal-400 cursor-pointer whitespace-nowrap"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              <span>New chat</span>
            </button>
          </div>
        </div>

        {/* Collapsible Mobile Context / History Drawer */}
        {mobilePanelOpen && (
          <div className="lg:hidden shrink-0 max-h-[48vh] overflow-y-auto border-b border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-[#0B1222]">
            {sidebarContent}
          </div>
        )}

        {/* Scrollable Message List */}
        <div
          ref={scrollRef}
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 sm:p-4 space-y-3 sm:space-y-4"
        >
          {turns.length === 0 && (
            <div className="space-y-3">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 sm:p-4 text-xs leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-[#0B1222] dark:text-slate-300">
                <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white mb-1.5">
                  <Sparkles className="h-4 w-4 text-teal-400" />
                  <span>LedgerMind Assistant Ready</span>
                </div>
                Ask about flagged invoices, GST &amp; tax calculations, three-way matching, vendor bank changes, cash
                flow, or general accounting operations. Responses stream live and stay grounded in your verified records.
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 lg:hidden">
                {STARTER_PROMPTS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={streaming}
                    onClick={() => void sendMessage(q)}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs font-medium text-slate-700 hover:border-teal-500 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-200"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}

          {turns.map((t) => (
            <div key={t.id} className={`flex flex-col ${t.role === 'user' ? 'items-end' : 'items-start'}`}>
              <div
                className={`max-w-[92%] sm:max-w-[88%] rounded-xl px-3.5 sm:px-4 py-2.5 sm:py-3 text-xs leading-relaxed ${
                  t.role === 'user'
                    ? 'bg-slate-900 text-white dark:bg-teal-700'
                    : 'border border-slate-200 bg-slate-50 text-slate-800 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-200'
                }`}
              >
                {t.role === 'user' ? (
                  <div className="whitespace-pre-wrap break-words">{t.text}</div>
                ) : t.text ? (
                  <MarkdownMessage content={t.text} />
                ) : (
                  <div className="flex items-center gap-2 text-slate-400">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-400" />
                    <span>Analyzing ledger records and streaming response...</span>
                  </div>
                )}

                {t.streaming && t.text && (
                  <span className="inline-block ml-1 h-3 w-1.5 animate-pulse bg-teal-400 align-middle" />
                )}

                {t.tools_used && t.tools_used.length > 0 && !t.streaming && (
                  <div className="mt-2 pt-2 border-t border-slate-200/70 font-mono text-[10px] text-slate-500 dark:border-slate-700 dark:text-slate-400 break-words">
                    Grounded tools: {t.tools_used.join(' · ')}
                  </div>
                )}
              </div>

              {t.evidence && t.evidence.length > 0 && !t.streaming && (
                <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2 max-w-[92%] sm:max-w-[88%] w-full">
                  {t.evidence.map((ev, i) => (
                    <button
                      key={`${ev.id}-${i}`}
                      type="button"
                      onClick={() => {
                        if (ev.type === 'invoice' || ev.type === 'anomaly') onOpenInvoice(ev.id);
                      }}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-2.5 text-left hover:border-teal-500 dark:border-slate-800/80 dark:bg-[#0F172A] cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold text-slate-900 dark:text-white truncate">
                          {ev.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{ev.detail}</div>
                      </div>
                      {(ev.type === 'invoice' || ev.type === 'anomaly') && (
                        <ArrowRight className="h-3.5 w-3.5 shrink-0 text-teal-500" />
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}

          {errorState && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/40 bg-red-950/25 p-3 text-xs text-red-200">
              <div className="flex items-start gap-2 min-w-0 flex-1">
                <AlertCircle className="h-4 w-4 shrink-0 text-red-400 mt-0.5" />
                <span className="break-words">{errorState.message}</span>
              </div>
              {errorState.retryText && (
                <button
                  type="button"
                  onClick={() => void sendMessage(errorState.retryText, true)}
                  className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500 shrink-0 cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" /> Retry
                </button>
              )}
            </div>
          )}

          <div ref={messagesEndRef} className="h-1" />
        </div>

        {/* Sticky Bottom Composer with Safe-Area Padding & Auto-Expanding Textarea */}
        <form
          ref={composerRef}
          onSubmit={(e) => {
            e.preventDefault();
            void sendMessage();
          }}
          className="sticky bottom-0 shrink-0 flex items-end gap-2 border-t border-slate-200 bg-white px-2.5 sm:px-3 pt-2.5 pb-[max(0.65rem,env(safe-area-inset-bottom))] dark:border-slate-800 dark:bg-[#0F172A]"
        >
          <textarea
            ref={textareaRef}
            rows={1}
            value={input}
            onFocus={handleComposerFocus}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void sendMessage();
              }
            }}
            placeholder="Ask LedgerMind Assistant..."
            aria-label="Message LedgerMind Assistant"
            className="flex-1 min-h-[44px] max-h-28 resize-none overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-[16px] sm:text-xs leading-snug text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:outline-none dark:border-slate-700/80 dark:bg-[#0B1222] dark:text-white"
          />
          <button
            type="submit"
            disabled={streaming || !input.trim()}
            aria-label="Send message"
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 sm:px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-teal-600 dark:hover:bg-teal-500 cursor-pointer whitespace-nowrap"
          >
            {streaming ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            <span className="hidden sm:inline">{streaming ? 'Streaming' : 'Send'}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
