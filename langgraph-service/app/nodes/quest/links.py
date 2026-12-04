"""
Linking an agent's rows back to the Quest task they were started from.

A day's task can be "done with" an agent (Beaker, Talon, Quill, Poise): its
button opens the agent's page with ?quest_task=<id>, and the page sends that id
back on its create call. The agent's service asks valid_quest_task whether the
id may be stored on the rows it inserts (quest_task_id on outreach_contacts,
finder_searches, essays and interview_mocks), so the Quest page can later read
what happened and pre-fill the check-in.

The id comes from the browser, so it is checked here: it must name an open
task of this student whose agent is the one asking. Anything else (a bad uuid,
another student's task, a task already checked in, a read that failed) is None,
and the agent's flow runs exactly as it would without one. Nothing here
completes a task: storing the link only lets the page prepare the check-in.

Every query is scoped by user_id as well as id: the backend is the service
role, which bypasses RLS.
"""
import logging
import uuid
from typing import Optional

from app.db.supabase import get_supabase

logger = logging.getLogger(__name__)


def _uuid(value) -> Optional[str]:
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        return str(uuid.UUID(value.strip()))
    except (ValueError, TypeError, AttributeError):
        return None


def valid_quest_task(user_id: str, task_id, agent: str) -> Optional[str]:
    """task_id if it names an open quest_tasks row of this student whose agent
    equals `agent`, else None. Never raises. Sync: callers run it in a thread."""
    try:
        tid = _uuid(task_id)
        if not tid or not user_id or not isinstance(agent, str) or not agent:
            return None
        rows = (get_supabase().from_("quest_tasks").select("id, status, agent")
                .eq("id", tid).eq("user_id", user_id).limit(1).execute().data or [])
        row = rows[0] if rows else None
        if not row or row.get("status") != "open" or row.get("agent") != agent:
            return None
        return tid
    except Exception as exc:
        # By type only: the id came from the browser and is not worth logging.
        logger.warning(f"[quest] could not check a quest task link for {user_id}: {type(exc).__name__}")
        return None
