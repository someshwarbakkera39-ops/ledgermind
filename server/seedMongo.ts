import type { Db } from 'mongodb';
import { COLLECTIONS, roundMoney } from './db/mongo.ts';
import { analyzeInvoice, DEFAULT_RISK_WEIGHTS, normalizeInvoiceNo } from './services/auditEngine.ts';

const activeSeedLocks = new Map<string, Promise<{ seeded: boolean; counts: Record<string, number> }>>();

export async function computeUniqueInvoiceNumberKey(
  db: Db,
  userId: string,
  vendorId: string | null | undefined,
  invoiceNo: string,
  invoiceId: string
): Promise<{ vendorKey: string; invoiceNumberKey: string }> {
  const vendorKey = vendorId || 'UNREGISTERED';
  const existing = await db.collection(COLLECTIONS.invoices).findOne({
    userId,
    vendorId: vendorKey,
    invoiceNumber: invoiceNo,
    id: { $ne: invoiceId },
  });
  return {
    vendorKey,
    invoiceNumberKey: existing ? `${invoiceNo}#DUP-${invoiceId}` : invoiceNo,
  };
}

export async function seedUserWorkspaceIfEmpty(
  db: Db,
  userId: string
): Promise<{ seeded: boolean; counts: Record<string, number> }> {
  const existingVendors = await db.collection(COLLECTIONS.vendors).countDocuments({ userId });
  if (existingVendors > 0) {
    const existingInvoices = await db.collection(COLLECTIONS.invoices).countDocuments({ userId });
    return { seeded: false, counts: { vendors: existingVendors, invoices: existingInvoices } };
  }

  const inflight = activeSeedLocks.get(userId);
  if (inflight) {
    return inflight;
  }

  const promise = seedUserWorkspace(db, userId, false).finally(() => {
    activeSeedLocks.delete(userId);
  });
  activeSeedLocks.set(userId, promise);
  return promise;
}

export async function seedUserWorkspace(
  db: Db,
  userId: string,
  forceReset = false
): Promise<{ seeded: boolean; counts: Record<string, number> }> {
  if (!forceReset) {
    const existingCount = await db.collection(COLLECTIONS.vendors).countDocuments({ userId });
    if (existingCount > 0) {
      const invCount = await db.collection(COLLECTIONS.invoices).countDocuments({ userId });
      return { seeded: false, counts: { vendors: existingCount, invoices: invCount } };
    }
  } else {
    // Wipe ONLY the authenticated user's workspace collections
    await Promise.all([
      db.collection(COLLECTIONS.review_cases).deleteMany({ userId }),
      db.collection(COLLECTIONS.anomalies).deleteMany({ userId }),
      db.collection(COLLECTIONS.payments).deleteMany({ userId }),
      db.collection(COLLECTIONS.goods_receipts).deleteMany({ userId }),
      db.collection(COLLECTIONS.purchase_orders).deleteMany({ userId }),
      db.collection(COLLECTIONS.invoices).deleteMany({ userId }),
      db.collection(COLLECTIONS.vendor_memory).deleteMany({ userId }),
      db.collection(COLLECTIONS.audit_logs).deleteMany({ userId }),
      db.collection(COLLECTIONS.vendors).deleteMany({ userId }),
    ]);
  }

  await db.collection(COLLECTIONS.settings).updateOne(
    { userId, key: 'risk_weights' },
    {
      $set: {
        userId,
        key: 'risk_weights',
        value: DEFAULT_RISK_WEIGHTS,
        updated_at: new Date().toISOString(),
      },
    },
    { upsert: true }
  );

  const vendors = [
    {
      id: 'VND-ABC',
      name: 'ABC Technologies',
      gstin: '29AABCA1234F1Z5',
      category: 'IT Hardware & Workstations',
      verification_status: 'verified',
      approved_bank_ref: 'XXXX4521',
      standard_payment_terms: 'Net 30',
      currency: 'INR',
      item_desc: 'Laptop',
      gl_account: '1540-IT Equipment',
      base_price: 50000,
      qty_min: 5,
      qty_max: 15,
      prices: [49000, 50000, 51000, 49000, 50000, 51000, 49000, 50000, 51000, 49000, 50000, 51000],
      qtys: [10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10],
      invPrefix: 'INV',
      startNum: 1001,
    },
    {
      id: 'VND-NV',
      name: 'Nova Furnishings',
      gstin: '07AABCN4420M1Z9',
      category: 'Office Ergonomics & Fixtures',
      verification_status: 'verified',
      approved_bank_ref: 'XXXX7788',
      standard_payment_terms: 'Net 45',
      currency: 'INR',
      item_desc: 'Office Chair',
      gl_account: '6210-Office Fixtures',
      base_price: 7250,
      qty_min: 15,
      qty_max: 25,
      prices: [7000, 7100, 7200, 7300, 7400, 7500, 7200, 7300, 7400, 7250],
      qtys: [20, 20, 20, 20, 20, 20, 20, 20, 20, 20],
      invPrefix: 'NF',
      startNum: 200,
    },
    {
      id: 'VND-CS',
      name: 'CloudSoft Ltd',
      gstin: '36AABCC8812P1Z4',
      category: 'Enterprise SaaS & Cloud',
      verification_status: 'verified',
      approved_bank_ref: 'XXXX1290',
      standard_payment_terms: 'Net 30',
      currency: 'INR',
      item_desc: 'Software License',
      gl_account: '6410-Software Subscriptions',
      base_price: 12000,
      qty_min: 5,
      qty_max: 10,
      prices: [12000, 12000, 12000, 12000, 12000, 12000, 12000, 12000, 12000, 12000],
      qtys: [5, 5, 5, 5, 5, 5, 5, 5, 5, 5],
      invPrefix: 'CS',
      startNum: 300,
    },
    {
      id: 'VND-FW',
      name: 'ForgeWorks Manufacturing Ltd',
      gstin: '27AABCF9981K1Z2',
      category: 'Industrial Components',
      verification_status: 'verified',
      approved_bank_ref: 'ICIC-XXXX7830',
      standard_payment_terms: 'Net 30',
      currency: 'INR',
      item_desc: 'Precision CNC Bearing Assembly',
      gl_account: '5120-Raw Components',
      base_price: 1200,
      qty_min: 50,
      qty_max: 120,
      prices: [1180, 1200, 1190, 1210, 1200, 1220, 1195, 1200, 1205, 1200],
      qtys: [80, 100, 60, 100, 90, 110, 100, 75, 120, 100],
      invPrefix: 'FW',
      startNum: 901,
    },
    {
      id: 'VND-APX',
      name: 'Apex Logistics & Freight',
      gstin: '33AABCA7719Q1Z8',
      category: 'Freight & Distribution',
      verification_status: 'verified',
      approved_bank_ref: 'KOTK-XXXX2290',
      standard_payment_terms: 'Net 15',
      currency: 'INR',
      item_desc: 'Cold-Chain Pallet Shipment',
      gl_account: '5310-Inbound Freight',
      base_price: 8000,
      qty_min: 8,
      qty_max: 18,
      prices: [7900, 8000, 8100, 7950, 8000, 8050, 8000, 8100, 7950, 8000],
      qtys: [10, 12, 14, 10, 12, 15, 12, 11, 16, 12],
      invPrefix: 'APX',
      startNum: 401,
    },
  ];

  const months = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '11'];
  const baseTimestamp = '2026-01-15T09:00:00Z';

  const vendorDocs: Array<Record<string, unknown>> = [];
  const invoiceDocs: Array<Record<string, unknown>> = [];
  const poDocs: Array<Record<string, unknown>> = [];
  const grnDocs: Array<Record<string, unknown>> = [];
  const paymentDocs: Array<Record<string, unknown>> = [];
  const memoryDocs: Array<Record<string, unknown>> = [];

  for (const v of vendors) {
    const count = v.prices.length;
    const sortedPrices = [...v.prices].sort((a, b) => a - b);
    const mid = Math.floor(count / 2);
    const medianPrice = count % 2 === 0 ? (sortedPrices[mid - 1] + sortedPrices[mid]) / 2 : sortedPrices[mid];
    const avgPrice = v.prices.reduce((s, x) => s + x, 0) / count;

    let totalSpend = 0;
    for (let i = 0; i < count; i++) {
      const subtotal = roundMoney(v.qtys[i] * v.prices[i]);
      const tax = roundMoney(subtotal * 0.18);
      totalSpend = roundMoney(totalSpend + subtotal + tax);
    }
    const avgInvAmt = roundMoney(totalSpend / count);

    vendorDocs.push({
      userId,
      id: v.id,
      vendorId: v.id,
      name: v.name,
      gstin: v.gstin,
      category: v.category,
      verification_status: v.verification_status,
      approved_bank_ref: v.approved_bank_ref,
      standard_payment_terms: v.standard_payment_terms,
      currency: v.currency,
      avg_invoice_amount: avgInvAmt,
      avg_unit_price: roundMoney(avgPrice),
      median_unit_price: roundMoney(medianPrice),
      typical_qty_min: v.qty_min,
      typical_qty_max: v.qty_max,
      total_spend: totalSpend,
      invoice_count: count,
      risk_tier: 'LOW',
      created_at: baseTimestamp,
    });

    for (let i = 0; i < count; i++) {
      const m = months[i % months.length];
      const day = String(10 + (i % 15)).padStart(2, '0');
      const invDate = `2026-${m}-${day}`;
      const dueDate = `2026-${m}-28`;
      const invNo = `${v.invPrefix}-${v.startNum + i}`;
      const invId = `HIST-${v.id.replace('VND-', '')}-${i + 1}`;
      const poNo = `PO-${invNo}`;
      const grnNo = `GRN-${invNo}`;
      const qty = v.qtys[i];
      const price = v.prices[i];
      const subtotal = roundMoney(qty * price);
      const tax = roundMoney(subtotal * 0.18);
      const total = roundMoney(subtotal + tax);
      const createdAt = `2026-${m}-${day}T10:30:00Z`;

      invoiceDocs.push({
        userId,
        id: invId,
        vendorId: v.id,
        invoiceNumber: invNo,
        invoice_no: invNo,
        normalized_invoice_no: normalizeInvoiceNo(invNo),
        vendor_id: v.id,
        vendor_name: v.name,
        gstin: v.gstin,
        invoice_date: invDate,
        due_date: dueDate,
        payment_terms: v.standard_payment_terms,
        currency: v.currency,
        bank_reference: v.approved_bank_ref,
        po_number: poNo,
        subtotal,
        tax_amount: tax,
        tax_rate: 18,
        discount_amount: 0,
        total_amount: total,
        extraction_confidence: 0.98,
        risk_score: 0,
        risk_level: 'LOW',
        verdict: 'CLEAR_TO_PAY',
        status: 'paid',
        is_synthetic: true,
        scenario_key: null,
        document_id: null,
        document_meta: null,
        ai_explanation: `Verified against ${v.name} baseline (${v.approved_bank_ref}, ${v.standard_payment_terms}). Matched ${poNo} and ${grnNo}.`,
        line_items: [
          {
            id: i + 1,
            invoice_id: invId,
            description: v.item_desc,
            gl_account: v.gl_account,
            quantity: qty,
            unit_price: price,
            amount: subtotal,
            tax_rate: 18,
          },
        ],
        created_at: createdAt,
        updated_at: createdAt,
      });

      poDocs.push({
        userId,
        id: `PO-${invId}`,
        po_number: poNo,
        vendorId: v.id,
        vendor_id: v.id,
        item_description: v.item_desc,
        ordered_qty: qty,
        unit_price: price,
        total_amount: total,
        status: 'closed',
        created_at: createdAt,
      });

      grnDocs.push({
        userId,
        id: `GRN-${invId}`,
        grn_number: grnNo,
        po_number: poNo,
        vendorId: v.id,
        vendor_id: v.id,
        received_qty: qty,
        received_date: invDate,
        status: 'received',
      });

      paymentDocs.push({
        userId,
        id: `PAY-${invId}`,
        invoice_id: invId,
        vendorId: v.id,
        vendor_id: v.id,
        amount: total,
        payment_date: dueDate,
        bank_reference: v.approved_bank_ref,
        status: 'settled',
      });
    }

    memoryDocs.push(
      {
        userId,
        id: `MEM-SEM-BANK-${v.id}`,
        vendorId: v.id,
        vendor_id: v.id,
        vendor_name: v.name,
        memory_type: 'semantic',
        source_tag: 'VENDOR HISTORY',
        kind: 'bank',
        memory_key: v.approved_bank_ref,
        memory_value: v.approved_bank_ref,
        summary: `${v.name} has a verified bank account ${v.approved_bank_ref} and normal payment terms ${v.standard_payment_terms}.`,
        verification_status: 'verified',
        source_ref: `Vendor Master · ${v.id}`,
        approved: 1,
        created_at: baseTimestamp,
        updated_at: baseTimestamp,
      },
      {
        userId,
        id: `MEM-SEM-TERMS-${v.id}`,
        vendorId: v.id,
        vendor_id: v.id,
        vendor_name: v.name,
        memory_type: 'semantic',
        source_tag: 'VENDOR HISTORY',
        kind: 'terms',
        memory_key: v.standard_payment_terms,
        memory_value: v.standard_payment_terms,
        summary: `Contractual payment terms with ${v.name} are ${v.standard_payment_terms} (18% GST).`,
        verification_status: 'verified',
        source_ref: `MSA Contract · ${v.id}`,
        approved: 1,
        created_at: baseTimestamp,
        updated_at: baseTimestamp,
      },
      {
        userId,
        id: `MEM-SEM-PRICE-${v.id}`,
        vendorId: v.id,
        vendor_id: v.id,
        vendor_name: v.name,
        memory_type: 'semantic',
        source_tag: 'VENDOR HISTORY',
        kind: 'price',
        memory_key: String(v.base_price),
        memory_value: String(v.base_price),
        summary: `${v.name} ${v.item_desc} historically costs about ₹${v.base_price.toLocaleString('en-IN')} per unit across ${count} invoices, typically ${v.qty_min} to ${v.qty_max} units.`,
        verification_status: 'verified',
        source_ref: `${count} Settled Invoices`,
        approved: 1,
        created_at: baseTimestamp,
        updated_at: baseTimestamp,
      },
      {
        userId,
        id: `MEM-EPI-SETTLE-${v.id}`,
        vendorId: v.id,
        vendor_id: v.id,
        vendor_name: v.name,
        memory_type: 'episodic',
        source_tag: 'VENDOR HISTORY',
        kind: 'payment_history',
        memory_key: `${v.id}-HIST`,
        memory_value: `${totalSpend}`,
        summary: `${count} historical invoices totaling ₹${totalSpend.toLocaleString('en-IN')} settled cleanly via ${v.approved_bank_ref}.`,
        verification_status: 'verified',
        source_ref: 'AP Ledger',
        approved: 1,
        created_at: '2026-11-25T16:00:00Z',
        updated_at: '2026-11-25T16:00:00Z',
      }
    );
  }

  const proceduralRules = [
    {
      id: 'MEM-PROC-BANK',
      vendor_id: 'GLOBAL',
      vendor_name: 'All Vendors (AP Policy)',
      kind: 'procedure',
      memory_key: 'RULE-BANK-HOLD',
      memory_value: 'HARD_STOP',
      summary: 'Bank-detail changes trigger an automatic payment hold until independently verified via call-back or signed bank mandate.',
      source_ref: 'SOP-AP-01 · Treasury Control',
    },
    {
      id: 'MEM-PROC-DUP',
      vendor_id: 'GLOBAL',
      vendor_name: 'All Vendors (AP Policy)',
      kind: 'procedure',
      memory_key: 'RULE-DUP-HOLD',
      memory_value: 'HARD_STOP',
      summary: 'Exact or normalized near-duplicate invoice numbers matching settled invoices must be blocked to prevent double disbursement.',
      source_ref: 'SOP-AP-02 · Duplicate Guard',
    },
    {
      id: 'MEM-PROC-3WAY',
      vendor_id: 'GLOBAL',
      vendor_name: 'All Vendors (AP Policy)',
      kind: 'procedure',
      memory_key: 'RULE-3WAY-MATCH',
      memory_value: 'REQUIRED_GT_1L',
      summary: 'Invoices with PO references require Three-Way Match across Purchase Order, Goods Receipt Note (GRN), and billed quantities.',
      source_ref: 'SOP-AP-03 · Procurement Control',
    },
    {
      id: 'MEM-PROC-LEARN',
      vendor_id: 'GLOBAL',
      vendor_name: 'All Vendors (AP Policy)',
      kind: 'procedure',
      memory_key: 'RULE-HUMAN-GATE',
      memory_value: 'VERIFIED_ONLY',
      summary: 'Only authorized human review decisions update trusted semantic vendor memory; unresolved anomalies never become confirmed fraud records.',
      source_ref: 'SOP-AP-04 · Hindsight Governance',
    },
    {
      id: 'MEM-PROC-GL-ASSIGN',
      vendor_id: 'GLOBAL',
      vendor_name: 'All Vendors (AP Policy)',
      kind: 'gl_mapping',
      memory_key: 'RULE-GL-AUTO-ASSIGN',
      memory_value: JSON.stringify({
        strategy: 'description_keyword_then_vendor_baseline',
        rules: [
          { keywords: ['laptop', 'workstation', 'server', 'hardware', 'monitor'], gl_account: '1540-IT Equipment' },
          { keywords: ['software', 'license', 'saas', 'cloud', 'subscription'], gl_account: '6410-Software Subscriptions' },
          { keywords: ['chair', 'desk', 'furniture', 'fixture', 'ergonomic'], gl_account: '6210-Office Fixtures' },
          { keywords: ['bearing', 'cnc', 'steel', 'component', 'assembly', 'raw'], gl_account: '5120-Raw Components' },
          { keywords: ['freight', 'shipping', 'pallet', 'logistics', 'courier'], gl_account: '5310-Inbound Freight' },
          { keywords: ['sensor', 'cleanroom', 'equipment', 'modular'], gl_account: '6190-Special Procurement' },
        ],
        fallback_gl: '6100-Operations',
      }),
      summary:
        'Automatically assign GL accounts on incoming invoice line items by matching vendor and line-item description keywords (IT Hardware -> 1540, SaaS -> 6410, Fixtures -> 6210, Raw Components -> 5120, Freight -> 5310) before falling back to vendor historical GL baselines.',
      source_ref: 'SOP-AP-05 · Automated GL Coding',
    },
  ];

  for (const rule of proceduralRules) {
    memoryDocs.push({
      userId,
      id: rule.id,
      vendorId: rule.vendor_id,
      vendor_id: rule.vendor_id,
      vendor_name: rule.vendor_name,
      memory_type: 'procedural',
      source_tag: 'POLICY RULE',
      kind: rule.kind,
      memory_key: rule.memory_key,
      memory_value: rule.memory_value,
      summary: rule.summary,
      verification_status: 'verified',
      source_ref: rule.source_ref,
      approved: 1,
      created_at: baseTimestamp,
      updated_at: baseTimestamp,
    });
  }

  memoryDocs.push({
    userId,
    id: 'MEM-REV-CS-PRICE',
    vendorId: 'VND-CS',
    vendor_id: 'VND-CS',
    vendor_name: 'CloudSoft Ltd',
    memory_type: 'semantic',
    source_tag: 'LEARNED FROM REVIEWER',
    kind: 'price',
    memory_key: '14400',
    memory_value: '14400',
    summary: 'Authorized Q4 SaaS renewal rate of ₹14,400/license (+20% enterprise tier upgrade) approved by Finance Manager (Meera Nair).',
    verification_status: 'verified',
    source_ref: 'Review Case · RC-CS-Q4',
    approved: 1,
    created_at: '2026-11-18T11:20:00Z',
    updated_at: '2026-11-18T11:20:00Z',
  });

  const activePos = [
    { id: 'PO-SCEN-1', po: 'PO-INV-3001', vid: 'VND-ABC', desc: 'Laptop', qty: 10, price: 50000, grn: 'GRN-INV-3001', rqty: 10 },
    { id: 'PO-SCEN-2', po: 'PO-INV-2001', vid: 'VND-ABC', desc: 'Laptop', qty: 10, price: 50000, grn: 'GRN-INV-2001', rqty: 10 },
    { id: 'PO-SCEN-3', po: 'PO-INV-2002', vid: 'VND-ABC', desc: 'Laptop', qty: 10, price: 50000, grn: 'GRN-INV-2002', rqty: 10 },
    { id: 'PO-SCEN-5', po: 'PO-FW-1025', vid: 'VND-FW', desc: 'Precision CNC Bearing Assembly', qty: 100, price: 1200, grn: 'GRN-FW-1025', rqty: 100 },
    { id: 'PO-SCEN-7', po: 'PO-CS-319', vid: 'VND-CS', desc: 'Software License', qty: 5, price: 12000, grn: 'GRN-CS-319', rqty: 5 },
    { id: 'PO-SCEN-8', po: 'PO-APX-502', vid: 'VND-APX', desc: 'Cold-Chain Pallet Shipment', qty: 12, price: 8000, grn: 'GRN-APX-502', rqty: 10 },
    { id: 'PO-SCEN-10', po: 'PO-CS-340', vid: 'VND-CS', desc: 'Software License', qty: 5, price: 14400, grn: 'GRN-CS-340', rqty: 5 },
  ];

  for (const p of activePos) {
    const poTot = roundMoney(p.qty * p.price * 1.18);
    poDocs.push({
      userId,
      id: p.id,
      po_number: p.po,
      vendorId: p.vid,
      vendor_id: p.vid,
      item_description: p.desc,
      ordered_qty: p.qty,
      unit_price: p.price,
      total_amount: poTot,
      status: 'open',
      created_at: '2026-12-01T09:00:00Z',
    });
    grnDocs.push({
      userId,
      id: `GRN-${p.id}`,
      grn_number: p.grn,
      po_number: p.po,
      vendorId: p.vid,
      vendor_id: p.vid,
      received_qty: p.rqty,
      received_date: '2026-12-08',
      status: 'received',
    });
  }

  const testScenarios = [
    {
      id: 'SCEN-01-CLEAN',
      scenario_key: 'clean_invoice',
      invoice_no: 'INV-3001',
      vendor_id: 'VND-ABC',
      vendor_name: 'ABC Technologies',
      gstin: '29AABCA1234F1Z5',
      invoice_date: '2026-12-10',
      due_date: '2027-01-09',
      payment_terms: 'Net 30',
      bank_reference: 'XXXX4521',
      po_number: 'PO-INV-3001',
      desc: 'Laptop',
      gl: '1540-IT Equipment',
      qty: 10,
      unit_price: 50000,
      tax_override: null as number | null,
      status: 'pending',
      created_at: '2026-12-10T10:00:00Z',
    },
    {
      id: 'SCEN-02-SUSPICIOUS',
      scenario_key: 'suspicious_invoice',
      invoice_no: 'INV-2001',
      vendor_id: 'VND-ABC',
      vendor_name: 'ABC Technologies',
      gstin: '29AABCA1234F1Z5',
      invoice_date: '2026-12-12',
      due_date: '2026-12-19',
      payment_terms: 'Net 7',
      bank_reference: 'XXXX9824',
      po_number: 'PO-INV-2001',
      desc: 'Laptop',
      gl: '1540-IT Equipment',
      qty: 10,
      unit_price: 85000,
      tax_override: null,
      status: 'on_hold',
      created_at: '2026-12-12T11:15:00Z',
    },
    {
      id: 'SCEN-03-SAME-PRICE',
      scenario_key: 'same_price_again',
      invoice_no: 'INV-2002',
      vendor_id: 'VND-ABC',
      vendor_name: 'ABC Technologies',
      gstin: '29AABCA1234F1Z5',
      invoice_date: '2026-12-16',
      due_date: '2026-12-23',
      payment_terms: 'Net 7',
      bank_reference: 'XXXX9824',
      po_number: 'PO-INV-2002',
      desc: 'Laptop',
      gl: '1540-IT Equipment',
      qty: 10,
      unit_price: 85000,
      tax_override: null,
      status: 'pending',
      created_at: '2026-12-16T09:30:00Z',
    },
    {
      id: 'SCEN-04-DUPLICATE',
      scenario_key: 'duplicate_invoice',
      invoice_no: 'INV-1003',
      vendor_id: 'VND-ABC',
      vendor_name: 'ABC Technologies',
      gstin: '29AABCA1234F1Z5',
      invoice_date: '2026-12-14',
      due_date: '2027-01-13',
      payment_terms: 'Net 30',
      bank_reference: 'XXXX4521',
      po_number: 'PO-INV-1003',
      desc: 'Laptop',
      gl: '1540-IT Equipment',
      qty: 10,
      unit_price: 50000,
      tax_override: null,
      status: 'on_hold',
      created_at: '2026-12-14T14:20:00Z',
    },
    {
      id: 'SCEN-05-FORGEWORKS',
      scenario_key: 'forgeworks_anomaly',
      invoice_no: 'FW-INV1025',
      vendor_id: 'VND-FW',
      vendor_name: 'ForgeWorks Manufacturing Ltd',
      gstin: '27AABCF9981K1Z2',
      invoice_date: '2026-12-14',
      due_date: '2026-12-21',
      payment_terms: 'Net 7',
      bank_reference: 'UNKN-XXXX9824',
      po_number: 'PO-FW-1025',
      desc: 'Precision CNC Bearing Assembly',
      gl: '5120-Raw Components',
      qty: 100,
      unit_price: 1650,
      tax_override: null,
      status: 'pending',
      created_at: '2026-12-14T16:00:00Z',
    },
    {
      id: 'SCEN-06-NEAR-DUP',
      scenario_key: 'near_duplicate',
      invoice_no: 'NF-205B',
      vendor_id: 'VND-NV',
      vendor_name: 'Nova Furnishings',
      gstin: '07AABCN4420M1Z9',
      invoice_date: '2026-06-18',
      due_date: '2026-08-02',
      payment_terms: 'Net 45',
      bank_reference: 'XXXX7788',
      po_number: 'PO-NF-205',
      desc: 'Office Chair',
      gl: '6210-Office Fixtures',
      qty: 20,
      unit_price: 7500,
      tax_override: null,
      status: 'pending',
      created_at: '2026-12-13T10:00:00Z',
    },
    {
      id: 'SCEN-07-TAX-ERR',
      scenario_key: 'tax_mismatch',
      invoice_no: 'CS-319',
      vendor_id: 'VND-CS',
      vendor_name: 'CloudSoft Ltd',
      gstin: '36AABCC8812P1Z4',
      invoice_date: '2026-12-15',
      due_date: '2027-01-14',
      payment_terms: 'Net 30',
      bank_reference: 'XXXX1290',
      po_number: 'PO-CS-319',
      desc: 'Software License',
      gl: '6410-Software Subscriptions',
      qty: 5,
      unit_price: 12000,
      tax_override: 16800,
      status: 'pending',
      created_at: '2026-12-15T12:10:00Z',
    },
    {
      id: 'SCEN-08-QTY-MISMATCH',
      scenario_key: 'quantity_discrepancy',
      invoice_no: 'APX-502',
      vendor_id: 'VND-APX',
      vendor_name: 'Apex Logistics & Freight',
      gstin: '33AABCA7719Q1Z8',
      invoice_date: '2026-12-16',
      due_date: '2026-12-31',
      payment_terms: 'Net 15',
      bank_reference: 'KOTK-XXXX2290',
      po_number: 'PO-APX-502',
      desc: 'Cold-Chain Pallet Shipment',
      gl: '5310-Inbound Freight',
      qty: 16,
      unit_price: 8000,
      tax_override: null,
      status: 'pending',
      created_at: '2026-12-16T10:20:00Z',
    },
    {
      id: 'SCEN-09-NEW-VENDOR',
      scenario_key: 'new_vendor',
      invoice_no: 'ZQS-001',
      vendor_id: null,
      vendor_name: 'Zenith Quantum Supplies',
      gstin: '27AABCZ5512D1Z1',
      invoice_date: '2026-12-16',
      due_date: '2026-12-23',
      payment_terms: 'Net 7',
      bank_reference: 'YESB-XXXX8841',
      po_number: null,
      desc: 'Modular Cleanroom Sensor Kit',
      gl: '6190-Special Procurement',
      qty: 4,
      unit_price: 32000,
      tax_override: null,
      status: 'pending',
      created_at: '2026-12-16T11:45:00Z',
    },
    {
      id: 'SCEN-10-VERIFIED-CHANGE',
      scenario_key: 'verified_price_change',
      invoice_no: 'CS-340',
      vendor_id: 'VND-CS',
      vendor_name: 'CloudSoft Ltd',
      gstin: '36AABCC8812P1Z4',
      invoice_date: '2026-12-17',
      due_date: '2027-01-16',
      payment_terms: 'Net 30',
      bank_reference: 'XXXX1290',
      po_number: 'PO-CS-340',
      desc: 'Software License',
      gl: '6410-Software Subscriptions',
      qty: 5,
      unit_price: 14400,
      tax_override: null,
      status: 'pending',
      created_at: '2026-12-17T08:00:00Z',
    },
  ];

  for (const s of testScenarios) {
    const subtotal = roundMoney(s.qty * s.unit_price);
    const tax = s.tax_override !== null ? roundMoney(s.tax_override) : roundMoney(subtotal * 0.18);
    const total = roundMoney(subtotal + tax);
    const isDupScenario = s.id === 'SCEN-04-DUPLICATE';

    invoiceDocs.push({
      userId,
      id: s.id,
      vendorId: s.vendor_id || 'UNREGISTERED',
      invoiceNumber: isDupScenario ? `${s.invoice_no}#DUP-${s.id}` : s.invoice_no,
      invoice_no: s.invoice_no,
      normalized_invoice_no: normalizeInvoiceNo(s.invoice_no),
      vendor_id: s.vendor_id,
      vendor_name: s.vendor_name,
      gstin: s.gstin,
      invoice_date: s.invoice_date,
      due_date: s.due_date,
      payment_terms: s.payment_terms,
      currency: 'INR',
      bank_reference: s.bank_reference,
      po_number: s.po_number,
      subtotal,
      tax_amount: tax,
      tax_rate: 18,
      discount_amount: 0,
      total_amount: total,
      extraction_confidence: 0.97,
      risk_score: 0,
      risk_level: 'LOW',
      verdict: 'CLEAR_TO_PAY',
      status: s.status,
      is_synthetic: true,
      scenario_key: s.scenario_key,
      document_id: null,
      document_meta: null,
      ai_explanation: '',
      line_items: [
        {
          id: 1,
          invoice_id: s.id,
          description: s.desc,
          gl_account: s.gl,
          quantity: s.qty,
          unit_price: s.unit_price,
          amount: subtotal,
          tax_rate: 18,
        },
      ],
      created_at: s.created_at,
      updated_at: s.created_at,
    });
  }

  await db.collection(COLLECTIONS.vendors).insertMany(vendorDocs);
  await db.collection(COLLECTIONS.invoices).insertMany(invoiceDocs);
  await db.collection(COLLECTIONS.purchase_orders).insertMany(poDocs);
  await db.collection(COLLECTIONS.goods_receipts).insertMany(grnDocs);
  await db.collection(COLLECTIONS.payments).insertMany(paymentDocs);
  await db.collection(COLLECTIONS.vendor_memory).insertMany(memoryDocs);

  await db.collection(COLLECTIONS.audit_logs).insertOne({
    userId,
    id: `AUD-SEED-${Date.now()}`,
    entity_type: 'system',
    entity_id: 'ledgermind',
    action: 'SEED_SYNTHETIC_DATASET',
    actor: 'System Seeder',
    details:
      'Initialized 5 vendors (ABC Technologies, Nova Furnishings, CloudSoft Ltd, ForgeWorks, Apex Logistics), 52 historical settled invoices, 10 test scenario invoices, and Hindsight memory baselines in MongoDB Atlas.',
    previous_value: null,
    new_value: '62 invoices',
    created_at: '2026-12-17T08:00:00Z',
  });

  // Run deterministic analysis for the 10 active scenario invoices
  for (const sc of testScenarios) {
    await analyzeInvoice(db, userId, sc.id, { memoryEnabled: true, persist: true });
  }

  return {
    seeded: true,
    counts: {
      vendors: vendorDocs.length,
      invoices: invoiceDocs.length,
    },
  };
}
