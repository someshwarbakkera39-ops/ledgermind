import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { Db } from 'mongodb';
import { createApiApp } from '../server/app.ts';
import { getEnvStatus } from '../server/config/env.ts';
import { seedUserWorkspace } from '../server/seedMongo.ts';
import { analyzeInvoice, computeRobustStats, normalizeInvoiceNo } from '../server/services/auditEngine.ts';
import { addProceduralMemory, recallVendorMemories, rememberDecision } from '../server/services/memory.ts';
import { extractInvoiceDocument } from '../server/services/aiService.ts';

/**
 * Lightweight MongoDB Db test double strictly for automated unit/integration tests
 * when MONGODB_URI is not provisioned in CI/sandbox environments.
 */
function createTestMongoDb(): Db {
  const store = new Map<string, Array<Record<string, unknown>>>();
  const getCol = (name: string) => {
    let arr = store.get(name);
    if (!arr) {
      arr = [];
      store.set(name, arr);
    }
    return arr;
  };

  const matchValue = (actual: unknown, cond: unknown): boolean => {
    if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
      const c = cond as Record<string, unknown>;
      if ('$ne' in c) return actual !== c.$ne;
      if ('$in' in c && Array.isArray(c.$in)) return c.$in.includes(actual);
      if ('$gte' in c) return String(actual ?? '') >= String(c.$gte);
      if ('$regex' in c) {
        const rx = new RegExp(String(c.$regex), String(c.$options || ''));
        return rx.test(String(actual ?? ''));
      }
      if ('$type' in c && c.$type === 'string') return typeof actual === 'string';
    }
    return actual === cond;
  };

  const matchesFilter = (doc: Record<string, unknown>, filter: Record<string, unknown> = {}): boolean => {
    for (const [k, v] of Object.entries(filter)) {
      if (k === '$or' && Array.isArray(v)) {
        if (!v.some((sub) => matchesFilter(doc, sub as Record<string, unknown>))) return false;
      } else if (!matchValue(doc[k], v)) {
        return false;
      }
    }
    return true;
  };

  const applyUpdate = (doc: Record<string, unknown>, update: Record<string, unknown>) => {
    if (update.$set && typeof update.$set === 'object') {
      Object.assign(doc, update.$set);
    }
    if (update.$push && typeof update.$push === 'object') {
      for (const [k, v] of Object.entries(update.$push as Record<string, unknown>)) {
        const arr = Array.isArray(doc[k]) ? (doc[k] as unknown[]) : [];
        if (v && typeof v === 'object' && '$each' in (v as Record<string, unknown>)) {
          arr.push(...((v as { $each: unknown[] }).$each || []));
        } else {
          arr.push(v);
        }
        doc[k] = arr;
      }
    }
  };

  const makeCollection = (name: string) => ({
    async createIndex() {
      return `${name}_idx`;
    },
    async countDocuments(filter: Record<string, unknown> = {}) {
      return getCol(name).filter((d) => matchesFilter(d, filter)).length;
    },
    async distinct(field: string, filter: Record<string, unknown> = {}) {
      const set = new Set<unknown>();
      for (const d of getCol(name)) {
        if (matchesFilter(d, filter) && d[field] !== undefined) set.add(d[field]);
      }
      return Array.from(set);
    },
    async findOne(filter: Record<string, unknown> = {}) {
      const found = getCol(name).find((d) => matchesFilter(d, filter));
      return found ? structuredClone(found) : null;
    },
    find(filter: Record<string, unknown> = {}, opts?: { projection?: Record<string, number> }) {
      let rows = getCol(name)
        .filter((d) => matchesFilter(d, filter))
        .map((d) => structuredClone(d));
      let proj = opts?.projection;
      const cursor = {
        sort(spec: Record<string, number>) {
          const entries = Object.entries(spec);
          rows.sort((a, b) => {
            for (const [k, dir] of entries) {
              const av = a[k] ?? '';
              const bv = b[k] ?? '';
              if (av < bv) return dir < 0 ? 1 : -1;
              if (av > bv) return dir < 0 ? -1 : 1;
            }
            return 0;
          });
          return cursor;
        },
        skip(n: number) {
          rows = rows.slice(n);
          return cursor;
        },
        limit(n: number) {
          rows = rows.slice(0, n);
          return cursor;
        },
        project(p: Record<string, number>) {
          proj = p;
          return cursor;
        },
        async toArray() {
          if (!proj) return rows;
          const includes = Object.entries(proj).filter(([, v]) => v === 1).map(([k]) => k);
          if (includes.length === 0) return rows;
          return rows.map((r) => {
            const out: Record<string, unknown> = {};
            for (const k of includes) {
              if (k in r) out[k] = r[k];
            }
            return out;
          });
        },
      };
      return cursor;
    },
    async insertOne(doc: Record<string, unknown>) {
      const col = getCol(name);
      col.push(structuredClone({ _id: `obj-${col.length + 1}`, ...doc }));
      return { acknowledged: true };
    },
    async insertMany(docs: Array<Record<string, unknown>>) {
      const col = getCol(name);
      for (const doc of docs) {
        col.push(structuredClone({ _id: `obj-${col.length + 1}`, ...doc }));
      }
      return { acknowledged: true, insertedCount: docs.length };
    },
    async updateOne(
      filter: Record<string, unknown>,
      update: Record<string, unknown>,
      opts?: { upsert?: boolean }
    ) {
      const col = getCol(name);
      const found = col.find((d) => matchesFilter(d, filter));
      if (found) {
        applyUpdate(found, update);
        return { matchedCount: 1, modifiedCount: 1 };
      }
      if (opts?.upsert) {
        const created: Record<string, unknown> = { _id: `obj-${col.length + 1}`, ...filter };
        applyUpdate(created, update);
        if (update.$setOnInsert && typeof update.$setOnInsert === 'object') {
          Object.assign(created, update.$setOnInsert);
        }
        col.push(structuredClone(created));
        return { matchedCount: 0, upsertedCount: 1 };
      }
      return { matchedCount: 0, modifiedCount: 0 };
    },
    async updateMany(filter: Record<string, unknown>, update: Record<string, unknown>) {
      let modified = 0;
      for (const d of getCol(name)) {
        if (matchesFilter(d, filter)) {
          applyUpdate(d, update);
          modified += 1;
        }
      }
      return { modifiedCount: modified };
    },
    async deleteOne(filter: Record<string, unknown>) {
      const col = getCol(name);
      const idx = col.findIndex((d) => matchesFilter(d, filter));
      if (idx >= 0) {
        col.splice(idx, 1);
        return { deletedCount: 1 };
      }
      return { deletedCount: 0 };
    },
    async deleteMany(filter: Record<string, unknown>) {
      const col = getCol(name);
      const kept = col.filter((d) => !matchesFilter(d, filter));
      const deletedCount = col.length - kept.length;
      store.set(name, kept);
      return { deletedCount };
    },
  });

  return {
    databaseName: 'ledgermind_test',
    collection: (name: string) => makeCollection(name),
  } as unknown as Db;
}

describe('LedgerMind MongoDB Audit Engine, Memory & API Security', () => {
  it('computes deterministic statistics, invoice normalization, and env status cleanly', () => {
    assert.equal(normalizeInvoiceNo('fw-inv/1025'), 'FWINV1025');
    const stats = computeRobustStats([49000, 50000, 51000, 50000]);
    assert.equal(stats.n, 4);
    assert.equal(stats.median, 50000);
    const env = getEnvStatus();
    assert.equal(typeof env.details.gemini_model, 'string');
    assert.ok(Array.isArray(env.missing));
  });

  it('seeds user workspace in MongoDB, scores scenarios, learns human decisions, and isolates users', async () => {
    const db = createTestMongoDb();
    const userA = 'user-alpha';
    const userB = 'user-beta';

    const seedRes = await seedUserWorkspace(db, userA, true);
    assert.equal(seedRes.seeded, true);
    assert.equal(seedRes.counts.vendors, 5);
    assert.equal(seedRes.counts.invoices, 62);

    // 1. Clean invoice passes
    const clean = await analyzeInvoice(db, userA, 'SCEN-01-CLEAN', { memoryEnabled: true, persist: true });
    assert.equal(clean.invoice.invoice_no, 'INV-3001');
    assert.equal(clean.risk_score, 0);
    assert.equal(clean.verdict, 'CLEAR_TO_PAY');

    // 2. Suspicious invoice triggers bank + price + terms flags
    const suspicious = await analyzeInvoice(db, userA, 'SCEN-02-SUSPICIOUS', { memoryEnabled: true, persist: true });
    assert.equal(suspicious.invoice.invoice_no, 'INV-2001');
    assert.equal(suspicious.verdict, 'HOLD_PAYMENT');
    assert.ok(suspicious.risk_score >= 60);
    const kinds = suspicious.flags.map((f) => f.kind);
    assert.ok(kinds.includes('bank'));
    assert.ok(kinds.includes('price'));
    assert.ok(kinds.includes('terms'));

    // 3. Reviewer approves price exception and rejects unknown bank account
    await rememberDecision(db, userA, {
      vendorId: 'VND-ABC',
      vendorName: 'ABC Technologies',
      invoiceId: 'SCEN-02-SUSPICIOUS',
      invoiceNo: 'INV-2001',
      kind: 'price',
      value: '85000',
      approved: true,
      note: 'Approved workstation spec upgrade',
      reviewer: 'Test Manager',
    });
    await rememberDecision(db, userA, {
      vendorId: 'VND-ABC',
      vendorName: 'ABC Technologies',
      invoiceId: 'SCEN-02-SUSPICIOUS',
      invoiceNo: 'INV-2001',
      kind: 'bank',
      value: 'XXXX9824',
      approved: false,
      note: 'Unverified bank mandate',
      reviewer: 'Test Manager',
    });

    // With Memory ON: price suppressed, bank hold retained
    const memOn = await analyzeInvoice(db, userA, 'SCEN-03-SAME-PRICE', { memoryEnabled: true, persist: true });
    assert.equal(memOn.flags.find((f) => f.kind === 'price')?.suppressed_by_memory, true);
    assert.equal(memOn.flags.find((f) => f.kind === 'bank')?.suppressed_by_memory, false);
    assert.equal(memOn.verdict, 'HOLD_PAYMENT');

    // With Memory OFF: price flag returns
    const memOff = await analyzeInvoice(db, userA, 'SCEN-03-SAME-PRICE', { memoryEnabled: false, persist: false });
    assert.equal(memOff.flags.find((f) => f.kind === 'price')?.suppressed_by_memory, false);
    assert.ok(memOff.risk_score > memOn.risk_score);

    // 4. Duplicate, tax error, and 3-way quantity mismatch scenarios
    const dup = await analyzeInvoice(db, userA, 'SCEN-04-DUPLICATE', { memoryEnabled: true, persist: true });
    assert.ok(dup.flags.some((f) => f.kind === 'duplicate'));
    assert.equal(dup.verdict, 'HOLD_PAYMENT');

    const tax = await analyzeInvoice(db, userA, 'SCEN-07-TAX-ERR', { memoryEnabled: true, persist: true });
    assert.ok(tax.flags.some((f) => f.kind === 'tax'));

    const qty = await analyzeInvoice(db, userA, 'SCEN-08-QTY-MISMATCH', { memoryEnabled: true, persist: true });
    assert.ok(qty.flags.some((f) => f.kind === 'three_way_match'));
    assert.equal(qty.three_way_match.status, 'QUANTITY_MISMATCH');

    // 5. Cross-user isolation: User B must not inherit User A's learned memories
    await seedUserWorkspace(db, userB, true);
    const userBMemories = await recallVendorMemories(db, userB, 'VND-ABC', true);
    assert.equal(
      userBMemories.some((m) => m.memory_key === '85000' && m.source_tag === 'LEARNED FROM REVIEWER'),
      false
    );
  });

  it('auto-assigns GL accounts from seeded and custom procedural rules per vendor & description', async () => {
    const db = createTestMongoDb();
    const userA = 'user-gl-alpha';
    const userB = 'user-gl-beta';

    await seedUserWorkspace(db, userA, true);
    await seedUserWorkspace(db, userB, true);

    // Verify seeded procedural GL mapping rule exists
    const procMemories = await recallVendorMemories(db, userA, null, true, 'procedural');
    const glSeedRule = procMemories.find((m) => m.memory_key === 'RULE-GL-AUTO-ASSIGN');
    assert.ok(glSeedRule);
    assert.equal(glSeedRule.kind, 'gl_mapping');

    // Insert invoice with generic 6100-Operations GL accounts on descriptive line items
    await db.collection('invoices').insertOne({
      userId: userA,
      id: 'INV-GL-TEST-1',
      vendorId: 'VND-ABC',
      invoiceNumber: 'VND-ABC::GL-TEST-1',
      invoice_no: 'GL-TEST-1',
      normalized_invoice_no: 'GLTEST1',
      vendor_id: 'VND-ABC',
      vendor_name: 'ABC Technologies',
      gstin: null,
      invoice_date: '2026-12-17',
      due_date: '2027-01-16',
      payment_terms: 'Net 30',
      currency: 'INR',
      bank_reference: 'XXXX4521',
      po_number: null,
      subtotal: 120000,
      tax_amount: 21600,
      tax_rate: 18,
      discount_amount: 0,
      total_amount: 141600,
      extraction_confidence: 0.98,
      risk_score: 0,
      risk_level: 'LOW',
      verdict: 'CLEAR_TO_PAY',
      status: 'pending',
      is_synthetic: false,
      scenario_key: 'uploaded',
      ai_explanation: '',
      line_items: [
        {
          id: 1,
          invoice_id: 'INV-GL-TEST-1',
          description: 'Enterprise Laptop Workstation',
          gl_account: '6100-Operations',
          quantity: 1,
          unit_price: 80000,
          amount: 80000,
          tax_rate: 18,
        },
        {
          id: 2,
          invoice_id: 'INV-GL-TEST-1',
          description: 'Kubernetes GPU Cluster Hosting',
          gl_account: '6100-Operations',
          quantity: 1,
          unit_price: 40000,
          amount: 40000,
          tax_rate: 18,
        },
      ],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    // Default RULE-GL-AUTO-ASSIGN maps laptop -> 1540-IT Equipment
    const firstPass = await analyzeInvoice(db, userA, 'INV-GL-TEST-1', { memoryEnabled: true, persist: true });
    assert.equal(firstPass.invoice.line_items[0].gl_account, '1540-IT Equipment');

    // Add a custom vendor-specific GL procedural rule for cloud/kubernetes
    await addProceduralMemory(db, userA, {
      vendorId: 'VND-ABC',
      vendorName: 'ABC Technologies',
      ruleKey: 'RULE-GL-CLOUD',
      ruleValue: JSON.stringify({ keywords: ['kubernetes', 'gpu'], gl_account: '6420-Cloud Infrastructure' }),
      summary: 'Assign Cloud Infrastructure GL for Kubernetes GPU line items',
      actor: 'Meera Nair',
      kind: 'gl_mapping',
    });

    const secondPass = await analyzeInvoice(db, userA, 'INV-GL-TEST-1', { memoryEnabled: true, persist: true });
    assert.equal(secondPass.invoice.line_items[0].gl_account, '1540-IT Equipment');
    assert.equal(secondPass.invoice.line_items[1].gl_account, '6420-Cloud Infrastructure');

    // User B does not inherit User A's custom RULE-GL-CLOUD rule
    const userBProc = await recallVendorMemories(db, userB, 'VND-ABC', true, 'procedural');
    assert.equal(
      userBProc.some((m) => m.memory_key === 'RULE-GL-CLOUD'),
      false
    );
  });

  it('extracts structured fields from uploaded CSV invoice in memory without disk writes', async () => {
    const csv =
      'vendor,invoice_no,invoice_date,payment_terms,bank_account,description,quantity,unit_price,tax_rate\nABC Technologies,ABC-CSV-901,2026-12-17,Net 30,XXXX4521,Laptop,10,50000,18\n';
    const parsed = await extractInvoiceDocument(Buffer.from(csv, 'utf8'), 'text/csv', 'test_invoice.csv');
    assert.equal(parsed.vendor_name, 'ABC Technologies');
    assert.equal(parsed.invoice_no, 'ABC-CSV-901');
    assert.equal(parsed.subtotal, 500000);
    assert.equal(parsed.tax_amount, 90000);
    assert.equal(parsed.total_amount, 590000);
  });

  it('enforces Firebase Bearer auth on protected routes, exposes /api/db-health, and persists user chats', async () => {
    const db = createTestMongoDb();
    const app = createApiApp({
      dbOverride: db,
      verifyToken: async (token: string) => {
        if (token === 'valid-verified-token') {
          return { uid: 'uid-alice', email: 'alice@example.com', name: 'Alice', emailVerified: true };
        }
        throw new Error('Your Google account email is not verified.');
      },
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const base = `http://127.0.0.1:${port}`;

    try {
      const healthRes = await fetch(`${base}/api/health`);
      assert.equal(healthRes.status, 200);
      const healthJson = (await healthRes.json()) as { database: string };
      assert.equal(healthJson.database, 'mongodb');

      const dbHealthRes = await fetch(`${base}/api/db-health`);
      assert.equal(dbHealthRes.status, 200);
      const dbHealthJson = (await dbHealthRes.json()) as { ok: boolean; database: string };
      assert.equal(dbHealthJson.ok, true);

      // Missing/unverified token rejected with 401
      const streamNoToken = await fetch(`${base}/api/assistant/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Summarize vendor risk' }),
      });
      assert.equal(streamNoToken.status, 401);

      const chatsNoToken = await fetch(`${base}/api/chats`);
      assert.equal(chatsNoToken.status, 401);

      const invUnverified = await fetch(`${base}/api/invoices`, {
        headers: { Authorization: 'Bearer unverified-token' },
      });
      assert.equal(invUnverified.status, 401);

      // Verified token loads auto-seeded workspace
      const invValid = await fetch(`${base}/api/invoices`, {
        headers: { Authorization: 'Bearer valid-verified-token' },
      });
      assert.equal(invValid.status, 200);
      const invJson = (await invValid.json()) as { total: number };
      assert.ok(invJson.total >= 62);

      // Create & retrieve chat thread
      const createChatRes = await fetch(`${base}/api/chats`, {
        method: 'POST',
        headers: { Authorization: 'Bearer valid-verified-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Invoice Audit Check' }),
      });
      assert.equal(createChatRes.status, 201);
      const created = (await createChatRes.json()) as { id: string; title: string };
      assert.equal(created.title, 'Invoice Audit Check');

      const listChatsRes = await fetch(`${base}/api/chats`, {
        headers: { Authorization: 'Bearer valid-verified-token' },
      });
      assert.equal(listChatsRes.status, 200);
      const listJson = (await listChatsRes.json()) as { items: Array<{ id: string }> };
      assert.ok(listJson.items.some((c) => c.id === created.id));

      // Create custom GL procedural rule via API endpoint
      const glRuleRes = await fetch(`${base}/api/memories/procedural`, {
        method: 'POST',
        headers: { Authorization: 'Bearer valid-verified-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vendor_id: 'VND-ABC',
          rule_key: 'RULE-GL-SAAS-API',
          kind: 'gl_mapping',
          keywords: ['analytics', 'telemetry'],
          gl_account: '6410-Software Subscriptions',
        }),
      });
      assert.equal(glRuleRes.status, 201);
      const glRuleJson = (await glRuleRes.json()) as { kind: string; memory_key: string; vendor_name: string };
      assert.equal(glRuleJson.kind, 'gl_mapping');
      assert.equal(glRuleJson.memory_key, 'RULE-GL-SAAS-API');
      assert.equal(glRuleJson.vendor_name, 'ABC Technologies');
    } finally {
      server.close();
    }
  });
});
