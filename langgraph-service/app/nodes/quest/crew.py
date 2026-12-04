"""
Quest crew: which agent a day's task may be done with, what the task's button
opens, and what happened there. Pure: no I/O, no clock, no model.

The task model only chooses among the agents these rules allow, and the line
that pre-fills the check-in is built here from the agent's own rows, never by
a model. Nothing here completes a task or moves the streak: an agent can only
prepare the check-in, which the student still makes themselves.

The outcome line reads only what chat may already see: who a Beaker email went
to and its stage, Talon's listing titles and counts, a Quill essay's title and
word count, and that a Poise mock happened. Names and titles come from web
pages and students, so every one is cut down to plain characters first.
"""
from __future__ import annotations

import json
import re
from urllib.parse import urlencode

CREW_AGENTS = ("beaker", "talon", "quill", "poise")
AGENT_NAMES = {"beaker": "Beaker", "talon": "Talon", "quill": "Quill", "poise": "Poise"}

# Quill and Poise only fit a quest that is about their job. A phrase matches
# as whole words (a plural s is allowed), so "supplement" does not fire on
# "supplementary" and "interview" does not fire on "interviewee".
ESSAY_WORDS = ("personal statement", "essay", "supplement", "supplemental", "common app",
               "common application", "why us", "college essay")
INTERVIEW_WORDS = ("interview", "mock interview", "alumni interview")

MAX_AGENT_TASKS_PER_MILESTONE = 2
BRIEF_TEXT_MAX = 300
BRIEF_TEXT_MIN = 10
# quest_tasks.agent_brief has a CHECK of 1000 bytes on its text form. Characters
# outside ASCII take up to 4 bytes, so a brief within the character limits can
# still be too big; one that is becomes a plain task rather than a failed write.
BRIEF_BYTES_MAX = 900
POISE_FIELD_MAX = 120
LINE_MAX = 240
NAME_MAX = 60
NAMES_SHOWN = 3

TALON_LANES = ("activity", "scholarship")
POISE_MODES = ("college", "internship")

# The pages each agent's button opens (the same ones chat's hand-offs use).
AGENT_PATHS = {
    "beaker": "/agents/outreach/new",
    "talon": "/agents/finder/new",
    "quill": "/agents/essay",
    "poise": "/agents/interview",
}

BEAKER_SENT = ("sent", "heard_back", "meeting", "closed")
TALON_KEPT = ("saved", "applying", "applied")
POISE_DONE = ("done", "no_feedback")


# ── Eligibility ───────────────────────────────────────────────────────────────

def _phrase_pattern(phrases) -> re.Pattern:
    alts = "|".join(re.escape(p) for p in sorted(phrases, key=len, reverse=True))
    return re.compile(rf"(?<![a-z0-9])(?:{alts})s?(?![a-z0-9])", re.IGNORECASE)


_ESSAY_RE = _phrase_pattern(ESSAY_WORDS)
_INTERVIEW_RE = _phrase_pattern(INTERVIEW_WORDS)


def _quest_text(quest: dict) -> str:
    q = quest if isinstance(quest, dict) else {}
    return " ".join(str(q.get(k) or "") for k in ("title", "summary", "direction"))


def is_essay_quest(quest: dict) -> bool:
    return bool(_ESSAY_RE.search(_quest_text(quest)))


def is_interview_quest(quest: dict) -> bool:
    return bool(_INTERVIEW_RE.search(_quest_text(quest)))


def _has_units(units_left: dict, agent: str) -> bool:
    value = (units_left or {}).get(agent)
    # None means the count could not be read: do not offer what may not start.
    return isinstance(value, int) and not isinstance(value, bool) and value > 0


def _slot(task) -> int | None:
    try:
        return int(task.get("slot"))
    except (AttributeError, TypeError, ValueError):
        return None


def eligible_agents(*, quest: dict, slot: int, prior_tasks: list[dict], milestone_id: str,
                    units_left: dict[str, int | None]) -> list[str]:
    """Which agents today's task may use, in CREW_AGENTS order. Empty means a plain task.

    prior_tasks is the quest's other tasks; a row for `slot` itself (the task
    being swapped) is ignored, so a swap can keep its own agent.
    Rules (all must hold):
    - never on slot 1 (the first day of a quest)
    - never next to a task with an agent: neither slot - 1 nor slot + 1 (a
      catch-up day can be opened after the day that follows it)
    - at most MAX_AGENT_TASKS_PER_MILESTONE tasks with an agent in this milestone
    - beaker and talon: a unit left, any goal kind
    - quill: an essay phrase in the quest's title, summary or direction, and a unit left
    - poise: the same with an interview phrase
    A None in units_left means "could not read": that agent is not offered.
    """
    try:
        slot = int(slot)
    except (TypeError, ValueError):
        return []
    if slot <= 1:
        return []
    others = [t for t in (prior_tasks or []) if isinstance(t, dict) and _slot(t) != slot]
    if any(t.get("agent") and _slot(t) in (slot - 1, slot + 1) for t in others):
        return []
    in_milestone = sum(1 for t in others if t.get("agent") and t.get("milestone_id") == milestone_id)
    if in_milestone >= MAX_AGENT_TASKS_PER_MILESTONE:
        return []

    out = []
    for agent in CREW_AGENTS:
        if not _has_units(units_left, agent):
            continue
        if agent == "quill" and not is_essay_quest(quest):
            continue
        if agent == "poise" and not is_interview_quest(quest):
            continue
        out.append(agent)
    return out


# ── The brief the agent page is filled in from ────────────────────────────────

def _text(value, limit: int) -> str:
    """A model's text, one line, no em dashes, within limit (cut on a word)."""
    if not isinstance(value, str):
        return ""
    text = value.replace("\u2014", ", ").replace("\u2013", "-")
    # Control characters out too: jsonb refuses a NUL, and none belong in a line.
    text = re.sub(r"[\x00-\x1f\x7f]", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    text = re.sub(r"\s+,", ",", text)
    if len(text) <= limit:
        return text
    cut = text[:limit]
    space = cut.rfind(" ")
    if space > limit * 0.6:
        cut = cut[:space]
    return cut.rstrip(" ,;:-")


def clean_brief(agent: str, raw) -> dict | None:
    """The model's brief, type-checked and clipped. None when unusable.
    beaker: {"goal": str}                         who to reach and why, 10..BRIEF_TEXT_MAX chars
    talon:  {"lane": "activity"|"scholarship", "want": str}   want 10..BRIEF_TEXT_MAX
    quill:  {}                                     nothing to fill in
    poise:  {"mode": "college"|"internship", "target": str, "role": str}  target <= 120, role <= 120 (role only for internship)"""
    brief = _clean_brief(agent, raw)
    if brief is None or len(json.dumps(brief, ensure_ascii=False).encode("utf-8")) > BRIEF_BYTES_MAX:
        return None
    return brief


def _clean_brief(agent: str, raw) -> dict | None:
    if agent == "quill":
        return {}
    if agent not in CREW_AGENTS or not isinstance(raw, dict):
        return None
    if agent == "beaker":
        goal = _text(raw.get("goal"), BRIEF_TEXT_MAX)
        return {"goal": goal} if len(goal) >= BRIEF_TEXT_MIN else None
    if agent == "talon":
        lane = raw.get("lane")
        want = _text(raw.get("want"), BRIEF_TEXT_MAX)
        if lane not in TALON_LANES or len(want) < BRIEF_TEXT_MIN:
            return None
        return {"lane": lane, "want": want}
    # poise
    mode = raw.get("mode")
    if mode not in POISE_MODES:
        return None
    brief = {"mode": mode, "target": _text(raw.get("target"), POISE_FIELD_MAX)}
    if mode == "internship":
        brief["role"] = _text(raw.get("role"), POISE_FIELD_MAX)
    return brief


def agent_link(agent: str, brief: dict, task_id: str) -> str:
    """The in-app path the task's button opens. Always carries quest_task=<task_id>.
    beaker: /agents/outreach/new?goal=<goal>&quest_task=<id>
    talon:  /agents/finder/new?lane=<lane>&want=<want>&quest_task=<id>
    quill:  /agents/essay?quest_task=<id>
    poise:  /agents/interview?mode=<mode>&target=<target>[&role=<role>]&quest_task=<id>
    Every value is urlencoded; an empty target or role is left out. "" when
    there is no agent, the brief is unusable or there is no task id."""
    if agent not in CREW_AGENTS or not isinstance(task_id, str) or not task_id.strip():
        return ""
    clean = clean_brief(agent, brief)
    if clean is None:
        return ""
    if agent == "beaker":
        fields = [("goal", clean["goal"])]
    elif agent == "talon":
        fields = [("lane", clean["lane"]), ("want", clean["want"])]
    elif agent == "poise":
        fields = [(k, clean[k]) for k in ("mode", "target", "role") if clean.get(k)]
    else:
        fields = []
    fields.append(("quest_task", task_id.strip()))
    return f"{AGENT_PATHS[agent]}?{urlencode(fields)}"


# ── What happened with the agent ──────────────────────────────────────────────

_KEEP = set(".,'&()/- ")


def safe_name(value) -> str:
    """A name or title from a web page or a student, cut to plain characters:
    letters, digits and . , ' & ( ) / - and spaces, at most NAME_MAX long."""
    if not isinstance(value, str):
        return ""
    value = value.replace("\u2019", "'").replace("\u2018", "'")
    kept = "".join(ch if (ch.isalnum() or ch in _KEEP) else " " for ch in value)
    kept = re.sub(r"\s+", " ", kept).strip(" ,-/&")
    if len(kept) > NAME_MAX:
        kept = kept[:NAME_MAX].rstrip(" ,-/&(")
    return kept


def _names(values) -> list[str]:
    """Distinct cleaned names, in order."""
    out: list[str] = []
    seen = set()
    for value in values:
        name = safe_name(value)
        if name and name.lower() not in seen:
            seen.add(name.lower())
            out.append(name)
    return out


def _join(names: list[str], total: int | None = None) -> str:
    """'A', 'A and B', 'A, B and C', or 'A, B, C and 2 more' (never more than
    NAMES_SHOWN names)."""
    shown = names[:NAMES_SHOWN]
    more = max(0, (total if total is not None else len(names)) - len(shown))
    if more:
        return f"{', '.join(shown)} and {more} more"
    if len(shown) <= 1:
        return "".join(shown)
    return f"{', '.join(shown[:-1])} and {shown[-1]}"


def _plural(n: int, one: str, many: str) -> str:
    return f"{n} {one if n == 1 else many}"


def _clip_line(line: str) -> str:
    line = re.sub(r"\s+", " ", line).strip()
    if len(line) <= LINE_MAX:
        return line
    cut = line[:LINE_MAX]
    space = cut.rfind(" ")
    if space > LINE_MAX * 0.6:
        cut = cut[:space]
    return cut.rstrip(" ,;:-")


def _rows(rows: dict, key: str) -> list[dict]:
    value = (rows or {}).get(key) if isinstance(rows, dict) else None
    return [r for r in value if isinstance(r, dict)] if isinstance(value, list) else []


def _count(value) -> int:
    try:
        return max(0, int(value))
    except (TypeError, ValueError):
        return 0


def _beaker(rows: dict) -> tuple[str, bool] | None:
    contacts = _rows(rows, "contacts")
    if not contacts:
        return None

    def who(c):
        return c.get("name") or c.get("organization")

    sent = [c for c in contacts if c.get("stage") in BEAKER_SENT]
    if sent:
        names = _names(who(c) for c in sent)
        if names:
            return f"Emailed {_join(names)} with Beaker", True
        return f"Emailed {_plural(len(sent), 'person', 'people')} with Beaker", True
    drafted = [c for c in contacts if c.get("stage") == "drafted"]
    if drafted:
        names = _names(who(c) for c in drafted)
        return (f"Drafted an email to {names[0]} with Beaker" if names
                else "Drafted an email with Beaker"), True
    return f"Found {_plural(len(contacts), 'person', 'people')} to contact with Beaker", True


def _talon(rows: dict) -> tuple[str, bool] | None:
    kept = [i for i in _rows(rows, "items") if i.get("status") in TALON_KEPT]
    if kept:
        titles = _names(i.get("title") for i in kept)
        line = f"Saved {_plural(len(kept), 'listing', 'listings')} with Talon"
        if titles:
            line += f": {_join(titles, total=max(len(kept), len(titles)))}"
        return line, True
    done = [s for s in _rows(rows, "searches") if s.get("status") == "done"]
    if done:
        found = sum(_count(s.get("found_count")) for s in done)
        return f"Searched with Talon and found {_plural(found, 'listing', 'listings')}", True
    # Still running, refunded, or nothing yet: nothing to say.
    return None


def _quill(rows: dict) -> tuple[str, bool] | None:
    essays = _rows(rows, "essays")
    if not essays:
        return None
    essay = max(essays, key=lambda e: _count(e.get("word_count")))
    title = safe_name(essay.get("title")) or "an essay"
    words = _count(essay.get("word_count"))
    if words > 0:
        return f"Worked on {title} with Quill ({_plural(words, 'word', 'words')})", True
    return f"Started {title} with Quill", False


def _poise(rows: dict) -> tuple[str, bool] | None:
    mocks = [m for m in _rows(rows, "mocks") if m.get("status") in POISE_DONE]
    if not mocks:
        return None
    mode = mocks[0].get("mode")
    kind = f"mock {mode} interview" if mode in POISE_MODES else "mock interview"
    return f"Did a {kind} with Poise", True


_BUILDERS = {"beaker": _beaker, "talon": _talon, "quill": _quill, "poise": _poise}


def outcome_line(agent: str, rows: dict) -> dict | None:
    """What happened with the agent for this task, built in code. None when nothing yet.
    rows = {"contacts": [...], "searches": [...], "items": [...], "essays": [...], "mocks": [...]}
    Returns {"agent": agent, "line": str (<= LINE_MAX), "done": bool}. done means the step clearly happened.

    Reads only these fields: contacts' name, organization and stage; searches'
    status and found_count; items' title and status; essays' title and
    word_count; mocks' mode and status. Never an email body, essay text,
    transcript or feedback, whatever else the rows carry."""
    build = _BUILDERS.get(agent)
    if build is None:
        return None
    built = build(rows)
    if built is None:
        return None
    line, done = built
    return {"agent": agent, "line": _clip_line(line), "done": bool(done)}
