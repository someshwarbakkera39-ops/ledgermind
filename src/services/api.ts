import { auth } from '../lib/firebase';
import type {
  AnomalyFlag,
  AuditLog,
  DashboardSummary,
  InvoiceRecord,
  MemoryType,
  ReviewCase,
  RiskWeightsConfig,
  Vendor,
  VendorMemory,
} from '../types/ap';

const API_BASE = import.meta.env.VITE_API_BASE_URL || '';

async function getBearerHeader(skipAuth = false): Promise<Record<string, string>> {
  if (skipAuth) return {};
  const user = auth.currentUser;
  if (!user) {
    throw new Error('401 Authentication required. Please sign in with Google.');
  }
  const token = await user.getIdToken();
  return { Authorization: `Bearer ${token}` };
}

async function request<T>(path: string, init?: RequestInit, skipAuth = false): Promise<T> {
  const authHeader = await getBearerHeader(skipAuth);
  const mergedHeaders = new Headers(init?.headers || {});
  for (const [k, v] of Object.entries(authHeader)) {
    mergedHeaders.set(k, v);
  }
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: mergedHeaders,
  });
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) {
    const message =
      typeof data === 'object' && data && 'error' in data
        ? String(data.error)
        : res.status === 401
        ? '401 Login expired. Please sign in again.'
        : `Request failed (${res.status})`;
    throw new Error(message);
  }
  return data as T;
}

export interface AssistantEvidenceItem {
  type: 'invoice' | 'anomaly' | 'memory' | 'vendor';
  id: string;
  title: string;
  detail: string;
  tag: string;
}

export interface ChatHistoryTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface StoredChatThread {
  id: string;
  uid: string;
  title: string;
  activeInvoiceId?: string;
  messageCount: number;
  lastMessagePreview: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface StoredChatMessage {
  id: string;
  uid: string;
  chatId: string;
  role: 'user' | 'assistant';
  content: string;
  invoiceId?: string;
  createdAtMs: number;
}

export const api = {
  getHealth() {
    return request<{
      status: string;
      database: string;
      mongodb_configured: boolean;
      mongodb_db: string;
      gemini_configured: boolean;
      gemini_model: string;
      firebase_configured: boolean;
      groq_configured?: boolean;
      hindsight_configured?: boolean;
      env_ok?: boolean;
      missing_env?: string[];
    }>('/api/health', undefined, true);
  },

  async getAiHealth() {
    const res = await fetch(`${API_BASE}/api/ai-health`);
    const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    return data as {
      ok: boolean;
      model?: string;
      latencyMs?: number;
      reply?: string;
      error?: string;
      status?: number;
    };
  },

  async getDbHealth() {
    const res = await fetch(`${API_BASE}/api/db-health`);
    const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    return data as {
      ok: boolean;
      database?: string;
      latencyMs?: number;
      probeId?: string;
      error?: string;
    };
  },

  syncUserProfile(payload: { name?: string | null; email?: string | null; photoURL?: string | null }) {
    return request<{ ok: boolean; uid: string; seeded: boolean; counts?: Record<string, number> }>(
      '/api/user/sync',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
  },

  async fetchProtectedBlobUrl(path: string): Promise<string> {
    const authHeader = await getBearerHeader(false);
    const res = await fetch(`${API_BASE}${path}`, { headers: authHeader });
    if (!res.ok) {
      throw new Error(`Unable to fetch document (${res.status})`);
    }
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },

  async streamAssistantChat(params: {
    message: string;
    history: ChatHistoryTurn[];
    invoice_id?: string | null;
    memory_enabled?: boolean;
    signal?: AbortSignal;
    onMeta?: (meta: { evidence: AssistantEvidenceItem[]; tools_used: string[] }) => void;
    onDelta: (chunk: string) => void;
    onDone?: (fullText: string) => void;
  }): Promise<string> {
    const authHeader = await getBearerHeader(false);
    const res = await fetch(`${API_BASE}/api/assistant/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeader,
      },
      body: JSON.stringify({
        message: params.message,
        history: params.history,
        invoice_id: params.invoice_id || null,
        memory_enabled: params.memory_enabled ?? true,
      }),
      signal: params.signal,
    });

    if (!res.ok) {
      const contentType = res.headers.get('content-type') || '';
      const errBody = contentType.includes('application/json') ? await res.json().catch(() => ({})) : await res.text();
      const msg =
        typeof errBody === 'object' && errBody && 'error' in errBody
          ? String((errBody as { error: string }).error)
          : res.status === 401
          ? '401 Login expired. Please sign in again.'
          : `Assistant request failed (${res.status})`;
      throw new Error(msg);
    }

    if (!res.body) {
      throw new Error('Streaming response body is unavailable.');
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let accumulated = '';

    const processEvents = (chunkText: string) => {
      const events = chunkText.split('\n\n');
      for (const evt of events) {
        const lines = evt.split('\n').filter((l) => l.startsWith('data:'));
        for (const line of lines) {
          const jsonStr = line.slice(5).trim();
          if (!jsonStr) continue;
          let parsed: Record<string, unknown>;
          try {
            parsed = JSON.parse(jsonStr) as Record<string, unknown>;
          } catch {
            continue;
          }
          if (parsed.type === 'meta') {
            params.onMeta?.({
              evidence: Array.isArray(parsed.evidence) ? (parsed.evidence as AssistantEvidenceItem[]) : [],
              tools_used: Array.isArray(parsed.tools_used) ? (parsed.tools_used as string[]) : [],
            });
          } else if (parsed.type === 'delta' && typeof parsed.text === 'string') {
            accumulated += parsed.text;
            params.onDelta(parsed.text);
          } else if (parsed.type === 'error') {
            throw new Error(String(parsed.error || 'Gemini streaming failed.'));
          } else if (parsed.type === 'done') {
            if (typeof parsed.full_text === 'string' && parsed.full_text.length > accumulated.length) {
              const remainder = parsed.full_text.slice(accumulated.length);
              accumulated = parsed.full_text;
              if (remainder) params.onDelta(remainder);
            }
            params.onDone?.(accumulated);
          }
        }
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        if (buffer.trim()) {
          processEvents(buffer);
        }
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const lastBoundary = buffer.lastIndexOf('\n\n');
      if (lastBoundary !== -1) {
        const complete = buffer.slice(0, lastBoundary);
        buffer = buffer.slice(lastBoundary + 2);
        processEvents(complete);
      }
    }

    if (!accumulated.trim()) {
      throw new Error('Gemini returned an empty response. Please click Retry.');
    }
    return accumulated;
  },

  getChats() {
    return request<{ items: StoredChatThread[] }>('/api/chats');
  },

  createChat(payload: { title: string; activeInvoiceId?: string | null }) {
    return request<StoredChatThread>('/api/chats', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  getChat(chatId: string) {
    return request<StoredChatThread & { messages: StoredChatMessage[] }>(
      `/api/chats/${encodeURIComponent(chatId)}`
    );
  },

  saveChatTurn(
    chatId: string,
    payload: { userText: string; assistantText: string; invoiceId?: string | null; newTitle?: string }
  ) {
    return request<{ ok: boolean }>(`/api/chats/${encodeURIComponent(chatId)}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  deleteChat(chatId: string) {
    return request<{ ok: boolean }>(`/api/chats/${encodeURIComponent(chatId)}`, {
      method: 'DELETE',
    });
  },

  resetAndSeedDemo() {
    return request<{ ok: boolean; counts: Record<string, number> }>('/api/seed', { method: 'POST' });
  },

  getDashboardSummary(dateRange = 'all') {
    return request<DashboardSummary>(`/api/dashboard/summary?dateRange=${encodeURIComponent(dateRange)}`);
  },

  getInvoices(params?: {
    search?: string;
    status?: string;
    riskLevel?: string;
    vendorId?: string;
    scenarioOnly?: boolean;
    limit?: number;
    offset?: number;
  }) {
    const sp = new URLSearchParams();
    if (params?.search) sp.set('search', params.search);
    if (params?.status) sp.set('status', params.status);
    if (params?.riskLevel) sp.set('riskLevel', params.riskLevel);
    if (params?.vendorId) sp.set('vendorId', params.vendorId);
    if (params?.scenarioOnly) sp.set('scenarioOnly', 'true');
    if (params?.limit) sp.set('limit', String(params.limit));
    if (params?.offset) sp.set('offset', String(params.offset));
    const qs = sp.toString();
    return request<{ items: (InvoiceRecord & { open_anomaly_count?: number })[]; total: number }>(
      `/api/invoices${qs ? `?${qs}` : ''}`
    );
  },

  getInvoice(invoiceId: string, memoryEnabled = true) {
    return request<InvoiceRecord>(
      `/api/invoices/${encodeURIComponent(invoiceId)}?memory_enabled=${memoryEnabled ? 'true' : 'false'}`
    );
  },

  async uploadInvoice(file: File, memoryEnabled = true) {
    const form = new FormData();
    form.append('file', file);
    form.append('memory_enabled', memoryEnabled ? 'true' : 'false');
    return request<{ invoice: InvoiceRecord; extraction_method: string; extraction_confidence: number }>(
      '/api/invoices/upload',
      { method: 'POST', body: form }
    );
  },

  updateInvoiceFields(invoiceId: string, payload: Partial<InvoiceRecord> & { memory_enabled?: boolean }) {
    return request<InvoiceRecord>(`/api/invoices/${encodeURIComponent(invoiceId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  analyzeInvoice(invoiceId: string, memoryEnabled = true) {
    return request<{
      invoice: InvoiceRecord;
      flags: AnomalyFlag[];
      recalled_memories: VendorMemory[];
      risk_score: number;
      verdict: string;
    }>(`/api/invoices/${encodeURIComponent(invoiceId)}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ memory_enabled: memoryEnabled }),
    });
  },

  decideFlag(payload: {
    invoice_id: string;
    flag_id: string;
    approved: boolean;
    note?: string;
    reviewer?: string;
    memory_enabled?: boolean;
  }) {
    return request<{
      ok: boolean;
      memory_saved: boolean;
      memory: VendorMemory | null;
      invoice: InvoiceRecord;
      flags: AnomalyFlag[];
      recalled_memories: VendorMemory[];
      risk_score: number;
      verdict: string;
    }>('/api/invoices/decide', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  submitReview(
    invoiceId: string,
    payload: {
      action: 'approve' | 'reject' | 'hold' | 'clarification' | 'resolve';
      reason: string;
      reviewer?: string;
      resolve_anomalies?: boolean;
    }
  ) {
    return request<{ ok: boolean; review_case_id: string; invoice: InvoiceRecord }>(
      `/api/invoices/${encodeURIComponent(invoiceId)}/review`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
  },

  getVendors() {
    return request<{ items: (Vendor & { open_alerts: number })[] }>('/api/vendors');
  },

  getVendorDetail(vendorId: string) {
    return request<{
      vendor: Vendor;
      invoices: InvoiceRecord[];
      anomalies: (AnomalyFlag & { invoice_no?: string })[];
      memories: VendorMemory[];
      price_history: Array<{
        invoice_no: string;
        invoice_date: string;
        description: string;
        unit_price: number;
        quantity: number;
        total_amount: number;
        status: string;
      }>;
    }>(`/api/vendors/${encodeURIComponent(vendorId)}`);
  },

  getVendorHistory(vendorIdOrName: string) {
    return request<{
      vendor: Vendor | null;
      avg_unit_price: number;
      median_unit_price: number;
      history: Array<{
        id: string;
        invoice_no: string;
        invoice_date: string;
        unit_price: number;
        quantity: number;
        total_amount: number;
        status: string;
        risk_score: number;
      }>;
    }>(`/api/vendors/${encodeURIComponent(vendorIdOrName)}/history`);
  },

  getMemories(params?: { type?: MemoryType; vendorId?: string; search?: string }) {
    const sp = new URLSearchParams();
    if (params?.type) sp.set('type', params.type);
    if (params?.vendorId) sp.set('vendorId', params.vendorId);
    if (params?.search) sp.set('search', params.search);
    const qs = sp.toString();
    return request<{ items: VendorMemory[] }>(`/api/memories${qs ? `?${qs}` : ''}`);
  },

  createProceduralMemory(payload: {
    vendor_id?: string;
    vendor_name?: string;
    rule_key: string;
    rule_value?: string;
    summary?: string;
    kind?: 'procedure' | 'gl_mapping';
    keywords?: string[] | string;
    gl_account?: string;
    apply_to_existing?: boolean;
    actor?: string;
  }) {
    return request<VendorMemory & { updated_invoices_count?: number }>('/api/memories/procedural', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  getAnomalies(params?: { severity?: string; status?: string; category?: string; search?: string }) {
    const sp = new URLSearchParams();
    if (params?.severity) sp.set('severity', params.severity);
    if (params?.status) sp.set('status', params.status);
    if (params?.category) sp.set('category', params.category);
    if (params?.search) sp.set('search', params.search);
    const qs = sp.toString();
    return request<{
      items: (AnomalyFlag & {
        invoice_no: string;
        vendor_name: string;
        total_amount: number;
        risk_score: number;
        verdict: string;
      })[];
    }>(`/api/anomalies${qs ? `?${qs}` : ''}`);
  },

  getReviewQueue() {
    return request<{
      queue: (InvoiceRecord & { open_flags: number })[];
      recent_decisions: (ReviewCase & { invoice_no: string; vendor_name: string })[];
    }>('/api/review-queue');
  },

  getNetworkGraph() {
    return request<{
      nodes: Array<{
        id: string;
        type: 'vendor' | 'invoice' | 'anomaly';
        label: string;
        subtitle: string;
        risk_level: string;
        total_spend?: number;
        verdict?: string;
        vendor_id?: string;
        invoice_id?: string;
        x: number;
        y: number;
        z: number;
      }>;
      edges: Array<{
        source: string;
        target: string;
        suspicious: boolean;
        label: string;
      }>;
    }>('/api/network');
  },

  queryAssistant(payload: { query: string; invoice_id?: string | null; memory_enabled?: boolean }) {
    return request<{
      answer: string;
      evidence: Array<{
        type: 'invoice' | 'anomaly' | 'memory' | 'vendor';
        id: string;
        title: string;
        detail: string;
        tag: string;
      }>;
      tools_used: string[];
    }>('/api/assistant/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  getAuditLogs(params?: { search?: string; limit?: number; offset?: number }) {
    const sp = new URLSearchParams();
    if (params?.search) sp.set('search', params.search);
    if (params?.limit) sp.set('limit', String(params.limit));
    if (params?.offset !== undefined) sp.set('offset', String(params.offset));
    const qs = sp.toString();
    return request<{ items: AuditLog[]; total: number }>(`/api/audit-logs${qs ? `?${qs}` : ''}`);
  },

  getSettings() {
    return request<{
      risk_weights: RiskWeightsConfig;
      default_weights: RiskWeightsConfig;
      database?: string;
      mongodb_db?: string;
      mongodb_configured?: boolean;
      gemini_configured: boolean;
      gemini_model?: string;
      groq_configured?: boolean;
      hindsight_configured: boolean;
    }>('/api/settings');
  },

  updateSettings(risk_weights: RiskWeightsConfig) {
    return request<{ ok: boolean; risk_weights: RiskWeightsConfig }>('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ risk_weights }),
    });
  },
};
