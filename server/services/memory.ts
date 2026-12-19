import type { ClientSession, Db } from 'mongodb';
import { COLLECTIONS, stripMongoId } from '../db/mongo.ts';
import type { InvoiceLineItem, MemoryType, VendorMemory } from '../../src/types/ap.ts';

async function syncRetainToHindsightCloud(content: string, context: string): Promise<void> {
  const apiKey = process.env.HINDSIGHT_API_KEY?.trim();
  const baseUrl = (process.env.HINDSIGHT_BASE_URL || 'https://api.hindsight.ai').replace(/\/$/, '');
  const bankId = process.env.HINDSIGHT_BANK || 'hindsight-ap';
  if (!apiKey) return;

  try {
    await fetch(`${baseUrl}/v1/default/banks/${encodeURIComponent(bankId)}/memories`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ items: [{ content, context }] }),
      signal: AbortSignal.timeout(4000),
    });
  } catch (err) {
    console.warn('Hindsight cloud retain fallback to MongoDB:', err instanceof Error ? err.message : err);
  }
}

export async function recallVendorMemories(
  db: Db,
  userId: string,
  vendorId: string | null,
  memoryEnabled = true,
  filterType?: MemoryType
): Promise<VendorMemory[]> {
  if (!memoryEnabled) {
    return [];
  }

  const filter: Record<string, unknown> = { userId };
  if (vendorId) {
    filter.$or = [{ vendor_id: vendorId }, { vendor_id: 'GLOBAL' }];
  }
  if (filterType) {
    filter.memory_type = filterType;
  }

  const docs = await db
    .collection(COLLECTIONS.vendor_memory)
    .find(filter)
    .sort({ updated_at: -1 })
    .toArray();

  const rows = docs.map((d) => stripMongoId(d) as unknown as VendorMemory);
  rows.sort((a, b) => {
    const aPri = a.source_tag === 'LEARNED FROM REVIEWER' ? 0 : 1;
    const bPri = b.source_tag === 'LEARNED FROM REVIEWER' ? 0 : 1;
    if (aPri !== bPri) return aPri - bPri;
    return String(b.updated_at).localeCompare(String(a.updated_at));
  });
  return rows;
}

export async function checkLearnedDecision(
  db: Db,
  userId: string,
  vendorId: string | null,
  kind: string,
  value: string
): Promise<VendorMemory | null> {
  if (!vendorId) return null;
  const normalizedVal = value.trim().toLowerCase();
  const docs = await db
    .collection(COLLECTIONS.vendor_memory)
    .find({
      userId,
      vendor_id: vendorId,
      kind,
      source_tag: 'LEARNED FROM REVIEWER',
    })
    .sort({ updated_at: -1 })
    .toArray();

  for (const doc of docs) {
    const row = stripMongoId(doc) as unknown as VendorMemory;
    if (
      row.memory_key.trim().toLowerCase() === normalizedVal ||
      row.memory_value.trim().toLowerCase() === normalizedVal
    ) {
      return row;
    }
  }
  return null;
}

export async function rememberDecision(
  db: Db,
  userId: string,
  params: {
    vendorId: string;
    vendorName: string;
    invoiceId: string;
    invoiceNo: string;
    kind: string;
    value: string;
    approved: boolean;
    note: string;
    reviewer: string;
  },
  session?: ClientSession
): Promise<VendorMemory> {
  const now = new Date().toISOString();
  const verificationStatus = params.approved ? 'verified' : 'rejected';
  const cleanKey = params.value.trim();
  const ts = Date.now();
  const memId = `MEM-REV-${params.vendorId}-${params.kind.toUpperCase()}-${ts}`;

  const summary = params.approved
    ? `Reviewer APPROVED as legitimate the ${params.kind} '${cleanKey}' for vendor ${params.vendorName} (${params.invoiceNo}). ${params.note}`
    : `Reviewer REJECTED as suspicious the ${params.kind} '${cleanKey}' for vendor ${params.vendorName} (${params.invoiceNo}). ${params.note}`;

  const semanticDoc = {
    userId,
    id: memId,
    vendorId: params.vendorId,
    vendor_id: params.vendorId,
    vendor_name: params.vendorName,
    memory_type: 'semantic' as const,
    source_tag: 'LEARNED FROM REVIEWER' as const,
    kind: params.kind,
    memory_key: cleanKey,
    memory_value: cleanKey,
    summary,
    verification_status: verificationStatus as 'verified' | 'rejected',
    source_ref: `Review · ${params.invoiceNo}`,
    approved: params.approved ? 1 : 0,
    created_at: now,
    updated_at: now,
  };

  const epiId = `MEM-EPI-${params.vendorId}-${ts}`;
  const episodicDoc = {
    userId,
    id: epiId,
    vendorId: params.vendorId,
    vendor_id: params.vendorId,
    vendor_name: params.vendorName,
    memory_type: 'episodic' as const,
    source_tag: 'LEARNED FROM REVIEWER' as const,
    kind: 'review_decision',
    memory_key: params.invoiceNo,
    memory_value: params.approved ? 'APPROVED_EXCEPTION' : 'REJECTED_HOLD',
    summary: `${params.reviewer} ${params.approved ? 'approved' : 'rejected'} ${params.kind} (${cleanKey}) on ${params.invoiceNo}: ${params.note}`,
    verification_status: verificationStatus as 'verified' | 'rejected',
    source_ref: `Invoice · ${params.invoiceNo}`,
    approved: params.approved ? 1 : 0,
    created_at: now,
    updated_at: now,
  };

  const auditDoc = {
    userId,
    id: `AUD-MEM-${ts}-${Math.floor(Math.random() * 1000)}`,
    entity_type: 'vendor_memory',
    entity_id: params.vendorId,
    action: params.approved ? 'HINDSIGHT_RETAIN_APPROVED' : 'HINDSIGHT_RETAIN_REJECTED',
    actor: params.reviewer,
    details: summary,
    previous_value: null,
    new_value: `${params.kind}:${cleanKey}`,
    created_at: now,
  };

  const opts = session ? { session } : undefined;
  await db.collection(COLLECTIONS.vendor_memory).insertMany([semanticDoc, episodicDoc], opts);
  await db.collection(COLLECTIONS.audit_logs).insertOne(auditDoc, opts);

  void syncRetainToHindsightCloud(summary, 'invoice review decision');

  return semanticDoc as unknown as VendorMemory;
}

export async function addProceduralMemory(
  db: Db,
  userId: string,
  params: {
    vendorId: string;
    vendorName: string;
    ruleKey: string;
    ruleValue: string;
    summary: string;
    actor: string;
    kind?: string;
  }
): Promise<VendorMemory> {
  const now = new Date().toISOString();
  const ts = Date.now();
  const id = `MEM-PROC-${ts}-${Math.floor(Math.random() * 1000)}`;
  const kind = params.kind?.trim() || 'procedure';
  const doc = {
    userId,
    id,
    vendorId: params.vendorId,
    vendor_id: params.vendorId,
    vendor_name: params.vendorName,
    memory_type: 'procedural' as const,
    source_tag: 'POLICY RULE' as const,
    kind,
    memory_key: params.ruleKey,
    memory_value: params.ruleValue,
    summary: params.summary,
    verification_status: 'verified' as const,
    source_ref: `Policy · ${params.actor}`,
    approved: 1,
    created_at: now,
    updated_at: now,
  };

  await db.collection(COLLECTIONS.vendor_memory).insertOne(doc);
  await db.collection(COLLECTIONS.audit_logs).insertOne({
    userId,
    id: `AUD-PROC-${ts}-${Math.floor(Math.random() * 1000)}`,
    entity_type: 'procedural_memory',
    entity_id: id,
    action: kind === 'gl_mapping' ? 'CREATE_GL_MAPPING_RULE' : 'CREATE_POLICY_RULE',
    actor: params.actor,
    details: params.summary,
    previous_value: null,
    new_value: `${params.ruleKey} -> ${params.ruleValue}`.slice(0, 300),
    created_at: now,
  });

  void syncRetainToHindsightCloud(params.summary, 'procedural policy rule');

  return doc as unknown as VendorMemory;
}

interface ParsedGlRuleEntry {
  keywords: string[];
  gl_account: string;
  rule_key: string;
  is_default_rule: boolean;
  is_vendor_specific: boolean;
}

function parseGlRuleEntries(mem: VendorMemory, targetVendorId: string | null): ParsedGlRuleEntry[] {
  const isVendorSpecific = Boolean(targetVendorId && mem.vendor_id === targetVendorId);
  const isDefaultRule = mem.id === 'MEM-PROC-GL-ASSIGN';
  const entries: ParsedGlRuleEntry[] = [];

  try {
    const parsed = JSON.parse(mem.memory_value) as {
      keywords?: unknown;
      gl_account?: unknown;
      rules?: Array<{ keywords?: unknown; gl_account?: unknown }>;
    };
    if (Array.isArray(parsed.rules)) {
      for (const r of parsed.rules) {
        if (Array.isArray(r.keywords) && typeof r.gl_account === 'string' && r.gl_account.trim()) {
          entries.push({
            keywords: r.keywords.map((k) => String(k).trim().toLowerCase()).filter(Boolean),
            gl_account: r.gl_account.trim(),
            rule_key: mem.memory_key,
            is_default_rule: isDefaultRule,
            is_vendor_specific: isVendorSpecific,
          });
        }
      }
      return entries;
    }
    if (Array.isArray(parsed.keywords) && typeof parsed.gl_account === 'string' && parsed.gl_account.trim()) {
      entries.push({
        keywords: parsed.keywords.map((k) => String(k).trim().toLowerCase()).filter(Boolean),
        gl_account: parsed.gl_account.trim(),
        rule_key: mem.memory_key,
        is_default_rule: isDefaultRule,
        is_vendor_specific: isVendorSpecific,
      });
      return entries;
    }
  } catch {
    // Support shorthand "kw1, kw2 -> 6410-Software" format
    const arrowMatch = mem.memory_value.match(/^(.+?)\s*->\s*(.+)$/);
    if (arrowMatch) {
      const kws = arrowMatch[1]
        .split(',')
        .map((k) => k.trim().toLowerCase())
        .filter(Boolean);
      const gl = arrowMatch[2].trim();
      if (kws.length > 0 && gl) {
        entries.push({
          keywords: kws,
          gl_account: gl,
          rule_key: mem.memory_key,
          is_default_rule: isDefaultRule,
          is_vendor_specific: isVendorSpecific,
        });
      }
    }
  }
  return entries;
}

function isGenericOrBlankGl(gl: string | undefined | null): boolean {
  const norm = String(gl || '').trim().toLowerCase();
  return !norm || norm === '6100-operations' || norm === '5120-operations' || norm === 'unassigned';
}

export interface GlAssignmentRecord {
  description: string;
  previous_gl: string;
  assigned_gl: string;
  rule_key: string;
}

export async function assignGlAccountsFromProceduralMemory(
  db: Db,
  userId: string,
  vendorId: string | null,
  lineItems: InvoiceLineItem[],
  memoryEnabled = true,
  session?: ClientSession
): Promise<{ items: InvoiceLineItem[]; assignments: GlAssignmentRecord[]; changed: boolean }> {
  if (!memoryEnabled || lineItems.length === 0) {
    return { items: lineItems, assignments: [], changed: false };
  }

  const opts = session ? { session } : undefined;
  const scopeFilter: Record<string, unknown> = {
    userId,
    memory_type: 'procedural',
    verification_status: 'verified',
    $or: [{ kind: 'gl_mapping' }, { memory_key: { $regex: '^RULE-GL', $options: 'i' } }],
  };

  const rawRules = (
    await db.collection(COLLECTIONS.vendor_memory).find(scopeFilter, opts).sort({ updated_at: -1 }).toArray()
  ).map((d) => stripMongoId(d) as unknown as VendorMemory);

  const scopedRules = rawRules.filter(
    (m) => m.vendor_id === 'GLOBAL' || (vendorId && m.vendor_id === vendorId)
  );

  // Order: vendor-specific custom rules first, then global custom rules, then seeded default RULE-GL-AUTO-ASSIGN
  scopedRules.sort((a, b) => {
    const rank = (m: VendorMemory) => {
      if (vendorId && m.vendor_id === vendorId) return 0;
      if (m.id !== 'MEM-PROC-GL-ASSIGN') return 1;
      return 2;
    };
    return rank(a) - rank(b);
  });

  const parsedEntries = scopedRules.flatMap((m) => parseGlRuleEntries(m, vendorId));

  // Look up vendor historical GL baseline from settled invoices as fallback
  let vendorBaselineGl: string | null = null;
  if (vendorId) {
    const histDocs = (await db
      .collection(COLLECTIONS.invoices)
      .find(
        { userId, vendor_id: vendorId, status: 'paid' },
        { ...(opts || {}), projection: { line_items: 1 } }
      )
      .limit(10)
      .toArray()) as unknown as Array<{ line_items?: InvoiceLineItem[] }>;

    const glCounts = new Map<string, number>();
    for (const doc of histDocs) {
      for (const li of doc.line_items || []) {
        if (li.gl_account && !isGenericOrBlankGl(li.gl_account)) {
          glCounts.set(li.gl_account, (glCounts.get(li.gl_account) || 0) + 1);
        }
      }
    }
    let bestCount = 0;
    for (const [gl, count] of glCounts.entries()) {
      if (count > bestCount) {
        bestCount = count;
        vendorBaselineGl = gl;
      }
    }
  }

  const assignments: GlAssignmentRecord[] = [];
  let changed = false;

  const updatedItems = lineItems.map((item) => {
    const desc = String(item.description || '').toLowerCase();
    const prevGl = String(item.gl_account || '');

    let bestCustomMatch: { gl: string; ruleKey: string; kwLen: number } | null = null;
    let bestDefaultMatch: { gl: string; ruleKey: string; kwLen: number } | null = null;

    for (const entry of parsedEntries) {
      for (const kw of entry.keywords) {
        if (kw && desc.includes(kw)) {
          if (!entry.is_default_rule) {
            if (!bestCustomMatch || (entry.is_vendor_specific && kw.length >= bestCustomMatch.kwLen) || kw.length > bestCustomMatch.kwLen) {
              bestCustomMatch = { gl: entry.gl_account, ruleKey: entry.rule_key, kwLen: kw.length };
            }
          } else if (!bestDefaultMatch || kw.length > bestDefaultMatch.kwLen) {
            bestDefaultMatch = { gl: entry.gl_account, ruleKey: entry.rule_key, kwLen: kw.length };
          }
        }
      }
    }

    let nextGl = prevGl;
    let matchedRuleKey: string | null = null;

    if (bestCustomMatch) {
      nextGl = bestCustomMatch.gl;
      matchedRuleKey = bestCustomMatch.ruleKey;
    } else if (isGenericOrBlankGl(prevGl)) {
      if (bestDefaultMatch) {
        nextGl = bestDefaultMatch.gl;
        matchedRuleKey = bestDefaultMatch.ruleKey;
      } else if (vendorBaselineGl) {
        nextGl = vendorBaselineGl;
        matchedRuleKey = 'VENDOR-HISTORY-GL';
      }
    }

    if (matchedRuleKey && nextGl && nextGl !== prevGl) {
      changed = true;
      assignments.push({
        description: item.description,
        previous_gl: prevGl || 'UNASSIGNED',
        assigned_gl: nextGl,
        rule_key: matchedRuleKey,
      });
      return { ...item, gl_account: nextGl };
    }
    return item;
  });

  return { items: updatedItems, assignments, changed };
}

