import os
from typing import Any, Dict, List

try:
    from groq import Groq  # type: ignore
except ImportError:
    Groq = None


def generate_explanation(analysis: Dict[str, Any]) -> str:
    flags: List[Dict[str, Any]] = analysis.get("flags", [])
    memories: List[Dict[str, Any]] = analysis.get("recalled_memories", [])
    inv = analysis.get("invoice", {})
    if not flags:
        return (
            f"Invoice {inv.get('invoice_no')} from {inv.get('vendor', 'Vendor')} matches verified vendor baselines "
            "and historical pricing with no unresolved discrepancies. Cleared for standard payment."
        )

    groq_key = os.getenv("GROQ_API_KEY", "").strip()
    if Groq is not None and groq_key:
        try:
            client = Groq(api_key=groq_key)
            prompt = (
                "Write a concise 3-sentence audit summary citing ONLY these detected flags and Hindsight memories. "
                "Frame findings as risk indicators requiring human verification, never proven fraud.\n"
                f"Flags: {flags}\nMemories: {memories[:4]}"
            )
            resp = client.chat.completions.create(
                model="openai/gpt-oss-120b",
                messages=[{"role": "user", "content": prompt}],
            )
            return resp.choices[0].message.content or ""
        except Exception:
            pass

    reasons = " ".join(f["evidence"] for f in flags)
    return f"{reasons} These discrepancies require human finance verification before payment release."


def answer_chat(question: str, vendor: str, memories: List[Dict[str, Any]]) -> Dict[str, Any]:
    mem_text = "; ".join(m.get("summary", "") for m in memories[:5]) or "No vendor memories recalled."
    groq_key = os.getenv("GROQ_API_KEY", "").strip()
    if Groq is not None and groq_key:
        try:
            client = Groq(api_key=groq_key)
            resp = client.chat.completions.create(
                model="openai/gpt-oss-120b",
                messages=[
                    {
                        "role": "system",
                        "content": "You are LedgerMind Assistant. Answer concisely citing ONLY the vendor memories provided.",
                    },
                    {"role": "user", "content": f"Vendor: {vendor}\nMemories: {mem_text}\nQuestion: {question}"},
                ],
            )
            ans = (resp.choices[0].message.content or "").strip()
            if ans:
                return {"answer": ans, "memories_used": memories[:5], "question": question}
        except Exception:
            pass

    return {
        "answer": f"Based on Hindsight Memory for {vendor}: {mem_text}",
        "memories_used": memories[:5],
        "question": question,
    }
