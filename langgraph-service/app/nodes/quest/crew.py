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

Pass 2 adds the nudges written in code (stuck, behind, and the wrap-up card's
shape around the one model-written summary) and the project log, assembled on
read from rows that already exist.
"""
from __future__ import annotations

import json
import re
from datetime import datetime, timezone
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
    if len(drafted) > 1:
        # A batch from one find: several drafts at once.
        names = _names(who(c) for c in drafted)
        if names:
            return f"Drafted emails to {_join(names, total=max(len(drafted), len(names)))} with Beaker", True
        return f"Drafted {_plural(len(drafted), 'email', 'emails')} with Beaker", True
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


# ── Pass 2: nudges ────────────────────────────────────────────────────────────
#
# The stuck and behind nudges are written here, not by a model: they are short,
# fixed in shape, cost nothing and need no guardrail. A nudge only suggests.
# Its buttons send a message to the Quest panel, which changes anything only
# through its own tools and only on the student's yes.

NUDGE_KINDS = ("wrapup", "behind", "missed", "thin")

ACT_SMALLER = {"label": "Make today smaller",
               "message": "I'm behind on my quest. Can you make today's task smaller so I can catch up?"}
ACT_SLOWER = {"label": "Slow my pace",
              "message": "I'm behind on my quest. Can you help me slow the pace so it fits my week?"}
ACT_TALK = {"label": "Talk it through",
            "message": "I'm falling behind on my quest. Can we talk about what's getting in the way?"}
ACT_STUCK = {"label": "I'm stuck", "message": "I'm stuck on my quest. Can you help me get unstuck?"}
ACT_CHANGE = {"label": "Change today's task",
              "message": "Can you change today's task to something that fits better?"}


def stuck_copy(kind: str, owed: int = 0) -> dict | None:
    """The code-written copy for a stuck or behind nudge of `kind`, or None
    for a kind that is not one of them. owed is the days to catch up (behind)."""
    if kind == "behind":
        n = max(2, _count(owed))
        return {"kind": kind, "title": "A few days to catch up",
                "line": f"You have {n} days to catch up. That happens. Want to make it lighter?",
                "actions": [dict(ACT_SMALLER), dict(ACT_SLOWER), dict(ACT_TALK)]}
    if kind == "missed":
        return {"kind": kind, "title": "You missed a day",
                "line": "One missed day is fine. Today is a fresh start.",
                "actions": [dict(ACT_SMALLER), dict(ACT_TALK)]}
    if kind == "thin":
        return {"kind": kind, "title": "Short check-ins lately",
                "line": "Your last two check-ins were short. Stuck on something?",
                "actions": [dict(ACT_STUCK), dict(ACT_CHANGE)]}
    return None


def _chronological(checkins) -> list[dict]:
    """Check-ins oldest first: by created_at when every one has it, else in
    the order given (the service loads them oldest first)."""
    rows = [c for c in (checkins or []) if isinstance(c, dict)]
    if rows and all(c.get("created_at") for c in rows):
        return sorted(rows, key=lambda c: _instant(c.get("created_at")) or _EPOCH)
    return rows


def stuck_nudge(*, view: dict, recent_checkins: list[dict]) -> dict | None:
    """The stuck or behind nudge for today, or None. In priority order:
    - behind: len(view["owed"]) >= 2
    - missed: len(view["owed"]) == 1
    - thin:   the two most recent check-ins both have thin == True
    Nothing when the quest view's today_state is "paused" or "none".
    When today has no task left to change (today_state "done" after today's
    check-in, or "rest"), no "missed" card (it says today is a fresh start) and
    no action that changes today's task: a swap is refused then.
    Returns {"kind", "title", "line", "actions": [{"label", "message"}]}."""
    if not isinstance(view, dict) or view.get("today_state") in ("paused", "none", None):
        return None
    today_open = view.get("today_state") in ("open", "blocked")
    owed = view.get("owed") if isinstance(view.get("owed"), list) else []
    card = None
    if len(owed) >= 2:
        card = stuck_copy("behind", len(owed))
    elif len(owed) == 1 and today_open:
        card = stuck_copy("missed", 1)
    else:
        last_two = _chronological(recent_checkins)[-2:]
        if len(last_two) == 2 and all(c.get("thin") is True for c in last_two):
            card = stuck_copy("thin")
    if card is not None and not today_open:
        changes_today = (ACT_SMALLER["message"], ACT_CHANGE["message"])
        card["actions"] = [a for a in card["actions"] if a["message"] not in changes_today]
    return card


def wrapup_nudge(*, milestone: dict, next_milestone: dict | None, wrapup: dict) -> dict:
    """The wrap-up nudge for a finished milestone: {"kind", "title", "line",
    "made", "next", "actions"}. wrapup is {"summary", "made"} (stored or the
    fallback). The milestone titles come from the plan."""
    position = _count((milestone or {}).get("position"))
    title = _text((milestone or {}).get("title"), 120) or "this milestone"
    summary = _text((wrapup or {}).get("summary"), 400) if isinstance(wrapup, dict) else ""
    made_raw = (wrapup or {}).get("made") if isinstance(wrapup, dict) else None
    made = [m for m in (_text(x, 120) for x in (made_raw if isinstance(made_raw, list) else [])) if m][:4]
    nxt = None
    if isinstance(next_milestone, dict) and _text(next_milestone.get("title"), 120):
        nxt = f"Milestone {_count(next_milestone.get('position'))}: {_text(next_milestone.get('title'), 120)}"
    return {
        "kind": "wrapup",
        "title": f"Milestone {position} done: {title}",
        "line": summary,
        "made": made,
        "next": nxt,
        "actions": [
            {"label": "Add it to my Portfolio",
             "message": f"I just finished the milestone '{title}' in my quest. Suggest how to update my "
                        f"Portfolio with it, and show me the exact wording before you save anything."},
            {"label": "What's next?",
             "message": f"I just finished '{title}'. What should I focus on in the next milestone?"},
        ],
    }


# ── Pass 2: the project log ───────────────────────────────────────────────────
#
# Assembled on read from the rows that already exist (check-ins, agent
# outcomes, finished milestones) plus the student's own notes and links. The
# text is passed through as it is: it is the student's own, or already
# sanitised (outcome lines, wrap-ups).

LOG_MAX = 200
NOTES_MAX_PER_QUEST = 100
NOTE_TEXT_MAX = 500
NOTE_URL_MAX = 2000

_EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)
# Same instant: a milestone finishes in the check-in that finished it, and an
# agent line takes the check-in's time, so the order within one instant is
# fixed: the milestone on top, then the check-in, then the agent's line.
_KIND_RANK = {"milestone": 0, "checkin": 1, "agent": 2, "note": 3, "link": 3}


def _instant(value) -> datetime | None:
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def _entry(kind, id_, at, milestone, title, text, url=None, agent=None) -> dict:
    return {"kind": kind, "id": str(id_), "at": at, "milestone": milestone, "title": title,
            "text": text, "url": url, "agent": agent}


def _note_milestone(note: dict, milestones: list[dict]) -> int | None:
    """The milestone the student was on when they wrote a note: the first, by
    position, not yet finished at that moment. None when every one was."""
    at = _instant(note.get("created_at"))
    for m in sorted((m for m in milestones or [] if isinstance(m, dict)),
                    key=lambda m: _count(m.get("position"))):
        done_at = _instant(m.get("completed_at")) if m.get("status") == "done" else None
        if done_at is None or at is None or done_at > at:
            return _count(m.get("position")) or None
    return None


def note_entry(note: dict, milestones: list[dict]) -> dict:
    """One quest_notes row as a log entry."""
    kind = "link" if note.get("kind") == "link" else "note"
    return _entry(kind, note.get("id"), note.get("created_at"), _note_milestone(note, milestones), "",
                  note.get("text") or "", note.get("url") or None)


def log_entries(*, checkins: list[dict], tasks: list[dict], milestones: list[dict],
                outcomes: dict[str, dict], notes: list[dict]) -> list[dict]:
    """The quest's timeline, newest first, at most LOG_MAX. One entry shape:
      {"kind": "checkin"|"agent"|"milestone"|"note"|"link", "id": str, "at": iso str,
       "milestone": int | None (position), "title": str, "text": str, "url": str | None, "agent": str | None}
    checkin:   title = the task title, text = the check-in body (as the student wrote it), at = created_at
    agent:     one per task with an agent whose outcome (outcomes[task_id]) is not None:
               title = the task title, text = outcome["line"], agent = the agent, at = the check-in's time
               if checked in, else the task's updated_at
    milestone: one per milestone with status done: title = "Finished milestone <n>: <title>",
               text = wrapup summary if any else "", at = completed_at
    note/link: from quest_notes: title = "", text, url; milestone = the one they were on when they wrote it
    Text is passed through unchanged (it is the student's own or already sanitised); nothing else is read."""
    ms_rows = [m for m in (milestones or []) if isinstance(m, dict)]
    position = {str(m.get("id")): (_count(m.get("position")) or None) for m in ms_rows}
    task_rows = [t for t in (tasks or []) if isinstance(t, dict)]
    by_task = {str(t.get("id")): t for t in task_rows}
    checkin_of = {}
    entries: list[dict] = []

    for c in checkins or []:
        if not isinstance(c, dict):
            continue
        task = by_task.get(str(c.get("task_id")))
        if task is None:
            continue
        checkin_of[str(task.get("id"))] = c
        entries.append(_entry("checkin", c.get("id"), c.get("created_at"),
                              position.get(str(task.get("milestone_id"))),
                              task.get("title") or "", c.get("body") or ""))

    for t in task_rows:
        agent = t.get("agent")
        outcome = (outcomes or {}).get(str(t.get("id")))
        if agent not in CREW_AGENTS or not isinstance(outcome, dict) or not outcome.get("line"):
            continue
        c = checkin_of.get(str(t.get("id")))
        at = (c or {}).get("created_at") or t.get("updated_at") or t.get("created_at")
        entries.append(_entry("agent", t.get("id"), at, position.get(str(t.get("milestone_id"))),
                              t.get("title") or "", outcome["line"], agent=agent))

    for m in ms_rows:
        if m.get("status") != "done":
            continue
        wrapup = m.get("wrapup")
        summary = wrapup.get("summary") if isinstance(wrapup, dict) and isinstance(wrapup.get("summary"), str) else ""
        entries.append(_entry("milestone", m.get("id"), m.get("completed_at"), position.get(str(m.get("id"))),
                              f"Finished milestone {_count(m.get('position'))}: {m.get('title') or ''}".rstrip(),
                              summary))

    for n in notes or []:
        if isinstance(n, dict):
            entries.append(note_entry(n, ms_rows))

    entries.sort(key=lambda e: _KIND_RANK.get(e["kind"], 9))
    entries.sort(key=lambda e: _instant(e["at"]) or _EPOCH, reverse=True)
    return entries[:LOG_MAX]
