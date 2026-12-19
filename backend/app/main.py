import os
from typing import Any, Dict, Optional
from fastapi import FastAPI, File, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from .engine import VENDOR_BASELINES, evaluate_invoice
from .explain import answer_chat, generate_explanation
from .extractor import parse_invoice_document
from .memory import HindsightMemoryService

app = FastAPI(title="LedgerMind API", version="1.0.0")

origins = os.getenv("CORS_ORIGINS", "http://localhost:3000,http://localhost:5173").split(",")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in origins],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

memory_service = HindsightMemoryService()


class AnalyzeRequest(BaseModel):
    invoice: Dict[str, Any]
    memory_enabled: bool = True


class DecideRequest(BaseModel):
    vendor: str
    kind: str
    value: str
    approved: bool
    note: str = ""
    invoice: Optional[Dict[str, Any]] = None


class ChatRequest(BaseModel):
    question: str
    vendor: str = "ForgeWorks Manufacturing Ltd"


@app.get("/api/health")
def health() -> Dict[str, str]:
    return {"status": "ok", "service": "LedgerMind FastAPI"}


@app.post("/api/seed")
def seed() -> Dict[str, Any]:
    return memory_service.seed_vendor_history()


@app.post("/api/invoices/extract")
async def extract_invoice(file: UploadFile = File(...)) -> Dict[str, Any]:
    content = await file.read()
    extracted = parse_invoice_document(content, file.filename or "invoice.pdf")
    return {"extracted": extracted, "confidence": 0.94}


@app.post("/api/invoices/analyze")
def analyze(req: AnalyzeRequest) -> Dict[str, Any]:
    result = evaluate_invoice(req.invoice, memory_service, memory_enabled=req.memory_enabled)
    result["explanation"] = generate_explanation(result)
    return result


@app.post("/api/invoices/decide")
def decide(req: DecideRequest) -> Dict[str, Any]:
    saved = memory_service.remember_decision(req.vendor, req.kind, req.value, req.approved, req.note)
    re_eval = evaluate_invoice(req.invoice, memory_service, memory_enabled=True) if req.invoice else None
    return {"saved": saved, "re_evaluation": re_eval}


@app.get("/api/vendors/{vendor}/history")
def vendor_history(vendor: str) -> Dict[str, Any]:
    baseline = VENDOR_BASELINES.get(vendor)
    if not baseline:
        return {"vendor": vendor, "history": []}
    return {
        "vendor": vendor,
        "bank_account": baseline["bank_account"],
        "payment_terms": baseline["payment_terms"],
        "prices": baseline["historical_prices"],
    }


@app.post("/api/chat")
def chat(req: ChatRequest) -> Dict[str, Any]:
    memories = memory_service.recall_context(req.vendor, req.question)
    return answer_chat(req.question, req.vendor, memories)
