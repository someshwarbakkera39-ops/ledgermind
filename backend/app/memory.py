import os
import sqlite3
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

try:
    from hindsight_client import Hindsight  # type: ignore
except ImportError:
    Hindsight = None


class HindsightMemoryService:
    """Integrates Vectorize Hindsight (recall / retain) with a local SQLite verified-exceptions fallback."""

    def __init__(self, db_path: str = "hindsight_ap.db") -> None:
        self.db_path = db_path
        self.api_key = os.getenv("HINDSIGHT_API_KEY", "").strip()
        self.base_url = os.getenv("HINDSIGHT_BASE_URL", "https://api.hindsight.ai").strip()
        self.bank_id = os.getenv("HINDSIGHT_BANK", "hindsight-ap").strip()
        self.client = Hindsight(base_url=self.base_url, api_key=self.api_key) if (Hindsight and self.api_key) else None
        self._init_local_store()

    def _conn(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_local_store(self) -> None:
        with self._conn() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS hindsight_memories (
                    id TEXT PRIMARY KEY,
                    vendor TEXT NOT NULL,
                    memory_type TEXT NOT NULL,
                    source_tag TEXT NOT NULL,
                    kind TEXT NOT NULL,
                    memory_key TEXT NOT NULL,
                    summary TEXT NOT NULL,
                    approved INTEGER,
                    created_at TEXT NOT NULL
                )
                """
            )

    def seed_vendor_history(self) -> Dict[str, Any]:
        now = datetime.now(timezone.utc).isoformat()
        baselines = [
            ("MEM-ABC-BANK", "ABC Technologies", "semantic", "VENDOR HISTORY", "bank", "XXXX4521", "ABC Technologies has verified bank account XXXX4521, Net 30 terms, avg Laptop price ₹50,000 across 12 invoices.", 1),
            ("MEM-NV-BANK", "Nova Furnishings", "semantic", "VENDOR HISTORY", "bank", "XXXX7788", "Nova Furnishings has verified bank account XXXX7788, Net 45 terms, avg Office Chair price ₹7,250 across 10 invoices.", 1),
            ("MEM-CS-BANK", "CloudSoft Ltd", "semantic", "VENDOR HISTORY", "bank", "XXXX1290", "CloudSoft Ltd has verified bank account XXXX1290, Net 30 terms, avg Software License price ₹12,000 across 10 invoices.", 1),
            ("MEM-FW-BANK", "ForgeWorks Manufacturing Ltd", "semantic", "VENDOR HISTORY", "bank", "ICIC-XXXX7830", "ForgeWorks Manufacturing Ltd has verified bank account ICIC-XXXX7830, Net 30 terms, avg CNC bearing ₹1,200.", 1),
            ("MEM-APX-BANK", "Apex Logistics & Freight", "semantic", "VENDOR HISTORY", "bank", "KOTK-XXXX2290", "Apex Logistics & Freight has verified bank account KOTK-XXXX2290, Net 15 terms, avg shipment ₹8,000.", 1),
        ]
        with self._conn() as conn:
            conn.execute("DELETE FROM hindsight_memories")
            for row in baselines:
                conn.execute(
                    "INSERT INTO hindsight_memories (id, vendor, memory_type, source_tag, kind, memory_key, summary, approved, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (*row, now),
                )
        if self.client:
            for row in baselines:
                try:
                    self.client.retain(bank_id=self.bank_id, content=f"[{row[3]}] {row[1]}: {row[6]}")
                except Exception:
                    pass
        return {"seeded": len(baselines)}

    def recall_context(self, vendor: str, query: str) -> List[Dict[str, Any]]:
        results: List[Dict[str, Any]] = []
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM hindsight_memories WHERE LOWER(vendor) = LOWER(?) ORDER BY created_at DESC",
                (vendor,),
            ).fetchall()
            for r in rows:
                results.append(dict(r))

        if self.client:
            try:
                recalled = self.client.recall(bank_id=self.bank_id, query=f"{vendor}: {query}")
                for item in getattr(recalled, "results", []) or []:
                    text = str(getattr(item, "text", item))
                    tag = "LEARNED FROM REVIEWER" if "LEARNED FROM REVIEWER" in text else "VENDOR HISTORY"
                    results.append({"source_tag": tag, "summary": text, "vendor": vendor})
            except Exception:
                pass
        return results

    def remember_decision(self, vendor: str, kind: str, value: str, approved: bool, note: str) -> Dict[str, Any]:
        now = datetime.now(timezone.utc).isoformat()
        mem_id = f"MEM-REV-{abs(hash((vendor, kind, value, now)))}"
        status_word = "APPROVED" if approved else "REJECTED"
        summary = f"Reviewer {status_word} {kind}={value} for {vendor}. Note: {note}"
        with self._conn() as conn:
            conn.execute(
                "INSERT INTO hindsight_memories (id, vendor, memory_type, source_tag, kind, memory_key, summary, approved, created_at) VALUES (?, ?, 'semantic', 'LEARNED FROM REVIEWER', ?, ?, ?, ?, ?)",
                (mem_id, vendor, kind, str(value), summary, 1 if approved else 0, now),
            )
        if self.client:
            try:
                self.client.retain(bank_id=self.bank_id, content=f"[LEARNED FROM REVIEWER] {summary}")
            except Exception:
                pass
        return {"id": mem_id, "vendor": vendor, "kind": kind, "value": value, "approved": approved, "summary": summary}

    def is_approved_exception(self, vendor: str, kind: str, value: str) -> Optional[str]:
        with self._conn() as conn:
            row = conn.execute(
                """
                SELECT summary FROM hindsight_memories
                WHERE LOWER(vendor) = LOWER(?) AND kind = ? AND LOWER(memory_key) = LOWER(?) AND approved = 1
                ORDER BY created_at DESC LIMIT 1
                """,
                (vendor, kind, str(value)),
            ).fetchone()
            return row["summary"] if row else None
