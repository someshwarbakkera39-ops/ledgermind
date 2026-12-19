import express from 'express';
import path from 'node:path';
import multer from 'multer';
import type { ClientSession, Db } from 'mongodb';
import { getEnvStatus, runStartupEnvCheck } from './config/env.ts';
import { COLLECTIONS, getMongoDb, roundMoney, stripMongoId, withMongoTransaction } from './db/mongo.ts';
import { analyzeInvoice, DEFAULT_RISK_WEIGHTS, getRiskWeights, normalizeInvoiceNo } from './services/auditEngine.ts';
import { addProceduralMemory, recallVendorMemories, rememberDecision } from './services/memory.ts';
import {
  answerFinanceQuestion,
  checkGeminiHealth,
  extractInvoiceDocument,
  generateGroundedAuditExplanation,
  streamFinanceChat,
  type ChatTurnInput,
} from './services/aiService.ts';
import { computeUniqueInvoiceNumberKey, seedUserWorkspace, seedUserWorkspaceIfEmpty } from './seedMongo.ts';
import { createFirebaseAuthMiddleware, verifyFirebaseIdToken, type TokenVerifier } from './middleware/auth.ts';
import type { AnomalyFlag, InvoiceRecord, MemoryType, RiskWeightsConfig } from '../src/types/ap.ts';

const ALLOWED_MIME = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'text/csv',
  'application/vnd.ms-excel',
  'text/plain',
]);

// Serverless-safe in-memory upload handling (no local disk writes)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const okExt = ['.pdf', '.png', '.jpg', '.jpeg', '.csv', '.txt'].includes(ext);
    if (ALLOWED_MIME.has(file.mimetype) || okExt) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported file type. Allowed: PDF, PNG, JPG, CSV, TXT.'));
    }
  },
});

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getAllowedCorsOrigins(): string[] {
  const origins = new Set<string>([
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost:5173',
  ]);
  if (process.env.APP_URL?.trim()) {
    origins.add(process.env.APP_URL.trim().replace(/\/$/, ''));
  }
  if (process.env.VERCEL_URL?.trim()) {
    origins.add(`https://${process.env.VERCEL_URL.trim()}`);
  }
  if (process.env.CORS_ORIGINS?.trim()) {
    for (const o of process.env.CORS_ORIGINS.split(',')) {
      const trimmed = o.trim().replace(/\/$/, '');
      if (trimmed) origins.add(trimmed);
    }
  }
  return Array.from(origins);
}

export interface CreateApiAppOptions {
  verifyToken?: TokenVerifier;
  dbOverride?: Db | null;
}

export function createApiApp(options?: CreateApiAppOptions) {
  runStartupEnvCheck();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));

  // Origin-safe CORS (never '*' with Authorization header)
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const allowed = getAllowedCorsOrigins();
    const isPreviewOrigin =
      Boolean(origin) &&
      (allowed.includes(origin!) ||
        /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.(vercel\.app|run\.app|aistudio\.google\.com)$/i.test(origin!));

    if (origin && isPreviewOrigin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  const resolveDb = async (): Promise<Db> => {
    if (options?.dbOverride) return options.dbOverride;
    return await getMongoDb();
  };

  const resolveDbAndSeed = async (userId: string): Promise<Db> => {
    const db = await resolveDb();
    await seedUserWorkspaceIfEmpty(db, userId);
    return db;
  };

  const runTx = async <T>(fn: (session: ClientSession | undefined) => Promise<T>): Promise<T> => {
    if (options?.dbOverride) return await fn(undefined);
    return await withMongoTransaction(fn);
  };

  const requireAuth = createFirebaseAuthMiddleware(options?.verifyToken || verifyFirebaseIdToken);

  // Public Health Check (no PII or financial records)
  app.get('/api/health', (_req, res) => {
    const envStatus = getEnvStatus();
    res.json({
      status: 'ok',
      service: 'LedgerMind',
      database: 'mongodb',
      mongodb_configured: envStatus.details.mongodb_uri_configured,
      mongodb_db: envStatus.details.mongodb_db_name,
      gemini_configured: envStatus.details.gemini_configured,
      gemini_model: envStatus.details.gemini_model,
      firebase_configured: envStatus.details.firebase_configured,
      groq_configured: envStatus.details.groq_configured,
      hindsight_configured: envStatus.details.hindsight_configured,
      env_ok: envStatus.ok,
      missing_env: envStatus.missing,
      timestamp: new Date().toISOString(),
    });
  });

  // Public Gemini Health Check — makes one tiny live Gemini call and reports success or exact error
  app.get('/api/ai-health', async (_req, res) => {
    const result = await checkGeminiHealth();
    res.status(result.ok ? 200 : result.status || 502).json(result);
  });

  // Public MongoDB Health Check — writes, reads, and deletes one probe doc in _healthchecks
  app.get('/api/db-health', async (_req, res) => {
    const started = Date.now();
    try {
      const db = await resolveDb();
      const probeId = `probe-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const col = db.collection(COLLECTIONS.healthchecks);
      await col.insertOne({ id: probeId, ts: new Date().toISOString(), service: 'LedgerMind' });
      const fetched = await col.findOne({ id: probeId });
      await col.deleteOne({ id: probeId });
      if (!fetched) {
        res.status(500).json({
          ok: false,
          database: db.databaseName,
          latencyMs: Date.now() - started,
          error: 'MongoDB write succeeded but read verification returned null.',
        });
        return;
      }
      res.json({
        ok: true,
        database: db.databaseName,
        latencyMs: Date.now() - started,
        probeId,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      const status = typeof err === 'object' && err && 'status' in err ? Number((err as { status: number }).status) : 503;
      res.status(status).json({
        ok: false,
        database: process.env.MONGODB_DB?.trim() || 'ledgermind',
        latencyMs: Date.now() - started,
        error: err instanceof Error ? err.message : 'MongoDB connection health check failed.',
      });
    }
  });

  // Require verified Firebase ID token on ALL other /api/* routes
  app.use('/api', (req, res, next) => {
    if (req.path === '/health' || req.path === '/ai-health' || req.path === '/db-health') {
      next();
      return;
    }
    void requireAuth(req, res, next);
  });

  // Upsert user profile in MongoDB `users` collection and auto-seed workspace if empty
  app.post('/api/user/sync', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDb();
      const now = new Date().toISOString();
      const body = req.body || {};
      const name = String(body.name || req.authUser!.name || 'Finance Reviewer').slice(0, 200);
      const email = String(req.authUser!.email || body.email || '').slice(0, 320);
      const photoURL = String(body.photoURL || '').slice(0, 1000);

      await db.collection(COLLECTIONS.users).updateOne(
        { uid },
        {
          $set: { uid, name, email, photoURL, lastLoginAt: now, updatedAt: now },
          $setOnInsert: { createdAt: now },
        },
        { upsert: true }
      );

      const seedResult = await seedUserWorkspaceIfEmpty(db, uid);
      res.json({ ok: true, uid, ...seedResult });
    } catch (err) {
      const status = typeof err === 'object' && err && 'status' in err ? Number((err as { status: number }).status) : 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to sync user profile' });
    }
  });

  // Reset & Seed Demo for the signed-in user ONLY
  app.post('/api/seed', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDb();
      const result = await seedUserWorkspace(db, uid, true);
      res.json({ ok: true, ...result });
    } catch (err) {
      const status = typeof err === 'object' && err && 'status' in err ? Number((err as { status: number }).status) : 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Seed failed' });
    }
  });

  // Dashboard Summary
  app.get('/api/dashboard/summary', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDbAndSeed(uid);
      const dateRange = String(req.query.dateRange || 'all');

      const invFilter: Record<string, unknown> = { userId: uid };
      if (dateRange === '30d') {
        invFilter.invoice_date = { $gte: '2026-11-17' };
      } else if (dateRange === '90d') {
        invFilter.invoice_date = { $gte: '2026-09-17' };
      } else if (dateRange === 'q4') {
        invFilter.invoice_date = { $gte: '2026-10-01' };
      }

      const invoices = (await db.collection(COLLECTIONS.invoices).find(invFilter).toArray()).map(
        (d) => stripMongoId(d) as unknown as InvoiceRecord
      );

      const totalInvoices = invoices.length;
      const totalInvoiceValue = roundMoney(invoices.reduce((s, i) => s + Number(i.total_amount || 0), 0));
      const pendingInvoices = invoices.filter(
        (i) => i.status === 'pending' || i.status === 'needs_clarification'
      ).length;
      const approvedInvoices = invoices.filter((i) => i.status === 'approved' || i.status === 'paid').length;
      const onHoldInvoices = invoices.filter((i) => i.status === 'on_hold' || i.status === 'rejected').length;
      const highRiskInvoices = invoices.filter((i) => i.risk_level === 'HIGH').length;
      const potentialFinancialExposure = roundMoney(
        invoices
          .filter((i) => i.verdict === 'HOLD_PAYMENT' || i.risk_level === 'HIGH' || i.risk_level === 'MEDIUM')
          .reduce((s, i) => s + Number(i.total_amount || 0), 0)
      );

      const dupInvoices = await db
        .collection(COLLECTIONS.anomalies)
        .distinct('invoice_id', { userId: uid, kind: 'duplicate', status: { $ne: 'approved_exception' } });
      const dupCount = dupInvoices.length;

      const vendors = await db.collection(COLLECTIONS.vendors).find({ userId: uid }).toArray();
      const vendorsCount = vendors.length;

      const monthMap = new Map<string, { month: string; spend: number; invoice_count: number; flagged_value: number }>();
      for (const inv of invoices) {
        const m = (inv.invoice_date || inv.created_at || '2026-12').slice(0, 7);
        const entry = monthMap.get(m) || { month: m, spend: 0, invoice_count: 0, flagged_value: 0 };
        entry.spend = roundMoney(entry.spend + Number(inv.total_amount || 0));
        entry.invoice_count += 1;
        if (inv.risk_level !== 'LOW') {
          entry.flagged_value = roundMoney(entry.flagged_value + Number(inv.total_amount || 0));
        }
        monthMap.set(m, entry);
      }
      const monthly_expenditure = Array.from(monthMap.values()).sort((a, b) => a.month.localeCompare(b.month));

      const riskLevels: Array<'LOW' | 'MEDIUM' | 'HIGH'> = ['LOW', 'MEDIUM', 'HIGH'];
      const risk_distribution = riskLevels.map((lvl) => {
        const matching = invoices.filter((i) => i.risk_level === lvl);
        return {
          level: lvl,
          count: matching.length,
          value: roundMoney(matching.reduce((s, i) => s + Number(i.total_amount || 0), 0)),
        };
      });

      const statusCounts = new Map<string, number>();
      for (const inv of invoices) {
        statusCounts.set(inv.status, (statusCounts.get(inv.status) || 0) + 1);
      }
      const status_distribution = Array.from(statusCounts.entries()).map(([status, count]) => ({ status, count }));

      const vendor_comparison = vendors.map((v) => {
        const vInvs = invoices.filter((i) => i.vendor_id === v.id);
        const spend = roundMoney(vInvs.reduce((s, i) => s + Number(i.total_amount || 0), 0));
        const avgRisk =
          vInvs.length > 0 ? Math.round(vInvs.reduce((s, i) => s + Number(i.risk_score || 0), 0) / vInvs.length) : 0;
        return {
          vendor_id: String(v.id),
          vendor_name: String(v.name),
          total_spend: spend,
          invoice_count: vInvs.length,
          avg_risk_score: avgRisk,
        };
      });

      const invLookup = new Map(invoices.map((i) => [i.id, i]));
      const rawAnoms = (
        await db.collection(COLLECTIONS.anomalies).find({ userId: uid }).sort({ created_at: -1 }).toArray()
      ).map((a) => stripMongoId(a) as unknown as AnomalyFlag);
      const sevRank: Record<string, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };
      rawAnoms.sort((a, b) => (sevRank[a.severity] ?? 3) - (sevRank[b.severity] ?? 3));
      const recent_anomalies = rawAnoms.slice(0, 8).map((a) => {
        const inv = invLookup.get(a.invoice_id);
        return {
          ...a,
          invoice_no: inv?.invoice_no || a.invoice_id,
          vendor_name: inv?.vendor_name || '',
        };
      });

      res.json({
        metrics: {
          total_invoices: totalInvoices,
          total_invoice_value: totalInvoiceValue,
          pending_invoices: pendingInvoices,
          approved_invoices: approvedInvoices,
          on_hold_invoices: onHoldInvoices,
          high_risk_invoices: highRiskInvoices,
          potential_duplicates: dupCount,
          vendors_monitored: vendorsCount,
          potential_financial_exposure: potentialFinancialExposure,
        },
        monthly_expenditure,
        risk_distribution,
        status_distribution,
        vendor_comparison,
        recent_anomalies,
      });
    } catch (err) {
      const status = typeof err === 'object' && err && 'status' in err ? Number((err as { status: number }).status) : 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Dashboard summary failed' });
    }
  });

  // Upload & Extract Invoice (in-memory parsing -> extracted JSON saved in MongoDB)
  const handleUploadAndExtract = async (req: express.Request, res: express.Response) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDbAndSeed(uid);
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'No file uploaded. Provide a PDF, PNG, JPG, or CSV invoice file.' });
        return;
      }

      const extracted = await extractInvoiceDocument(file.buffer, file.mimetype, file.originalname);
      const now = new Date().toISOString();
      const docId = `DOC-${Date.now()}`;
      const invId = `INV-${Date.now()}`;

      const embeddedItems = extracted.line_items.map((item, idx) => ({
        id: idx + 1,
        invoice_id: invId,
        description: item.description,
        gl_account: item.gl_account || '6100-Operations',
        quantity: item.quantity,
        unit_price: item.unit_price,
        amount: item.amount,
        tax_rate: item.tax_rate || extracted.tax_rate,
      }));

      const { vendorKey, invoiceNumberKey } = await computeUniqueInvoiceNumberKey(
        db,
        uid,
        null,
        extracted.invoice_no,
        invId
      );

      await db.collection(COLLECTIONS.invoices).insertOne({
        userId: uid,
        id: invId,
        vendorId: vendorKey,
        invoiceNumber: invoiceNumberKey,
        invoice_no: extracted.invoice_no,
        normalized_invoice_no: normalizeInvoiceNo(extracted.invoice_no),
        vendor_id: null,
        vendor_name: extracted.vendor_name,
        gstin: extracted.gstin,
        invoice_date: extracted.invoice_date,
        due_date: extracted.due_date,
        payment_terms: extracted.payment_terms,
        currency: extracted.currency,
        bank_reference: extracted.bank_reference,
        po_number: extracted.po_number,
        subtotal: extracted.subtotal,
        tax_amount: extracted.tax_amount,
        tax_rate: extracted.tax_rate,
        discount_amount: extracted.discount_amount,
        total_amount: extracted.total_amount,
        extraction_confidence: extracted.extraction_confidence,
        risk_score: 0,
        risk_level: 'LOW',
        verdict: 'CLEAR_TO_PAY',
        status: 'pending',
        is_synthetic: false,
        scenario_key: 'uploaded',
        document_id: docId,
        document_meta: {
          id: docId,
          filename: file.originalname,
          mime_type: file.mimetype,
          size_bytes: file.size,
        },
        ai_explanation: '',
        line_items: embeddedItems,
        created_at: now,
        updated_at: now,
      });

      const memoryEnabled = req.body?.memory_enabled !== 'false';
      const analysis = await analyzeInvoice(db, uid, invId, { memoryEnabled, persist: true });

      // Ensure unique index key stays unique if vendor matched during analysis
      if (analysis.invoice.vendor_id) {
        const rekey = await computeUniqueInvoiceNumberKey(
          db,
          uid,
          analysis.invoice.vendor_id,
          analysis.invoice.invoice_no,
          invId
        );
        await db.collection(COLLECTIONS.invoices).updateOne(
          { userId: uid, id: invId },
          { $set: { vendorId: rekey.vendorKey, invoiceNumber: rekey.invoiceNumberKey } }
        );
      }

      const aiExplanation = await generateGroundedAuditExplanation(
        analysis.invoice,
        analysis.flags,
        analysis.recalled_memories
      );
      if (aiExplanation && aiExplanation !== analysis.invoice.ai_explanation) {
        await db
          .collection(COLLECTIONS.invoices)
          .updateOne({ userId: uid, id: invId }, { $set: { ai_explanation: aiExplanation } });
        analysis.invoice.ai_explanation = aiExplanation;
      }

      const glNote =
        analysis.gl_assignments.length > 0
          ? ` Auto-coded ${analysis.gl_assignments.length} line item GL(s) via procedural memory (${analysis.gl_assignments.map((g) => `${g.assigned_gl} [${g.rule_key}]`).join(', ')}).`
          : '';

      await db.collection(COLLECTIONS.audit_logs).insertOne({
        userId: uid,
        id: `AUD-UPL-${Date.now()}`,
        entity_type: 'invoice',
        entity_id: invId,
        action: 'UPLOAD_AND_EXTRACT',
        actor: req.authUser!.name || 'Finance Analyst',
        details: `Uploaded "${file.originalname}" (${extracted.extraction_method}, ${(extracted.extraction_confidence * 100).toFixed(0)}% confidence). Risk Score: ${analysis.risk_score}/100 (${analysis.verdict}).${glNote}`,
        previous_value: null,
        new_value: extracted.invoice_no,
        created_at: now,
      });

      res.status(201).json({
        invoice: {
          ...analysis.invoice,
          document_url: null,
          document_mime: file.mimetype,
          document_filename: file.originalname,
        },
        extraction_method: extracted.extraction_method,
        extraction_confidence: extracted.extraction_confidence,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invoice extraction failed' });
    }
  };

  app.post('/api/invoices/upload', upload.single('file'), handleUploadAndExtract);
  app.post('/api/invoices/extract', upload.single('file'), handleUploadAndExtract);

  app.get('/api/uploads/:documentId', (_req, res) => {
    res.status(404).json({
      error: 'Binary document files are parsed in memory only; view the structured extracted digital invoice instead.',
    });
  });

  // List Invoices
  app.get('/api/invoices', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDbAndSeed(uid);

      const search = String(req.query.search || '').trim();
      const status = String(req.query.status || '');
      const riskLevel = String(req.query.riskLevel || '');
      const vendorId = String(req.query.vendorId || '');
      const scenarioOnly = req.query.scenarioOnly === 'true';
      const limit = Math.min(200, Math.max(1, Number(req.query.limit || 100)));
      const offset = Math.max(0, Number(req.query.offset || 0));

      const filter: Record<string, unknown> = { userId: uid };
      if (status && status !== 'all') filter.status = status;
      if (riskLevel && riskLevel !== 'all') filter.risk_level = riskLevel;
      if (vendorId && vendorId !== 'all') filter.vendor_id = vendorId;
      if (scenarioOnly) filter.scenario_key = { $ne: null };
      if (search) {
        const rx = new RegExp(escapeRegex(search), 'i');
        filter.$or = [{ invoice_no: rx }, { vendor_name: rx }, { po_number: rx }];
      }

      const allMatching = (
        await db.collection(COLLECTIONS.invoices).find(filter).sort({ invoice_date: -1, created_at: -1 }).toArray()
      ).map((d) => stripMongoId(d) as unknown as InvoiceRecord);

      // Put scenario / uploaded active invoices first, matching original behavior
      allMatching.sort((a, b) => {
        const aPri = a.scenario_key ? 0 : 1;
        const bPri = b.scenario_key ? 0 : 1;
        if (aPri !== bPri) return aPri - bPri;
        return String(b.invoice_date || b.created_at).localeCompare(String(a.invoice_date || a.created_at));
      });

      const total = allMatching.length;
      const sliced = allMatching.slice(offset, offset + limit);

      const openAnoms = await db
        .collection(COLLECTIONS.anomalies)
        .find({ userId: uid, status: { $ne: 'approved_exception' }, invoice_id: { $in: sliced.map((r) => r.id) } })
        .project({ invoice_id: 1 })
        .toArray();
      const countsByInv = new Map<string, number>();
      for (const a of openAnoms) {
        const iid = String(a.invoice_id);
        countsByInv.set(iid, (countsByInv.get(iid) || 0) + 1);
      }

      const enriched = sliced.map((r) => ({
        ...r,
        is_synthetic: Boolean(r.is_synthetic),
        line_items: Array.isArray(r.line_items) ? r.line_items : [],
        open_anomaly_count: countsByInv.get(r.id) || 0,
      }));

      res.json({ items: enriched, total, limit, offset });
    } catch (err) {
      const status = typeof err === 'object' && err && 'status' in err ? Number((err as { status: number }).status) : 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to load invoices' });
    }
  });

  // Get single Invoice with live analysis & Hindsight memories
  app.get('/api/invoices/:invoiceId', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDbAndSeed(uid);
      const memoryEnabled = req.query.memory_enabled !== 'false';
      const analysis = await analyzeInvoice(db, uid, String(req.params.invoiceId), {
        memoryEnabled,
        persist: false,
      });

      const invWithMeta = analysis.invoice as InvoiceRecord & {
        document_meta?: { filename?: string; mime_type?: string } | null;
      };

      res.json({
        ...analysis.invoice,
        is_synthetic: Boolean(analysis.invoice.is_synthetic),
        document_url: null,
        document_filename: invWithMeta.document_meta?.filename || null,
        document_mime: invWithMeta.document_meta?.mime_type || null,
      });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Invoice not found' });
    }
  });

  // Manual field correction for extracted invoice
  app.patch('/api/invoices/:invoiceId', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDbAndSeed(uid);
      const id = String(req.params.invoiceId);
      const rawExisting = await db.collection(COLLECTIONS.invoices).findOne({ userId: uid, id });
      if (!rawExisting) {
        res.status(404).json({ error: 'Invoice not found' });
        return;
      }
      const existing = stripMongoId(rawExisting) as unknown as InvoiceRecord;

      const body = req.body || {};
      const now = new Date().toISOString();
      const invNo = String(body.invoice_no ?? existing.invoice_no);
      const vendorName = String(body.vendor_name ?? existing.vendor_name);
      const invoiceDate = body.invoice_date ?? existing.invoice_date;
      const dueDate = body.due_date ?? existing.due_date;
      const paymentTerms = body.payment_terms ?? existing.payment_terms;
      const bankRef = body.bank_reference ?? existing.bank_reference;
      const poNumber = body.po_number ?? existing.po_number;
      const currency = String(body.currency ?? existing.currency);

      let subtotal = Number(body.subtotal ?? existing.subtotal);
      const taxRate = Number(body.tax_rate ?? existing.tax_rate);
      let taxAmount = Number(body.tax_amount ?? existing.tax_amount);
      let totalAmount = Number(body.total_amount ?? existing.total_amount);

      let nextItems = existing.line_items || [];
      if (Array.isArray(body.line_items) && body.line_items.length > 0) {
        let sum = 0;
        nextItems = body.line_items.map((item: Partial<InvoiceRecord['line_items'][number]>, idx: number) => {
          const qty = Number(item.quantity || 1);
          const price = Number(item.unit_price || 0);
          const amt = roundMoney(qty * price);
          sum = roundMoney(sum + amt);
          return {
            id: idx + 1,
            invoice_id: id,
            description: String(item.description || 'Line Item'),
            gl_account: String(item.gl_account || '6100-Operations'),
            quantity: qty,
            unit_price: price,
            amount: amt,
            tax_rate: taxRate,
          };
        });
        subtotal = sum;
        if (body.tax_amount === undefined) taxAmount = roundMoney(subtotal * (taxRate / 100));
        if (body.total_amount === undefined) totalAmount = roundMoney(subtotal + taxAmount);
      }

      const { invoiceNumberKey } = await computeUniqueInvoiceNumberKey(
        db,
        uid,
        existing.vendor_id,
        invNo,
        id
      );

      await db.collection(COLLECTIONS.invoices).updateOne(
        { userId: uid, id },
        {
          $set: {
            invoiceNumber: invoiceNumberKey,
            invoice_no: invNo,
            normalized_invoice_no: normalizeInvoiceNo(invNo),
            vendor_name: vendorName,
            invoice_date: invoiceDate,
            due_date: dueDate,
            payment_terms: paymentTerms,
            bank_reference: bankRef,
            po_number: poNumber,
            currency,
            subtotal,
            tax_amount: taxAmount,
            tax_rate: taxRate,
            total_amount: totalAmount,
            line_items: nextItems,
            updated_at: now,
          },
        }
      );

      await db.collection(COLLECTIONS.audit_logs).insertOne({
        userId: uid,
        id: `AUD-EDIT-${Date.now()}`,
        entity_type: 'invoice',
        entity_id: id,
        action: 'MANUAL_FIELD_CORRECTION',
        actor: req.authUser!.name || 'Finance Analyst',
        details: `Updated extracted fields on ${invNo} and re-ran deterministic audit.`,
        previous_value: `${existing.vendor_name} / ₹${existing.total_amount}`,
        new_value: `${vendorName} / ₹${totalAmount}`,
        created_at: now,
      });

      const analysis = await analyzeInvoice(db, uid, id, {
        memoryEnabled: body.memory_enabled !== false,
        persist: true,
      });
      res.json(analysis.invoice);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Update failed' });
    }
  });

  // Analyze invoice
  const handleAnalyze = async (req: express.Request, res: express.Response) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDbAndSeed(uid);
      const invoiceId = req.params.invoiceId || req.body?.invoice_id;
      if (!invoiceId) {
        res.status(400).json({ error: 'invoice_id is required' });
        return;
      }
      const memoryEnabled = req.body?.memory_enabled !== false;
      const analysis = await analyzeInvoice(db, uid, String(invoiceId), { memoryEnabled, persist: true });
      const aiExplanation = await generateGroundedAuditExplanation(
        analysis.invoice,
        analysis.flags,
        analysis.recalled_memories
      );
      if (aiExplanation && aiExplanation !== analysis.invoice.ai_explanation) {
        await db
          .collection(COLLECTIONS.invoices)
          .updateOne({ userId: uid, id: String(invoiceId) }, { $set: { ai_explanation: aiExplanation } });
        analysis.invoice.ai_explanation = aiExplanation;
      }
      res.json(analysis);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Analysis failed' });
    }
  };
  app.post('/api/invoices/:invoiceId/analyze', handleAnalyze);
  app.post('/api/invoices/analyze', handleAnalyze);

  // Flag-level Human-in-the-Loop Decision (Atomic MongoDB Transaction)
  app.post('/api/invoices/decide', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDbAndSeed(uid);
      const {
        invoice_id,
        flag_id,
        approved,
        note,
        reviewer = req.authUser!.name || 'Meera Nair (Finance Manager)',
        memory_enabled = true,
      } = req.body || {};

      if (!invoice_id || !flag_id || typeof approved !== 'boolean') {
        res.status(400).json({ error: 'invoice_id, flag_id, and boolean approved are required' });
        return;
      }

      const invId = String(invoice_id);
      const flgId = String(flag_id);

      const txResult = await runTx(async (session) => {
        const opts = session ? { session } : undefined;
        const rawInvoice = await db.collection(COLLECTIONS.invoices).findOne({ userId: uid, id: invId }, opts);
        if (!rawInvoice) {
          throw Object.assign(new Error('Invoice not found'), { httpStatus: 404 });
        }
        const invoice = stripMongoId(rawInvoice) as unknown as InvoiceRecord;

        const flag = (await db
          .collection(COLLECTIONS.anomalies)
          .findOne({ userId: uid, id: flgId, invoice_id: invId }, opts)) as
          | { id: string; kind: string; observed_value: string; category: string }
          | null;

        if (!flag) {
          throw Object.assign(new Error('Anomaly flag not found'), { httpStatus: 404 });
        }

        const now = new Date().toISOString();
        const newFlagStatus = approved ? 'approved_exception' : 'rejected_hold';

        await db.collection(COLLECTIONS.anomalies).updateOne(
          { userId: uid, id: flgId },
          {
            $set: {
              status: newFlagStatus,
              reviewer: String(reviewer),
              decision_note: String(note || (approved ? 'Approved exception' : 'Rejected and held')),
              decided_at: now,
            },
          },
          opts
        );

        let memoryValue = flag.observed_value;
        if (flag.kind === 'price' && Array.isArray(invoice.line_items) && invoice.line_items[0]) {
          memoryValue = String(roundMoney(Number(invoice.line_items[0].unit_price)));
        }

        const newMemory = invoice.vendor_id
          ? await rememberDecision(
              db,
              uid,
              {
                vendorId: invoice.vendor_id,
                vendorName: invoice.vendor_name,
                invoiceId: invoice.id,
                invoiceNo: invoice.invoice_no,
                kind: flag.kind,
                value: memoryValue,
                approved,
                note: String(note || (approved ? 'Verified legitimate vendor update' : 'Unauthorized change — hold payment')),
                reviewer: String(reviewer),
              },
              session
            )
          : null;

        const analysis = await analyzeInvoice(
          db,
          uid,
          invId,
          { memoryEnabled: Boolean(memory_enabled), persist: true },
          session
        );

        const nextStatus = !approved
          ? 'on_hold'
          : analysis.verdict === 'CLEAR_TO_PAY'
          ? 'approved'
          : invoice.status;

        await db
          .collection(COLLECTIONS.invoices)
          .updateOne({ userId: uid, id: invId }, { $set: { status: nextStatus, updated_at: now } }, opts);
        analysis.invoice.status = nextStatus;

        await db.collection(COLLECTIONS.review_cases).insertOne(
          {
            userId: uid,
            id: `RC-${Date.now()}`,
            invoice_id: invId,
            reviewer: String(reviewer),
            previous_status: invoice.status,
            new_status: nextStatus,
            action: approved ? 'approve_flag' : 'reject_flag',
            reason: String(note || `${approved ? 'Approved' : 'Rejected'} ${flag.category}`),
            evidence: `${flag.category}: ${flag.observed_value}`,
            created_at: now,
          },
          opts
        );

        return {
          ok: true,
          memory_saved: Boolean(newMemory),
          memory: newMemory,
          invoice: analysis.invoice,
          flags: analysis.flags,
          recalled_memories: analysis.recalled_memories,
          risk_score: analysis.risk_score,
          verdict: analysis.verdict,
        };
      });

      res.json(txResult);
    } catch (err) {
      const status =
        typeof err === 'object' && err && 'httpStatus' in err ? Number((err as { httpStatus: number }).httpStatus) : 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Decision failed' });
    }
  });

  // Invoice-level Human Review Workflow
  app.post('/api/invoices/:invoiceId/review', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDbAndSeed(uid);
      const invoiceId = String(req.params.invoiceId);
      const {
        action,
        reason,
        reviewer = req.authUser!.name || 'Meera Nair (Finance Manager)',
        resolve_anomalies = false,
      } = req.body || {};

      const validActions = ['approve', 'reject', 'hold', 'clarification', 'resolve'];
      if (!validActions.includes(String(action))) {
        res.status(400).json({ error: `Invalid action. Allowed: ${validActions.join(', ')}` });
        return;
      }

      const result = await runTx(async (session) => {
        const opts = session ? { session } : undefined;
        const rawInvoice = await db.collection(COLLECTIONS.invoices).findOne({ userId: uid, id: invoiceId }, opts);
        if (!rawInvoice) {
          throw Object.assign(new Error('Invoice not found'), { httpStatus: 404 });
        }
        const invoice = stripMongoId(rawInvoice) as unknown as InvoiceRecord;

        const statusMap: Record<string, InvoiceRecord['status']> = {
          approve: 'approved',
          reject: 'rejected',
          hold: 'on_hold',
          clarification: 'needs_clarification',
          resolve: 'approved',
        };
        const newStatus = statusMap[String(action)];
        const now = new Date().toISOString();

        await db
          .collection(COLLECTIONS.invoices)
          .updateOne({ userId: uid, id: invoiceId }, { $set: { status: newStatus, updated_at: now } }, opts);

        if (resolve_anomalies || action === 'resolve' || action === 'approve') {
          await db.collection(COLLECTIONS.anomalies).updateMany(
            { userId: uid, invoice_id: invoiceId, status: 'open' },
            {
              $set: {
                status: 'resolved',
                reviewer: String(reviewer),
                decision_note: String(reason || `Invoice ${action}d by ${reviewer}`),
                decided_at: now,
              },
            },
            opts
          );
        }

        const rcId = `RC-${Date.now()}`;
        await db.collection(COLLECTIONS.review_cases).insertOne(
          {
            userId: uid,
            id: rcId,
            invoice_id: invoiceId,
            reviewer: String(reviewer),
            previous_status: invoice.status,
            new_status: newStatus,
            action: String(action),
            reason: String(reason || `Reviewer set status to ${newStatus}`),
            evidence: `Risk Score ${invoice.risk_score}/100 · ${invoice.verdict}`,
            created_at: now,
          },
          opts
        );

        await db.collection(COLLECTIONS.audit_logs).insertOne(
          {
            userId: uid,
            id: `AUD-REV-${Date.now()}`,
            entity_type: 'invoice',
            entity_id: invoiceId,
            action: `REVIEW_${String(action).toUpperCase()}`,
            actor: String(reviewer),
            details: String(reason || `${reviewer} changed ${invoice.invoice_no} from ${invoice.status} to ${newStatus}`),
            previous_value: invoice.status,
            new_value: newStatus,
            created_at: now,
          },
          opts
        );

        if ((action === 'approve' || action === 'resolve') && invoice.vendor_id) {
          await db.collection(COLLECTIONS.vendor_memory).insertOne(
            {
              userId: uid,
              id: `MEM-EPI-REV-${Date.now()}`,
              vendorId: invoice.vendor_id,
              vendor_id: invoice.vendor_id,
              vendor_name: invoice.vendor_name,
              memory_type: 'episodic',
              source_tag: 'LEARNED FROM REVIEWER',
              kind: 'review_decision',
              memory_key: invoice.invoice_no,
              memory_value: newStatus,
              summary: `${reviewer} approved ${invoice.invoice_no} (₹${invoice.total_amount.toLocaleString('en-IN')}): ${reason || 'Verified against records'}`,
              verification_status: 'verified',
              source_ref: `Review · ${invoice.invoice_no}`,
              approved: 1,
              created_at: now,
              updated_at: now,
            },
            opts
          );
        }

        const analysis = await analyzeInvoice(db, uid, invoiceId, { memoryEnabled: true, persist: true }, session);
        return { ok: true, review_case_id: rcId, invoice: { ...analysis.invoice, status: newStatus } };
      });

      res.json(result);
    } catch (err) {
      const status =
        typeof err === 'object' && err && 'httpStatus' in err ? Number((err as { httpStatus: number }).httpStatus) : 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Review action failed' });
    }
  });

  // Vendors List
  app.get('/api/vendors', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDbAndSeed(uid);
      const vendors = (
        await db.collection(COLLECTIONS.vendors).find({ userId: uid }).sort({ total_spend: -1 }).toArray()
      ).map((v) => stripMongoId(v)!);

      const openAnoms = await db
        .collection(COLLECTIONS.anomalies)
        .find({ userId: uid, status: 'open' })
        .project({ vendor_id: 1 })
        .toArray();
      const counts = new Map<string, number>();
      for (const a of openAnoms) {
        if (a.vendor_id) {
          const vid = String(a.vendor_id);
          counts.set(vid, (counts.get(vid) || 0) + 1);
        }
      }

      const enriched = vendors.map((v) => ({
        ...v,
        open_alerts: counts.get(String(v.id)) || 0,
      }));
      res.json({ items: enriched });
    } catch (err) {
      const status = typeof err === 'object' && err && 'status' in err ? Number((err as { status: number }).status) : 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to load vendors' });
    }
  });

  // Vendor Profile Detail
  app.get('/api/vendors/:vendorId', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDbAndSeed(uid);
      const vendorId = String(req.params.vendorId);

      const rawVendor = await db.collection(COLLECTIONS.vendors).findOne({ userId: uid, id: vendorId });
      if (!rawVendor) {
        res.status(404).json({ error: 'Vendor not found' });
        return;
      }
      const vendor = stripMongoId(rawVendor);

      const invoices = (
        await db
          .collection(COLLECTIONS.invoices)
          .find({ userId: uid, vendor_id: vendorId })
          .sort({ invoice_date: -1 })
          .toArray()
      ).map((i) => stripMongoId(i) as unknown as InvoiceRecord);

      const invNoMap = new Map(invoices.map((i) => [i.id, i.invoice_no]));
      const anomalies = (
        await db
          .collection(COLLECTIONS.anomalies)
          .find({ userId: uid, vendor_id: vendorId })
          .sort({ created_at: -1 })
          .toArray()
      ).map((a) => {
        const clean = stripMongoId(a)!;
        return { ...clean, invoice_no: invNoMap.get(String(clean.invoice_id)) || '' };
      });

      const memories = await recallVendorMemories(db, uid, vendorId, true);

      const priceHistory = [...invoices]
        .sort((a, b) => String(a.invoice_date || '').localeCompare(String(b.invoice_date || '')))
        .flatMap((inv) =>
          (inv.line_items || []).map((li) => ({
            invoice_no: inv.invoice_no,
            invoice_date: inv.invoice_date || '',
            description: li.description,
            unit_price: li.unit_price,
            quantity: li.quantity,
            total_amount: inv.total_amount,
            status: inv.status,
          }))
        );

      res.json({ vendor, invoices, anomalies, memories, price_history: priceHistory });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load vendor detail' });
    }
  });

  // Vendor Pricing History
  app.get('/api/vendors/:vendor/history', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDbAndSeed(uid);
      const param = decodeURIComponent(String(req.params.vendor));

      const rawVendor = await db.collection(COLLECTIONS.vendors).findOne({
        userId: uid,
        $or: [{ id: param }, { name: { $regex: `^${escapeRegex(param)}$`, $options: 'i' } }],
      });

      if (!rawVendor) {
        res.json({ vendor: null, history: [], avg_unit_price: 0 });
        return;
      }
      const vendor = stripMongoId(rawVendor)!;

      const invoices = (
        await db
          .collection(COLLECTIONS.invoices)
          .find({ userId: uid, vendor_id: String(vendor.id) })
          .sort({ invoice_date: 1, created_at: 1 })
          .toArray()
      ).map((d) => stripMongoId(d) as unknown as InvoiceRecord);

      const history = invoices.flatMap((inv) =>
        (inv.line_items || []).map((li) => ({
          id: inv.id,
          invoice_no: inv.invoice_no,
          invoice_date: inv.invoice_date,
          unit_price: li.unit_price,
          quantity: li.quantity,
          total_amount: inv.total_amount,
          status: inv.status,
          risk_score: inv.risk_score,
        }))
      );

      res.json({
        vendor,
        avg_unit_price: vendor.avg_unit_price,
        median_unit_price: vendor.median_unit_price,
        history,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to fetch vendor history' });
    }
  });

  // Vendor Memory
  app.get('/api/vendors/:vendorId/memory', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDbAndSeed(uid);
      const memories = await recallVendorMemories(db, uid, String(req.params.vendorId), true);
      res.json({ items: memories });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to fetch vendor memory' });
    }
  });

  // Hindsight Memory Explorer
  app.get('/api/memories', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDbAndSeed(uid);
      const type = req.query.type ? (String(req.query.type) as MemoryType) : undefined;
      const vendorId = req.query.vendorId ? String(req.query.vendorId) : null;
      const search = String(req.query.search || '').trim().toLowerCase();

      let rows = await recallVendorMemories(db, uid, vendorId === 'all' ? null : vendorId, true, type);
      if (search) {
        rows = rows.filter(
          (m) =>
            m.vendor_name.toLowerCase().includes(search) ||
            m.summary.toLowerCase().includes(search) ||
            m.memory_key.toLowerCase().includes(search) ||
            m.kind.toLowerCase().includes(search)
        );
      }
      res.json({ items: rows });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load memories' });
    }
  });

  app.post('/api/memories/procedural', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDbAndSeed(uid);
      const {
        vendor_id = 'GLOBAL',
        vendor_name,
        rule_key,
        rule_value,
        summary,
        kind = 'procedure',
        keywords,
        gl_account,
        apply_to_existing,
        actor = req.authUser!.name || 'Meera Nair (Admin)',
      } = req.body || {};

      const cleanVendorId = String(vendor_id || 'GLOBAL').trim() || 'GLOBAL';
      let resolvedVendorName = String(vendor_name || '').trim();
      if (!resolvedVendorName) {
        if (cleanVendorId === 'GLOBAL') {
          resolvedVendorName = 'All Vendors (AP Policy)';
        } else {
          const vendorDoc = await db
            .collection(COLLECTIONS.vendors)
            .findOne({ userId: uid, id: cleanVendorId }, { projection: { name: 1 } });
          resolvedVendorName = vendorDoc?.name ? String(vendorDoc.name) : cleanVendorId;
        }
      }

      const ruleKind = String(kind || 'procedure').trim() === 'gl_mapping' ? 'gl_mapping' : 'procedure';
      const cleanRuleKey = String(rule_key || '').trim().toUpperCase();
      if (!cleanRuleKey) {
        res.status(400).json({ error: 'rule_key is required' });
        return;
      }

      let finalRuleValue = String(rule_value || 'ENFORCED').trim();
      let finalSummary = String(summary || '').trim();

      if (ruleKind === 'gl_mapping') {
        const cleanGl = String(gl_account || '').trim();
        const rawKeywords = Array.isArray(keywords)
          ? keywords
          : typeof keywords === 'string'
          ? keywords.split(',')
          : [];
        const cleanKeywords = Array.from(
          new Set(rawKeywords.map((k) => String(k).trim().toLowerCase()).filter(Boolean))
        );

        if (cleanKeywords.length > 0 && cleanGl) {
          finalRuleValue = JSON.stringify({ keywords: cleanKeywords, gl_account: cleanGl });
          if (!finalSummary) {
            finalSummary = `Automatically assign GL account "${cleanGl}" for ${resolvedVendorName} when line item descriptions match: ${cleanKeywords.join(', ')}.`;
          }
        } else if (!rule_value) {
          res.status(400).json({ error: 'keywords and gl_account are required for GL mapping rules' });
          return;
        }
      }

      if (!finalSummary) {
        res.status(400).json({ error: 'summary is required' });
        return;
      }

      const created = await addProceduralMemory(db, uid, {
        vendorId: cleanVendorId,
        vendorName: resolvedVendorName,
        ruleKey: cleanRuleKey,
        ruleValue: finalRuleValue,
        summary: finalSummary,
        actor: String(actor),
        kind: ruleKind,
      });

      let updatedInvoicesCount = 0;
      const shouldApply = ruleKind === 'gl_mapping' && apply_to_existing !== false;
      if (shouldApply) {
        const openFilter: Record<string, unknown> = {
          userId: uid,
          status: { $in: ['pending', 'on_hold', 'needs_clarification'] },
        };
        if (cleanVendorId !== 'GLOBAL') {
          openFilter.vendor_id = cleanVendorId;
        }
        const openInvoices = await db
          .collection(COLLECTIONS.invoices)
          .find(openFilter, { projection: { id: 1 } })
          .limit(100)
          .toArray();
        for (const inv of openInvoices) {
          const result = await analyzeInvoice(db, uid, String(inv.id), { memoryEnabled: true, persist: true });
          if (result.gl_assignments.length > 0) {
            updatedInvoicesCount += 1;
          }
        }
      }

      res.status(201).json({ ...created, updated_invoices_count: updatedInvoicesCount });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create procedural rule' });
    }
  });

  // Anomalies list
  app.get('/api/anomalies', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDbAndSeed(uid);
      const severity = String(req.query.severity || '');
      const status = String(req.query.status || '');
      const category = String(req.query.category || '');
      const search = String(req.query.search || '').trim().toLowerCase();

      const filter: Record<string, unknown> = { userId: uid };
      if (severity && severity !== 'all') filter.severity = severity;
      if (status && status !== 'all') filter.status = status;
      if (category && category !== 'all') filter.kind = category;

      const [rawAnoms, rawInvs] = await Promise.all([
        db.collection(COLLECTIONS.anomalies).find(filter).sort({ created_at: -1 }).toArray(),
        db
          .collection(COLLECTIONS.invoices)
          .find({ userId: uid })
          .project({ _id: 0, id: 1, invoice_no: 1, vendor_name: 1, total_amount: 1, risk_score: 1, verdict: 1 })
          .toArray(),
      ]);

      const invMap = new Map(rawInvs.map((i) => [String(i.id), i]));
      let enriched = rawAnoms.map((a) => {
        const clean = stripMongoId(a) as unknown as AnomalyFlag;
        const inv = invMap.get(String(clean.invoice_id));
        return {
          ...clean,
          invoice_no: String(inv?.invoice_no || clean.invoice_id),
          vendor_name: String(inv?.vendor_name || ''),
          total_amount: Number(inv?.total_amount || 0),
          risk_score: Number(inv?.risk_score || 0),
          verdict: String(inv?.verdict || 'REVIEW_REQUIRED'),
        };
      });

      if (search) {
        enriched = enriched.filter(
          (row) =>
            row.invoice_no.toLowerCase().includes(search) ||
            row.vendor_name.toLowerCase().includes(search) ||
            String(row.category || '').toLowerCase().includes(search) ||
            String(row.explanation || '').toLowerCase().includes(search)
        );
      }

      const sevRank: Record<string, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };
      enriched.sort((a, b) => (sevRank[String(a.severity)] ?? 3) - (sevRank[String(b.severity)] ?? 3));

      res.json({ items: enriched });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load anomalies' });
    }
  });

  // Review Queue
  app.get('/api/review-queue', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDbAndSeed(uid);

      const [queueInvs, openAnoms, rawCases, allInvs] = await Promise.all([
        db
          .collection(COLLECTIONS.invoices)
          .find({
            userId: uid,
            $or: [{ status: { $in: ['pending', 'on_hold', 'needs_clarification'] } }, { risk_level: { $ne: 'LOW' } }],
          })
          .sort({ risk_score: -1, created_at: -1 })
          .toArray(),
        db.collection(COLLECTIONS.anomalies).find({ userId: uid, status: 'open' }).project({ invoice_id: 1 }).toArray(),
        db.collection(COLLECTIONS.review_cases).find({ userId: uid }).sort({ created_at: -1 }).limit(30).toArray(),
        db
          .collection(COLLECTIONS.invoices)
          .find({ userId: uid })
          .project({ _id: 0, id: 1, invoice_no: 1, vendor_name: 1 })
          .toArray(),
      ]);

      const openCountByInv = new Map<string, number>();
      for (const a of openAnoms) {
        const iid = String(a.invoice_id);
        openCountByInv.set(iid, (openCountByInv.get(iid) || 0) + 1);
      }

      const queue = queueInvs.map((inv) => {
        const clean = stripMongoId(inv)!;
        return { ...clean, open_flags: openCountByInv.get(String(clean.id)) || 0 };
      });

      const invLookup = new Map(allInvs.map((i) => [String(i.id), i]));
      const recent_decisions = rawCases.map((rc) => {
        const clean = stripMongoId(rc)!;
        const inv = invLookup.get(String(clean.invoice_id));
        return {
          ...clean,
          invoice_no: String(inv?.invoice_no || clean.invoice_id),
          vendor_name: String(inv?.vendor_name || ''),
        };
      });

      res.json({ queue, recent_decisions });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load review queue' });
    }
  });

  // 3D Vendor Intelligence Network Graph
  app.get('/api/network', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDbAndSeed(uid);

      const [vendors, activeInvoices, anomalies] = await Promise.all([
        db.collection(COLLECTIONS.vendors).find({ userId: uid }).toArray(),
        db
          .collection(COLLECTIONS.invoices)
          .find({ userId: uid, $or: [{ scenario_key: { $ne: null } }, { risk_level: { $ne: 'LOW' } }] })
          .sort({ created_at: -1 })
          .limit(22)
          .toArray(),
        db.collection(COLLECTIONS.anomalies).find({ userId: uid, status: { $ne: 'approved_exception' } }).toArray(),
      ]);

      const nodes: Array<Record<string, unknown>> = [];
      const edges: Array<Record<string, unknown>> = [];

      vendors.forEach((v, idx) => {
        const angle = (idx / Math.max(1, vendors.length)) * Math.PI * 2;
        const radius = 5.5;
        nodes.push({
          id: v.id,
          type: 'vendor',
          label: v.name,
          subtitle: `${v.approved_bank_ref} · ${v.standard_payment_terms}`,
          risk_level: v.risk_tier,
          total_spend: v.total_spend,
          x: Math.cos(angle) * radius,
          y: 0.4,
          z: Math.sin(angle) * radius,
        });
      });

      const unknownInvs = activeInvoices.filter((i) => !i.vendor_id);
      if (unknownInvs.length > 0) {
        nodes.push({
          id: 'VND-UNKNOWN',
          type: 'vendor',
          label: String(unknownInvs[0].vendor_name),
          subtitle: 'Unverified Vendor',
          risk_level: 'HIGH',
          total_spend: unknownInvs[0].total_amount,
          x: 0,
          y: 2.2,
          z: 0,
        });
      }

      activeInvoices.forEach((inv, idx) => {
        const vId = String(inv.vendor_id || 'VND-UNKNOWN');
        const vNode = nodes.find((n) => n.id === vId);
        const vx = Number(vNode?.x || 0);
        const vz = Number(vNode?.z || 0);
        const subAngle = (idx * 1.35) % (Math.PI * 2);
        const dist = 2.1 + (idx % 3) * 0.55;
        const ix = vx + Math.cos(subAngle) * dist;
        const iz = vz + Math.sin(subAngle) * dist;
        const iy = (idx % 2 === 0 ? 1 : -1) * 0.9;

        nodes.push({
          id: inv.id,
          type: 'invoice',
          label: inv.invoice_no,
          subtitle: `₹${Number(inv.total_amount).toLocaleString('en-IN')} · Risk ${inv.risk_score}`,
          risk_level: inv.risk_level,
          verdict: inv.verdict,
          vendor_id: vId,
          x: ix,
          y: iy,
          z: iz,
        });

        edges.push({
          source: vId,
          target: inv.id,
          suspicious: inv.risk_level === 'HIGH' || inv.verdict === 'HOLD_PAYMENT',
          label: inv.verdict,
        });
      });

      for (const anom of anomalies.slice(0, 12)) {
        const invNode = nodes.find((n) => n.id === anom.invoice_id);
        if (!invNode) continue;
        const anomId = String(anom.id);
        nodes.push({
          id: anomId,
          type: 'anomaly',
          label: anom.category,
          subtitle: `${anom.severity} · ${anom.observed_value}`,
          risk_level: anom.severity,
          invoice_id: anom.invoice_id,
          x: Number(invNode.x) * 1.18,
          y: Number(invNode.y) + 1.25,
          z: Number(invNode.z) * 1.18,
        });
        edges.push({
          source: anom.invoice_id,
          target: anomId,
          suspicious: true,
          label: anom.severity,
        });
      }

      res.json({ nodes, edges });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to build network graph' });
    }
  });

  // MongoDB Chat Threads & Message Persistence (per userId)
  app.get('/api/chats', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDb();
      const threads = (
        await db
          .collection(COLLECTIONS.chats)
          .find({ userId: uid })
          .project({ _id: 0, messages: 0 })
          .sort({ updatedAtMs: -1 })
          .limit(30)
          .toArray()
      ).map((t) => stripMongoId(t));
      res.json({ items: threads });
    } catch (err) {
      const status = typeof err === 'object' && err && 'status' in err ? Number((err as { status: number }).status) : 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to load chats' });
    }
  });

  app.post('/api/chats', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDb();
      const body = req.body || {};
      const now = Date.now();
      const chatId = `chat-${now}-${Math.random().toString(36).slice(2, 7)}`;
      const title = String(body.title || 'New Finance Audit Chat').trim().slice(0, 160) || 'New Finance Audit Chat';
      const activeInvoiceId = body.activeInvoiceId ? String(body.activeInvoiceId).slice(0, 128) : undefined;

      const doc = {
        userId: uid,
        id: chatId,
        uid,
        title,
        activeInvoiceId,
        messageCount: 0,
        lastMessagePreview: '',
        messages: [],
        createdAtMs: now,
        updatedAtMs: now,
      };
      await db.collection(COLLECTIONS.chats).insertOne(doc);
      const { messages: _msgs, ...thread } = doc;
      void _msgs;
      res.status(201).json(thread);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create chat' });
    }
  });

  app.get('/api/chats/:chatId', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDb();
      const chat = await db
        .collection(COLLECTIONS.chats)
        .findOne({ userId: uid, id: String(req.params.chatId) });
      if (!chat) {
        res.status(404).json({ error: 'Chat not found' });
        return;
      }
      res.json({
        ...stripMongoId(chat),
        messages: Array.isArray(chat.messages) ? chat.messages : [],
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load chat' });
    }
  });

  app.post('/api/chats/:chatId/messages', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDb();
      const chatId = String(req.params.chatId);
      const { userText, assistantText, invoiceId, newTitle } = req.body || {};
      if (!userText || !assistantText) {
        res.status(400).json({ error: 'userText and assistantText are required' });
        return;
      }

      const now = Date.now();
      const userMsg = {
        id: `m-${now}-u`,
        uid,
        chatId,
        role: 'user',
        content: String(userText).slice(0, 20000),
        invoiceId: invoiceId ? String(invoiceId) : undefined,
        createdAtMs: now,
      };
      const asstMsg = {
        id: `m-${now + 1}-a`,
        uid,
        chatId,
        role: 'assistant',
        content: String(assistantText).slice(0, 20000),
        invoiceId: invoiceId ? String(invoiceId) : undefined,
        createdAtMs: now + 1,
      };

      const setFields: Record<string, unknown> = {
        lastMessagePreview: String(assistantText).replace(/\s+/g, ' ').slice(0, 280),
        updatedAtMs: now + 1,
      };
      if (newTitle) setFields.title = String(newTitle).slice(0, 160);
      if (invoiceId) setFields.activeInvoiceId = String(invoiceId).slice(0, 128);

      const updateRes = await db.collection(COLLECTIONS.chats).updateOne(
        { userId: uid, id: chatId },
        {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          $push: { messages: { $each: [userMsg, asstMsg] } } as any,
          $inc: { messageCount: 2 },
          $set: setFields,
        }
      );

      if (updateRes.matchedCount === 0) {
        res.status(404).json({ error: 'Chat not found' });
        return;
      }
      res.json({ ok: true, added: [userMsg, asstMsg] });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save chat turn' });
    }
  });

  app.delete('/api/chats/:chatId', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDb();
      await db.collection(COLLECTIONS.chats).deleteOne({ userId: uid, id: String(req.params.chatId) });
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete chat' });
    }
  });

  // Streaming Conversational AI Finance Assistant (SSE)
  app.post('/api/assistant/stream', async (req, res) => {
    const { message, query, question, history, invoice_id, memory_enabled = true } = req.body || {};
    const userPrompt = String(message || query || question || '').trim();
    if (!userPrompt) {
      res.status(400).json({ error: 'message is required' });
      return;
    }

    const uid = req.authUser!.uid;
    const parsedHistory: ChatTurnInput[] = Array.isArray(history)
      ? history
          .filter(
            (h): h is ChatTurnInput =>
              Boolean(h) && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string'
          )
          .slice(-20)
      : [];

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeEvent = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    // Keep SSE connection alive across serverless/proxy idle windows while Gemini processes thinking/tokens
    const keepaliveTimer = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 4000);

    try {
      let db: Db | null = null;
      try {
        db = await resolveDbAndSeed(uid);
      } catch (dbErr) {
        console.warn('Assistant running without MongoDB grounding:', dbErr instanceof Error ? dbErr.message : dbErr);
      }

      const userLabel = req.authUser ? `${req.authUser.name} (${req.authUser.email})` : undefined;
      const result = await streamFinanceChat({
        db,
        userId: uid,
        question: userPrompt,
        history: parsedHistory,
        activeInvoiceId: invoice_id ? String(invoice_id) : null,
        memoryEnabled: Boolean(memory_enabled),
        userLabel,
        onMeta: (meta) => writeEvent({ type: 'meta', ...meta }),
        onDelta: (text) => writeEvent({ type: 'delta', text }),
      });
      clearInterval(keepaliveTimer);
      writeEvent({ type: 'done', full_text: result.fullText });
      res.end();
    } catch (err) {
      clearInterval(keepaliveTimer);
      const status = typeof err === 'object' && err && 'status' in err ? Number((err as { status: number }).status) : 500;
      const msg = err instanceof Error ? err.message : 'Assistant streaming failed';
      writeEvent({ type: 'error', error: msg, status });
      res.end();
    }
  });

  // Conversational AI Finance Assistant (Non-streaming JSON)
  const handleChat = async (req: express.Request, res: express.Response) => {
    try {
      const uid = req.authUser!.uid;
      const { query, question, message, history, invoice_id, memory_enabled = true } = req.body || {};
      const userPrompt = String(message || query || question || '').trim();
      if (!userPrompt) {
        res.status(400).json({ error: 'query or question is required' });
        return;
      }
      const parsedHistory: ChatTurnInput[] = Array.isArray(history)
        ? history
            .filter(
              (h): h is ChatTurnInput =>
                Boolean(h) && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string'
            )
            .slice(-20)
        : [];

      let db: Db | null = null;
      try {
        db = await resolveDbAndSeed(uid);
      } catch (dbErr) {
        console.warn('Chat running without MongoDB grounding:', dbErr instanceof Error ? dbErr.message : dbErr);
      }

      const userLabel = req.authUser ? `${req.authUser.name} (${req.authUser.email})` : undefined;
      const response = await answerFinanceQuestion(
        db,
        uid,
        userPrompt,
        invoice_id ? String(invoice_id) : null,
        Boolean(memory_enabled),
        parsedHistory,
        userLabel
      );
      res.json(response);
    } catch (err) {
      const status = typeof err === 'object' && err && 'status' in err ? Number((err as { status: number }).status) : 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Assistant query failed' });
    }
  };
  app.post('/api/assistant/query', handleChat);
  app.post('/api/chat', handleChat);

  // Audit Logs (Paginated)
  app.get('/api/audit-logs', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDbAndSeed(uid);
      const search = String(req.query.search || '').trim();
      const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));
      const offset = Math.max(0, Number(req.query.offset || 0));

      const filter: Record<string, unknown> = { userId: uid };
      if (search) {
        const rx = new RegExp(escapeRegex(search), 'i');
        filter.$or = [{ action: rx }, { actor: rx }, { details: rx }, { entity_id: rx }];
      }

      const [total, rawItems] = await Promise.all([
        db.collection(COLLECTIONS.audit_logs).countDocuments(filter),
        db
          .collection(COLLECTIONS.audit_logs)
          .find(filter)
          .sort({ created_at: -1 })
          .skip(offset)
          .limit(limit)
          .toArray(),
      ]);

      res.json({ items: rawItems.map((i) => stripMongoId(i)), total, limit, offset });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load audit logs' });
    }
  });

  // Settings (Risk Scoring Weights)
  app.get('/api/settings', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDbAndSeed(uid);
      const weights = await getRiskWeights(db, uid);
      const envStatus = getEnvStatus();
      res.json({
        risk_weights: weights,
        default_weights: DEFAULT_RISK_WEIGHTS,
        database: 'mongodb',
        mongodb_db: envStatus.details.mongodb_db_name,
        mongodb_configured: envStatus.details.mongodb_uri_configured,
        gemini_configured: envStatus.details.gemini_configured,
        gemini_model: envStatus.details.gemini_model,
        groq_configured: envStatus.details.groq_configured,
        hindsight_configured: envStatus.details.hindsight_configured,
      });
    } catch (err) {
      const status = typeof err === 'object' && err && 'status' in err ? Number((err as { status: number }).status) : 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to load settings' });
    }
  });

  app.put('/api/settings', async (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const db = await resolveDbAndSeed(uid);
      const incoming = req.body?.risk_weights || {};
      const nextWeights: RiskWeightsConfig = { ...DEFAULT_RISK_WEIGHTS };
      for (const k of Object.keys(DEFAULT_RISK_WEIGHTS) as Array<keyof RiskWeightsConfig>) {
        if (typeof incoming[k] === 'number' && Number.isFinite(incoming[k])) {
          nextWeights[k] = incoming[k];
        }
      }

      const now = new Date().toISOString();
      await db.collection(COLLECTIONS.settings).updateOne(
        { userId: uid, key: 'risk_weights' },
        { $set: { userId: uid, key: 'risk_weights', value: nextWeights, updated_at: now } },
        { upsert: true }
      );

      await db.collection(COLLECTIONS.audit_logs).insertOne({
        userId: uid,
        id: `AUD-SET-${Date.now()}`,
        entity_type: 'settings',
        entity_id: 'risk_weights',
        action: 'UPDATE_RISK_WEIGHTS',
        actor: req.authUser!.name || 'Administrator',
        details: 'Updated configurable risk scoring weights and thresholds.',
        previous_value: null,
        new_value: JSON.stringify(nextWeights),
        created_at: now,
      });

      res.json({ ok: true, risk_weights: nextWeights });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save settings' });
    }
  });

  return app;
}
