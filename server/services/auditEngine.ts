import type { ClientSession, Db } from 'mongodb';
import { COLLECTIONS, roundMoney, stripMongoId } from '../db/mongo.ts';
import {
  assignGlAccountsFromProceduralMemory,
  checkLearnedDecision,
  recallVendorMemories,
  type GlAssignmentRecord,
} from './memory.ts';
import type {
  AnomalyFlag,
  InvoiceLineItem,
  InvoiceRecord,
  RiskLevel,
  RiskWeightsConfig,
  ThreeWayMatchResult,
  Vendor,
  VendorMemory,
  Verdict,
} from '../../src/types/ap.ts';

export const DEFAULT_RISK_WEIGHTS: RiskWeightsConfig = {
  bank_mismatch: 40,
  duplicate_invoice: 40,
  amount_anomaly: 25,
  payment_term_deviation: 10,
  calculation_discrepancy: 15,
  vendor_verification: 20,
  po_grn_mismatch: 20,
  high_risk_threshold: 60,
  medium_risk_threshold: 30,
};

export function normalizeInvoiceNo(invNo: string): string {
  return String(invNo || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export async function getRiskWeights(
  db: Db,
  userId: string,
  session?: ClientSession
): Promise<RiskWeightsConfig> {
  const row = await db
    .collection(COLLECTIONS.settings)
    .findOne({ userId, key: 'risk_weights' }, session ? { session } : undefined);
  if (!row || !row.value) return DEFAULT_RISK_WEIGHTS;
  try {
    const parsed = typeof row.value === 'string' ? JSON.parse(row.value) : row.value;
    return { ...DEFAULT_RISK_WEIGHTS, ...(parsed as Partial<RiskWeightsConfig>) };
  } catch {
    return DEFAULT_RISK_WEIGHTS;
  }
}

export function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

export function similarityRatio(a: string, b: string): number {
  if (!a && !b) return 1;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshtein(a.toLowerCase(), b.toLowerCase()) / maxLen;
}

export function computeRobustStats(values: number[]): {
  n: number;
  mean: number;
  stdDev: number;
  median: number;
  mad: number;
  q1: number;
  q3: number;
  iqr: number;
} {
  const n = values.length;
  if (n === 0) {
    return { n: 0, mean: 0, stdDev: 0, median: 0, mad: 0, q1: 0, q3: 0, iqr: 0 };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mean = values.reduce((s, x) => s + x, 0) / n;
  const variance = n > 1 ? values.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1) : 0;
  const stdDev = Math.sqrt(variance);
  const median = n % 2 === 0 ? (sorted[n / 2 - 1] + sorted[n / 2]) / 2 : sorted[Math.floor(n / 2)];
  const absDevs = sorted.map((v) => Math.abs(v - median)).sort((a, b) => a - b);
  const mad = n % 2 === 0 ? (absDevs[n / 2 - 1] + absDevs[n / 2]) / 2 : absDevs[Math.floor(n / 2)];
  const q1 = sorted[Math.floor((n - 1) * 0.25)];
  const q3 = sorted[Math.floor((n - 1) * 0.75)];
  return {
    n,
    mean: roundMoney(mean),
    stdDev: roundMoney(stdDev),
    median: roundMoney(median),
    mad: roundMoney(mad),
    q1: roundMoney(q1),
    q3: roundMoney(q3),
    iqr: roundMoney(q3 - q1),
  };
}

export async function matchVendorForInvoice(
  db: Db,
  userId: string,
  invoice: Partial<InvoiceRecord>,
  session?: ClientSession
): Promise<Vendor | null> {
  const opts = session ? { session } : undefined;
  if (invoice.vendor_id) {
    const byId = await db.collection(COLLECTIONS.vendors).findOne({ userId, id: invoice.vendor_id }, opts);
    if (byId) return stripMongoId(byId) as unknown as Vendor;
  }

  const allVendors = (await db.collection(COLLECTIONS.vendors).find({ userId }, opts).toArray()).map(
    (v) => stripMongoId(v) as unknown as Vendor
  );

  if (invoice.gstin) {
    const byGstin = allVendors.find((v) => v.gstin && v.gstin.toLowerCase() === invoice.gstin?.toLowerCase());
    if (byGstin) return byGstin;
  }

  if (invoice.vendor_name) {
    const target = invoice.vendor_name.trim().toLowerCase();
    const exact = allVendors.find((v) => v.name.toLowerCase() === target);
    if (exact) return exact;
    let best: Vendor | null = null;
    let bestScore = 0;
    for (const v of allVendors) {
      const score = similarityRatio(target, v.name.toLowerCase());
      const contains = v.name.toLowerCase().includes(target) || target.includes(v.name.toLowerCase().split(' ')[0]);
      const combined = contains ? Math.max(score, 0.82) : score;
      if (combined > bestScore) {
        bestScore = combined;
        best = v;
      }
    }
    if (best && bestScore >= 0.72) return best;
  }
  return null;
}

export async function performThreeWayMatch(
  db: Db,
  userId: string,
  invoice: InvoiceRecord,
  items: InvoiceLineItem[],
  session?: ClientSession
): Promise<ThreeWayMatchResult> {
  const billedQty = items.reduce((s, item) => s + Number(item.quantity || 0), 0);
  const billedUnitPrice = items.length > 0 ? Number(items[0].unit_price || 0) : 0;

  if (!invoice.po_number) {
    return {
      has_po: false,
      has_grn: false,
      po_number: null,
      grn_number: null,
      ordered_qty: null,
      received_qty: null,
      billed_qty: billedQty,
      po_unit_price: null,
      billed_unit_price: billedUnitPrice,
      po_total: null,
      billed_total: invoice.total_amount,
      status: 'MISSING_PO_GRN',
      notes: 'No Purchase Order number referenced on invoice.',
    };
  }

  const opts = session ? { session } : undefined;
  const po = (await db
    .collection(COLLECTIONS.purchase_orders)
    .findOne({ userId, po_number: invoice.po_number }, opts)) as
    | {
        po_number: string;
        ordered_qty: number;
        unit_price: number;
        total_amount: number;
      }
    | null;

  if (!po) {
    return {
      has_po: false,
      has_grn: false,
      po_number: invoice.po_number,
      grn_number: null,
      ordered_qty: null,
      received_qty: null,
      billed_qty: billedQty,
      po_unit_price: null,
      billed_unit_price: billedUnitPrice,
      po_total: null,
      billed_total: invoice.total_amount,
      status: 'MISSING_PO_GRN',
      notes: `Referenced PO ${invoice.po_number} was not found in procurement records.`,
    };
  }

  const grn = (await db
    .collection(COLLECTIONS.goods_receipts)
    .findOne({ userId, po_number: invoice.po_number }, opts)) as
    | {
        grn_number: string;
        received_qty: number;
      }
    | null;

  if (!grn) {
    return {
      has_po: true,
      has_grn: false,
      po_number: po.po_number,
      grn_number: null,
      ordered_qty: po.ordered_qty,
      received_qty: null,
      billed_qty: billedQty,
      po_unit_price: po.unit_price,
      billed_unit_price: billedUnitPrice,
      po_total: po.total_amount,
      billed_total: invoice.total_amount,
      status: 'MISSING_PO_GRN',
      notes: `PO ${po.po_number} exists (${po.ordered_qty} units), but no Goods Receipt Note (GRN) is recorded.`,
    };
  }

  const qtyMismatch =
    Math.abs(billedQty - grn.received_qty) > 0.001 || Math.abs(billedQty - po.ordered_qty) > 0.001;
  const priceMismatch = Math.abs(billedUnitPrice - po.unit_price) > 0.01;

  if (qtyMismatch) {
    return {
      has_po: true,
      has_grn: true,
      po_number: po.po_number,
      grn_number: grn.grn_number,
      ordered_qty: po.ordered_qty,
      received_qty: grn.received_qty,
      billed_qty: billedQty,
      po_unit_price: po.unit_price,
      billed_unit_price: billedUnitPrice,
      po_total: po.total_amount,
      billed_total: invoice.total_amount,
      status: 'QUANTITY_MISMATCH',
      notes: `PO ordered ${po.ordered_qty}, GRN (${grn.grn_number}) received ${grn.received_qty}, but vendor billed ${billedQty} units.`,
    };
  }

  if (priceMismatch) {
    return {
      has_po: true,
      has_grn: true,
      po_number: po.po_number,
      grn_number: grn.grn_number,
      ordered_qty: po.ordered_qty,
      received_qty: grn.received_qty,
      billed_qty: billedQty,
      po_unit_price: po.unit_price,
      billed_unit_price: billedUnitPrice,
      po_total: po.total_amount,
      billed_total: invoice.total_amount,
      status: 'PRICE_MISMATCH',
      notes: `Unit price billed (₹${billedUnitPrice.toLocaleString('en-IN')}) differs from PO rate (₹${po.unit_price.toLocaleString('en-IN')}).`,
    };
  }

  return {
    has_po: true,
    has_grn: true,
    po_number: po.po_number,
    grn_number: grn.grn_number,
    ordered_qty: po.ordered_qty,
    received_qty: grn.received_qty,
    billed_qty: billedQty,
    po_unit_price: po.unit_price,
    billed_unit_price: billedUnitPrice,
    po_total: po.total_amount,
    billed_total: invoice.total_amount,
    status: 'MATCHED',
    notes: `Three-way match verified across ${po.po_number} (${po.ordered_qty} units), ${grn.grn_number} (${grn.received_qty} units), and invoice.`,
  };
}

export interface AnalysisResult {
  invoice: InvoiceRecord;
  flags: AnomalyFlag[];
  recalled_memories: VendorMemory[];
  three_way_match: ThreeWayMatchResult;
  gl_assignments: GlAssignmentRecord[];
  risk_score: number;
  risk_level: RiskLevel;
  verdict: Verdict;
}

export async function analyzeInvoice(
  db: Db,
  userId: string,
  invoiceId: string,
  options: { memoryEnabled?: boolean; persist?: boolean } = {},
  session?: ClientSession
): Promise<AnalysisResult> {
  const memoryEnabled = options.memoryEnabled !== false;
  const persist = options.persist !== false;
  const opts = session ? { session } : undefined;
  const weights = await getRiskWeights(db, userId, session);

  const rawInvoice = await db.collection(COLLECTIONS.invoices).findOne({ userId, id: invoiceId }, opts);
  if (!rawInvoice) {
    throw new Error(`Invoice ${invoiceId} not found`);
  }
  const invoiceRow = stripMongoId(rawInvoice) as unknown as InvoiceRecord & {
    line_items?: InvoiceLineItem[];
  };

  const items: InvoiceLineItem[] = Array.isArray(invoiceRow.line_items) ? invoiceRow.line_items : [];

  const matchedVendor = await matchVendorForInvoice(db, userId, invoiceRow, session);
  const effectiveVendorId = matchedVendor?.id || invoiceRow.vendor_id || null;

  if (matchedVendor && invoiceRow.vendor_id !== matchedVendor.id && persist) {
    await db.collection(COLLECTIONS.invoices).updateOne(
      { userId, id: invoiceId },
      { $set: { vendor_id: matchedVendor.id, vendorId: matchedVendor.id, vendor_name: matchedVendor.name } },
      opts
    );
    invoiceRow.vendor_id = matchedVendor.id;
    invoiceRow.vendor_name = matchedVendor.name;
  } else if (matchedVendor && invoiceRow.vendor_id !== matchedVendor.id) {
    invoiceRow.vendor_id = matchedVendor.id;
    invoiceRow.vendor_name = matchedVendor.name;
  }

  const glResult = await assignGlAccountsFromProceduralMemory(
    db,
    userId,
    effectiveVendorId,
    items,
    memoryEnabled,
    session
  );
  const effectiveItems = glResult.items;

  const existingFlags = (
    await db.collection(COLLECTIONS.anomalies).find({ userId, invoice_id: invoiceId }, opts).toArray()
  ).map((f) => stripMongoId(f) as unknown as AnomalyFlag);

  const existingByRule = new Map<string, AnomalyFlag>();
  for (const f of existingFlags) {
    existingByRule.set(f.rule_id, f);
  }

  const recalledMemories = await recallVendorMemories(db, userId, effectiveVendorId, memoryEnabled);
  const threeWayMatch = await performThreeWayMatch(db, userId, invoiceRow, effectiveItems, session);

  const candidateFlags: AnomalyFlag[] = [];
  const now = new Date().toISOString();

  const makeFlag = (
    partial: Omit<
      AnomalyFlag,
      'id' | 'invoice_id' | 'vendor_id' | 'status' | 'reviewer' | 'decision_note' | 'decided_at' | 'created_at'
    >
  ): AnomalyFlag => {
    const prev = existingByRule.get(partial.rule_id);
    return {
      ...partial,
      id: prev?.id || `ANOM-${invoiceId}-${partial.rule_id}`,
      invoice_id: invoiceId,
      vendor_id: effectiveVendorId,
      status: prev?.status || 'open',
      reviewer: prev?.reviewer || null,
      decision_note: prev?.decision_note || null,
      decided_at: prev?.decided_at || null,
      created_at: prev?.created_at || now,
    };
  };

  // 1. Unknown / Unverified Vendor Check
  if (!matchedVendor || matchedVendor.verification_status !== 'verified') {
    candidateFlags.push(
      makeFlag({
        rule_id: 'RULE-VENDOR-VERIFY',
        category: 'Vendor Verification',
        kind: 'vendor',
        severity: 'HIGH',
        observed_value: `${invoiceRow.vendor_name} (Unregistered)`,
        expected_value: 'Verified Vendor Master Record',
        historical_reference: '0 prior settled invoices in Hindsight Memory',
        comparison_result: 'Vendor not found in verified supplier registry',
        explanation: `Supplier "${invoiceRow.vendor_name}" does not match any verified vendor profile in Hindsight Memory. Independent KYC, GSTIN, and bank verification are required before disbursement.`,
        recommended_action: 'Complete vendor onboarding verification and confirm GSTIN/bank mandate.',
        risk_points: weights.vendor_verification + 25,
        hard_stop: true,
      })
    );
  }

  // 2. Exact & Near-Duplicate Invoice Detection
  const normNo = normalizeInvoiceNo(invoiceRow.invoice_no);
  const otherInvoices = (await db
    .collection(COLLECTIONS.invoices)
    .find(
      { userId, id: { $ne: invoiceId } },
      {
        ...(session ? { session } : {}),
        projection: {
          id: 1,
          invoice_no: 1,
          normalized_invoice_no: 1,
          vendor_id: 1,
          vendor_name: 1,
          total_amount: 1,
          invoice_date: 1,
          status: 1,
        },
      }
    )
    .toArray()) as unknown as Array<{
    id: string;
    invoice_no: string;
    normalized_invoice_no: string;
    vendor_id: string | null;
    vendor_name: string;
    total_amount: number;
    invoice_date: string | null;
    status: string;
  }>;

  const exactDup = otherInvoices.find(
    (o) =>
      o.normalized_invoice_no === normNo &&
      (o.vendor_id === effectiveVendorId || o.vendor_name.toLowerCase() === invoiceRow.vendor_name.toLowerCase())
  );

  if (exactDup) {
    candidateFlags.push(
      makeFlag({
        rule_id: 'RULE-DUP-EXACT',
        category: 'Duplicate Invoice',
        kind: 'duplicate',
        severity: 'HIGH',
        observed_value: `${invoiceRow.invoice_no} (₹${invoiceRow.total_amount.toLocaleString('en-IN')})`,
        expected_value: 'Unique invoice number per vendor',
        historical_reference: `Matches ${exactDup.invoice_no} (${exactDup.status.toUpperCase()}, dated ${exactDup.invoice_date})`,
        comparison_result: 'Exact normalized invoice number match',
        explanation: `Invoice number "${invoiceRow.invoice_no}" matches existing record ${exactDup.invoice_no} (${exactDup.status}) for ₹${exactDup.total_amount.toLocaleString('en-IN')}. Releasing payment risks duplicate disbursement.`,
        recommended_action: 'Reject duplicate submission and attach original payment reference.',
        risk_points: weights.duplicate_invoice + (exactDup.status === 'paid' ? 25 : 0),
        hard_stop: exactDup.status === 'paid',
      })
    );
  } else {
    const nearDup = otherInvoices.find((o) => {
      if (o.vendor_id !== effectiveVendorId) return false;
      if (o.status !== 'paid' && o.status !== 'approved') return false;
      const sameAmount = Math.abs(o.total_amount - invoiceRow.total_amount) <= 1;
      if (!sameAmount) return false;
      const seqA = o.normalized_invoice_no.match(/^([A-Z]+)(\d+)$/);
      const seqB = normNo.match(/^([A-Z]+)(\d+)$/);
      if (seqA && seqB && seqA[1] === seqB[1] && seqA[2] !== seqB[2]) return false;
      const sim = similarityRatio(o.normalized_invoice_no, normNo);
      if (sim < 0.72) return false;
      if (o.invoice_date && invoiceRow.invoice_date) {
        const diffDays = Math.abs(
          (new Date(o.invoice_date).getTime() - new Date(invoiceRow.invoice_date).getTime()) / (1000 * 60 * 60 * 24)
        );
        if (diffDays > 21) return false;
      }
      return true;
    });

    if (nearDup) {
      candidateFlags.push(
        makeFlag({
          rule_id: 'RULE-DUP-NEAR',
          category: 'Near-Duplicate Invoice',
          kind: 'duplicate',
          severity: 'HIGH',
          observed_value: `${invoiceRow.invoice_no} · ₹${invoiceRow.total_amount.toLocaleString('en-IN')}`,
          expected_value: 'Distinct amount/invoice pattern',
          historical_reference: `Similar to ${nearDup.invoice_no} (₹${nearDup.total_amount.toLocaleString('en-IN')}, ${nearDup.invoice_date})`,
          comparison_result: `Invoice ID similarity ${(similarityRatio(nearDup.normalized_invoice_no, normNo) * 100).toFixed(0)}% with identical amount`,
          explanation: `Submitted invoice "${invoiceRow.invoice_no}" closely resembles settled invoice "${nearDup.invoice_no}" with an identical total of ₹${nearDup.total_amount.toLocaleString('en-IN')}.`,
          recommended_action: 'Verify whether this is a corrected re-issue or accidental duplicate billing.',
          risk_points: weights.duplicate_invoice,
          hard_stop: false,
        })
      );
    }
  }

  // 3. Bank Account Verification
  if (matchedVendor && matchedVendor.approved_bank_ref && invoiceRow.bank_reference) {
    const submittedBank = invoiceRow.bank_reference.trim();
    const expectedBank = matchedVendor.approved_bank_ref.trim();
    if (submittedBank.toLowerCase() !== expectedBank.toLowerCase()) {
      const learnedBank = memoryEnabled
        ? await checkLearnedDecision(db, userId, matchedVendor.id, 'bank', submittedBank)
        : null;
      const suppressed = Boolean(learnedBank && learnedBank.approved === 1);
      candidateFlags.push(
        makeFlag({
          rule_id: 'RULE-BANK-MISMATCH',
          category: 'Bank-Detail Mismatch',
          kind: 'bank',
          severity: 'HIGH',
          observed_value: submittedBank,
          expected_value: expectedBank,
          historical_reference: `Approved vendor bank account: ${expectedBank}`,
          comparison_result: suppressed
            ? `Approved via Hindsight Memory (${learnedBank?.source_ref})`
            : `Remittance account changed from ${expectedBank} to ${submittedBank}`,
          explanation: suppressed
            ? `Bank reference ${submittedBank} differs from master ${expectedBank}, but was previously verified by ${learnedBank?.source_ref}.`
            : `Submitted bank reference "${submittedBank}" does not match the vendor's verified bank account "${expectedBank}". Unexpected bank changes require out-of-band verification before payment.`,
          recommended_action: 'Hold payment immediately and confirm bank mandate via registered vendor phone contact.',
          risk_points: suppressed ? 0 : weights.bank_mismatch,
          hard_stop: !suppressed,
          suppressed_by_memory: suppressed,
          memory_reference: learnedBank?.summary || null,
        })
      );
    }
  }

  // 4. Historical Unit Price & Amount Statistical Check
  if (matchedVendor) {
    const histInvoices = (await db
      .collection(COLLECTIONS.invoices)
      .find(
        { userId, vendor_id: matchedVendor.id, status: 'paid', id: { $ne: invoiceId } },
        { ...(session ? { session } : {}), projection: { id: 1, total_amount: 1, line_items: 1 } }
      )
      .toArray()) as unknown as Array<{
      id: string;
      total_amount: number;
      line_items?: InvoiceLineItem[];
    }>;

    const histPrices: number[] = [];
    const histQtys: number[] = [];
    for (const hi of histInvoices) {
      for (const li of hi.line_items || []) {
        if (Number(li.unit_price) > 0) histPrices.push(Number(li.unit_price));
        if (Number(li.quantity) > 0) histQtys.push(Number(li.quantity));
      }
    }

    const priceStats = computeRobustStats(histPrices);
    const primaryItem = effectiveItems[0];
    if (primaryItem && priceStats.n > 0) {
      const refPrice = priceStats.n >= 3 ? priceStats.median : priceStats.mean;
      const pctDiff = refPrice > 0 ? ((primaryItem.unit_price - refPrice) / refPrice) * 100 : 0;
      const iqrUpper = priceStats.q3 + 1.5 * priceStats.iqr;
      const madScore = priceStats.mad > 0 ? Math.abs(primaryItem.unit_price - priceStats.median) / priceStats.mad : 0;
      const isOutlier =
        pctDiff > 20 ||
        (priceStats.n >= 5 && primaryItem.unit_price > iqrUpper && pctDiff > 10) ||
        (priceStats.n >= 5 && madScore > 4 && pctDiff > 10);

      if (isOutlier) {
        const priceKey = String(roundMoney(primaryItem.unit_price));
        const learnedPrice = memoryEnabled
          ? await checkLearnedDecision(db, userId, matchedVendor.id, 'price', priceKey)
          : null;
        const suppressed = Boolean(learnedPrice && learnedPrice.approved === 1);
        const severity = pctDiff >= 50 ? 'HIGH' : 'MEDIUM';

        candidateFlags.push(
          makeFlag({
            rule_id: 'RULE-PRICE-DEVIATION',
            category: 'Unit Price Anomaly',
            kind: 'price',
            severity,
            observed_value: `₹${primaryItem.unit_price.toLocaleString('en-IN')}/unit`,
            expected_value: `₹${refPrice.toLocaleString('en-IN')}/unit (median, n=${priceStats.n})`,
            historical_reference: `Historical range ₹${priceStats.q1.toLocaleString('en-IN')}–₹${priceStats.q3.toLocaleString('en-IN')} (IQR ${priceStats.iqr.toLocaleString('en-IN')})`,
            comparison_result: suppressed
              ? `Suppressed via Hindsight Memory (${learnedPrice?.source_ref})`
              : `+${pctDiff.toFixed(1)}% above historical baseline`,
            explanation: suppressed
              ? `Unit price ₹${primaryItem.unit_price.toLocaleString('en-IN')} (+${pctDiff.toFixed(1)}% vs historical ₹${refPrice.toLocaleString('en-IN')}) matches a previously approved exception in Hindsight Memory.`
              : `Unit price of ₹${primaryItem.unit_price.toLocaleString('en-IN')} is ${pctDiff.toFixed(1)}% above ${matchedVendor.name}'s historical median of ₹${refPrice.toLocaleString('en-IN')} across ${priceStats.n} settled invoices.`,
            recommended_action: 'Confirm updated rate card or contract amendment with procurement.',
            risk_points: suppressed ? 0 : severity === 'HIGH' ? weights.amount_anomaly + 10 : weights.amount_anomaly,
            hard_stop: false,
            suppressed_by_memory: suppressed,
            memory_reference: learnedPrice?.summary || null,
          })
        );
      }
    }

    if (primaryItem && histQtys.length >= 3) {
      const qtyStats = computeRobustStats(histQtys);
      const maxTypical = Math.max(matchedVendor.typical_qty_max, qtyStats.q3 * 1.5);
      if (primaryItem.quantity > maxTypical * 1.35) {
        const qtyKey = String(primaryItem.quantity);
        const learnedQty = memoryEnabled
          ? await checkLearnedDecision(db, userId, matchedVendor.id, 'quantity', qtyKey)
          : null;
        const suppressed = Boolean(learnedQty && learnedQty.approved === 1);
        candidateFlags.push(
          makeFlag({
            rule_id: 'RULE-QTY-ANOMALY',
            category: 'Quantity Deviation',
            kind: 'quantity',
            severity: 'MEDIUM',
            observed_value: `${primaryItem.quantity} units`,
            expected_value: `${matchedVendor.typical_qty_min}–${matchedVendor.typical_qty_max} units`,
            historical_reference: `Historical median qty ${qtyStats.median} (n=${qtyStats.n})`,
            comparison_result: suppressed ? `Approved in Hindsight Memory` : `Exceeds typical order volume`,
            explanation: `Billed quantity (${primaryItem.quantity} units) exceeds the vendor's typical historical range of ${matchedVendor.typical_qty_min}–${matchedVendor.typical_qty_max} units.`,
            recommended_action: 'Verify delivery receipt and departmental approval for higher volume.',
            risk_points: suppressed ? 0 : 15,
            hard_stop: false,
            suppressed_by_memory: suppressed,
            memory_reference: learnedQty?.summary || null,
          })
        );
      }
    }

    // 5. Payment Terms Deviation
    if (
      invoiceRow.payment_terms &&
      matchedVendor.standard_payment_terms &&
      invoiceRow.payment_terms.trim().toLowerCase() !== matchedVendor.standard_payment_terms.trim().toLowerCase()
    ) {
      const termsKey = invoiceRow.payment_terms.trim();
      const learnedTerms = memoryEnabled
        ? await checkLearnedDecision(db, userId, matchedVendor.id, 'terms', termsKey)
        : null;
      const suppressed = Boolean(learnedTerms && learnedTerms.approved === 1);
      candidateFlags.push(
        makeFlag({
          rule_id: 'RULE-TERMS-CHANGE',
          category: 'Payment-Term Change',
          kind: 'terms',
          severity: 'LOW',
          observed_value: termsKey,
          expected_value: matchedVendor.standard_payment_terms,
          historical_reference: `MSA standard terms: ${matchedVendor.standard_payment_terms}`,
          comparison_result: suppressed
            ? `Approved via Hindsight Memory`
            : `Shortened/altered from ${matchedVendor.standard_payment_terms} to ${termsKey}`,
          explanation: suppressed
            ? `Payment terms "${termsKey}" were previously approved in Hindsight Memory.`
            : `Payment terms changed unexpectedly from contracted "${matchedVendor.standard_payment_terms}" to "${termsKey}", accelerating cash outflow.`,
          recommended_action: 'Confirm whether accelerated terms were negotiated or apply standard MSA terms.',
          risk_points: suppressed ? 0 : weights.payment_term_deviation,
          hard_stop: false,
          suppressed_by_memory: suppressed,
          memory_reference: learnedTerms?.summary || null,
        })
      );
    }
  }

  // 6. Arithmetic & Tax Validation
  const computedSubtotal = roundMoney(effectiveItems.reduce((s, i) => s + roundMoney(i.quantity * i.unit_price), 0));
  const expectedTax = roundMoney(computedSubtotal * (Number(invoiceRow.tax_rate || 18) / 100));
  const expectedTotal = roundMoney(
    computedSubtotal + Number(invoiceRow.tax_amount) - Number(invoiceRow.discount_amount || 0)
  );
  const taxDiscrepancy = Math.abs(Number(invoiceRow.tax_amount) - expectedTax) > 1;
  const subtotalDiscrepancy = effectiveItems.length > 0 && Math.abs(Number(invoiceRow.subtotal) - computedSubtotal) > 1;
  const totalDiscrepancy = Math.abs(Number(invoiceRow.total_amount) - expectedTotal) > 1;

  if (taxDiscrepancy || subtotalDiscrepancy || totalDiscrepancy) {
    const taxPctActual = computedSubtotal > 0 ? roundMoney((invoiceRow.tax_amount / computedSubtotal) * 100) : 0;
    candidateFlags.push(
      makeFlag({
        rule_id: 'RULE-TAX-ARITHMETIC',
        category: 'Tax & Calculation Discrepancy',
        kind: 'tax',
        severity: 'MEDIUM',
        observed_value: `Tax ₹${invoiceRow.tax_amount.toLocaleString('en-IN')} (${taxPctActual}%) · Total ₹${invoiceRow.total_amount.toLocaleString('en-IN')}`,
        expected_value: `Tax ₹${expectedTax.toLocaleString('en-IN')} (${invoiceRow.tax_rate}%) · Total ₹${roundMoney(computedSubtotal + expectedTax).toLocaleString('en-IN')}`,
        historical_reference: `Standard GST slab: ${invoiceRow.tax_rate}%`,
        comparison_result: `Tax variance of ₹${roundMoney(invoiceRow.tax_amount - expectedTax).toLocaleString('en-IN')}`,
        explanation: `Calculated ${invoiceRow.tax_rate}% GST on subtotal ₹${computedSubtotal.toLocaleString('en-IN')} is ₹${expectedTax.toLocaleString('en-IN')}, but invoice bills ₹${invoiceRow.tax_amount.toLocaleString('en-IN')} (${taxPctActual}%).`,
        recommended_action: 'Request revised GST tax invoice or credit note before booking.',
        risk_points: weights.calculation_discrepancy,
        hard_stop: Math.abs(invoiceRow.tax_amount - expectedTax) > 5000,
      })
    );
  }

  // 7. Three-Way Match Quantity Discrepancy
  if (threeWayMatch.status === 'QUANTITY_MISMATCH') {
    candidateFlags.push(
      makeFlag({
        rule_id: 'RULE-3WAY-QTY',
        category: 'Quantity / PO Discrepancy',
        kind: 'three_way_match',
        severity: 'HIGH',
        observed_value: `Billed ${threeWayMatch.billed_qty} units`,
        expected_value: `PO ${threeWayMatch.ordered_qty} · GRN ${threeWayMatch.received_qty} units`,
        historical_reference: `${threeWayMatch.po_number} / ${threeWayMatch.grn_number}`,
        comparison_result: `Over-billed by ${roundMoney(threeWayMatch.billed_qty - (threeWayMatch.received_qty || 0))} units vs GRN`,
        explanation: threeWayMatch.notes,
        recommended_action: 'Pay only for confirmed GRN quantity or obtain warehouse receiving amendment.',
        risk_points: weights.po_grn_mismatch + 15,
        hard_stop: true,
      })
    );
  }

  let totalScore = 0;
  let hasHardStop = false;
  for (const flag of candidateFlags) {
    const isApprovedHere = flag.status === 'approved_exception' || flag.status === 'resolved';
    if (flag.suppressed_by_memory || isApprovedHere) {
      continue;
    }
    totalScore += flag.risk_points;
    if (flag.hard_stop) hasHardStop = true;
  }

  const riskScore = Math.min(100, Math.max(0, Math.round(totalScore)));
  const riskLevel: RiskLevel =
    riskScore >= weights.high_risk_threshold || hasHardStop
      ? 'HIGH'
      : riskScore >= weights.medium_risk_threshold
      ? 'MEDIUM'
      : 'LOW';

  const verdict: Verdict =
    hasHardStop || riskScore >= weights.medium_risk_threshold ? 'HOLD_PAYMENT' : 'CLEAR_TO_PAY';

  const activeFlags = candidateFlags.filter(
    (f) => !f.suppressed_by_memory && f.status !== 'approved_exception' && f.status !== 'resolved'
  );
  const suppressedFlags = candidateFlags.filter((f) => f.suppressed_by_memory || f.status === 'approved_exception');

  let aiExplanation = '';
  if (activeFlags.length === 0 && suppressedFlags.length === 0) {
    aiExplanation = `Invoice ${invoiceRow.invoice_no} from ${invoiceRow.vendor_name} matches verified vendor baselines (${invoiceRow.bank_reference || 'N/A'}, ${invoiceRow.payment_terms || 'Standard terms'}) with consistent unit pricing and valid GST arithmetic. All automated checks pass; cleared for standard payment workflow.`;
  } else if (activeFlags.length === 0 && suppressedFlags.length > 0) {
    aiExplanation = `Invoice ${invoiceRow.invoice_no} initially differed from baseline on ${suppressedFlags.map((f) => f.category.toLowerCase()).join(', ')}, but Hindsight Memory recalled verified human reviewer approvals for these exact values. Remaining checks are clean; recommended Clear to Pay.`;
  } else {
    const reasons = activeFlags.map((f) => f.explanation).slice(0, 3).join(' ');
    aiExplanation = `${reasons} These indicators require human finance verification before releasing payment—they represent risk signals rather than confirmed fraud.`;
  }

  if (persist) {
    await db.collection(COLLECTIONS.anomalies).deleteMany({ userId, invoice_id: invoiceId }, opts);
    if (candidateFlags.length > 0) {
      await db.collection(COLLECTIONS.anomalies).insertMany(
        candidateFlags.map((f) => ({
          ...f,
          userId,
          vendorId: effectiveVendorId,
        })),
        opts
      );
    }

    await db.collection(COLLECTIONS.invoices).updateOne(
      { userId, id: invoiceId },
      {
        $set: {
          ...(glResult.changed ? { line_items: effectiveItems } : {}),
          risk_score: riskScore,
          risk_level: riskLevel,
          verdict,
          ai_explanation: aiExplanation,
          updated_at: now,
        },
      },
      opts
    );
  }

  const updatedInvoice: InvoiceRecord = {
    ...invoiceRow,
    risk_score: riskScore,
    risk_level: riskLevel,
    verdict,
    ai_explanation: aiExplanation,
    line_items: effectiveItems,
    anomalies: candidateFlags,
    recalled_memories: recalledMemories,
    three_way_match: threeWayMatch,
  };

  return {
    invoice: updatedInvoice,
    flags: candidateFlags,
    recalled_memories: recalledMemories,
    three_way_match: threeWayMatch,
    gl_assignments: glResult.assignments,
    risk_score: riskScore,
    risk_level: riskLevel,
    verdict,
  };
}
