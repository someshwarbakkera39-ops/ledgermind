from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_health_and_seed():
    res = client.get("/api/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"

    seed = client.post("/api/seed")
    assert seed.status_code == 200
    assert seed.json()["seeded"] >= 5


def test_memory_before_and_after_decision():
    client.post("/api/seed")
    suspicious = {
        "vendor": "ABC Technologies",
        "invoice_no": "INV-2001",
        "bank_account": "XXXX9824",
        "payment_terms": "Net 7",
        "line_items": [{"description": "Laptop", "unit_price": 85000, "qty": 10, "amount": 850000}],
        "subtotal": 850000,
        "tax": 153000,
        "total": 1003000,
    }
    before = client.post("/api/invoices/analyze", json={"invoice": suspicious, "memory_enabled": True}).json()
    kinds_before = {f["kind"] for f in before["flags"]}
    assert "price" in kinds_before
    assert "bank" in kinds_before

    # Approve the 85000 unit price increase
    client.post("/api/invoices/decide", json={
        "vendor": "ABC Technologies",
        "kind": "price",
        "value": "85000",
        "approved": True,
        "note": "Approved enterprise workstation spec upgrade",
        "invoice": suspicious,
    })

    # Re-evaluate next invoice INV-2002 with same price 85000
    next_inv = {**suspicious, "invoice_no": "INV-2002", "payment_terms": "Net 30"}
    after = client.post("/api/invoices/analyze", json={"invoice": next_inv, "memory_enabled": True}).json()
    kinds_after = {f["kind"] for f in after["flags"]}
    assert "price" not in kinds_after
    assert "bank" in kinds_after
