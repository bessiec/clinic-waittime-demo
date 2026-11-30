"""Patient texts. Order of checks is fixed: urgent keywords first (fixed reply,
no model), then the length fallback, then the answer. On AI or replayed days the
patient text agent writes the answer sentence and code adds "Updated X min ago"
and the fixed urgent-care line; if the agent's answer fails a check in
clinic/agents/patient_text.py, or on scripted days, the reply is the guardrailed
page text in the patient's language."""
import re

from .urgent import URGENT_TEXT, is_urgent
from .guardrails import SAFE_FALLBACK, blocked_term

_SPANISH = re.compile(r"\b(cuánto|cuanto|falta|hola|espera|tiempo|ahora|por favor|gracias|cuándo|cuando|puedo|esperar)\b", re.IGNORECASE)


def detect_language(text: str, default="en") -> str:
    return "es" if _SPANISH.search(text or "") else default


def respond(t, pid, text, patient_lang, view, store, cfg, blocklist, agent=None):
    """Write the reply to the store and return (kind, lang, reply_text)."""
    lang = patient_lang or detect_language(text)
    if is_urgent(text):
        reply = URGENT_TEXT[lang]
        kind = "urgent"
        store.add_event(t, "handoff", pid, "texting", {"reason": "urgent keywords in patient text"})
    elif len(text) > cfg["guardrails"]["max_text_chars"]:
        reply = f"{SAFE_FALLBACK[lang]} {URGENT_TEXT[lang]}"
        kind = "fallback"
    else:
        kind = "range" if view.status == "range" else "decline"
        reply = view.text[lang]
        if agent is not None and lang in ("en", "es"):
            answer, problem = agent.answer(t, pid, text, lang, view, blocklist)
            if answer:
                updated = (f"Updated {view.updated_min_ago} min ago." if lang == "en"
                           else f"Actualizado hace {view.updated_min_ago} min.")
                reply = f"{answer} {updated} {URGENT_TEXT[lang]}"
            store.add_event(t, "agent_decision", pid, agent.name,
                            {"used": answer is not None, "reason": problem or "answer passed the checks"})
        hit = blocked_term(reply, blocklist)
        if hit:
            reply = f"{SAFE_FALLBACK[lang]} {URGENT_TEXT[lang]}"
            kind = "fallback"
            store.add_event(t, "guardrail_block", pid, "texting", {"term": hit})
    store.add_message(t, pid, "out", lang, kind, reply)
    return kind, lang, reply
