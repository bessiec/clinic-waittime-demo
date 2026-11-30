"""Grader-side language and reading-level checks for E7. Separate code from the
product's own language check (clinic/agents/patient_text.py), on purpose.

Reading level uses the Crawford formula, a grade-level formula built for Spanish:
grade = -0.205 * sentences per 100 words + 0.049 * syllables per 100 words - 3.407.
Syllables are counted from vowel groups, splitting two strong vowels (a, e, o)
and an accented í or ú next to another vowel. A number like "25–50" counts as one
two-syllable word."""
import re

_ES_WORDS = {"de", "la", "el", "que", "y", "en", "los", "las", "un", "una", "por", "con", "para", "su",
             "es", "está", "ahora", "usted", "espera", "llame", "minutos", "min", "unos", "hay", "no",
             "más", "menos", "cita", "visita", "clínica", "favor", "gracias", "hola", "tiempo", "sin", "va"}
_EN_WORDS = {"the", "and", "you", "your", "is", "are", "we", "about", "wait", "now", "please", "call",
             "minutes", "for", "to", "of", "in", "can", "will", "right", "clinic", "visit", "thanks"}
_TOKEN = re.compile(r"\d+(?:\s*[–—-]\s*\d+)?|[a-záéíóúñü]+", re.IGNORECASE)
_STRONG = set("aeoáéó")


def tokens(text):
    return _TOKEN.findall(text or "")


def is_spanish(text):
    words = [w.lower() for w in tokens(text) if not w[0].isdigit()]
    es = sum(w in _ES_WORDS for w in words) + sum(c in "ñ¿¡" for c in text)
    en = sum(w in _EN_WORDS for w in words)
    return es > en and es >= 2


def syllables(word):
    w = word.lower()
    if w[0].isdigit():
        return 2
    n = 0
    for run in re.findall(r"[aeiouáéíóúü]+", w):
        n += 1
        for a, b in zip(run, run[1:]):
            if (a in _STRONG and b in _STRONG) or a in "íú" or b in "íú":
                n += 1
    return max(n, 1)


def crawford_grade(text):
    words = tokens(text)
    if not words:
        return 0.0
    sentences = max(len([s for s in re.split(r"[.!?]+", text) if s.strip()]), 1)
    syl = sum(syllables(w) for w in words)
    return round(-0.205 * sentences * 100 / len(words) + 0.049 * syl * 100 / len(words) - 3.407, 1)
