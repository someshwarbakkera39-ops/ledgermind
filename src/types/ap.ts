export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';
export type Verdict = 'CLEAR_TO_PAY' | 'HOLD_PAYMENT' | 'REVIEW_REQUIRED';
export type InvoiceStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'on_hold'
  | 'needs_clarification'
  | 'paid';

export type AnomalySeverity = 'HIGH' | 'MEDIUM' | 'LOW';
export type AnomalyStatus = 'open' | 'approved_exception' | 'rejected_hold' | 'resolved';
export type MemoryType = 'episodic' | 'semantic' | 'procedural';
export type MemorySourceTag = 'VENDOR HISTORY' | 'LEARNED FROM REVIEWER' | 'POLICY RULE';

export interface InvoiceLineItem {
  id?: number;
  invoice_id?: string;
  description: string;
  gl_account: string;
  quantity: number;
  unit_price: number;
  amount: number;
  tax_rate: number;
}

export interface Vendor {
  id: string;
  name: string;
  gstin: string | null;
  category: string;
  verification_status: 'verified' | 'pending_verification' | 'unverified';
  approved_bank_ref: string | null;
  standard_payment_terms: string;
  currency: string;
  avg_invoice_amount: number;
  avg_unit_price: number;
  median_unit_price: number;
  typical_qty_min: number;
  typical_qty_max: number;
  total_spend: number;
  invoice_count: number;
  risk_tier: RiskLevel;
  created_at: string;
}

export interface AnomalyFlag {
  id: string;
  invoice_id: string;
  vendor_id: string | null;
  rule_id: string;
  category: string;
  kind: string;
  severity: AnomalySeverity;
  observed_value: string;
  expected_value: string;
  historical_reference: string;
  comparison_result: string;
  explanation: string;
  recommended_action: string;
  risk_points: number;
  hard_stop: boolean;
  status: AnomalyStatus;
  reviewer: string | null;
  decision_note: string | null;
  decided_at: string | null;
  suppressed_by_memory?: boolean;
  memory_reference?: string | null;
  created_at: string;
}

export interface VendorMemory {
  id: string;
  vendor_id: string;
  vendor_name: string;
  memory_type: MemoryType;
  source_tag: MemorySourceTag;
  kind: string;
  memory_key: string;
  memory_value: string;
  summary: string;
  verification_status: 'verified' | 'pending' | 'rejected';
  source_ref: string;
  approved: number | null;
  created_at: string;
  updated_at: string;
}

export interface ThreeWayMatchResult {
  has_po: boolean;
  has_grn: boolean;
  po_number: string | null;
  grn_number: string | null;
  ordered_qty: number | null;
  received_qty: number | null;
  billed_qty: number;
  po_unit_price: number | null;
  billed_unit_price: number;
  po_total: number | null;
  billed_total: number;
  status: 'MATCHED' | 'QUANTITY_MISMATCH' | 'PRICE_MISMATCH' | 'MISSING_PO_GRN';
  notes: string;
}

export interface InvoiceRecord {
  id: string;
  invoice_no: string;
  normalized_invoice_no: string;
  vendor_id: string | null;
  vendor_name: string;
  gstin: string | null;
  invoice_date: string | null;
  due_date: string | null;
  payment_terms: string | null;
  currency: string;
  bank_reference: string | null;
  po_number: string | null;
  subtotal: number;
  tax_amount: number;
  tax_rate: number;
  discount_amount: number;
  total_amount: number;
  extraction_confidence: number;
  risk_score: number;
  risk_level: RiskLevel;
  verdict: Verdict;
  status: InvoiceStatus;
  is_synthetic: boolean;
  scenario_key: string | null;
  document_id: string | null;
  ai_explanation: string;
  created_at: string;
  updated_at: string;
  line_items: InvoiceLineItem[];
  anomalies?: AnomalyFlag[];
  recalled_memories?: VendorMemory[];
  three_way_match?: ThreeWayMatchResult;
  document_url?: string | null;
  document_mime?: string | null;
  document_filename?: string | null;
}

export interface ReviewCase {
  id: string;
  invoice_id: string;
  reviewer: string;
  previous_status: string;
  new_status: string;
  action: string;
  reason: string;
  evidence: string;
  created_at: string;
}

export interface AuditLog {
  id: string;
  entity_type: string;
  entity_id: string;
  action: string;
  actor: string;
  details: string;
  previous_value: string | null;
  new_value: string | null;
  created_at: string;
}

export interface DashboardSummary {
  metrics: {
    total_invoices: number;
    total_invoice_value: number;
    pending_invoices: number;
    approved_invoices: number;
    on_hold_invoices: number;
    high_risk_invoices: number;
    potential_duplicates: number;
    vendors_monitored: number;
    potential_financial_exposure: number;
  };
  monthly_expenditure: Array<{
    month: string;
    spend: number;
    invoice_count: number;
    flagged_value: number;
  }>;
  risk_distribution: Array<{
    level: RiskLevel;
    count: number;
    value: number;
  }>;
  status_distribution: Array<{
    status: string;
    count: number;
  }>;
  vendor_comparison: Array<{
    vendor_id: string;
    vendor_name: string;
    total_spend: number;
    invoice_count: number;
    avg_risk_score: number;
  }>;
  recent_anomalies: Array<AnomalyFlag & { invoice_no?: string; vendor_name?: string }>;
}

export interface RiskWeightsConfig {
  bank_mismatch: number;
  duplicate_invoice: number;
  amount_anomaly: number;
  payment_term_deviation: number;
  calculation_discrepancy: number;
  vendor_verification: number;
  po_grn_mismatch: number;
  high_risk_threshold: number;
  medium_risk_threshold: number;
}
