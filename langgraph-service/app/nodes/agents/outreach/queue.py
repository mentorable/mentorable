"""
Beaker's send queue: the emails a student approved with one "Send all", and
the loop that sends them about a minute apart from their own Gmail.

Send all (send_all) runs every check a single Send makes, on every card,
before it writes anything. The cards that pass become rows of outreach_queue,
each with the exact words and addresses the student approved; the ones that
do not come back with the reason. Nothing is spent here: a row spends its send
units when it leaves, through service.send, so cancelling gives nothing back.

The sender (run_sender) is a loop inside the backend, started by main.py on
Render only, or where OUTREACH_SENDER is "on" (enabled). Each
turn it settles rows a stopped process left behind, claims the due ones (the
SQL function outreach_claim_sends: at most one per student, never two on their
way at once, never sooner than MIN_GAP after the last) and sends them. The
queue is in the database, so a restart picks it up where it was, and two
backends (a deploy) share it without sharing a row.

An email is never sent twice. A row is claimed once; service.send writes its
own reservation in outreach_sends before it calls Gmail, and keeps it when the
answer is lost. So a row found on its way with nobody sending it is settled by
that ledger: sent, or unconfirmed (never tried again), or never started (tried
again). When in doubt it is not sent.

A row's status:
  queued     waiting for send_after
  sending    claimed; only the call that claimed it settles it
  sent, failed, cancelled    over
  paused     Gmail must be reconnected, or is another address than the one
             the student confirmed; resume() puts these back
Every change names the status it expects, so a cancel and the sender never
overwrite each other. A cancel also marks the row that is on its way (code
"cancel"): that one cannot be called back, but if this try does not go through
it is not tried again.

Every query about one student filters on their user_id as well as the row id
(the backend bypasses RLS). Only the loop looks across students, for whether
there is anything to do and for rows left behind. Logs hold ids, counts and
codes: never an address, a name, a subject or a body.
"""
from __future__ import annotations

import asyncio
import logging
import os
import random
import uuid
from datetime import datetime, timedelta
from typing import Optional

from app.nodes.agents import google, usage
from app.nodes.agents.outreach import match, pages
# service.py imports this module too, so neither uses the other while importing.
from app.nodes.agents.outreach import service as svc

logger = logging.getLogger(__name__)

SEND_GAP = 60                  # seconds between two of a student's emails, plus or minus JITTER
JITTER = 15
MIN_GAP = 40                   # never closer than this, however late the queue is running
POLL_BUSY = 10                 # seconds between looks while anything is waiting
POLL_IDLE = 60                 # and while nothing is
ATTEMPTS_MAX = 3
RETRY_AFTER = 120              # seconds before a row that did not go is tried again
STUCK_AFTER = 600              # seconds on its way before a row counts as left behind
QUEUE_EXPIRES_HOURS = 48
CLAIM_MAX = 20                 # students served in one turn
STOP_GRACE = 20.0              # how long a shutdown waits for sends on their way
PAYLOAD_HOURS = 24             # how long a finished batch still shows on the board

LIVE = ("queued", "sending", "paused")
CANCEL_MARK = "cancel"

# How service.send's refusals end a row; any code not here is "failed", in its own words.
PAUSES = frozenset({"gmail_not_connected", "gmail_reconnect", "not_configured", "from_changed"})
RETRIES = frozenset({"send_failed", "budget_unavailable", "busy"})

# The columns the board needs. Never the body.
_COLUMNS = "id, batch_id, contact_id, kind, to_email, status, send_after, code, message, created_at, settled_at"

# ── Copy (plain, no em dashes: the student reads every one) ───────────────────

BAD_LIST = "Pick 1 to {limit} emails to send."
NOTHING_TO_SEND = "None of these can be sent right now."
ALREADY_WAITING = "This email is already waiting to be sent."
SAME_MAILBOX = "Another email going out has this address, so Beaker sends only one."
BATCH_TAKEN = "Some of these are already waiting to be sent. Look at your board, then try again."
REPLIED = "They replied, so Beaker did not send this one."
MOVED = "You moved this one out of Sent, so Beaker did not send it."
TOO_OLD = "This waited too long, so Beaker did not send it."
CANCELLED = "You cancelled this one."
RECONNECT = "Reconnect Gmail and Beaker will send the rest."
OTHER_GMAIL = ("You approved these to go from a different Gmail address than the one connected now. Connect that one "
               "again, or cancel these and press Send all again.")
UNCONFIRMED = "This one may have gone out. Check your Sent folder."


# ── The table ─────────────────────────────────────────────────────────────────

def _sb():
    return svc._sb()


def _iso(moment: datetime) -> str:
    return moment.isoformat()


def _rows(user_id: str) -> list[dict]:
    """The student's rows, newest first, without the words."""
    return (_sb().from_("outreach_queue").select(_COLUMNS).eq("user_id", user_id)
            .order("created_at", desc=True).limit(1000).execute().data or [])


def rows_of(user_id: str) -> list[dict]:
    """_rows for what the board shows: [] when they cannot be read, since the
    board must still open."""
    try:
        return _rows(user_id)
    except Exception as exc:
        logger.warning(f"[outreach] could not read the send queue of {user_id}: {type(exc).__name__}")
        return []


def newest_by_card(rows: list[dict]) -> dict[str, dict]:
    """contact id -> its newest row, a live one before any other."""
    out: dict[str, dict] = {}
    for row in sorted(rows, key=lambda r: (r.get("status") in LIVE, str(r.get("created_at") or "")), reverse=True):
        out.setdefault(row.get("contact_id"), row)
    return out


def waiting_row(user_id: str, contact_id: str) -> Optional[dict]:
    """The card's live row, if it has one. Raises when it cannot be read: a
    send that could not ask is refused, not risked."""
    return svc._first(
        _sb().from_("outreach_queue").select("id, status").eq("user_id", user_id).eq("contact_id", contact_id)
        .in_("status", list(LIVE)).limit(1).execute().data or []
    )


def _names(user_id: str, contact_ids: list[str]) -> dict[str, str]:
    if not contact_ids:
        return {}
    rows = (_sb().from_("outreach_contacts").select("id, name").eq("user_id", user_id).in_("id", contact_ids)
            .execute().data or [])
    return {r["id"]: r.get("name") or "" for r in rows}


def _shown_batch(rows: list[dict]) -> list[dict]:
    """The batch the board shows: the newest with a row still waiting, else the
    newest of the last PAYLOAD_HOURS. Its rows in sending order."""
    newest = sorted(rows, key=lambda r: str(r.get("created_at") or ""), reverse=True)
    pick = next((r for r in newest if r.get("status") in LIVE), None)
    if pick is None and newest:
        made = svc._instant(newest[0].get("created_at"))
        if made and svc._now() - made <= timedelta(hours=PAYLOAD_HOURS):
            pick = newest[0]
    if pick is None:
        return []
    return sorted((r for r in rows if r.get("batch_id") == pick.get("batch_id")),
                  key=lambda r: (str(r.get("send_after") or ""), str(r.get("id"))))


def _finishes_at(batch: list[dict]) -> Optional[str]:
    """About when the last waiting email leaves: its own time, or later when
    the queue is running behind. None while paused, and when nothing waits."""
    waiting = [r for r in batch if r.get("status") == "queued"]
    if not waiting:
        return None
    last = max(svc._instant(r.get("send_after")) or svc._now() for r in waiting)
    return _iso(max(last, svc._now() + timedelta(seconds=MIN_GAP * (len(waiting) - 1))))


def payload(rows: list[dict], names: dict) -> Optional[dict]:
    """The queue as the page sees it, or None. Never a body or an address.
    The counts are the shown batch's; waiting_all is every live row the student
    has, from any Send all, which is what a cancel stops and a new one queues
    behind."""
    batch = _shown_batch(rows)
    if not batch:
        return None
    count = {status: sum(r.get("status") == status for r in batch) for status in (*LIVE, "sent", "failed", "cancelled")}
    paused = [r for r in batch if r.get("status") == "paused"]
    return {
        "batch_id": batch[0].get("batch_id"), "kind": batch[0].get("kind"), "total": len(batch),
        "sent": count["sent"], "waiting": sum(count[s] for s in LIVE),
        "waiting_all": sum(r.get("status") in LIVE for r in rows), "failed": count["failed"],
        "cancelled": count["cancelled"], "paused": bool(paused),
        "reason": paused[0].get("message") if paused else None, "finishes_at": _finishes_at(batch),
        "rows": [{"id": r.get("id"), "contact_id": r.get("contact_id"), "name": names.get(r.get("contact_id")) or "",
                  "status": r.get("status"), "send_after": r.get("send_after"), "message": r.get("message")}
                 for r in batch],
    }


async def _payload_of(user_id: str) -> Optional[dict]:
    def read():
        rows = _rows(user_id)
        return payload(rows, _names(user_id, [r["contact_id"] for r in _shown_batch(rows)]))
    return await asyncio.to_thread(read)


async def queue_status(user_id: str) -> dict:
    return {"queue": await _payload_of(user_id)}


# ── Send all ──────────────────────────────────────────────────────────────────

def _list_of(body: dict) -> tuple[str, list[str]]:
    kind, raw = body.get("kind"), body.get("contact_ids")
    try:
        ids = [str(uuid.UUID(i)) for i in raw] if isinstance(raw, list) else []
    except (ValueError, TypeError, AttributeError):
        ids = []
    if kind not in ("first", "followup") or not 1 <= len(ids) <= svc.PICK_MAX or len(set(ids)) != len(ids):
        raise svc.AgentError(400, "bad_list", BAD_LIST.format(limit=svc.PICK_MAX))
    return kind, ids


def _times(n: int, after: Optional[datetime]) -> list[datetime]:
    """When n emails go: from now, or a gap after `after`, about SEND_GAP apart."""
    def gap() -> timedelta:
        return timedelta(seconds=SEND_GAP + random.uniform(-JITTER, JITTER))
    now = svc._now()
    moment = max(now, after + gap()) if after else now
    out = []
    for _ in range(n):
        out.append(moment)
        moment += gap()
    return out


def _last_waiting(rows: list[dict]) -> Optional[datetime]:
    times = [svc._instant(r.get("send_after")) for r in rows if r.get("status") in ("queued", "sending")]
    return max((t for t in times if t), default=None)


def _department(card: dict) -> str:
    """The department an email goes to, to keep two to one apart."""
    key = svc._research_of(card).get("unit_key")
    if isinstance(key, str) and key:
        return key
    return match.unit_key(pages.site_of(str(card.get("email") or "")), card.get("unit") or "")


async def _room(user_id: str, kind: str, n: int, waiting: list[dict]) -> None:
    """Refuse a list that does not fit what is left today (and, for first
    emails, in all) beside the rows already waiting. A cap that cannot be read
    is a 503, never "you are out"."""
    def left() -> tuple[int, Optional[int]]:
        today = usage.left(user_id, svc.AGENT, "send")
        return today, usage.left(user_id, svc.AGENT, "send_total") if kind == "first" else None
    try:
        today, total = await asyncio.to_thread(left)
    except Exception as exc:
        logger.warning(f"[outreach] could not read the sends left for {user_id}: {type(exc).__name__}")
        raise svc.AgentError(503, "budget_unavailable", svc.BUDGET_UNAVAILABLE)
    if total is not None:
        fits = max(0, total - sum(r.get("kind") == "first" for r in waiting))
        if n > fits:
            raise svc.AgentError(429, "SEND_LIMIT", f"Only {fits} more first emails fit in this demo. "
                                                    "Take some off the list and try again." if fits
                                 else svc.SEND_TOTAL_SPENT.format(limit=svc._limit("send_total")))
    fits = max(0, today - len(waiting))
    if n > fits:
        raise svc.AgentError(429, "SEND_LIMIT", f"Only {fits} more can go today. Send {fits} now and the rest tomorrow."
                             if fits else svc.SEND_DAY_SPENT.format(limit=svc._limit("send")))


async def send_all(user_id: str, body: dict, tz_hint: Optional[str]) -> dict:
    """Queue the emails the student just approved. Everything is checked
    before anything is written, a card that fails a check is left out with its
    reason, and the rest go in with one INSERT or not at all. Returns
    {"queued", "skipped": [{"contact_id", "name", "message"}], "queue"}."""
    svc._require_enabled()
    body = body if isinstance(body, dict) else {}
    kind, ids = _list_of(body)
    with svc._busy(f"queue:{user_id}", "Beaker is already lining these up. Give it a moment."):
        from_email = await svc._gmail_ready(user_id)
        named = body.get("from_email")
        if not isinstance(named, str) or named.strip().lower() != from_email:
            raise svc.AgentError(409, "from_changed", svc.FROM_CHANGED)
        good, skipped, waiting = await _checked(user_id, kind, ids, from_email, tz_hint)
        if not good:
            raise svc.AgentError(422, "nothing_to_send", _why_nothing(skipped))
        await _room(user_id, kind, len(good), waiting)

        good = match.spread(good, lambda item: _department(item[0]))
        batch_id = str(uuid.uuid4())
        rows = [{"batch_id": batch_id, "user_id": user_id, "contact_id": card["id"], "kind": kind,
                 "from_email": from_email, "to_email": email["to"], "subject": email["subject"],
                 "body": email["text"], "status": "queued", "send_after": _iso(moment)}
                for (card, email), moment in zip(good, _times(len(good), _last_waiting(waiting)))]
        try:
            await asyncio.to_thread(lambda: _sb().from_("outreach_queue").insert(rows).execute())
        except Exception as exc:
            if svc._duplicate(exc):
                raise svc.AgentError(409, "busy", BATCH_TAKEN)
            # By type only: a refused insert's message quotes the row.
            logger.error(f"[outreach] could not queue {len(rows)} emails for {user_id}: {type(exc).__name__}")
            raise svc.AgentError(500, "server_error", svc.SERVER_ERROR)
    logger.info(f"[outreach] queued {len(rows)} {kind} emails for {user_id}, left out {len(skipped)}")
    wake()
    return {"queued": len(rows), "skipped": skipped, "queue": await _payload_of(user_id)}


async def _checked(user_id: str, kind: str, ids: list[str], from_email: str,
                   tz_hint: Optional[str]) -> tuple[list[tuple[dict, dict]], list[dict], list[dict]]:
    """Every card through a single Send's own checks: ([(card, the email as it
    would go)], the ones left out with why, the rows already waiting)."""
    def read():
        found = (_sb().from_("outreach_contacts").select("*").eq("user_id", user_id).in_("id", ids)
                 .execute().data or [])
        return {c["id"]: c for c in found}, [r for r in _rows(user_id) if r.get("status") in LIVE]
    cards, waiting = await asyncio.to_thread(read)
    ledger = svc._Ledger(user_id, from_email)
    await ledger.load([svc._recipient_key(c["email"]) for c in cards.values() if c.get("email")])
    tz = await asyncio.to_thread(svc._resolve_tz, user_id, tz_hint)

    queued_cards = {r.get("contact_id") for r in waiting}
    mailboxes = {svc._recipient_key(r.get("to_email")) for r in waiting}
    good, skipped = [], []
    for contact_id in ids:
        card = cards.get(contact_id)
        try:
            if not card:
                raise svc.AgentError(404, "no_contact", "That contact was not found.")
            if contact_id in queued_cards:
                raise svc.AgentError(409, "queued", ALREADY_WAITING)
            if kind == "first":
                words = {"to": card.get("email"), "subject": card.get("subject"), "body": card.get("body")}
                if not card.get("email"):
                    raise svc.AgentError(422, "bad_address", svc.NO_ADDRESS)
            else:
                if card.get("sent_at") and card.get("stage") != "sent":
                    raise svc.AgentError(409, "replied", _not_in_sent(card))
                first = await ledger.first_of(contact_id)
                # In the first email's thread, so to the address that one went to.
                words = {"to": (first or {}).get("to_email") or card.get("email"), "body": card.get("followup_body")}
            email = svc._email_of(card, kind, words)
            await svc._allowed_to_send(card, kind, email, ledger, tz)
            if email["to_key"] in mailboxes:
                raise svc.AgentError(409, "same_address", SAME_MAILBOX)
        except svc.AgentError as exc:
            skipped.append({"contact_id": contact_id, "name": (card or {}).get("name") or "", "message": exc.message})
            continue
        mailboxes.add(email["to_key"])
        good.append((card, email))
    return good, skipped, waiting


def _not_in_sent(card: Optional[dict]) -> str:
    """Why a follow-up does not go to a card that is no longer waiting on a reply."""
    return REPLIED if (card or {}).get("stage") in ("heard_back", "meeting") else MOVED


def _why_nothing(skipped: list[dict]) -> str:
    """Why a whole list was refused: the one reason they share, or the first."""
    reasons = list(dict.fromkeys(s["message"] for s in skipped if s.get("message")))
    if len(reasons) == 1:
        return reasons[0] if len(skipped) == 1 else f"{NOTHING_TO_SEND} {reasons[0]}"
    name = skipped[0].get("name") if skipped else ""
    return f"{NOTHING_TO_SEND} {name + ': ' if name else ''}{reasons[0]}" if reasons else NOTHING_TO_SEND


# ── Cancel and resume ─────────────────────────────────────────────────────────

async def cancel(user_id: str) -> dict:
    """Stop everything that has not left. Nothing was spent on these, so
    nothing is given back. {"cancelled", "queue"}."""
    def stop_waiting() -> int:
        return len(_sb().from_("outreach_queue").update({
            "status": "cancelled", "code": "cancelled", "message": CANCELLED, "settled_at": svc._iso_now(),
        }).eq("user_id", user_id).in_("status", ["queued", "paused"]).execute().data or [])

    def run() -> int:
        n = stop_waiting()
        # One on its way cannot be called back, but must not be tried again...
        _sb().from_("outreach_queue").update({"code": CANCEL_MARK}).eq("user_id", user_id) \
            .eq("status", "sending").execute()
        # ...and one put back for another try just before that mark goes too.
        return n + stop_waiting()
    n = await asyncio.to_thread(run)
    logger.info(f"[outreach] {user_id} cancelled {n} queued emails")
    return {"cancelled": n, "queue": await _payload_of(user_id)}


def cancel_followup(user_id: str, contact_id: str) -> int:
    """They wrote back (a reply was pasted on this card): its follow-up waiting
    in the queue is not sent. One on its way cannot be called back, but is
    marked so it is not tried again, and the sender sends no follow-up to a
    card no longer in Sent anyway. Sync; how many were cancelled."""
    def stop_waiting() -> int:
        return len(_sb().from_("outreach_queue").update({
            "status": "cancelled", "code": "replied", "message": REPLIED, "settled_at": svc._iso_now(),
        }).eq("user_id", user_id).eq("contact_id", contact_id).eq("kind", "followup")
            .in_("status", ["queued", "paused"]).execute().data or [])
    n = stop_waiting()
    _sb().from_("outreach_queue").update({"code": CANCEL_MARK}).eq("user_id", user_id) \
        .eq("contact_id", contact_id).eq("kind", "followup").eq("status", "sending").execute()
    n += stop_waiting()
    if n:
        logger.info(f"[outreach] a reply on {contact_id} of {user_id} cancelled {n} waiting follow-up")
    return n


async def resume(user_id: str) -> dict:
    """Put the paused emails back in line, with fresh times, once Gmail works
    again and is the address the student confirmed. {"resumed", "queue"}."""
    svc._require_enabled()

    def read() -> tuple[list[dict], list[dict]]:
        paused = (_sb().from_("outreach_queue").select("id, from_email, send_after, created_at").eq("user_id", user_id)
                  .eq("status", "paused").order("send_after").execute().data or [])
        return paused, _rows(user_id) if paused else []

    def change(row: dict, fields: dict) -> int:
        return len(_sb().from_("outreach_queue").update(fields).eq("id", row["id"]).eq("user_id", user_id)
                   .eq("status", "paused").execute().data or [])
    paused, rows = await asyncio.to_thread(read)
    n = 0
    if paused:
        from_email = await svc._gmail_ready(user_id)
        fresh = []
        for row in paused:
            if _expired(row):
                await asyncio.to_thread(change, row, {"status": "cancelled", "code": "expired", "message": TOO_OLD,
                                                      "settled_at": svc._iso_now()})
            else:
                fresh.append(row)
        mine = [r for r in fresh if str(r.get("from_email") or "").strip().lower() == from_email]
        if fresh and not mine:
            raise svc.AgentError(409, "from_changed", OTHER_GMAIL)
        for row, moment in zip(mine, _times(len(mine), _last_waiting(rows))):
            n += await asyncio.to_thread(change, row, {"status": "queued", "send_after": _iso(moment), "attempts": 0,
                                                       "code": None, "message": None})
        logger.info(f"[outreach] resumed {n} queued emails for {user_id}")
        wake()
    return {"resumed": n, "queue": await _payload_of(user_id)}


async def resume_after_connect(user_id: str) -> None:
    """resume, in the background once Gmail is connected again. Never raises:
    the board still says why they wait."""
    try:
        await resume(user_id)
    except svc.AgentError as exc:
        logger.info(f"[outreach] the queue of {user_id} stays paused: {exc.code}")
    except Exception as exc:
        logger.warning(f"[outreach] could not resume the queue of {user_id}: {type(exc).__name__}")


# ── Settling one row ──────────────────────────────────────────────────────────
# Only the claim that moved a row to "sending" settles it: every write below
# names that status and that claim's own time, so a process that wakes up late
# cannot touch a row someone else has claimed since.

def _expired(row: dict) -> bool:
    made = svc._instant(row.get("created_at"))
    return bool(made and svc._now() - made > timedelta(hours=QUEUE_EXPIRES_HOURS))


def _change(row: dict, fields: dict, *, unless_cancelled: bool = False) -> bool:
    query = (_sb().from_("outreach_queue").update(fields).eq("id", row["id"]).eq("user_id", row["user_id"])
             .eq("status", "sending").eq("claimed_at", row["claimed_at"]))
    if unless_cancelled:
        query = query.is_("code", "null")
    return bool(query.execute().data)


def _settle(row: dict, status: str, code: Optional[str] = None, message: Optional[str] = None) -> None:
    _change(row, {"status": status, "code": code, "message": (message or None) and message[:300],
                  "settled_at": svc._iso_now()})
    logger.info(f"[outreach] queued email {row['id']} of {row['user_id']}: {status}{f' ({code})' if code else ''}")


def _try_again(row: dict, code: str, message: str) -> None:
    """Back in line for another try, unless it has had them all or the student
    cancelled while it was on its way."""
    if svc._int(row.get("attempts")) >= ATTEMPTS_MAX:
        return _settle(row, "failed", code, message)
    again = _iso(svc._now() + timedelta(seconds=RETRY_AFTER))
    if _change(row, {"status": "queued", "send_after": again, "code": code, "message": None}, unless_cancelled=True):
        logger.info(f"[outreach] queued email {row['id']} of {row['user_id']}: will try again ({code})")
    else:
        _settle(row, "cancelled", "cancelled", CANCELLED)


def _pause(row: dict, code: str) -> None:
    """Hold this row and the ones behind it until the student sorts Gmail out."""
    other = code == "from_changed"
    fields = {"status": "paused", "code": code, "message": OTHER_GMAIL if other else RECONNECT}
    if not _change(row, fields, unless_cancelled=True):
        _settle(row, "cancelled", "cancelled", CANCELLED)
    query = _sb().from_("outreach_queue").update(fields).eq("user_id", row["user_id"]).eq("status", "queued")
    if other:       # emails approved from the address connected now may still go
        query = query.eq("from_email", row["from_email"])
    held = len(query.execute().data or [])
    logger.info(f"[outreach] paused the queue of {row['user_id']} ({code}), {held} more waiting")


def _by_ledger(row: dict) -> None:
    """Settle a row whose send stopped without an answer (a crash, a restart,
    an error nobody expected) by what outreach_sends says. A first email is
    once ever per card, so any row counts. A follow-up's must be from this
    try; they are days apart, so an hour's slack (our clock against the
    database's) can only make this more careful."""
    query = (_sb().from_("outreach_sends").select("status").eq("user_id", row["user_id"])
             .eq("contact_id", row["contact_id"]).eq("kind", row["kind"]))
    if row["kind"] == "followup":
        claimed = svc._instant(row.get("claimed_at")) or svc._now()
        query = query.gte("sent_at", _iso(claimed - timedelta(hours=1)))
    found = {r.get("status") for r in query.execute().data or []}
    if "sent" in found:
        _settle(row, "sent")
    elif found:
        _settle(row, "failed", "send_unconfirmed", UNCONFIRMED)
    else:
        _try_again(row, "interrupted", svc.SERVER_ERROR)


# ── Sending one row ───────────────────────────────────────────────────────────

async def _send_one(row: dict) -> None:
    """Send one claimed row and settle it. Never raises: a row that could not
    even be settled stays on its way, and the sweep settles it later."""
    try:
        if _expired(row):
            return await asyncio.to_thread(_settle, row, "cancelled", "expired", TOO_OLD)
        if row["kind"] == "followup":
            card = await asyncio.to_thread(svc._card_row, row["user_id"], row["contact_id"])
            if not card or card.get("stage") != "sent":
                return await asyncio.to_thread(_settle, row, "cancelled", "replied", _not_in_sent(card))
        try:
            await svc.send(row["user_id"], row["contact_id"],
                           {"kind": row["kind"], "to": row["to_email"], "subject": row["subject"],
                            "body": row["body"], "from_email": row["from_email"]}, None, queued=True)
        except svc.AgentError as exc:
            return await asyncio.to_thread(_refused, row, exc)
        except Exception as exc:
            logger.error(f"[outreach] queued email {row['id']} of {row['user_id']} stopped: {type(exc).__name__}")
            return await asyncio.to_thread(_by_ledger, row)
        await asyncio.to_thread(_settle, row, "sent")
    except Exception as exc:
        logger.error(f"[outreach] could not settle queued email {row.get('id')}: {type(exc).__name__}")


def _refused(row: dict, exc) -> None:
    if exc.code in PAUSES:
        _pause(row, exc.code)
    elif exc.code in RETRIES:
        _try_again(row, exc.code, exc.message)
    elif exc.code == "send_unconfirmed":
        _settle(row, "failed", exc.code, UNCONFIRMED)
    else:
        # The board shows this message, and never an address.
        message = svc.ALREADY_EMAILED_PICK if "@" in exc.message else exc.message
        _settle(row, "failed", exc.code, message)


# ── The sender ────────────────────────────────────────────────────────────────

# The rows this process is sending now. Kept referenced: a bare create_task can
# be garbage collected mid-flight.
_INFLIGHT: dict[str, asyncio.Task] = {}
_bell: Optional[asyncio.Event] = None       # rung by wake(); set while the loop runs


def enabled() -> bool:
    """Whether this process should send. The queue is the real one wherever
    the backend runs, so a developer's laptop must not send it by default:
    with Gmail set up, only a service on Render does (Render sets RENDER=true
    on every one), or a process told to with OUTREACH_SENDER=on. "off" always
    wins, and so does any other word."""
    if not google.is_configured():
        return False
    switch = os.environ.get("OUTREACH_SENDER", "").strip().lower()
    return switch == "on" or (not switch and os.environ.get("RENDER", "").strip().lower() == "true")


def wake() -> None:
    """Look at the queue now instead of at the next poll. Nothing happens when
    the sender is not running in this process."""
    if _bell is not None:
        _bell.set()


def _anything() -> bool:
    return bool(_sb().from_("outreach_queue").select("id").in_("status", ["queued", "sending"]).limit(1)
                .execute().data)


def _settle_stuck() -> None:
    """Settle rows left on their way by a process that stopped (never the ones
    this process is still sending)."""
    before = _iso(svc._now() - timedelta(seconds=STUCK_AFTER))
    rows = (_sb().from_("outreach_queue").select("*").eq("status", "sending").lt("claimed_at", before)
            .limit(100).execute().data or [])
    for row in rows:
        if row["id"] in _INFLIGHT:
            continue
        try:
            logger.info(f"[outreach] queued email {row['id']} of {row['user_id']} was left on its way; settling it")
            _by_ledger(row)
        except Exception as exc:
            logger.warning(f"[outreach] could not settle queued email {row['id']}: {type(exc).__name__}")


def _claim() -> list[dict]:
    rows = _sb().rpc("outreach_claim_sends", {"p_min_gap": MIN_GAP, "p_limit": CLAIM_MAX}).execute().data
    return rows if isinstance(rows, list) else []


async def _turn() -> bool:
    """One look at the queue: settle what was left behind, start what is due.
    True while anything is waiting. One small query when nothing is."""
    if not await asyncio.to_thread(_anything):
        return False
    await asyncio.to_thread(_settle_stuck)
    for row in await asyncio.to_thread(_claim):
        task = asyncio.get_running_loop().create_task(_send_one(row))
        _INFLIGHT[row["id"]] = task
        task.add_done_callback(lambda _, row_id=row["id"]: _INFLIGHT.pop(row_id, None))
    return True


async def _rest(stop: asyncio.Event, seconds: float) -> None:
    """Wait for the next poll, a wake, or the stop."""
    waits = [asyncio.ensure_future(stop.wait()), asyncio.ensure_future(_bell.wait())]
    try:
        await asyncio.wait(waits, timeout=seconds, return_when=asyncio.FIRST_COMPLETED)
    finally:
        for wait in waits:
            wait.cancel()


async def run_sender(stop: asyncio.Event) -> None:
    """Send the queue until `stop` is set, then wait up to STOP_GRACE for the
    emails on their way. One turn going wrong never ends the loop."""
    global _bell
    _bell = asyncio.Event()
    logger.info("[outreach] the sender is running")
    try:
        while not stop.is_set():
            _bell.clear()
            try:
                busy = await _turn()
            except Exception as exc:
                logger.error(f"[outreach] a turn of the sender failed: {type(exc).__name__}")
                busy = False
            await _rest(stop, POLL_BUSY if busy else POLL_IDLE)
    finally:
        _bell = None
        sending = list(_INFLIGHT.values())
        if sending:
            await asyncio.wait(sending, timeout=STOP_GRACE)
        logger.info("[outreach] the sender stopped")
