"""Patient text agent (SPEC: answer "how long?" from the current estimate, in the
patient's language; acts alone, inside guardrails).

It never sees an urgent text: clinic/texting.py runs the urgent keyword check
first and sends the fixed urgent-care reply without calling any model. For other
texts the agent sees the patient's message, their language and the wait page as
it reads right now, and writes one short answer.

Its limits are code, not prompt. It writes only the answer sentence; code adds
"Updated X min ago" and the fixed urgent-care line. Before anything is sent,
check_reply() makes sure the answer is in the patient's language, has no names
or medical words, uses numbers only as the page's own ranges (never one number),
makes no claim about anyone's place in line, and is short. If any check fails,
or the call fails, the patient gets the fixed page text instead and the reason
is logged."""
import re

from ..clock import fmt_12h
from ..guardrails import blocked_term

SCHEMA = {"type": "object", "properties": {
    "reply": {"type": "string", "maxLength": 240},
    "reason": {"type": "string", "maxLength": 120}},
    "required": ["reply", "reason"], "additionalProperties": False}

_EN = {"the", "is", "are", "you", "your", "we", "about", "wait", "now", "right", "please", "call", "minutes",
       "for", "to", "and", "can", "it", "in", "of", "an", "be", "will", "thanks", "sorry", "hi", "hello"}
_ES = {"el", "la", "los", "las", "es", "son", "usted", "su", "de", "que", "y", "ahora", "espera", "por",
       "favor", "llame", "unos", "minutos", "para", "con", "en", "un", "una", "hola", "gracias", "lo", "se",
       "no", "podemos", "hay", "está", "esta", "más", "menos", "le", "vamos", "cita", "próximo", "llegó",
       "atender", "recepción", "clínica", "puede", "del", "al"}
_WORD = re.compile(r"[a-záéíóúñü]+", re.IGNORECASE)

# Spelled-out numbers would get around the range check ("about forty minutes").
_NUMBER_WORDS = re.compile(
    r"\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|"
    r"ninety|hundred|half|hours|an hour|one hour|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|"
    r"quince|veinte|treinta|cuarenta|cincuenta|sesenta|noventa|cien|media|horas|una hora)\b", re.IGNORECASE)

# Place in line is only ever changed through a logged approval, so a text may not claim one.
_PLACE = re.compile(
    r"you'?re next|you are next|your turn|ahead of you|in line ahead|move you|moved you|"
    r"usted sigue|es su turno|es el siguiente|es la siguiente|delante de usted|adelant", re.IGNORECASE)

_PAIR = re.compile(r"(?:between|entre)?\s*(\d+)\s*(?:–|—|-|to|a|and|y)\s*(\d+)", re.IGNORECASE)
_UNDER = re.compile(r"(?:under|less than|menos de)\s+(\d+)", re.IGNORECASE)


def guess_lang(text):
    """'en', 'es' or None, from common words. Product-side check; the E7 grader
    has its own separate code."""
    words = [w.lower() for w in _WORD.findall(text or "")]
    en = sum(w in _EN for w in words)
    es = sum(w in _ES for w in words) + sum(ch in "ñ¿¡" for ch in text or "")
    if en == es:
        return None
    return "es" if es > en else "en"


def allowed_ranges(view):
    if view.status != "range":
        return set()
    pairs = {(view.wait_low, view.wait_high), (view.total_low, view.total_high)}
    if view.behind_high is not None and view.behind_high > 5:
        pairs.add((view.behind_low, view.behind_high))
    return {p for p in pairs if None not in p}


def check_reply(text, lang, view, blocklist, cfg):
    """None if the answer may be sent, else a one-line reason it may not."""
    text = (text or "").strip()
    if not text:
        return "empty answer"
    if len(text) > cfg["agents"]["text_max_chars"]:
        return f"longer than {cfg['agents']['text_max_chars']} characters"
    if guess_lang(text) != lang:
        return f"not clearly in the patient's language ({lang})"
    hit = blocked_term(text, blocklist)
    if hit:
        return f"contains a name or medical word ('{hit}')"
    if _PLACE.search(text):
        return "claims something about a place in line"
    m = _NUMBER_WORDS.search(text)
    if m:
        return f"spells out a time ('{m.group(0)}'); only the page's ranges may be used"
    ranges = allowed_ranges(view)
    rest = text
    for m in list(_PAIR.finditer(text)):
        if (int(m.group(1)), int(m.group(2))) not in ranges:
            return f"range {m.group(1)}–{m.group(2)} is not on the page"
        rest = rest.replace(m.group(0), " ")
    for m in list(_UNDER.finditer(rest)):
        if (0, int(m.group(1))) not in ranges:
            return f"'{m.group(0)}' is not on the page"
        rest = rest.replace(m.group(0), " ")
    if re.search(r"\d", rest):
        return "has a single number or a number not on the page"
    return None


class PatientTextAgent:
    name = "patient_text"

    def __init__(self, cfg, caller, book=None):
        self.cfg, self.caller, self.book = cfg, caller, book or {}

    def _visit(self, pid):
        """From the appointment book, which the clinic has anyway: walk-in or booked."""
        kind, appt = self.book.get(pid, ("walkin", None))
        if kind == "scheduled" and appt is not None:
            return f"They have an appointment at {fmt_12h(appt)}."
        return "They came in without an appointment (walk-in)."

    def _prompt(self, pid, text, lang, view):
        language = {"en": "English", "es": "Spanish"}.get(lang, lang)
        return "\n".join([
            f"The patient writes in {language}. Answer in {language}.",
            self._visit(pid),
            f"Their text: \"{text}\"",
            f"The clinic's wait page right now says: \"{view.text[lang]}\"",
            "Code adds the \"updated\" time and the emergency line after your answer, so leave them out.",
        ])

    def answer(self, t, pid, text, lang, view, blocklist):
        """(answer, None) if usable, else (None, reason) and the caller sends the fixed text."""
        out = self.caller.call(t, self.name, "reply", self.name, self._prompt(pid, text, lang, view), SCHEMA)
        if out is None:
            return None, "agent call failed"
        problem = check_reply(out["reply"], lang, view, blocklist, self.cfg)
        if problem:
            return None, problem
        return out["reply"].strip(), None
