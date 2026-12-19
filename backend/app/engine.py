from decimal import Decimal
from typing import Any, Dict, List
import numpy as np
from rapidfuzz import fuzz

from .memory import HindsightMemoryService

VENDOR_BASELINES: Dict[str, Dict[str, Any]] = {
    "ABC Technologies": {
        "bank_account": "XXXX4521",
        "payment_terms": "Net 30",
        "historical_prices": [49000, 50000, 51000, 49000, 50000, 51000, 49000, 50000, 51000, 49000, 50000, 51000],
        "seen_invoices": [f"INV-{1001 + i}" for i in range(12)],
    },
    "Nova Furnishings": {
        "bank_account": "XXXX7788",
        "payment_terms": "Net 45",
        "historical_prices": [7000, 7100, 7200, 7300, 7400, 7500, 7200, 7300, 7400, 7250],
        "seen_invoices": [f"NF-{200 + i}" for i in range(10)],
    },
    "CloudSoft Ltd": {
        "bank_account": "XXXX1290",
        "payment_terms": "Net 30",
        "historical_prices": [12000] * 10,
        "seen_invoices": [f"CS-{300 + i}" for i in range(10)],
    },
    "ForgeWorks Manufacturing Ltd": {
        "bank_account": "ICIC-XXXX7830",
        "payment_terms": "Net 30",
        "historical_prices": [1180, 1200, 1190, 1210, 1200, 1220, 1195, 1200, 1205, 1200],
        "seen_invoices": [f"FW-{901 + i}" for i in range(10)],
    },
    "Apex Logistics & Freight": {
        "bank_account": "KOTK-XXXX2290",
        "payment_terms": "Net 15",
        "historical_prices": [7900, 8000, 8100, 7950, 8000, 8050, 8000, 8100, 7950, 8000],
        "seen_invoices": [f"APX-{401 + i}" for i in range(10)],
    },
}


def evaluate_invoice(
    invoice: Dict[str, Any],
    memory: HindsightMemoryService,
    memory_enabled: bool = True,
) -> Dict[str, Any]:
    vendor = str(invoice.get("vendor") or invoice.get("vendor_name") or "Unknown")
    baseline = VENDOR_BASELINES.get(vendor)
    flags: List[Dict[str, Any]] = []
    risk_score = 0

    if not baseline:
        flags.append({
            "kind": "vendor",
            "severity": "HIGH",
            "evidence": f"Vendor '{vendor}' not found in verified vendor master.",
            "risk_points": 45,
        })
        risk_score += 45
    else:
        inv_no = str(invoice.get("invoice_no", ""))
        for seen in baseline["seen_invoices"]:
            ratio = fuzz.ratio(inv_no.upper(), seen.upper())
            if inv_no.upper() == seen.upper() or ratio >= 88:
                flags.append({
                    "kind": "duplicate",
                    "severity": "HIGH",
                    "evidence": f"Invoice {inv_no} matches/closely resembles settled invoice {seen} ({ratio:.0f}% similarity).",
                    "risk_points": 40,
                })
                risk_score += 40
                break

        bank = str(invoice.get("bank_account") or invoice.get("bank_reference") or "")
        if bank and bank != baseline["bank_account"]:
            learned = memory.is_approved_exception(vendor, "bank", bank) if memory_enabled else None
            if not learned:
                flags.append({
                    "kind": "bank",
                    "severity": "HIGH",
                    "evidence": f"Bank account {bank} differs from verified master {baseline['bank_account']}.",
                    "risk_points": 40,
                })
                risk_score += 40

        items = invoice.get("line_items") or []
        if items:
            unit_price = float(items[0].get("unit_price", 0))
            median_price = float(np.median(baseline["historical_prices"]))
            if median_price > 0 and ((unit_price - median_price) / median_price) > 0.20:
                learned = memory.is_approved_exception(vendor, "price", str(int(unit_price))) if memory_enabled else None
                if not learned:
                    pct = ((unit_price - median_price) / median_price) * 100
                    flags.append({
                        "kind": "price",
                        "severity": "HIGH" if pct >= 50 else "MEDIUM",
                        "evidence": f"Unit price ₹{unit_price:,.0f} is +{pct:.1f}% above historical median ₹{median_price:,.0f}.",
                        "risk_points": 35 if pct >= 50 else 25,
                    })
                    risk_score += 35 if pct >= 50 else 25

        terms = str(invoice.get("payment_terms") or "")
        if terms and terms.lower() != baseline["payment_terms"].lower():
            learned = memory.is_approved_exception(vendor, "terms", terms) if memory_enabled else None
            if not learned:
                flags.append({
                    "kind": "terms",
                    "severity": "LOW",
                    "evidence": f"Payment terms changed from {baseline['payment_terms']} to {terms}.",
                    "risk_points": 10,
                })
                risk_score += 10

    subtotal = Decimal(str(invoice.get("subtotal", 0)))
    tax = Decimal(str(invoice.get("tax", invoice.get("tax_amount", 0))))
    total = Decimal(str(invoice.get("total", invoice.get("total_amount", 0))))
    if abs((subtotal + tax) - total) > Decimal("1.00"):
        flags.append({
            "kind": "tax",
            "severity": "MEDIUM",
            "evidence": f"Subtotal ({subtotal}) + Tax ({tax}) != Total ({total}).",
            "risk_points": 15,
        })
        risk_score += 15

    capped = min(100, risk_score)
    verdict = "HOLD_PAYMENT" if capped >= 30 or any(f["severity"] == "HIGH" for f in flags) else "CLEAR_TO_PAY"
    recalled = memory.recall_context(vendor, f"invoice {invoice.get('invoice_no', '')}") if memory_enabled else []

    return {
        "invoice": invoice,
        "flags": flags,
        "recalled_memories": recalled,
        "risk_score": capped,
        "verdict": verdict,
    }
