"""
Quest service: every read and write of the quest tables, and the orchestration
around the model calls.

The rules (which day a slot falls on, what is missed, when a milestone opens,
whether the streak survives) live in schedule.py and are unit tested there.
This module loads what they need, applies them, and writes the results. The
endpoints in app/routers/quest.py only translate HTTP.

Every query filters on user_id. The backend runs as the service role, which
bypasses RLS, so that filter is the only thing keeping one student's request
away from another student's rows.

"Today" is always the student's local date, from profiles.timezone. The browser
never gets to say what day it is.
"""
from __future__ import annotations

import asyncio
import logging
import re
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import Optional
from urllib.parse import urlparse

from app.db.supabase import get_supabase
from app.llm import ModelUnavailable
from app.nodes.agents.registry import get_agent
from app.nodes.agents.usage import bucket as agent_bucket
from app.nodes.quest import crew
from app.nodes.quest import schedule as S
from app.nodes.quest import xp as X
from app.nodes.quest.checkin import canned_reply, looks_thin, reply_to_checkin
from app.nodes.quest.common import clean_text, grade_line, student_context
from app.nodes.quest.draft import computed_fields, draft_activity
from app.nodes.quest.plan import plan_quest
from app.nodes.quest.resources import find_resources
from app.nodes.quest.talk import FALLBACK_LINE, clean_messages, next_turn, render as render_talk
from app.nodes.recall.retrieve import prompt_lines, recall
from app.nodes.recall.store import memory_on, remember, spawn
from app.nodes.quest.suggest import FALLBACK_SUGGESTIONS, record_key, suggest_quests
from app.nodes.quest.task import fallback_task, generate_task
from app.nodes.quest.wrapup import fallback_wrapup, unsafe_to_summarise, write_wrapup

logger = logging.getLogger(__name__)

# (period, limit). The daily ones degrade to plain content instead of refusing,
# so a student is never stopped from doing the work; only the personalisation
# is capped. The lifetime ones ("total": for the demo, no monthly reset) refuse.
BUDGETS = {
    "task":            ("day", 4),
    "reply":           ("day", 4),
    "plan":            ("total", 3),
    "suggest_refresh": ("total", 3),
    "suggest_auto":    ("total", 5),
    "resources":       ("total", 6),
    # The questions before planning. Plans are capped at 3 in all and a talk is
    # at most five turns, so this leaves room for restarts; when it runs out the
    # talk just ends and they go on to their pace.
    "talk":            ("total", 20),
    # The advisor panel beside the map (Haiku). Spent by /chat when it is
    # called with surface "quest"; /chat's own cap is not touched.
    "panel":           ("day", 20),
    # The milestone wrap-up (Haiku): one per finished milestone at most, and a
    # quest has at most 8, so this covers three quests. Spent or failed, the
    # wrap-up is a plain line written in code instead.
    "wrapup":          ("total", 24),
}

# Which agent budget is the unit a crew task needs: one Beaker find (a task's
# link opens Beaker's goal box), one Talon find, one Quill review, one Poise
# mock. A task is offered only while the student has one left, so the button
# never opens a page that cannot start.
CREW_UNITS = {
    "beaker": ("outreach", "find"),
    "talon": ("finder", "find"),
    "quill": ("essay", "review"),
    "poise": ("interview", "mock"),
}

SWAP_REQUEST_MAX = 300

NOTES_FULL = f"This quest has {crew.NOTES_MAX_PER_QUEST} notes. Delete one to add another."

# Memory in the daily loop: a few of their earlier words, and never a long wait.
MEMORY_RECALL_LIMIT = 3
MEMORY_RECALL_TIMEOUT = 3.0

OPEN_STATUSES = ["draft", "active", "paused"]
RECENT_COMPLETION_DAYS = 7
DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]


class QuestError(Exception):
    """An expected refusal, with the HTTP status and a message for the student."""

    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


# ── Small helpers ─────────────────────────────────────────────────────────────

def _sb():
    return get_supabase()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso_now() -> str:
    return _now().isoformat()


def _first(rows):
    return rows[0] if rows else None


def _date(value) -> Optional[date]:
    if not value:
        return None
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        return None


def _iso(d: Optional[date]) -> Optional[str]:
    return d.isoformat() if d else None


def _clip(text, limit: int) -> str:
    """Truncate the student's own words without rewriting them."""
    text = " ".join(str(text or "").split())
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def _int(value, default: int) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


# ── Loading ───────────────────────────────────────────────────────────────────

@dataclass
class Ctx:
    user_id: str
    tz: str
    today: date
    quest: Optional[dict] = None
    milestones: list = field(default_factory=list)
    tasks: list = field(default_factory=list)
    checkins: list = field(default_factory=list)
    stats: dict = field(default_factory=dict)
    view: Optional[dict] = None


def resolve_timezone(user_id: str, hint: Optional[str]) -> str:
    """The stored zone wins. The browser's is saved the first time we see one,
    so moving the laptop clock does not move the student's day."""
    prof = _first(_sb().from_("profiles").select("timezone").eq("id", user_id).limit(1).execute().data or [])
    stored = S.valid_zone((prof or {}).get("timezone"))
    if stored:
        return stored
    hinted = S.valid_zone(hint)
    if hinted:
        try:
            _sb().from_("profiles").update({"timezone": hinted}).eq("id", user_id).execute()
        except Exception as exc:
            logger.warning(f"[quest] could not save timezone for {user_id}: {exc}")
        return hinted
    return S.DEFAULT_TZ


def load(user_id: str, tz_hint: Optional[str] = None, *, tz: Optional[str] = None,
         include_recent: bool = True, with_checkins: bool = True) -> Ctx:
    tz = S.valid_zone(tz) or resolve_timezone(user_id, tz_hint)
    ctx = Ctx(user_id=user_id, tz=tz, today=S.local_today(tz, _now()))
    sb = _sb()

    quest = _first(
        sb.from_("quests").select("*").eq("user_id", user_id)
        .in_("status", OPEN_STATUSES).limit(1).execute().data or []
    )
    if quest is None and include_recent:
        last = _first(
            sb.from_("quests").select("*").eq("user_id", user_id).eq("status", "completed")
            .order("completed_at", desc=True).limit(1).execute().data or []
        )
        ended = _date((last or {}).get("ended_on"))
        if last and ended and (ctx.today - ended).days <= RECENT_COMPLETION_DAYS:
            quest = last

    ctx.stats = _first(
        sb.from_("quest_stats").select("*").eq("user_id", user_id).limit(1).execute().data or []
    ) or {"xp": 0, "streak": 0, "streak_date": None, "best_streak": 0}

    if quest:
        _attach(ctx, quest, with_checkins=with_checkins)
    return ctx


def _attach(ctx: Ctx, quest: dict, with_checkins: bool = True, with_view: bool = True) -> None:
    sb = _sb()
    qid = quest["id"]
    ctx.quest = quest
    ctx.milestones = (
        sb.from_("quest_milestones").select("*").eq("quest_id", qid).eq("user_id", ctx.user_id)
        .order("position").execute().data or []
    )
    ctx.tasks = (
        sb.from_("quest_tasks").select("*").eq("quest_id", qid).eq("user_id", ctx.user_id)
        .order("slot").execute().data or []
    )
    if with_checkins:
        ctx.checkins = (
            sb.from_("quest_checkins").select("*").eq("quest_id", qid).eq("user_id", ctx.user_id)
            .order("created_at").execute().data or []
        )
    ctx.view = _build_view(ctx) if with_view and quest["status"] != "draft" else None


def _done_on(ctx: Ctx) -> dict[int, date]:
    return {
        t["slot"]: _date(t["done_on"])
        for t in ctx.tasks if t.get("status") == "done" and _date(t.get("done_on"))
    }


def _build_view(ctx: Ctx) -> dict:
    q = ctx.quest
    return S.build_view(
        segments=q.get("schedule") or [],
        expected_days=[int(m["expected_days"]) for m in ctx.milestones],
        done_on=_done_on(ctx),
        today=ctx.today,
        status=q["status"],
        paused_on=_date(q.get("paused_on")),
        start_date=_date(q.get("start_date")),
    )


def _ever_had_quest(user_id: str) -> bool:
    return bool(_sb().from_("quests").select("id").eq("user_id", user_id)
                .neq("status", "draft").limit(1).execute().data)


# ── Streak ────────────────────────────────────────────────────────────────────

def _streak(ctx: Ctx) -> tuple[int, bool]:
    """(the streak to show, whether the stored one is still alive)."""
    counted: list[date] = []
    if ctx.quest and ctx.quest["status"] in ("active", "paused") and ctx.view:
        counted = S.counted_dates(ctx.view["dates"], ctx.quest["status"], _date(ctx.quest.get("paused_on")))
    alive = S.streak_alive(_date(ctx.stats.get("streak_date")), ctx.today, counted)
    stored = _int(ctx.stats.get("streak"), 0)
    return (stored if alive else 0), alive


def _settle_streak(ctx: Ctx) -> None:
    """Write 0 if the streak is already dead.

    Must run before anything that rewrites the schedule or ends the quest:
    relaying slots, or dropping the quest's days from the streak check, would
    otherwise erase the missed day that killed it and bring it back to life.
    """
    _, alive = _streak(ctx)
    if not alive and _int(ctx.stats.get("streak"), 0) > 0:
        _sb().from_("quest_stats").update({"streak": 0, "updated_at": _iso_now()}) \
            .eq("user_id", ctx.user_id).execute()
        ctx.stats["streak"] = 0


# ── Budgets ───────────────────────────────────────────────────────────────────

def _bucket(ctx: Ctx, kind: str) -> str:
    period, _ = BUDGETS[kind]
    return ctx.today.isoformat() if period == "day" else "all"


def _spend(ctx: Ctx, kind: str) -> bool:
    """Take one unit of a budget. False when it is spent (or cannot be checked)."""
    _, limit = BUDGETS[kind]
    try:
        res = _sb().rpc("quest_bump_usage", {
            "p_user_id": ctx.user_id, "p_kind": kind,
            "p_bucket": _bucket(ctx, kind), "p_limit": limit,
        }).execute()
        return bool((res.data or {}).get("allowed"))
    except Exception as exc:
        logger.warning(f"[quest] budget check failed for {ctx.user_id} ({kind}): {exc}")
        return False


def _refund(ctx: Ctx, kind: str) -> None:
    try:
        _sb().rpc("quest_refund_usage", {
            "p_user_id": ctx.user_id, "p_kind": kind, "p_bucket": _bucket(ctx, kind),
        }).execute()
    except Exception as exc:
        logger.warning(f"[quest] refund failed for {ctx.user_id} ({kind}): {exc}")


def _left(ctx: Ctx, kind: str) -> int:
    _, limit = BUDGETS[kind]
    row = _first(
        _sb().from_("quest_usage").select("used").eq("user_id", ctx.user_id)
        .eq("kind", kind).eq("bucket", _bucket(ctx, kind)).limit(1).execute().data or []
    )
    return max(0, limit - _int((row or {}).get("used"), 0))


# The panel's allowance. /chat spends and refunds it, so these take only the
# student: the day is theirs (profiles.timezone), like Quest's other daily
# budgets, and no quest needs loading.

def _day_ctx(user_id: str) -> Ctx:
    tz = resolve_timezone(user_id, None)
    return Ctx(user_id=user_id, tz=tz, today=S.local_today(tz, _now()))


def spend_panel(user_id: str) -> bool:
    """Take one panel message. False only when today's are spent. Raises when
    the allowance cannot be read (main answers 503), so a database hiccup is
    never told to the student as "that's all for today"."""
    ctx = _day_ctx(user_id)
    _, limit = BUDGETS["panel"]
    res = _sb().rpc("quest_bump_usage", {
        "p_user_id": ctx.user_id, "p_kind": "panel",
        "p_bucket": _bucket(ctx, "panel"), "p_limit": limit,
    }).execute()
    return bool((res.data or {}).get("allowed"))


def refund_panel(user_id: str) -> None:
    """Give a panel message back after its reply failed. Never raises."""
    try:
        _refund(_day_ctx(user_id), "panel")
    except Exception as exc:
        logger.warning(f"[quest] panel refund failed for {user_id}: {exc}")


def _panel_left(ctx: Ctx) -> int:
    try:
        return _left(ctx, "panel")
    except Exception as exc:
        # Unreadable: show nothing rather than a count that may be wrong.
        logger.warning(f"[quest] panel allowance unreadable for {ctx.user_id}: {exc}")
        return BUDGETS["panel"][1]


def panel_left(user_id: str) -> int:
    """Panel messages left today. The full allowance when it cannot be read."""
    try:
        return _panel_left(_day_ctx(user_id))
    except Exception as exc:
        logger.warning(f"[quest] panel allowance unreadable for {user_id}: {exc}")
        return BUDGETS["panel"][1]


def agent_units_left(user_id: str) -> dict[str, int | None]:
    """Units left for each crew agent: Beaker's finds, Talon's finds, Quill's
    reviews, Poise's mocks. An agent that is switched off has 0. Never
    raises: a value that cannot be read is None, and None is never offered."""
    out: dict[str, int | None] = {agent: None for agent in CREW_UNITS}
    try:
        rows = (_sb().from_("agent_usage").select("agent, kind, bucket, used").eq("user_id", user_id)
                .in_("agent", [a for a, _ in CREW_UNITS.values()]).execute().data or [])
    except Exception as exc:
        logger.warning(f"[quest] agent units unreadable for {user_id}: {exc}")
        return out
    for crew_id, (agent, kind) in CREW_UNITS.items():
        try:
            spec = get_agent(agent)
            period, limit = spec.budgets[kind]
            key = agent_bucket(period)
            used = sum(_int(r.get("used"), 0) for r in rows
                       if r.get("agent") == agent and r.get("kind") == kind and r.get("bucket") == key)
            out[crew_id] = max(0, limit - used) if spec.enabled else 0
        except Exception as exc:
            logger.warning(f"[quest] {crew_id} units unreadable for {user_id}: {exc}")
    return out


def _crew_agents(ctx: Ctx, slot: int, milestone: dict, units: Optional[dict]) -> list[str]:
    """The agents today's task may be done with. Any error means none."""
    if not units:
        return []
    try:
        return crew.eligible_agents(quest=ctx.quest, slot=slot, prior_tasks=ctx.tasks,
                                    milestone_id=milestone["id"], units_left=units)
    except Exception as exc:
        logger.warning(f"[quest] crew eligibility failed for {ctx.user_id}: {exc}")
        return []


def _kept_agent(task: dict, agents: list[str]) -> tuple[Optional[str], Optional[dict]]:
    """(agent, brief) to save: only an agent code allowed today, with a brief
    that still cleans. Anything else saves a plain task."""
    agent = task.get("agent")
    if agent not in (agents or ()):
        return None, None
    brief = crew.clean_brief(agent, task.get("agent_brief"))
    return (agent, brief) if brief is not None else (None, None)


async def _units_or_none(user_id: str) -> Optional[dict]:
    try:
        return await asyncio.to_thread(agent_units_left, user_id)
    except Exception as exc:
        logger.warning(f"[quest] agent units failed for {user_id}: {exc}")
        return None


# ── Payloads ──────────────────────────────────────────────────────────────────

def _stats_payload(ctx: Ctx) -> dict:
    streak, _ = _streak(ctx)
    return {
        **X.level_progress(_int(ctx.stats.get("xp"), 0)),
        "streak": streak,
        "best_streak": _int(ctx.stats.get("best_streak"), 0),
    }


def _checkin_payload(c: Optional[dict]) -> Optional[dict]:
    if not c:
        return None
    return {
        "id": c["id"], "body": c.get("body") or "", "reply": c.get("advisor_reply") or "",
        "followup": c.get("followup"), "followup_answer": c.get("followup_answer"),
        "thin": bool(c.get("thin")), "on_time": bool(c.get("on_time")),
        "xp_awarded": _int(c.get("xp_awarded"), 0),
    }


def _task_payload(t: dict, c: Optional[dict]) -> dict:
    return {
        "id": t["id"], "slot": t["slot"], "title": t["title"], "detail": t.get("detail") or "",
        "est_minutes": _int(t.get("est_minutes"), 15), "fallback": bool(t.get("fallback")),
        "status": t.get("status"), "checkin": _checkin_payload(c),
        # None: never searched. A list (possibly empty): what was found.
        "resources": t.get("resources"),
        "agent": t.get("agent") if t.get("agent") in crew.CREW_AGENTS else None,
        "agent_link": _agent_link(t),
    }


def _agent_link(t: dict) -> Optional[str]:
    """The path the task's "Do it with" button opens, or None for a plain task."""
    agent, brief = t.get("agent"), t.get("agent_brief")
    if agent not in crew.CREW_AGENTS or not isinstance(brief, dict):
        return None
    return crew.agent_link(agent, brief, str(t["id"])) or None


def _checkin_line(c: dict) -> str:
    """The student's own words for a check-in. A thin line that got a real
    answer to its follow-up is represented by the answer, which is where the
    substance ended up."""
    body = c.get("body") or ""
    if c.get("followup_answer") and looks_thin(body):
        return c["followup_answer"]
    return body


def _milestone_lines(ctx: Ctx, milestone_id: str) -> list[str]:
    """Two or three of the student's own check-ins, for the milestone card."""
    task_ids = {t["id"] for t in ctx.tasks if t.get("milestone_id") == milestone_id}
    lines = [_checkin_line(c) for c in ctx.checkins
             if c.get("task_id") in task_ids and (not c.get("thin") or c.get("followup_answer"))]
    lines = [line for line in lines if not looks_thin(line)] or lines
    lines.sort(key=len, reverse=True)
    return [_clip(line, 140) for line in lines[:3]]


def _quest_payload(q: dict) -> dict:
    return {
        "id": q["id"], "title": q["title"], "summary": q.get("summary") or "",
        "goal_kind": q.get("goal_kind"), "status": q["status"],
        "daily_minutes": _int(q.get("daily_minutes"), 30),
        "rest_days": S.clean_rest_days(q.get("rest_days")),
        "start_date": q.get("start_date"), "paused_on": q.get("paused_on"),
        "ended_on": q.get("ended_on"), "hard_deadline": q.get("hard_deadline"),
        "add_to_portfolio": bool(q.get("add_to_portfolio")),
        "portfolio_activity_id": q.get("portfolio_activity_id"),
        "has_portfolio_draft": bool(q.get("portfolio_draft")),
        "direction": q.get("direction") or "",
    }


def state_payload(ctx: Ctx) -> dict:
    """Everything the Quest page renders."""
    out = {
        "today": ctx.today.isoformat(),
        "timezone": ctx.tz,
        "stats": _stats_payload(ctx),
        "view": "none",
        "quest": None,
        "ever": True if ctx.quest else _ever_had_quest(ctx.user_id),
    }
    q = ctx.quest
    if not q:
        return out

    out["quest"] = _quest_payload(q)
    out["view"] = q["status"]

    if q["status"] == "draft":
        rest = S.clean_rest_days(q.get("rest_days"))
        n = sum(_int(m["expected_days"], 1) for m in ctx.milestones)
        out["milestones"] = [
            {"id": m["id"], "position": m["position"], "title": m["title"],
             "description": m.get("description") or "", "expected_days": m["expected_days"]}
            for m in ctx.milestones
        ]
        out["draft"] = {
            "total_days": n,
            "finish_if_started_today": _iso(S.nth_work_day(ctx.today, n, rest)) if n else None,
        }
        return out

    v = ctx.view
    tasks_by_slot = {t["slot"]: t for t in ctx.tasks}
    checkin_by_task = {c["task_id"]: c for c in ctx.checkins}

    stones = []
    for s in v["stones"]:
        t = tasks_by_slot.get(s["slot"])
        stones.append({**s, "task": {"id": t["id"], "title": t["title"]} if t else None})

    milestones = []
    for i, m in enumerate(ctx.milestones):
        first, last = v["bounds"][i]
        state = v["milestone_states"][i]
        milestones.append({
            "id": m["id"], "position": m["position"], "title": m["title"],
            "description": m.get("description") or "", "expected_days": m["expected_days"],
            "first_slot": first, "last_slot": last, "state": state,
            "completed_at": m.get("completed_at"),
            "lines": _milestone_lines(ctx, m["id"]) if state == "done" else [],
        })

    today_task = None
    if v["today_slot"] and v["today_slot"] in tasks_by_slot:
        t = tasks_by_slot[v["today_slot"]]
        today_task = _task_payload(t, checkin_by_task.get(t["id"]))

    current = v["current_milestone"]
    unlocks = None
    if current is not None and current + 1 < len(ctx.milestones):
        unlocks = ctx.milestones[current + 1]["position"]
    doable_owed = [s for s in v["owed"] if v["stones"][s - 1]["doable"]]

    deadline = _date(q.get("hard_deadline"))
    out.update({
        "milestones": milestones,
        "stones": stones,
        "today_slot": v["today_slot"],
        "today_state": v["today_state"],
        "today_task": today_task,
        "backlog": {
            "count": len(v["owed"]),
            "in_current": len(v["owed_in_current"]),
            "oldest_doable_slot": doable_owed[0] if doable_owed else None,
            "unlocks_milestone": unlocks,
            "catch_up_by": _iso(v["catch_up_by"]),
        },
        "projected_finish": _iso(v["projected_finish"]),
        "nominal_finish": _iso(v["nominal_finish"]),
        "deadline_risk": bool(deadline and v["projected_finish"] and v["projected_finish"] > deadline),
        "welcome_back": {
            "show": v["welcome_back"], "offer_break": v["offer_break"],
            "gap": len(v["gap"]), "last_active": _iso(v["last_active"]),
        },
        "next_work_date": _iso(v["next_work_date"]),
        "remaining": v["remaining"],
        "total": v["n"],
    })
    if q["status"] in ("active", "paused"):
        out["panel_left"] = _panel_left(ctx)

    if q["status"] == "completed":
        start, end = _date(q.get("start_date")), _date(q.get("ended_on"))
        out["completion"] = {
            "tasks": sum(1 for t in ctx.tasks if t.get("status") == "done"),
            "on_time": sum(1 for c in ctx.checkins if c.get("on_time")),
            "xp_earned": sum(_int(c.get("xp_awarded"), 0) for c in ctx.checkins),
            "days": ((end - start).days + 1) if start and end else None,
        }
    return out


def summary_payload(ctx: Ctx) -> dict:
    """What the nav chip needs on every page."""
    q = ctx.quest
    status = q["status"] if q else None
    return {
        **_stats_payload(ctx),
        "status": status,
        "has_quest": status in OPEN_STATUSES,
        "ever": True if q else _ever_had_quest(ctx.user_id),
        "today_state": (ctx.view or {}).get("today_state") or ("draft" if status == "draft" else "none"),
    }


def get_state(user_id: str, tz_hint: Optional[str]) -> dict:
    return state_payload(load(user_id, tz_hint))


def get_summary(user_id: str, tz_hint: Optional[str]) -> dict:
    return summary_payload(load(user_id, tz_hint, with_checkins=False))


# ── Planning and starting ─────────────────────────────────────────────────────

def _parse_deadline(raw, today: date) -> Optional[date]:
    if raw in (None, ""):
        return None
    d = _date(raw)
    if d is None:
        raise QuestError(422, "bad_deadline", "That deadline is not a date we can read.")
    if d <= today:
        raise QuestError(422, "bad_deadline", "The deadline has to be after today.")
    if d > today + timedelta(days=365):
        raise QuestError(422, "bad_deadline", "Pick a deadline within the next year.")
    return d


def _minutes(raw) -> int:
    m = _int(raw, 30)
    if m not in (15, 30, 45):
        raise QuestError(422, "bad_minutes", "Daily time has to be 15, 30 or 45 minutes.")
    return m


async def talk(user_id: str, tz_hint: Optional[str], body: dict) -> dict:
    """The advisor's next question before planning, or its closing line.

    Stateless: the page sends the goal and the conversation so far each turn.
    Returns {done, message, fallback}. Never blocks the student: a spent budget,
    an outage or a bad reply all end the talk so they can go on to their pace.
    """
    goal = _clip(body.get("goal"), 600)
    if len(goal) < 3:
        raise QuestError(422, "goal_required", "Tell us what you want to work on.")
    messages = clean_messages(body.get("messages"))
    if messages and messages[-1]["role"] == "advisor":
        raise QuestError(422, "answer_first", "Answer the question first, or skip it.")

    ctx = await asyncio.to_thread(load, user_id, tz_hint, include_recent=False, with_checkins=False)
    if ctx.quest and ctx.quest["status"] != "draft":
        raise QuestError(409, "quest_open", "Finish or retire your current quest before planning a new one.")
    # Say so before any questions: answering four of them and then being told
    # at "Map my quest" that no plans are left wastes the student's time and ours.
    if await asyncio.to_thread(_left, ctx, "plan") <= 0:
        raise QuestError(429, "QUEST_BUDGET",
                         "You have used all 3 of your quest plans.")

    if not await asyncio.to_thread(_spend, ctx, "talk"):
        return {"done": True, "message": FALLBACK_LINE, "fallback": True}
    record_text, _ = await asyncio.to_thread(student_context, user_id)
    turn = await next_turn(goal=goal, record_text=record_text, messages=messages)
    if turn.get("fallback"):
        await asyncio.to_thread(_refund, ctx, "talk")
    return turn


async def create_plan(user_id: str, tz_hint: Optional[str], body: dict) -> dict:
    goal = _clip(body.get("goal"), 600)
    if len(goal) < 3:
        raise QuestError(422, "goal_required", "Tell us what you want to work on.")
    minutes = _minutes(body.get("daily_minutes"))
    rest = S.clean_rest_days(body.get("rest_days") or [])

    ctx = load(user_id, tz_hint, include_recent=False, with_checkins=False)
    deadline = _parse_deadline(body.get("hard_deadline"), ctx.today)

    old_draft = None
    if ctx.quest:
        if ctx.quest["status"] != "draft":
            raise QuestError(409, "quest_open", "Finish or retire your current quest before planning a new one.")
        old_draft = ctx.quest["id"]

    max_days = None
    if deadline:
        max_days = S.work_days_between(ctx.today, deadline, rest)
        if max_days < 5:
            raise QuestError(422, "deadline_too_soon",
                             f"That deadline leaves only {max_days} work days. Pick a later date, "
                             f"fewer rest days, or leave it blank.")

    if not _spend(ctx, "plan"):
        raise QuestError(429, "QUEST_BUDGET",
                         "You have used all 3 of your quest plans.")

    record_text, _ = student_context(user_id)
    try:
        plan = await plan_quest(
            goal=goal, record_text=record_text, minutes=minutes, work_days=7 - len(rest),
            max_days=max_days,
            deadline_label=(f"{deadline:%B} {deadline.day}, {deadline.year}" if deadline else None),
            conversation=render_talk(clean_messages(body.get("conversation"))),
        )
    except ModelUnavailable:
        _refund(ctx, "plan")
        raise QuestError(503, "model_unavailable", "We could not reach the planner. Try again in a moment.")
    if plan is None:
        _refund(ctx, "plan")
        raise QuestError(502, "plan_failed",
                         "That plan did not come out right. Try again, maybe with a little more about your goal.")

    # Only now that a new plan exists: replacing the draft any earlier would
    # lose it whenever the model call failed.
    if old_draft:
        _sb().from_("quests").delete().eq("id", old_draft).eq("user_id", user_id) \
            .eq("status", "draft").execute()

    try:
        quest = (_sb().from_("quests").insert({
            "user_id": user_id, "title": plan["title"], "summary": plan["summary"],
            "goal_kind": plan["goal_kind"], "direction": plan["direction"], "status": "draft", "daily_minutes": minutes,
            "rest_days": rest, "hard_deadline": _iso(deadline),
            "add_to_portfolio": body.get("add_to_portfolio", True) is not False,
        }).execute().data or [None])[0]
    except Exception as exc:
        # Most likely a second tab won the one-open-quest index.
        logger.warning(f"[quest] draft insert failed for {user_id}: {exc}")
        raise QuestError(409, "quest_open", "You already have a quest in progress.")
    if not quest:
        raise QuestError(500, "save_failed", "Could not save the plan. Try again.")

    try:
        _sb().from_("quest_milestones").insert([
            {"user_id": user_id, "quest_id": quest["id"], "position": i + 1, "title": m["title"],
             "description": m["description"], "expected_days": m["days"]}
            for i, m in enumerate(plan["milestones"])
        ]).execute()
    except Exception as exc:
        logger.error(f"[quest] milestone insert failed for {user_id}: {exc}")
        _sb().from_("quests").delete().eq("id", quest["id"]).eq("user_id", user_id).execute()
        raise QuestError(500, "save_failed", "Could not save the plan. Try again.")

    return get_state(user_id, tz_hint)


def start_quest(user_id: str, tz_hint: Optional[str], quest_id: str) -> dict:
    ctx = load(user_id, tz_hint, include_recent=False, with_checkins=False)
    q = ctx.quest
    if not q or q["id"] != quest_id or q["status"] != "draft":
        raise QuestError(409, "not_draft", "That plan is no longer waiting to start.")
    rest = S.clean_rest_days(q.get("rest_days"))
    _sb().from_("quests").update({
        "status": "active", "start_date": ctx.today.isoformat(),
        "schedule": S.new_schedule(ctx.today, rest),
        "started_at": _iso_now(), "updated_at": _iso_now(),
    }).eq("id", quest_id).eq("user_id", user_id).eq("status", "draft").execute()
    return get_state(user_id, tz_hint)


def discard_draft(user_id: str, tz_hint: Optional[str], quest_id: str) -> dict:
    _sb().from_("quests").delete().eq("id", quest_id).eq("user_id", user_id).eq("status", "draft").execute()
    return get_state(user_id, tz_hint)


# ── Pace, pause and ending ────────────────────────────────────────────────────

def _require(ctx: Ctx, quest_id: Optional[str], statuses: set) -> dict:
    q = ctx.quest
    if not q or (quest_id and q["id"] != quest_id):
        raise QuestError(404, "no_quest", "That quest was not found.")
    if q["status"] not in statuses:
        raise QuestError(409, "wrong_status", f"That quest is {q['status']}.")
    return q


def _relay(ctx: Ctx, cut: date, rest: list[int], n: Optional[int] = None) -> list[dict]:
    """Lay every slot not yet reached as of `cut` again, from today."""
    v = ctx.view
    from_slot = S.relay_from(v["dates"], set(_done_on(ctx)), cut)
    return S.rebase(ctx.quest.get("schedule") or [], n if n is not None else v["n"],
                    from_slot, ctx.today, rest)


def _update_quest(ctx: Ctx, values: dict) -> None:
    _sb().from_("quests").update({**values, "updated_at": _iso_now()}) \
        .eq("id", ctx.quest["id"]).eq("user_id", ctx.user_id).execute()


def pause(user_id: str, tz_hint: Optional[str], quest_id: str) -> dict:
    ctx = load(user_id, tz_hint, with_checkins=False)
    _require(ctx, quest_id, {"active"})
    _settle_streak(ctx)
    _update_quest(ctx, {"status": "paused", "paused_on": ctx.today.isoformat()})
    return get_state(user_id, tz_hint)


def resume(user_id: str, tz_hint: Optional[str], quest_id: str) -> dict:
    ctx = load(user_id, tz_hint, with_checkins=False)
    q = _require(ctx, quest_id, {"paused"})
    _settle_streak(ctx)
    paused_on = _date(q.get("paused_on")) or ctx.today
    schedule = _relay(ctx, paused_on, S.clean_rest_days(q.get("rest_days")))
    _update_quest(ctx, {"status": "active", "paused_on": None, "schedule": schedule})
    return get_state(user_id, tz_hint)


def _retire(ctx: Ctx, quest_id: Optional[str]) -> dict:
    q = _require(ctx, quest_id, {"active", "paused"})
    _settle_streak(ctx)
    _update_quest(ctx, {"status": "retired", "ended_on": ctx.today.isoformat(), "paused_on": None})
    return q


def retire(user_id: str, tz_hint: Optional[str], quest_id: str) -> dict:
    _retire(load(user_id, tz_hint, with_checkins=False), quest_id)
    return get_state(user_id, tz_hint)


def take_break(user_id: str, tz_hint: Optional[str], quest_id: str) -> dict:
    """"Count it as a break" after a long absence: the days missed since the
    last check-in move to start from today. The streak is settled first, so
    the gap still costs the flame; it just stops being a pile of backlog."""
    ctx = load(user_id, tz_hint, with_checkins=False)
    q = _require(ctx, quest_id, {"active"})
    v = ctx.view
    if not v["offer_break"]:
        raise QuestError(409, "no_break", "There is no long gap to count as a break.")
    _settle_streak(ctx)
    schedule = S.rebase(q.get("schedule") or [], v["n"], v["last_done_slot"] + 1, ctx.today,
                        S.clean_rest_days(q.get("rest_days")))
    _update_quest(ctx, {"schedule": schedule})
    return get_state(user_id, tz_hint)


def apply_changes(ctx: Ctx, changes: dict, *, allow_structure: bool) -> list[str]:
    """Apply edits to the open quest and return what changed.

    Used by the pace settings on the Quest page and by the advisor's
    update_quest tool. Nothing here can touch tasks, check-ins, XP or the
    streak: those only move through a check-in.
    """
    q = ctx.quest
    values: dict = {}
    changed: list[str] = []
    rest = S.clean_rest_days(q.get("rest_days"))
    reschedule = False

    if "daily_minutes" in changes and changes["daily_minutes"] is not None:
        m = _minutes(changes["daily_minutes"])
        if m != _int(q.get("daily_minutes"), 30):
            values["daily_minutes"] = m
            changed.append("daily_minutes")

    if "rest_days" in changes and changes["rest_days"] is not None:
        new_rest = S.clean_rest_days(changes["rest_days"])
        if new_rest != rest:
            values["rest_days"] = new_rest
            rest = new_rest
            changed.append("rest_days")
            reschedule = True

    if allow_structure:
        if isinstance(changes.get("title"), str) and changes["title"].strip():
            values["title"] = _clip(changes["title"], 60)
            changed.append("title")
        if isinstance(changes.get("summary"), str):
            values["summary"] = _clip(changes["summary"], 300)
            changed.append("summary")
        if isinstance(changes.get("direction"), str):
            values["direction"] = clean_text(changes["direction"], 500)
            changed.append("direction")
        if "hard_deadline" in changes:
            values["hard_deadline"] = _iso(_parse_deadline(changes["hard_deadline"], ctx.today))
            changed.append("hard_deadline")

    new_n = None
    ms_updates = []
    if allow_structure and isinstance(changes.get("milestones"), list):
        states = (ctx.view or {}).get("milestone_states") or []
        by_pos = {m["position"]: (i, m) for i, m in enumerate(ctx.milestones)}
        days = [int(m["expected_days"]) for m in ctx.milestones]
        for edit in changes["milestones"]:
            if not isinstance(edit, dict):
                continue
            hit = by_pos.get(_int(edit.get("position"), -1))
            if not hit:
                continue
            i, m = hit
            state = states[i] if i < len(states) else "locked"
            if state == "done":
                continue            # finished work is history
            upd = {}
            if isinstance(edit.get("title"), str) and edit["title"].strip():
                upd["title"] = _clip(edit["title"], 60)
            if isinstance(edit.get("description"), str):
                upd["description"] = _clip(edit["description"], 240)
            # Length can only change on a milestone that has not opened: the
            # open one's days are what its tasks were generated against, and
            # shortening it would complete it without the work.
            if edit.get("days") is not None and (state == "locked" or q["status"] == "draft"):
                d = max(1, min(20, _int(edit["days"], days[i])))
                if d != days[i]:
                    upd["expected_days"] = d
                    days[i] = d
            if upd:
                ms_updates.append((m["id"], upd))
                changed.append(f"milestone {m['position']}")
        if any("expected_days" in u for _, u in ms_updates):
            new_n = sum(days)
            reschedule = True

    if reschedule and q["status"] == "active" and ctx.view:
        _settle_streak(ctx)
        # Relay from the first slot not yet reached, as it stands now. With the
        # same rest days this leaves every existing date alone and only lays
        # new or moved days from today.
        values["schedule"] = _relay(ctx, ctx.today, rest, n=new_n)

    for mid, upd in ms_updates:
        _sb().from_("quest_milestones").update({**upd, "updated_at": _iso_now()}) \
            .eq("id", mid).eq("user_id", ctx.user_id).execute()
    if values:
        _update_quest(ctx, values)
    return changed


def change_settings(user_id: str, tz_hint: Optional[str], quest_id: str, body: dict) -> dict:
    ctx = load(user_id, tz_hint, with_checkins=False)
    _require(ctx, quest_id, {"active", "paused"})
    apply_changes(ctx, {"daily_minutes": body.get("daily_minutes"), "rest_days": body.get("rest_days")},
                  allow_structure=False)
    return get_state(user_id, tz_hint)


# ── Tasks and check-ins ───────────────────────────────────────────────────────

def _slot_or_error(ctx: Ctx, slot: int) -> dict:
    q = ctx.quest
    if not q or q["status"] != "active" or not ctx.view:
        raise QuestError(409, "no_active_quest", "You do not have an active quest.")
    if slot < 1 or slot > ctx.view["n"]:
        raise QuestError(404, "no_slot", "That day is not part of this quest.")
    return ctx.view["stones"][slot - 1]


def _locked_message(stone: dict, ctx: Ctx) -> QuestError:
    if _date(stone["date"]) and _date(stone["date"]) > ctx.today:
        return QuestError(409, "not_yet", "That day has not come yet.")
    return QuestError(409, "milestone_locked", "Finish the current milestone to open this one.")


def _recent_checkins(ctx: Ctx, limit: int = 3) -> list[dict]:
    titles = {t["id"]: t["title"] for t in ctx.tasks}
    recent = [c for c in ctx.checkins if c.get("task_id") in titles][-limit:]
    return [{"task_title": titles[c["task_id"]], "body": c.get("body"),
             "followup_answer": c.get("followup_answer")} for c in recent]


def _grade(user_id: str) -> str:
    prof = _first(_sb().from_("profiles").select("grade_level").eq("id", user_id).limit(1).execute().data or [])
    return grade_line({"profile": prof or {}})


async def open_task(user_id: str, tz_hint: Optional[str], slot: int) -> dict:
    """Return the task for a day-slot, generating it the first time it is opened.

    A task that already exists can be read whatever state the quest is in, so a
    student can look back over a paused or finished quest. Only generating a
    new one needs the quest to be active and the day to be open.
    """
    ctx = await asyncio.to_thread(load, user_id, tz_hint)
    if not ctx.quest or not ctx.view:
        raise QuestError(409, "no_active_quest", "You do not have a quest right now.")
    existing = next((t for t in ctx.tasks if t["slot"] == slot), None)
    if existing:
        checkin = next((c for c in ctx.checkins if c["task_id"] == existing["id"]), None)
        return {"task": _task_payload(existing, checkin)}
    stone = _slot_or_error(ctx, slot)
    if not stone["doable"]:
        raise _locked_message(stone, ctx)

    q = ctx.quest
    index = stone["milestone"]
    milestone = ctx.milestones[index]
    first, _ = ctx.view["bounds"][index]
    minutes = _int(q.get("daily_minutes"), 30)

    if _spend(ctx, "task"):
        # Their earlier words that bear on this milestone: a constraint on time
        # or tools, how they like to work, an old struggle with the same thing.
        earlier = await recall(
            user_id, f"{q.get('title') or ''}. {milestone.get('title') or ''}: {milestone.get('description') or ''}",
            limit=MEMORY_RECALL_LIMIT, timeout=MEMORY_RECALL_TIMEOUT)
        # Agents code allows today; a units read that fails just means none.
        agents = _crew_agents(ctx, slot, milestone, await _units_or_none(user_id))
        task = await generate_task(
            quest=q, milestone=milestone, milestone_count=len(ctx.milestones),
            day_in_ms=slot - first + 1,
            prior_titles=[t["title"] for t in ctx.tasks if t.get("milestone_id") == milestone["id"]],
            recent=_recent_checkins(ctx), grade=_grade(user_id),
            catch_up=stone["state"] == "missed", earlier=prompt_lines(earlier),
            agents=agents,
        )
    else:
        task, agents = fallback_task(milestone, minutes), []
    agent, brief = _kept_agent(task, agents)

    # ignore_duplicates + UNIQUE (quest_id, slot): if a second tab got here
    # first, keep its task rather than overwriting it.
    _sb().from_("quest_tasks").upsert({
        "user_id": user_id, "quest_id": q["id"], "milestone_id": milestone["id"], "slot": slot,
        "title": task["title"], "detail": task["detail"], "est_minutes": task["est_minutes"],
        "fallback": task["fallback"],
        "agent": agent, "agent_brief": brief,
    }, on_conflict="quest_id,slot", ignore_duplicates=True).execute()
    saved = _first(
        _sb().from_("quest_tasks").select("*").eq("quest_id", q["id"]).eq("user_id", user_id)
        .eq("slot", slot).limit(1).execute().data or []
    )
    if not saved:
        raise QuestError(500, "save_failed", "Could not set up that task. Try again.")
    return {"task": _task_payload(saved, None)}


# Searches in flight, by (student, task). One tap runs one paid search: a
# double tap, or the same task in two tabs, is turned away instead of paying
# for a search that would only lose the race to save.
_RESOURCE_SEARCHES: set[tuple[str, str]] = set()


async def find_task_resources(user_id: str, tz_hint: Optional[str], slot: int) -> dict:
    """Find real links for a task the student has opened, once, on request.

    Saved on the task, so asking again returns the same links for free. Costs
    one of the student's searches; the search is refunded if it fails,
    but not when it honestly finds nothing, because it still cost money.
    """
    ctx = await asyncio.to_thread(load, user_id, tz_hint)
    if not ctx.quest or not ctx.view:
        raise QuestError(409, "no_active_quest", "You do not have a quest right now.")
    task = next((t for t in ctx.tasks if t["slot"] == slot), None)
    if not task:
        raise QuestError(404, "no_task", "Open that day's task first.")
    if task.get("resources") is not None:
        return {"resources": task["resources"], "left": await asyncio.to_thread(_left, ctx, "resources")}
    if task.get("status") == "done":
        raise QuestError(409, "task_done", "That task is finished, so there is nothing left to look up.")
    if ctx.quest["status"] != "active":
        raise QuestError(409, "not_active", "Resume your quest to look up resources.")

    key = (user_id, task["id"])
    if key in _RESOURCE_SEARCHES:
        raise QuestError(409, "busy", "Already looking that up.")
    if not await asyncio.to_thread(_spend, ctx, "resources"):
        raise QuestError(429, "QUEST_BUDGET",
                         "You have used all 6 of your resource searches.")

    # From here the search is refunded unless it is saved: on a failed search,
    # any unexpected error, a dropped connection, or losing the race below.
    saved = False
    _RESOURCE_SEARCHES.add(key)
    try:
        grade = await asyncio.to_thread(_grade, user_id)
        found = await find_resources(quest=ctx.quest, task=task, grade=grade)
        if found is None:
            raise QuestError(502, "resources_unavailable", "Could not look up resources right now. Try again in a bit.")

        # Only the first search for a task is kept; a second tab loses here and
        # gets the winner's links. The title it searched for must still be the
        # task's: the panel can swap a task while this runs, and links found
        # for the old one must never land on the new one (a swap always
        # changes the title).
        def save():
            return _sb().from_("quest_tasks").update({"resources": found, "resources_at": _iso_now()}) \
                .eq("id", task["id"]).eq("user_id", user_id).eq("title", task["title"]) \
                .is_("resources", "null").execute().data

        saved = bool(await asyncio.to_thread(save))
        if not saved:
            row = _first(await asyncio.to_thread(
                lambda: _sb().from_("quest_tasks").select("title, resources").eq("id", task["id"])
                .eq("user_id", user_id).limit(1).execute().data or []))
            if (row or {}).get("title") != task["title"]:
                # Swapped meanwhile: the search is given back (finally, below).
                raise QuestError(409, "task_changed",
                                 "This task just changed, so those links no longer fit. Look again.")
            found = (row or {}).get("resources") or []
    finally:
        _RESOURCE_SEARCHES.discard(key)
        if not saved:
            _refund(ctx, "resources")
    return {"resources": found, "left": await asyncio.to_thread(_left, ctx, "resources")}


def _agent_rows(user_id: str, agent: str, task_id: str) -> dict:
    """The agent's rows started from this task, for crew.outcome_line. Only
    the columns the line is built from are read: never an email body, essay
    text, transcript or feedback. Every read is scoped by user_id."""
    sb = _sb()
    if agent == "beaker":
        return {"contacts": sb.from_("outreach_contacts").select("name, organization, stage")
                .eq("user_id", user_id).eq("quest_task_id", task_id).limit(20).execute().data or []}
    if agent == "talon":
        searches = (sb.from_("finder_searches").select("id, status, found_count")
                    .eq("user_id", user_id).eq("quest_task_id", task_id).limit(10).execute().data or [])
        ids = [r["id"] for r in searches if r.get("id")]
        items = (sb.from_("finder_items").select("title, status").eq("user_id", user_id)
                 .in_("search_id", ids).limit(40).execute().data or []) if ids else []
        return {"searches": searches, "items": items}
    if agent == "quill":
        return {"essays": sb.from_("essays").select("title, word_count")
                .eq("user_id", user_id).eq("quest_task_id", task_id).limit(10).execute().data or []}
    if agent == "poise":
        return {"mocks": sb.from_("interview_mocks").select("mode, status")
                .eq("user_id", user_id).eq("quest_task_id", task_id).limit(10).execute().data or []}
    return {}


async def task_outcome(user_id: str, tz_hint: Optional[str], slot: int) -> dict:
    """What happened with the agent a task was done with, as the line that
    pre-fills its check-in. {"outcome": None} for a plain task or when nothing
    has happened yet. Reads only; the check-in stays the student's to make."""
    ctx = await asyncio.to_thread(load, user_id, tz_hint, with_checkins=False)
    task = next((t for t in ctx.tasks if t["slot"] == slot), None) if ctx.quest else None
    if not task:
        raise QuestError(404, "no_task", "That task was not found.")
    agent = task.get("agent")
    if agent not in crew.CREW_AGENTS:
        return {"outcome": None}
    try:
        rows = await asyncio.to_thread(_agent_rows, user_id, agent, task["id"])
    except Exception as exc:
        # Logged by type alone: these rows hold what students wrote and found.
        logger.warning(f"[quest] {agent} rows unreadable for {user_id}: {type(exc).__name__}")
        return {"outcome": None}
    return {"outcome": crew.outcome_line(agent, rows)}


async def check_in(user_id: str, tz_hint: Optional[str], slot: int, body_text) -> dict:
    said_at = datetime.now(timezone.utc)   # when they said it, for a memory that must not outlive a deletion
    body = str(body_text or "").strip()
    if not body:
        raise QuestError(422, "empty", "Write a line about what you did.")
    body = body[:1000]

    ctx = await asyncio.to_thread(load, user_id, tz_hint)
    stone = _slot_or_error(ctx, slot)
    task = next((t for t in ctx.tasks if t["slot"] == slot), None)
    if not task:
        raise QuestError(409, "no_task", "Open the task before checking in.")
    if task["status"] == "done":
        checkin = next((c for c in ctx.checkins if c["task_id"] == task["id"]), None)
        return {"already": True, "checkin": _checkin_payload(checkin), "result": None,
                "state": state_payload(ctx)}
    if not stone["doable"]:
        raise _locked_message(stone, ctx)

    dates = ctx.view["dates"]
    on_time = S.is_on_time(dates, slot, ctx.today)
    _, alive = _streak(ctx)
    xp_before = _int(ctx.stats.get("xp"), 0)

    res = _sb().rpc("quest_complete_task", {
        "p_user_id": user_id, "p_task_id": task["id"], "p_body": body,
        "p_thin": looks_thin(body), "p_today": ctx.today.isoformat(),
        "p_on_time": on_time, "p_streak_alive": alive,
        "p_task_xp": X.TASK_XP, "p_milestone_xp": X.MILESTONE_XP, "p_quest_xp": X.QUEST_XP,
    }).execute().data or {}

    if not res.get("ok"):
        if res.get("error") == "not_active":
            raise QuestError(409, "no_active_quest", "This quest is not active.")
        raise QuestError(404, "no_task", "That task was not found.")
    if res.get("already"):
        fresh = load(user_id, tz=ctx.tz)
        checkin = next((c for c in fresh.checkins if c["id"] == res.get("checkin_id")), None)
        return {"already": True, "checkin": _checkin_payload(checkin), "result": None,
                "state": state_payload(fresh)}

    # The task is done and the XP is in. The reply is the only part that can
    # still fail, and it does not get to take anything back.
    index = stone["milestone"]
    milestone = ctx.milestones[index]
    checkin_key = f"checkin:{res['checkin_id']}"
    mem_on = await asyncio.to_thread(memory_on, user_id)
    if _spend(ctx, "reply"):
        # A few of their earlier words that may connect to today. Capped in
        # time: the student is waiting on this reply.
        earlier = await recall(user_id, f"{task['title']}: {body}", limit=MEMORY_RECALL_LIMIT,
                               exclude_key=checkin_key, enabled=mem_on, timeout=MEMORY_RECALL_TIMEOUT)
        reply = await reply_to_checkin(quest=ctx.quest, milestone=milestone, task=task,
                                       body=body, catch_up=not on_time, earlier=prompt_lines(earlier))
    else:
        reply = canned_reply(body)
    try:
        _sb().from_("quest_checkins").update({
            "advisor_reply": reply["reply"], "followup": reply["followup"], "thin": reply["thin"],
        }).eq("id", res["checkin_id"]).eq("user_id", user_id).execute()
    except Exception as exc:
        logger.warning(f"[quest] could not store the reply for {user_id}: {exc}")

    # Remember what they did, in the background: a thin line says nothing worth
    # finding again (its follow-up answer is remembered instead), and a check-in
    # the reply flagged as a serious disclosure is never kept.
    if mem_on and not reply["thin"] and not reply.get("sensitive"):
        spawn(remember(user_id, body=body, source="checkin", dedupe_key=checkin_key,
                       context=task["title"], quest_id=ctx.quest["id"], enabled=True, started=said_at))

    if res.get("quest_completed") and not on_time and not alive:
        # Finished on a catch-up while the streak was already broken: once the
        # quest is over its missed days stop counting, so record the loss now.
        _sb().from_("quest_stats").update({"streak": 0, "updated_at": _iso_now()}) \
            .eq("user_id", user_id).execute()

    fresh = load(user_id, tz=ctx.tz)
    milestone_done = None
    if res.get("milestone_completed"):
        done_ms = next((m for m in fresh.milestones if m["position"] == res["milestone_completed"]), None)
        if done_ms:
            milestone_done = {"id": done_ms["id"], "position": done_ms["position"], "title": done_ms["title"],
                              "lines": _milestone_lines(fresh, done_ms["id"])}

    xp_after = _int(res.get("xp"), xp_before)
    return {
        "already": False,
        "checkin": {
            "id": res["checkin_id"], "body": body, "reply": reply["reply"],
            "followup": reply["followup"], "followup_answer": None, "thin": reply["thin"],
            "on_time": on_time, "xp_awarded": _int(res.get("xp_gained"), 0),
        },
        "result": {
            "xp_gained": _int(res.get("xp_gained"), 0),
            "xp": xp_after,
            "level_before": X.level_for(xp_before),
            "level_after": X.level_for(xp_after),
            "on_time": on_time,
            "milestone_completed": milestone_done,
            "quest_completed": bool(res.get("quest_completed")),
        },
        "state": state_payload(fresh),
    }


async def answer_followup(user_id: str, tz_hint: Optional[str], checkin_id: str, answer_text) -> dict:
    said_at = datetime.now(timezone.utc)
    result = await asyncio.to_thread(_answer_followup, user_id, tz_hint, checkin_id, answer_text)
    # A real answer is where a thin check-in's substance ended up, so it is the
    # line worth remembering. Saved in the background.
    memory = result.pop("_memory", None)
    if memory:
        spawn(remember(user_id, started=said_at, **memory))
    return result


def _answer_followup(user_id: str, tz_hint: Optional[str], checkin_id: str, answer_text) -> dict:
    answer = str(answer_text or "").strip()[:500]
    if not answer:
        raise QuestError(422, "empty", "Write a line first.")
    res = _sb().rpc("quest_answer_followup", {
        "p_user_id": user_id, "p_checkin_id": checkin_id, "p_answer": answer,
        "p_bonus_xp": X.FOLLOWUP_XP,
    }).execute().data or {}
    if not res.get("ok"):
        raise QuestError(409, "no_followup", "That question has already been answered.")
    if not looks_thin(answer):
        # A real answer makes the check-in worth using in the portfolio draft.
        _sb().from_("quest_checkins").update({"thin": False}).eq("id", checkin_id) \
            .eq("user_id", user_id).execute()
    ctx = load(user_id, tz_hint)
    out = {"xp_gained": X.FOLLOWUP_XP, "stats": _stats_payload(ctx)}
    checkin = next((c for c in ctx.checkins if c.get("id") == checkin_id), None)
    task = next((t for t in ctx.tasks if checkin and t["id"] == checkin.get("task_id")), None)
    if not looks_thin(answer):
        out["_memory"] = {"body": answer, "source": "followup", "dedupe_key": f"followup:{checkin_id}",
                          "context": (task or {}).get("title") or "",
                          "quest_id": (checkin or {}).get("quest_id")}
    return out


# ── Suggestions ───────────────────────────────────────────────────────────────

async def suggestions(user_id: str, tz_hint: Optional[str], refresh: bool) -> dict:
    ctx = load(user_id, tz_hint, include_recent=False, with_checkins=False)
    prof = _first(_sb().from_("profiles").select("quest_suggestions, quest_suggestions_key")
                  .eq("id", user_id).limit(1).execute().data or []) or {}
    cached = prof.get("quest_suggestions") if isinstance(prof.get("quest_suggestions"), list) else []
    record_text, record = student_context(user_id)
    key = record_key(record)

    def reply(items):
        return {"suggestions": items, "refreshes_left": _left(ctx, "suggest_refresh")}

    if not refresh and cached and prof.get("quest_suggestions_key") == key:
        return reply(cached)

    thin_record = not (record.get("activities") or record.get("awards")
                       or (record.get("profile") or {}).get("candidate_majors"))
    if thin_record and not refresh:
        return reply(cached or FALLBACK_SUGGESTIONS)

    kind = "suggest_refresh" if refresh else "suggest_auto"
    if not _spend(ctx, kind):
        if refresh:
            raise QuestError(429, "QUEST_BUDGET",
                             "You have used all 3 rounds of new ideas. You can still write your own.")
        return reply(cached or FALLBACK_SUGGESTIONS)

    try:
        fresh = await suggest_quests(record_text=record_text, record=record)
    except ModelUnavailable:
        fresh = None
    if not fresh:
        if refresh:
            _refund(ctx, kind)
        return reply(cached or FALLBACK_SUGGESTIONS)

    try:
        _sb().from_("profiles").update({
            "quest_suggestions": fresh, "quest_suggestions_key": key,
            "quest_suggestions_at": _iso_now(),
        }).eq("id", user_id).execute()
    except Exception as exc:
        logger.warning(f"[quest] could not cache suggestions for {user_id}: {exc}")
    return reply(fresh)


# ── Finishing: the portfolio entry ────────────────────────────────────────────

def _completed_quest(user_id: str, quest_id: str) -> dict:
    q = _first(_sb().from_("quests").select("*").eq("id", quest_id).eq("user_id", user_id)
               .limit(1).execute().data or [])
    if not q:
        raise QuestError(404, "no_quest", "That quest was not found.")
    if q["status"] != "completed":
        raise QuestError(409, "not_completed", "Finish the quest first.")
    return q


async def portfolio_draft(user_id: str, quest_id: str) -> dict:
    q = _completed_quest(user_id, quest_id)
    if isinstance(q.get("portfolio_draft"), dict) and q["portfolio_draft"]:
        return {"draft": q["portfolio_draft"]}
    milestones = (_sb().from_("quest_milestones").select("position, title").eq("quest_id", quest_id)
                  .eq("user_id", user_id).order("position").execute().data or [])
    checkins = (_sb().from_("quest_checkins").select("body, thin, followup_answer").eq("quest_id", quest_id)
                .eq("user_id", user_id).order("created_at").execute().data or [])
    text = await draft_activity(quest=q, milestones=milestones, checkins=checkins)
    draft = {
        **text,
        **computed_fields(q, S.clean_rest_days(q.get("rest_days")),
                          _date(q.get("start_date")), _date(q.get("ended_on"))),
        "grade_levels": [],    # never assumed: the student fills it in
    }
    _sb().from_("quests").update({"portfolio_draft": draft, "updated_at": _iso_now()}) \
        .eq("id", quest_id).eq("user_id", user_id).execute()
    return {"draft": draft}


async def portfolio_save(user_id: str, quest_id: str, fields: dict) -> dict:
    """Add the reviewed entry to the student's activities and link it."""
    from app.nodes.chat.tools import execute_chat_tool

    q = _completed_quest(user_id, quest_id)
    if q.get("portfolio_activity_id"):
        raise QuestError(409, "already_added", "This quest is already in your activities.")
    allowed = ("title", "category", "position", "organization", "description",
               "hours_per_week", "weeks_per_year", "timing", "grade_levels")
    args = {k: fields.get(k) for k in allowed if fields.get(k) not in (None, "")}
    if not args.get("title"):
        raise QuestError(422, "title_required", "The activity needs a name.")
    result = await execute_chat_tool(user_id, "add_portfolio_item", {"kind": "activity", **args})
    if not result.get("success") or not result.get("id"):
        raise QuestError(500, "save_failed", result.get("error") or "Could not add that. Try again.")
    _sb().from_("quests").update({"portfolio_activity_id": result["id"], "updated_at": _iso_now()}) \
        .eq("id", quest_id).eq("user_id", user_id).execute()
    return {"activity_id": result["id"], "title": result.get("title")}


def portfolio_dismiss(user_id: str, quest_id: str) -> dict:
    _completed_quest(user_id, quest_id)
    _sb().from_("quests").update({"add_to_portfolio": False, "updated_at": _iso_now()}) \
        .eq("id", quest_id).eq("user_id", user_id).execute()
    return {"ok": True}


# ── The project log ───────────────────────────────────────────────────────────
#
# Assembled on read (crew.log_entries) from check-ins, agent outcomes and
# finished milestones, plus the student's own notes and links (quest_notes).
# Notes are written by the backend only: students read their rows and have no
# write policy, like every other Quest table.

def _agent_rows_for(user_id: str, agent: str, task_ids: list[str]) -> dict[str, dict]:
    """The agent's rows for several tasks at once, grouped by task id in the
    shape crew.outcome_line reads. One query per table, every one scoped by
    user_id, and only the columns the line is built from: never an email
    body, essay text, transcript or feedback."""
    sb = _sb()
    grouped: dict[str, dict] = {tid: {} for tid in task_ids}

    def add(key: str, rows: list[dict], task_of) -> None:
        for r in rows:
            tid = str(task_of(r) or "")
            if tid in grouped:
                grouped[tid].setdefault(key, []).append(r)

    if agent == "beaker":
        add("contacts", sb.from_("outreach_contacts").select("quest_task_id, name, organization, stage")
            .eq("user_id", user_id).in_("quest_task_id", task_ids).limit(500).execute().data or [],
            lambda r: r.get("quest_task_id"))
    elif agent == "talon":
        searches = (sb.from_("finder_searches").select("id, quest_task_id, status, found_count")
                    .eq("user_id", user_id).in_("quest_task_id", task_ids).limit(200).execute().data or [])
        add("searches", searches, lambda r: r.get("quest_task_id"))
        task_of_search = {r["id"]: r.get("quest_task_id") for r in searches if r.get("id")}
        if task_of_search:
            add("items", sb.from_("finder_items").select("search_id, title, status").eq("user_id", user_id)
                .in_("search_id", list(task_of_search)).limit(1000).execute().data or [],
                lambda r: task_of_search.get(r.get("search_id")))
    elif agent == "quill":
        add("essays", sb.from_("essays").select("quest_task_id, title, word_count")
            .eq("user_id", user_id).in_("quest_task_id", task_ids).limit(200).execute().data or [],
            lambda r: r.get("quest_task_id"))
    elif agent == "poise":
        add("mocks", sb.from_("interview_mocks").select("quest_task_id, mode, status")
            .eq("user_id", user_id).in_("quest_task_id", task_ids).limit(200).execute().data or [],
            lambda r: r.get("quest_task_id"))
    return grouped


def _outcomes(user_id: str, tasks: list[dict]) -> dict[str, dict]:
    """crew.outcome_line for every task done with an agent, by task id. An
    agent table that cannot be read just has no outcomes; never raises for it."""
    by_agent: dict[str, list[str]] = {}
    for t in tasks:
        if t.get("agent") in crew.CREW_AGENTS and t.get("id"):
            by_agent.setdefault(t["agent"], []).append(str(t["id"]))
    out: dict[str, dict] = {}
    for agent, ids in by_agent.items():
        try:
            grouped = _agent_rows_for(user_id, agent, ids)
        except Exception as exc:
            # By type alone: these rows hold what students wrote and found.
            logger.warning(f"[quest] {agent} rows unreadable for {user_id}: {type(exc).__name__}")
            continue
        for tid in ids:
            line = crew.outcome_line(agent, grouped.get(tid) or {})
            if line is not None:
                out[tid] = line
    return out


def _log_quest(user_id: str) -> Optional[dict]:
    """The quest the log is about: the active or paused one, else the most
    recently completed one."""
    sb = _sb()
    quest = _first(sb.from_("quests").select("id, status").eq("user_id", user_id)
                   .in_("status", ["active", "paused"]).limit(1).execute().data or [])
    if quest is None:
        quest = _first(sb.from_("quests").select("id, status").eq("user_id", user_id).eq("status", "completed")
                       .order("completed_at", desc=True).limit(1).execute().data or [])
    return quest


def _quest_notes(user_id: str, quest_id: str) -> list[dict]:
    return (_sb().from_("quest_notes").select("id, kind, text, url, created_at").eq("user_id", user_id)
            .eq("quest_id", quest_id).order("created_at", desc=True)
            .limit(crew.NOTES_MAX_PER_QUEST).execute().data or [])


def _quest_milestones(user_id: str, quest_id: str) -> list[dict]:
    return (_sb().from_("quest_milestones").select("id, position, title, status, completed_at, wrapup")
            .eq("quest_id", quest_id).eq("user_id", user_id).order("position").execute().data or [])


def _get_log(user_id: str) -> dict:
    quest = _log_quest(user_id)
    if not quest:
        return {"entries": [], "notes_left": 0}
    sb, qid = _sb(), quest["id"]
    milestones = _quest_milestones(user_id, qid)
    tasks = (sb.from_("quest_tasks").select("id, slot, title, milestone_id, agent, status, created_at, updated_at")
             .eq("quest_id", qid).eq("user_id", user_id).order("slot").execute().data or [])
    checkins = (sb.from_("quest_checkins").select("id, task_id, body, created_at").eq("quest_id", qid)
                .eq("user_id", user_id).order("created_at").execute().data or [])
    notes = _quest_notes(user_id, qid)
    entries = crew.log_entries(checkins=checkins, tasks=tasks, milestones=milestones,
                               outcomes=_outcomes(user_id, tasks), notes=notes)
    open_ = quest["status"] in ("active", "paused")
    return {"entries": entries,
            "notes_left": max(0, crew.NOTES_MAX_PER_QUEST - len(notes)) if open_ else 0}


async def get_log(user_id: str, tz_hint: Optional[str]) -> dict:
    """{"entries": [...], "notes_left": int} for the active or paused (or most
    recently completed) quest; {"entries": [], "notes_left": 0} without one.
    The log reads no clock, so the time zone is not needed."""
    return await asyncio.to_thread(_get_log, user_id)


def _note_error(message: str) -> QuestError:
    return QuestError(422, "bad_note", message)


_CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")


def _encodable(text: str) -> bool:
    """False for text Postgres cannot store as UTF-8 (a lone surrogate)."""
    try:
        text.encode("utf-8")
        return True
    except UnicodeEncodeError:
        return False


def _note_url(raw) -> Optional[str]:
    """A link the student pasted: https only, a host, at most NOTE_URL_MAX.
    None when empty; a QuestError when it is not a link we keep."""
    if raw is None:
        return None
    if not isinstance(raw, str):
        raise _note_error("That link is not one we can save.")
    url = raw.strip()
    if not url:
        return None
    if not _encodable(url):
        raise _note_error("That link is not one we can save.")
    try:
        parts = urlparse(url)
        hostname = parts.hostname
        parts.port                                      # raises ValueError on a malformed or out-of-range port
    except ValueError:
        raise _note_error("That link is not one we can save.") from None
    if parts.scheme.lower() != "https" or not hostname or any(ch.isspace() for ch in url) \
            or _CONTROL.search(url):
        raise _note_error("Links have to start with https://.")
    url = "https" + url[len(parts.scheme):]          # the CHECK wants the scheme in lower case
    if len(url) > crew.NOTE_URL_MAX:
        raise _note_error(f"That link is too long. Links can be up to {crew.NOTE_URL_MAX} characters.")
    return url


def _clean_note(body: dict) -> dict:
    kind = body.get("kind")
    if kind not in ("note", "link"):
        raise _note_error("Add a note or a link.")
    raw_text = body.get("text")
    if raw_text is not None and not isinstance(raw_text, str):
        raise _note_error("Write the note as text.")
    text = _CONTROL.sub(" ", raw_text or "").strip()
    if not _encodable(text):
        raise _note_error("That note has a character we cannot save.")
    url = _note_url(body.get("url"))
    if kind == "link":
        if not url:
            raise _note_error("Paste the link, starting with https://.")
        if not text:
            text = (urlparse(url).hostname or "").removeprefix("www.")[: crew.NOTE_TEXT_MAX]
    if not text:
        raise _note_error("Write something first.")
    if len(text) > crew.NOTE_TEXT_MAX:
        raise _note_error(f"Keep it under {crew.NOTE_TEXT_MAX} characters.")
    return {"kind": kind, "text": text, "url": url}


def _add_note(user_id: str, body: dict) -> dict:
    note = _clean_note(body if isinstance(body, dict) else {})
    sb = _sb()
    quest = _first(sb.from_("quests").select("id, status").eq("user_id", user_id)
                   .in_("status", ["active", "paused"]).limit(1).execute().data or [])
    if not quest:
        raise QuestError(409, "no_active_quest", "Notes go on a quest that is active or paused.")
    have = (sb.from_("quest_notes").select("id").eq("user_id", user_id).eq("quest_id", quest["id"])
            .limit(crew.NOTES_MAX_PER_QUEST).execute().data or [])
    if len(have) >= crew.NOTES_MAX_PER_QUEST:
        raise QuestError(429, "NOTES_FULL", NOTES_FULL)
    row = _first(sb.from_("quest_notes").insert({
        "user_id": user_id, "quest_id": quest["id"], **note,
    }).execute().data or [])
    if not row:
        raise QuestError(500, "save_failed", "Could not save that. Try again.")
    return {"note": crew.note_entry(row, _quest_milestones(user_id, quest["id"]))}


async def add_note(user_id: str, tz_hint: Optional[str], body: dict) -> dict:
    """Add a note or link to the student's open quest: {"note": entry}."""
    return await asyncio.to_thread(_add_note, user_id, body)


def _delete_note(user_id: str, note_id: str) -> dict:
    gone = (_sb().from_("quest_notes").delete().eq("id", note_id).eq("user_id", user_id).execute().data or [])
    if not gone:
        raise QuestError(404, "not_found", "That note was not found.")
    return {"ok": True}


async def delete_note(user_id: str, note_id: str) -> dict:
    return await asyncio.to_thread(_delete_note, user_id, note_id)


# ── Nudges (stuck and behind) and the milestone wrap-up ───────────────────────
#
# At most one nudge a day per quest (UNIQUE (quest_id, day)). A finished
# milestone's wrap-up is not a nudge any more: the milestone moment (the dialog
# the page opens when a check-in finishes a milestone) asks for it by id, and
# it is written once and stored on the milestone. Both only suggest: their
# buttons send a message to the panel, whose tools change things only on the
# student's yes. Nothing here touches a task, a check-in, XP or the streak.

def _when(value) -> Optional[datetime]:
    if not isinstance(value, str) or not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def _next_milestone(ctx: Ctx, milestone: dict) -> Optional[dict]:
    position = _int(milestone.get("position"), 0)
    return next((m for m in ctx.milestones if _int(m.get("position"), 0) == position + 1), None)


def _milestone_tasks(ctx: Ctx, milestone: dict) -> list[dict]:
    return [t for t in ctx.tasks if t.get("milestone_id") == milestone["id"]]


def _fallback_for(ctx: Ctx, milestone: dict) -> dict:
    """The code-written wrap-up: how many days, from its first check-in to its
    last, and how many check-ins."""
    tasks = _milestone_tasks(ctx, milestone)
    ids = {t["id"] for t in tasks}
    dates = [d for d in (_date(t.get("done_on")) for t in tasks if t.get("status") == "done") if d]
    days = ((max(dates) - min(dates)).days + 1) if dates else 1
    return fallback_wrapup(milestone, days, sum(1 for c in ctx.checkins if c.get("task_id") in ids))


def _stored_wrapup(user_id: str, milestone_id: str) -> Optional[dict]:
    row = _first(_sb().from_("quest_milestones").select("wrapup").eq("id", milestone_id)
                 .eq("user_id", user_id).limit(1).execute().data or [])
    wrapup = (row or {}).get("wrapup")
    return wrapup if isinstance(wrapup, dict) and isinstance(wrapup.get("summary"), str) else None


# One wrap-up at a time per milestone in this process, so the page's first
# requests (two at once in development) cannot both pay for it. The database
# write is guarded too (only onto a NULL), so a second process loses cleanly.
_WRAPUP_LOCKS: dict[str, asyncio.Lock] = {}


async def _ensure_wrapup(ctx: Ctx, milestone: dict) -> dict:
    """The milestone's wrap-up, written once and stored on the milestone.

    The model runs only when none is stored and a `wrapup` unit is spent; the
    unit is given back, once, only when the model gave nothing usable. A spent
    budget or a failed model stores the code-written fallback instead."""
    key = str(milestone["id"])
    lock = _WRAPUP_LOCKS.setdefault(key, asyncio.Lock())
    try:
        async with lock:
            stored = await asyncio.to_thread(_stored_wrapup, ctx.user_id, key)
            if stored is not None:
                return stored
            wrapup = None
            tasks = _milestone_tasks(ctx, milestone)
            ids = {t["id"] for t in tasks}
            checkins = [_checkin_line(c) for c in ctx.checkins if c.get("task_id") in ids]
            # A check-in that looks like a serious disclosure (the reply's own
            # flag is not stored) means no model summary: it would be stored,
            # shown and read into the panel's prompt. The fallback names only
            # the milestone and the counts. write_wrapup screens again, with
            # the agent lines too.
            if not unsafe_to_summarise(checkins) and await asyncio.to_thread(_spend, ctx, "wrapup"):
                try:
                    outcomes = await asyncio.to_thread(_outcomes, ctx.user_id, tasks)
                    wrapup = await write_wrapup(
                        quest=ctx.quest, milestone=milestone, next_milestone=_next_milestone(ctx, milestone),
                        checkins=checkins,
                        outcomes=[outcomes[str(t["id"])]["line"] for t in tasks if str(t["id"]) in outcomes],
                    )
                except Exception as exc:
                    logger.warning(f"[quest] wrap-up failed for {ctx.user_id}: {type(exc).__name__}")
                    wrapup = None
                if wrapup is None:
                    await asyncio.to_thread(_refund, ctx, "wrapup")
            if wrapup is None:
                wrapup = _fallback_for(ctx, milestone)

            def save():
                _sb().from_("quest_milestones").update({"wrapup": wrapup, "updated_at": _iso_now()}) \
                    .eq("id", key).eq("user_id", ctx.user_id).is_("wrapup", "null").execute()

            await asyncio.to_thread(save)
            # Whatever is stored wins: another process may have written first.
            return await asyncio.to_thread(_stored_wrapup, ctx.user_id, key) or wrapup
    finally:
        if not lock.locked():
            _WRAPUP_LOCKS.pop(key, None)


def _today_nudge(ctx: Ctx) -> Optional[dict]:
    return _first(_sb().from_("quest_nudges").select("*").eq("user_id", ctx.user_id)
                  .eq("quest_id", ctx.quest["id"]).eq("day", ctx.today.isoformat()).limit(1).execute().data or [])


def _insert_nudge(ctx: Ctx, kind: str, milestone_id: Optional[str]) -> Optional[dict]:
    """Insert today's row unless one is there (ON CONFLICT (quest_id, day) DO
    NOTHING), then read back whichever row today has."""
    try:
        _sb().from_("quest_nudges").upsert({
            "user_id": ctx.user_id, "quest_id": ctx.quest["id"], "day": ctx.today.isoformat(),
            "kind": kind, "milestone_id": milestone_id,
        }, on_conflict="quest_id,day", ignore_duplicates=True).execute()
    except Exception as exc:
        # A request that raced this one, or a database refusal. The read
        # below decides what today has.
        logger.warning(f"[quest] nudge insert skipped for {ctx.user_id}: {type(exc).__name__}")
    return _today_nudge(ctx)


def _nudge_payload(ctx: Ctx, row: dict) -> Optional[dict]:
    """The nudge the panel shows for today's row, or None (dismissed, or the
    situation it was about is over: they caught up, or wrote a real check-in).

    A `wrapup` row (made before the milestone moment took wrap-ups over) shows
    nothing: the moment covers it, and the row still holds that day."""
    if not row or row.get("dismissed_at") or row.get("kind") == "wrapup":
        return None
    # A stuck or behind card says what is true now. The row only marks that
    # today's was made, so a nudge never comes twice in a day.
    card = crew.stuck_nudge(view=ctx.view, recent_checkins=ctx.checkins)
    if card is None:
        return None
    return {"id": str(row["id"]), "kind": card["kind"], "title": card["title"], "line": card["line"],
            "made": [], "next": None, "actions": card["actions"]}


async def _nudge(user_id: str, tz_hint: Optional[str]) -> Optional[dict]:
    ctx = await asyncio.to_thread(load, user_id, tz_hint)
    if not ctx.quest or ctx.quest["status"] != "active" or not ctx.view:
        return None
    row = await asyncio.to_thread(_today_nudge, ctx)
    if row is not None:
        return _nudge_payload(ctx, row)
    stuck = crew.stuck_nudge(view=ctx.view, recent_checkins=ctx.checkins)
    if stuck is None:
        return None
    row = await asyncio.to_thread(_insert_nudge, ctx, stuck["kind"], None)
    return _nudge_payload(ctx, row)


async def get_nudge(user_id: str, tz_hint: Optional[str]) -> dict:
    """{"nudge": payload | None}: today's one stuck or behind suggestion for
    the panel (never a wrap-up: see get_wrapup). Never raises: a database
    problem means no nudge today."""
    try:
        return {"nudge": await _nudge(user_id, tz_hint)}
    except Exception as exc:
        logger.warning(f"[quest] nudge unavailable for {user_id}: {type(exc).__name__}")
        return {"nudge": None}


def _dismiss_nudge(user_id: str, nudge_id: str) -> dict:
    sb = _sb()
    hit = (sb.from_("quest_nudges").update({"dismissed_at": _iso_now()}).eq("id", nudge_id)
           .eq("user_id", user_id).is_("dismissed_at", "null").execute().data or [])
    if not hit and not (sb.from_("quest_nudges").select("id").eq("id", nudge_id).eq("user_id", user_id)
                        .limit(1).execute().data):
        raise QuestError(404, "not_found", "That suggestion was not found.")
    return {"ok": True}


async def dismiss_nudge(user_id: str, nudge_id: str) -> dict:
    """Hide today's nudge for the rest of the day. Already dismissed is fine."""
    return await asyncio.to_thread(_dismiss_nudge, user_id, nudge_id)


# ── The milestone moment ──────────────────────────────────────────────────────

FINAL_NEXT_MESSAGE = ("I just finished '{title}', the last milestone of my quest. Now that the quest is "
                      "finished, what should I do next?")


def _wrapup_ctx(user_id: str, tz_hint: Optional[str], milestone_id: str) -> tuple[Ctx, dict]:
    """The student's own finished milestone and its quest's rows. A milestone
    that is someone else's, missing or not done is the same 404. Any quest
    status: the last milestone finishes the quest, so it is then completed."""
    sb = _sb()
    row = _first(sb.from_("quest_milestones").select("id, quest_id, status").eq("id", milestone_id)
                 .eq("user_id", user_id).limit(1).execute().data or [])
    quest = None
    if row and row.get("status") == "done":
        quest = _first(sb.from_("quests").select("*").eq("id", row["quest_id"]).eq("user_id", user_id)
                       .limit(1).execute().data or [])
    if not quest:
        raise QuestError(404, "not_found", "That milestone was not found.")
    tz = resolve_timezone(user_id, tz_hint)
    ctx = Ctx(user_id=user_id, tz=tz, today=S.local_today(tz, _now()))
    _attach(ctx, quest, with_view=False)        # the wrap-up needs the rows, not the map
    milestone = next((m for m in ctx.milestones if str(m["id"]) == str(row["id"])), None)
    if milestone is None or milestone.get("status") != "done":
        raise QuestError(404, "not_found", "That milestone was not found.")
    return ctx, milestone


def _wrapup_payload(ctx: Ctx, milestone: dict, wrapup: dict) -> dict:
    """The milestone moment's content. The copy and the cleaning are the
    wrap-up nudge's (crew.wrapup_nudge); on the last milestone there is no
    "next" and "What's next?" asks what to do now the quest is finished."""
    nxt = _next_milestone(ctx, milestone)
    card = crew.wrapup_nudge(milestone=milestone, next_milestone=nxt, wrapup=wrapup)
    title = crew._text(milestone.get("title"), 120) or "this milestone"
    actions = [dict(a) for a in card["actions"]]
    if nxt is None:
        for a in actions:
            if a["label"] == "What's next?":
                a["message"] = FINAL_NEXT_MESSAGE.format(title=title)
    return {
        "milestone_id": str(milestone["id"]), "position": _int(milestone.get("position"), 0),
        "title": title, "summary": card["line"], "made": card["made"], "next": card["next"],
        "actions": actions,
    }


async def get_wrapup(user_id: str, tz_hint: Optional[str], milestone_id: str) -> dict:
    """{"wrapup": payload | None} for one of the student's own finished
    milestones, for the dialog the page opens when a check-in finishes one.

    The wrap-up is written once (_ensure_wrapup: the `wrapup` budget, the
    disclosure screen, the per-milestone lock, the fallback and the refund
    rules) and read back after that, whatever day it is. 404 not_found for a
    milestone that is not theirs or not done. Never raises for model, budget
    or database trouble: the dialog then shows what it showed before."""
    try:
        ctx, milestone = await asyncio.to_thread(_wrapup_ctx, user_id, tz_hint, milestone_id)
        wrapup = await _ensure_wrapup(ctx, milestone)
        return {"wrapup": _wrapup_payload(ctx, milestone, wrapup)}
    except QuestError:
        raise
    except Exception as exc:
        logger.warning(f"[quest] wrap-up unavailable for {user_id}: {type(exc).__name__}")
        return {"wrapup": None}


def _last_wrapup(ctx: Ctx) -> Optional[dict]:
    """The most recent stored wrap-up, for the panel's prompt."""
    done = [m for m in ctx.milestones if m.get("status") == "done" and isinstance(m.get("wrapup"), dict)
            and isinstance(m["wrapup"].get("summary"), str) and m["wrapup"]["summary"].strip()]
    if not done:
        return None
    m = max(done, key=lambda m: (_when(m.get("completed_at")) or datetime.min.replace(tzinfo=timezone.utc),
                                 _int(m.get("position"), 0)))
    return {"milestone": m.get("title") or "", "summary": m["wrapup"]["summary"]}


# ── For the advisor chat ──────────────────────────────────────────────────────

def brief_for_chat(user_id: str, tz_name: Optional[str]) -> Optional[dict]:
    """The quest as the advisor sees it. None when there is nothing to say."""
    try:
        ctx = load(user_id, tz=tz_name)
    except Exception as exc:
        logger.warning(f"[quest] brief failed for {user_id}: {exc}")
        return None
    q = ctx.quest
    if not q or q["status"] == "draft":
        return None
    v = ctx.view
    streak, _ = _streak(ctx)
    current = v["current_milestone"]
    today_task = next((t for t in ctx.tasks if t["slot"] == v["today_slot"]), None) if v["today_slot"] else None
    deadline = _date(q.get("hard_deadline"))
    return {
        "title": q["title"], "summary": q.get("summary") or "", "status": q["status"],
        "direction": q.get("direction") or "",
        "daily_minutes": _int(q.get("daily_minutes"), 30),
        "rest_days": [DAY_NAMES[d] for d in S.clean_rest_days(q.get("rest_days"))],
        "hard_deadline": q.get("hard_deadline"),
        "deadline_risk": bool(deadline and v["projected_finish"] and v["projected_finish"] > deadline),
        "milestones": [
            {"position": m["position"], "title": m["title"], "description": m.get("description") or "",
             "days": m["expected_days"], "state": v["milestone_states"][i]}
            for i, m in enumerate(ctx.milestones)
        ],
        "current_milestone": ctx.milestones[current]["title"] if current is not None else None,
        "today_state": v["today_state"],
        "today_task": today_task["title"] if today_task else None,
        "today_task_detail": (today_task.get("detail") or "") if today_task else None,
        "today_task_agent": (today_task.get("agent") if today_task and today_task.get("agent") in crew.CREW_AGENTS
                             else None),
        "today_task_done": bool(today_task and today_task.get("status") == "done"),
        "backlog": len(v["owed"]),
        "streak": streak,
        "projected_finish": _iso(v["projected_finish"]),
        "nominal_finish": _iso(v["nominal_finish"]),
        "done": v["n"] - v["remaining"], "total": v["n"],
        "recent": [
            {"task": r["task_title"], "said": _clip(r["body"], 240)}
            for r in _recent_checkins(ctx, 5)
        ],
        "last_wrapup": _last_wrapup(ctx),
    }


NO_OPEN_TASK = "There is no open task to change right now."
TASK_ALREADY_DONE = "Today's task is already checked in, so it stays as it is."
SWAPS_SPENT = "Today's task has been changed as many times as a day allows."
SWAP_FAILED = "Could not come up with a different task right now. Try again in a moment."
RESOURCES_BUSY = "Still looking up resources for this task. Try again in a moment."


def _task_to_swap(ctx: Ctx) -> tuple[Optional[dict], Optional[str]]:
    """(the task the panel may change, or the refusal). Today's task while it
    is open. Today's task checked in is refused outright: "make that shorter"
    after a check-in is about today, never a licence to rewrite another day.
    Only when today has no task open for another reason (not opened yet, a
    rest day) is the earliest missed day's open task changed instead, and the
    caller says it was an earlier day."""
    q, v = ctx.quest, ctx.view
    if not q or q["status"] != "active" or not v:
        return None, NO_OPEN_TASK
    by_slot = {t["slot"]: t for t in ctx.tasks}

    def open_and_doable(slot) -> Optional[dict]:
        t = by_slot.get(slot)
        if t and t.get("status") == "open" and 1 <= slot <= v["n"] and v["stones"][slot - 1]["doable"]:
            return t
        return None

    today = by_slot.get(v["today_slot"]) if v["today_slot"] else None
    if today and today.get("status") == "done":
        return None, TASK_ALREADY_DONE
    found = open_and_doable(v["today_slot"]) if today else None
    if found is None:
        found = next((t for t in (open_and_doable(s) for s in v["owed"]) if t), None)
    if found is not None:
        return found, None
    return None, NO_OPEN_TASK


async def swap_task_from_chat(user_id: str, tz_name: Optional[str], request: str) -> dict:
    """The panel's change_today_task: replace an open task with one that fits
    what the student asked for. Never raises; a refusal is
    {"success": False, "error": ...}.

    Everything that can refuse does so before the task budget is spent. After
    that the unit is given back, once, unless a new task was written. The write
    lands only on a task that is still open, so one checked in meanwhile is
    never overwritten. Nothing here completes a task or touches XP or the streak.
    """
    hint = " ".join(str(request or "").split())[:SWAP_REQUEST_MAX] or "Something different."
    try:
        ctx = await asyncio.to_thread(load, user_id, None, tz=tz_name)
    except Exception as exc:
        logger.warning(f"[quest] swap could not load the quest for {user_id}: {exc}")
        return {"success": False, "error": SWAP_FAILED}
    task, refusal = _task_to_swap(ctx)
    if refusal:
        return {"success": False, "error": refusal}
    if (user_id, task["id"]) in _RESOURCE_SEARCHES:
        # A search in flight would save the old task's links onto the new one.
        return {"success": False, "error": RESOURCES_BUSY}
    if not await asyncio.to_thread(_spend, ctx, "task"):
        return {"success": False, "error": SWAPS_SPENT}

    written = False
    slot = task["slot"]
    try:
        v = ctx.view
        stone = v["stones"][slot - 1]
        index = stone["milestone"]
        milestone = ctx.milestones[index]
        first, _ = v["bounds"][index]
        q = ctx.quest
        earlier = await recall(
            user_id, f"{q.get('title') or ''}. {milestone.get('title') or ''}: {hint}",
            limit=MEMORY_RECALL_LIMIT, timeout=MEMORY_RECALL_TIMEOUT)
        agents = _crew_agents(ctx, slot, milestone, await _units_or_none(user_id))
        new = await generate_task(
            quest=q, milestone=milestone, milestone_count=len(ctx.milestones),
            day_in_ms=slot - first + 1,
            prior_titles=[t["title"] for t in ctx.tasks if t.get("milestone_id") == milestone["id"]],
            recent=_recent_checkins(ctx), grade=await asyncio.to_thread(_grade, user_id),
            catch_up=stone["state"] == "missed", earlier=prompt_lines(earlier),
            agents=agents, swap_hint=hint, replacing=task["title"],
        )
        # The fallback means the model gave nothing usable, and the same title
        # back is not a change: either way the student keeps what they had.
        if new.get("fallback") or new["title"].strip().lower() == str(task["title"]).strip().lower():
            return {"success": False, "error": SWAP_FAILED}
        agent, brief = _kept_agent(new, agents)
        values = {
            "title": new["title"], "detail": new["detail"], "est_minutes": new["est_minutes"],
            "fallback": False, "agent": agent, "agent_brief": brief,
            "resources": None, "resources_at": None,
            "swapped_at": _iso_now(), "updated_at": _iso_now(),
        }

        # Checked again at write time: a search the student started while the
        # model was writing would otherwise run on for the old task. (Its own
        # save also matches on the old title, so links can never land here.)
        if (user_id, task["id"]) in _RESOURCE_SEARCHES:
            return {"success": False, "error": RESOURCES_BUSY}

        def save():
            return _sb().from_("quest_tasks").update(values).eq("id", task["id"]).eq("user_id", user_id) \
                .eq("status", "open").execute().data

        written = bool(await asyncio.to_thread(save))
        if not written:
            return {"success": False, "error": TASK_ALREADY_DONE}
    except Exception as exc:
        logger.warning(f"[quest] swap failed for {user_id}: {exc}")
        return {"success": False, "error": SWAP_FAILED}
    finally:
        if not written:
            # Off the event loop, like every other read and write here.
            await asyncio.to_thread(_refund, ctx, "task")
    if slot == ctx.view["today_slot"]:
        return {"success": True, "kind": "quest", "title": new["title"], "changed": ["today's task"], "slot": slot}
    # Today had no open task (not opened yet, or a rest day), so the earliest
    # missed day's changed. Say so: never call it today's task.
    day = stone.get("date")
    return {"success": True, "kind": "quest", "title": new["title"], "changed": ["an earlier day's task"],
            "slot": slot, "date": day,
            "note": f"Today had no open task, so this changed the task for a missed day ({day}), not today's. "
                    "Tell them which day changed."}


def update_from_chat(user_id: str, tz_name: Optional[str], changes: dict) -> dict:
    ctx = load(user_id, tz=tz_name, with_checkins=False)
    if not ctx.quest or ctx.quest["status"] not in ("active", "paused"):
        return {"success": False, "error": "The student has no active or paused quest."}
    try:
        changed = apply_changes(ctx, changes, allow_structure=True)
    except QuestError as exc:
        return {"success": False, "error": exc.message}
    if not changed:
        return {"success": False, "error": "Nothing changed. Milestones that are done cannot be edited, "
                                           "and only milestones after the current one can change length."}
    return {"success": True, "kind": "quest", "title": ctx.quest["title"], "changed": changed}


def retire_from_chat(user_id: str, tz_name: Optional[str]) -> dict:
    try:
        q = _retire(load(user_id, tz=tz_name, with_checkins=False), None)
    except QuestError as exc:
        return {"success": False, "error": exc.message}
    return {"success": True, "kind": "quest", "title": q["title"], "changed": ["retired"]}
