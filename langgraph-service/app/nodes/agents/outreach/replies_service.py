"""
Beaker's replies: what happens after someone writes back. The student pastes
the reply on its card; Beaker screens it, reads it, drafts what the student now
owes (a thank-you, the CV, times for a call, a note to the person they were
pointed to) and keeps each thing owed as a task in the board's "To do" zone,
until it is sent from their own Gmail, done or dismissed. A finished card
records how it ended.

This module owns outreach_replies and outreach_tasks. The pure rules (the
red-flag screen, the tasks each kind of reply creates, the clean-up of the
model's read) are replies/rules.py; the one model call that reads a reply is
replies/read.py and the drafts of owed messages are replies/write.py, neither
of which touches the database. Sending goes through service.send_owed, so an
owed message passes the very checks, caps and ledger of every other send.

A pasted reply is another adult's words, and may carry their address. It is
kept on the student's own board and nowhere else: never logged (ids, counts,
kinds and flag kinds only), never sent to long-term memory or to chat (which
sees stages, task kinds and due dates), and the only analytics event,
outreach_reply_read, says its kind and how many flags, nothing more. It goes
with its card, and the student can delete it.

The red flags (secrecy, a private app or texting, money, a ride, meeting
alone, personal details) are found by code before any model sees the text,
and the model's own safety answer counts too, a missing one as raised. A
flagged reply is drafted only after the student says so ("Draft anyway"), and
Beaker's own drafts never agree to the risky part (write.py checks them). The
warning says why such a request is unusual from a professional and leaves the
choice to the student. Nothing here is sent except by the student's own tap on
Send, one email at a time, never queued.

The units (registry.py): a read is one reply read by the model, a reply is one
owed message drafted or redrafted. Each is taken before the call; one whose
model answer does not come back goes back through read_back or reply_back
(themselves never given back), so a reply that always fails is not free for
ever. resume is one preview of the Portfolio's résumé, per UTC day, given back
when the build fails; building it to attach at send time costs nothing (the
sends are capped already).

Every query filters on user_id as well as the row id: the backend runs as the
service role, which bypasses RLS. The Supabase client is blocking, so every
call from async code goes through asyncio.to_thread.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
from datetime import date, datetime, timedelta
from typing import Optional

from app.nodes.agents import google, usage
from app.nodes.agents.outreach import queue as outbox
# service.py imports this module too, so neither uses the other while importing.
from app.nodes.agents.outreach import service as svc
from app.nodes.agents.outreach import draft as drafting
from app.nodes.agents.outreach.draft import DraftFailed
from app.nodes.agents.outreach.replies import read as reader
from app.nodes.agents.outreach.replies import rules
from app.nodes.agents.outreach.replies import write as writer
from app.nodes.common import student_context
from app.nodes.onboarding.intake import load_student_record
from app.nodes.portfolio.resume import PdfEngineUnavailable, build_resume_tex, compile_tex_to_pdf

logger = logging.getLogger(__name__)

AGENT = "outreach"

# The contract's numbers and names are rules.py's (one copy).
REPLY_MAX = rules.REPLY_MAX                     # characters of a pasted reply (outreach_replies.body)
REDRAFTS_PER_TASK = rules.REDRAFTS_PER_TASK
THANK_YOU_DAYS = rules.THANK_YOU_DAYS
CHECK_IN_DAYS = rules.CHECK_IN_DAYS             # quiet days after an owed message before a check-in
REPLY_WORDS_MAX = rules.REPLY_WORDS_MAX         # an owed message's body
REPLIES_PER_CARD = rules.REPLIES_PER_CARD       # replies kept on one card; the oldest go
ATTACH_MAX = google.ATTACH_MAX                  # what Gmail sending itself refuses past (rules.ATTACH_MAX too)
TIMES_MAX = 300                # the student's typed windows for a call or visit
DATE_AHEAD_DAYS = 730          # a task's date may be set up to two years ahead
READ_BYTES = 3900              # under outreach_replies.read's 4000
MAX_SUBJECT_CHARS = 200        # outreach_tasks.subject
MAX_BODY_CHARS = 4000          # outreach_tasks.body
FILENAME_MAX = 80

REPLY_KINDS = rules.REPLY_KINDS
FLAG_KINDS = rules.FLAG_KINDS
TASK_KINDS = rules.TASK_KINDS
TASK_STATUSES = rules.TASK_STATUSES
OUTCOMES = rules.OUTCOMES
ATTACHMENTS = rules.ATTACHMENTS
# The tasks that are an email in the thread (or, for a referral, a first
# email to the person they were pointed to). "apply" is a reminder only.
MESSAGE_KINDS = tuple(k for k in TASK_KINDS if k in rules.WRITTEN_TASKS)
# The ones Beaker drafts as soon as the reply is read, when rules.kind_tasks
# does not say (its "draft"). The others are owed on a later day (write again
# in May, a check-in after a quiet spell): the student drafts them then, with
# Redraft, or writes them.
DRAFT_NOW = ("thank_you", "send_cv", "schedule", "referral", "answer")

# ── Copy (plain, no em dashes: the student reads every one) ───────────────────

NO_CONTACT = "That contact was not found."
NO_REPLY = "That reply was not found."
NO_TASK = "That task was not found."
BAD_REPLY = f"Paste their reply here, up to {REPLY_MAX:,} characters."
NO_READS = ("You have used all the reply reads this demo allows. You can still answer them from your own email and "
            "move this card along your board.")
NO_REPLIES = ("You have used all the reply drafts this demo allows. You can still write your answer yourself and "
              "send it from Gmail.")
NO_RESUMES = "You have previewed your résumé 10 times today. Try again tomorrow."
READ_BUSY = "Beaker is already reading a reply for you. Give it a moment."
DRAFT_BUSY = "Beaker is already drafting your answer. Give it a moment."
TASK_BUSY = "Beaker is already working on this one. Give it a moment."
NEEDS_KIND = "Pick what kind of reply this is, so Beaker knows what to draft."
BAD_KIND = "Pick one of the kinds of reply on the list."
NEEDS_GO_AHEAD = "Something in this reply is unusual. Read why, then decide whether Beaker should draft an answer."
NEEDS_TIMES = "Type two or three times that work for you, so Beaker can offer them."
NO_ADDRESS = ("Their reply does not give an email address for the person they suggested, and Beaker never guesses "
              "one. When you have their address, add them to your board yourself.")
NO_ADDRESS_UNSURE = ("Beaker could not tell which address in their reply belongs to the person they suggested, and it "
                     "never guesses. Add them to your board yourself.")
ALREADY_WROTE = ("You have already emailed the person they suggested, so Beaker will not start a new email to them. "
                 "To thank the person who replied, pick another kind of reply, such as Other.")
ON_BOARD = ("The person they suggested is already on your board{as_name}. Write to them from that card. To thank the "
            "person who replied, pick another kind of reply, such as Other.")
REFERRER_GONE = ("The card that pointed you to this person was deleted, so Beaker cannot say who suggested writing. "
                 "Edit this one yourself.")
# The name of a referral's card when the reply gives none. Never their address:
# a card's name reaches chat and the drafts.
REFERRAL_NAME = "Suggested contact"
SAME_PERSON = "The address in their reply is the one you already wrote to, so there is nobody new to write to."
ALREADY_DRAFTED = "Beaker already drafted what you owe for this reply. It is in your To do list."
NOTHING_OWED = "Beaker found nothing you owe for this reply. You can still answer it yourself."
DRAFT_FAILED = "Beaker could not write this one just now. Write it yourself, or ask for a new draft."
SOME_FAILED = " Beaker could not write one of them, so that one is empty for you to write or redraft."
GAVE_BACK = " The draft was given back."
TASK_CLOSED = "This one is already done or dismissed."
ALREADY_SENT = "This one was already sent."
NOT_AN_EMAIL = "This is a reminder, not an email. Mark it done when you have applied."
REDRAFTS_SPENT = f"You have used all {REDRAFTS_PER_TASK} new drafts for this one. You can still edit it yourself."
CHANGED = "This one changed while Beaker was writing, so Beaker kept your version."
BAD_DATE = "Pick a date from today to two years from now."
BAD_STATUS = "That is not a status a task can have."
NOTHING_TO_CHANGE = "There was nothing to change."
REOPEN_SENT = "This one was sent, so it stays done."
BAD_ATTACH = "Pick no attachment, your Portfolio résumé, or a PDF of your own."
NO_FILE = "Choose the PDF to attach first."
NOT_A_PDF = "That file is not a PDF. Attach a PDF."
TOO_BIG = "That file is too big to attach. Attach a PDF of 2 MB or less."
BAD_OUTCOME = "Pick one of the ways it ended."
EMPTY_RESUME = ("Your Portfolio has nothing to put on a résumé yet. Add an activity or an award there, or attach a "
                "PDF of your own.")
RESUME_FAILED = "Beaker could not build your résumé just now. Try again, or attach a PDF of your own."
RESUME_UNAVAILABLE = "Building your résumé is not available just now. Attach a PDF of your own instead."
RESUME_TOO_BIG = "Your résumé came out larger than 2 MB. Attach a smaller PDF of your own instead."
UNCONFIRMED_KEPT = " Beaker marked this one done so it is not sent twice. If it did not go, open it again."

# What a red flag means is rules.FLAG_SAID (why it is unusual from a
# professional; the choice stays the student's). When the model's read did not
# come back, nothing but the code checked the reply, and the student is told.
UNREAD_SAID = ("Beaker could not read this reply closely, so it could not check it for anything unusual. Read it "
               "yourself before you answer.")


def _error(status: int, code: str, message: str, extra: Optional[dict] = None):
    return svc.AgentError(status, code, message, extra)


# ── Small helpers ─────────────────────────────────────────────────────────────

def _sb():
    return svc._sb()


def _first(rows):
    return rows[0] if rows else None


def _clip(value, limit: int) -> str:
    return svc._clip(value, limit)


def _text(value, limit: int) -> str:
    """Words kept as written (line breaks too), cut to `limit`."""
    if not isinstance(value, str):
        return ""
    return value.replace("\r\n", "\n").replace("\r", "\n").strip()[:limit]


def _day(value) -> Optional[date]:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if isinstance(value, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", value.strip()):
        try:
            return date.fromisoformat(value.strip())
        except ValueError:
            return None
    return None


def _iso_day(value) -> Optional[str]:
    d = _day(value)
    return d.isoformat() if d else None


def _list(value) -> list:
    return value if isinstance(value, list) else []


def _read_of(row: dict) -> dict:
    value = (row or {}).get("read")
    return value if isinstance(value, dict) else {}


def _flags_of(row: dict) -> list[str]:
    return [f for f in _list((row or {}).get("red_flags")) if f in FLAG_KINDS]


def _marks_of(row: dict) -> list[dict]:
    """A reply's stored flag_marks as the page may use them: offsets into its
    body for a flag the reply carries, each a non-empty span inside the body,
    in order, at most one per kind. Anything else is dropped."""
    row = row or {}
    body = row.get("body") if isinstance(row.get("body"), str) else ""
    flags = set(_flags_of(row))
    out: list[dict] = []
    for mark in _list(row.get("flag_marks"))[:rules.MAX_MARKS]:
        if not isinstance(mark, dict):
            continue
        kind, start, end = mark.get("kind"), mark.get("start"), mark.get("end")
        if (kind in flags and type(start) is int and type(end) is int and 0 <= start < end <= len(body)
                and kind not in {m["kind"] for m in out}):
            out.append({"kind": kind, "start": start, "end": end})
    return sorted(out, key=lambda m: m["start"])


def flags_said(reply: dict) -> list[str]:
    """One plain sentence per flag on a reply, in the screen's order; one
    general sentence when only the model raised it, and another when the
    model's read did not come back (so nothing checked it but the code)."""
    reply = reply or {}
    if not _flags_of(reply) and reply.get("safety") and not _read_of(reply):
        # Not "failed": a reply drafted after a failed read is "drafted", and
        # still nothing but the code ever read it.
        return [UNREAD_SAID]
    return rules.flags_said(_flags_of(reply), bool(reply.get("safety")))


def _flagged(reply: dict) -> bool:
    """Drafting waits for the student's go-ahead: a flag the code found, the
    model's own, or no read at all (nothing but the code checked it)."""
    return bool(_flags_of(reply)) or bool((reply or {}).get("safety"))


def _found_unusual(reply: dict) -> bool:
    """Something unusual was really found: a flag the code raised, or the
    model's safety answer on a read that came back. Only this marks the card."""
    return bool(_flags_of(reply)) or (bool((reply or {}).get("safety")) and bool(_read_of(reply)))


def _person(card: dict) -> str:
    """A card's name as a draft or the read may use it: "" for a referral's
    card whose reply gave no name."""
    name = _clip((card or {}).get("name"), 120)
    return "" if name == REFERRAL_NAME else name


def reply_payload(row: dict) -> dict:
    """A reply as the page sees it: every column except user_id, and what
    each flag means."""
    row = row or {}
    out = {k: v for k, v in row.items() if k != "user_id"}
    out["flags_said"] = flags_said(row)
    out["flag_marks"] = _marks_of(row)
    return out


def task_payload(row: dict) -> dict:
    """A task as the page sees it: every column except user_id, plus how many
    new drafts it has left and whether it is an email at all."""
    row = row or {}
    out = {k: v for k, v in row.items() if k != "user_id"}
    out["redrafts_left"] = max(0, REDRAFTS_PER_TASK - svc._int(row.get("redrafts_used")))
    out["is_email"] = row.get("kind") in MESSAGE_KINDS
    return out


def _who(card: dict) -> dict:
    """The person the reply is from, as the read and the drafts are told."""
    return {"name": _person(card), "title": _clip(card.get("title"), 160),
            "organization": _clip(card.get("organization"), 160)}


def _contact(user_id: str, contact_id: str, tz: Optional[str]) -> Optional[dict]:
    """A card as the page sees it, with its place in the send queue. Sync."""
    row = svc._card_row(user_id, contact_id)
    if not row:
        return None
    waiting = outbox.newest_by_card([r for r in outbox.rows_of(user_id) if r.get("contact_id") == contact_id])
    return svc.contact_payload(row, tz, waiting.get(contact_id))


def _reply_row(user_id: str, reply_id: str) -> Optional[dict]:
    return _first(_sb().from_("outreach_replies").select("*").eq("id", reply_id).eq("user_id", user_id)
                  .limit(1).execute().data or [])


def _task_row(user_id: str, task_id: str) -> Optional[dict]:
    return _first(_sb().from_("outreach_tasks").select("*").eq("id", task_id).eq("user_id", user_id)
                  .limit(1).execute().data or [])


def _tasks_of_reply(user_id: str, reply_id: str) -> list[dict]:
    return (_sb().from_("outreach_tasks").select("*").eq("user_id", user_id).eq("reply_id", reply_id)
            .execute().data or [])


async def _spend(user_id: str, kind: str) -> bool:
    return await svc._spend(user_id, kind)


def _give_back(user_id: str, kind: str) -> bool:
    """A read or a reply whose model answer did not come back, through its
    give-backs (service._give_back_unit: "read_back", "reply_back"). True only
    when it really went back. Sync."""
    return svc._give_back_unit(user_id, kind)


# ── Reading what was pasted ───────────────────────────────────────────────────

def _read_fields(got: dict, text: str) -> dict:
    """The model's read (already through rules.clean_read) as it is stored:
    the shape the column promises, every address seen in the text, and small
    enough for its CHECK (the promises, then the dates, go first)."""
    seen = {a.lower() for a in rules.addresses_in(text)}
    dates = []
    for item in _list(got.get("dates"))[:8]:
        if isinstance(item, dict) and _clip(item.get("text"), 120):
            dates.append({"text": _clip(item.get("text"), 120), "on": _iso_day(item.get("on"))})
    named = got.get("named") if isinstance(got.get("named"), dict) else None
    if named:
        email = str(named.get("email") or "").strip().lower()
        email = email if google.valid_address(email) and email in seen else None
        name = _clip(named.get("name"), 120)
        named = {"name": name, "email": email} if (name or email) else None
    out = {
        "summary": svc._clip(got.get("summary"), 200).replace("\u2014", ",").replace("\u2013", "-"),
        "dates": dates,
        "promises": [_clip(p, 200) for p in _list(got.get("promises"))[:6] if _clip(p, 200)],
        "named": named,
        "deadline": _iso_day(got.get("deadline")),
        "return_on": _iso_day(got.get("return_on")),
    }
    while len(json.dumps(out, ensure_ascii=False).encode("utf-8")) > READ_BYTES:
        if out["promises"]:
            out["promises"].pop()
        elif out["dates"]:
            out["dates"].pop()
        else:
            out["summary"] = out["summary"][:100]
            break
    return out


def _keep_newest(user_id: str, contact_id: str) -> None:
    """At most REPLIES_PER_CARD replies on a card: the oldest go. Never raises."""
    try:
        rows = (_sb().from_("outreach_replies").select("id, created_at").eq("user_id", user_id)
                .eq("contact_id", contact_id).order("created_at", desc=True).limit(200).execute().data or [])
        for row in rows[REPLIES_PER_CARD:]:
            _sb().from_("outreach_replies").delete().eq("id", row["id"]).eq("user_id", user_id).execute()
    except Exception as exc:
        logger.warning(f"[replies] could not trim the replies on {contact_id} of {user_id}: {type(exc).__name__}")


async def paste(user_id: str, contact_id, body: dict, tz_hint: Optional[str] = None) -> dict:
    """A reply the student pasted on a card: screened by code, then read by
    the model. Returns {"reply", "contact"}. In the contract's order, before
    any spend: the card (404), the text (422 bad_reply), then a read (429
    NO_READS, 503 when the budget cannot be read). A read that does not come
    back gives the read back and keeps the reply as "failed", with no kind:
    the student can still pick one."""
    svc._require_enabled()
    body = body if isinstance(body, dict) else {}
    card = await svc._card_or_404(user_id, contact_id)
    cid = card["id"]
    text = _text(body.get("body"), REPLY_MAX + 1)
    if not 1 <= len(text) <= REPLY_MAX:
        raise _error(422, "bad_reply", BAD_REPLY)
    with svc._busy(f"read:{user_id}", READ_BUSY):
        if not await _spend(user_id, "read"):
            raise _error(429, "NO_READS", NO_READS)
        screened = rules.screen_reply(text)
        flags = list(dict.fromkeys(f for f in _list((screened or {}).get("flags")) if f in FLAG_KINDS))[:6]
        # Where each flag is in their words, for the page to mark: offsets into
        # the text as stored, only for a flag the screen raised.
        marks = [m for m in rules.flag_marks(text) if m.get("kind") in flags][:rules.MAX_MARKS]
        tz = await asyncio.to_thread(svc._resolve_tz, user_id, tz_hint)
        today = svc._local_today(tz)
        try:
            got = await reader.read_reply(text, contact=_who(card), first_email=str(card.get("body") or ""),
                                          today=today)
        except Exception as exc:
            logger.warning(f"[replies] reading a reply on {cid} of {user_id} failed: {type(exc).__name__}")
            got = None
        read_ok = isinstance(got, dict)
        if not read_ok:
            await asyncio.to_thread(_give_back, user_id, "read")
        kind = got.get("kind") if read_ok and got.get("kind") in REPLY_KINDS else None
        model_flag = read_ok and got.get("safety") is not False      # a missing answer counts as raised
        row = {
            "user_id": user_id, "contact_id": cid, "body": text, "kind": kind, "red_flags": flags, "flag_marks": marks,
            "safety": bool(flags) or model_flag or not read_ok,
            "read": _read_fields(got, text) if read_ok else {},
            "status": "read" if read_ok else "failed",
        }

        def save() -> Optional[dict]:
            return _first(_sb().from_("outreach_replies").insert(row).execute().data or [])
        try:
            saved = await asyncio.to_thread(save)
        except Exception as exc:
            # By type only: a refused insert's message quotes the row.
            logger.error(f"[replies] could not save a reply on {cid} of {user_id}: {type(exc).__name__}")
            saved = None
        if not saved:
            if read_ok:
                await asyncio.to_thread(_give_back, user_id, "read")
            raise _error(500, "server_error", svc.COULD_NOT_SAVE)

        def settle_card() -> Optional[dict]:
            patch = {"last_reply_at": svc._iso_now()}
            if card.get("stage") == "sent":
                patch["stage"] = "heard_back"
            if flags or model_flag:
                patch["flagged"] = True
            try:
                svc._update_card(user_id, cid, patch)
            except Exception as exc:
                logger.error(f"[replies] could not mark {cid} of {user_id} as heard back: {type(exc).__name__}")
            try:
                outbox.cancel_followup(user_id, cid)
            except Exception as exc:
                logger.error(f"[replies] could not cancel the waiting follow-up on {cid} of {user_id}: "
                             f"{type(exc).__name__}")
            _keep_newest(user_id, cid)
            return _contact(user_id, cid, tz)
        contact = await asyncio.to_thread(settle_card)
    logger.info(f"[replies] read a reply on {cid} of {user_id}: kind {kind}, flags {flags}, "
                f"{'read' if read_ok else 'not read'}")
    return {"reply": reply_payload(saved), "contact": contact or svc.contact_payload(card, tz)}


async def delete_reply(user_id: str, reply_id) -> dict:
    """The student deletes a reply they pasted. Its tasks stay (they are owed
    either way), without the link to it."""
    rid = svc._uuid(reply_id, "no_reply", NO_REPLY)

    def drop() -> list:
        return _sb().from_("outreach_replies").delete().eq("id", rid).eq("user_id", user_id).execute().data or []
    if not await asyncio.to_thread(drop):
        raise _error(404, "no_reply", NO_REPLY)
    logger.info(f"[replies] {user_id} deleted reply {rid}")
    return {"deleted": True, "id": rid}


# ── Drafting what is owed ─────────────────────────────────────────────────────

def _plan(kind: str, read: dict, today: date) -> list[dict]:
    """rules.kind_tasks, held to the shapes the table takes: known kinds,
    a date from today to two years on (THANK_YOU_DAYS when it gives none)."""
    out = []
    for item in _list(rules.kind_tasks(kind, read, today)):
        if not isinstance(item, dict) or item.get("kind") not in TASK_KINDS:
            continue
        due = _day(item.get("due_on")) or today + timedelta(days=THANK_YOU_DAYS)
        due = min(max(due, today), today + timedelta(days=DATE_AHEAD_DAYS))
        now = item["draft"] if isinstance(item.get("draft"), bool) else item["kind"] in DRAFT_NOW
        out.append({"kind": item["kind"], "due_on": due, "draft": now and item["kind"] in MESSAGE_KINDS})
    return out


def _times(body: dict) -> str:
    return _clip(body.get("times"), TIMES_MAX)


async def _spend_replies(user_id: str, n: int) -> None:
    """n reply drafts, all before any model call; if one cannot be taken the
    ones taken go back and nothing is drafted."""
    try:
        left = await asyncio.to_thread(usage.left, user_id, AGENT, "reply")
    except Exception as exc:
        logger.warning(f"[replies] could not read the reply drafts left for {user_id}: {type(exc).__name__}")
        raise _error(503, "budget_unavailable", svc.BUDGET_UNAVAILABLE)
    if left < n:
        raise _error(429, "NO_REPLIES", NO_REPLIES)
    spent = 0
    try:
        for _ in range(n):
            if not await _spend(user_id, "reply"):
                raise _error(429, "NO_REPLIES", NO_REPLIES)
            spent += 1
    except svc.AgentError:
        for _ in range(spent):
            await asyncio.to_thread(usage.refund, user_id, AGENT, "reply")
        raise


def _referral_of(card: dict, named: dict) -> dict:
    """Who a referral is to, and who suggested them, for the draft: the name
    and address in the reply's own words, the first person as on the card."""
    return {"name": _clip(named.get("name"), 120), "email": named.get("email") or "",
            "suggested_by": _person(card), "suggested_by_title": _clip(card.get("title"), 160),
            "organization": _clip(card.get("organization"), 160)}


def _new_referral_card(user_id: str, card: dict, named: dict) -> Optional[dict]:
    """The card for the person a reply pointed to. Their address is the one in
    the reply (never guessed, never checked on a page: email_source_url is
    empty), and the research says only who referred them. The email to them
    lives on its referral task until it is sent. With no name in the reply,
    the card is REFERRAL_NAME, never the address."""
    name = _clip(named.get("name"), 120) or REFERRAL_NAME
    who = _clip(_person(card), 80) or "the person you wrote to"
    return svc._insert_card(user_id, {
        "stage": "drafted", "name": name[:120], "title": "", "organization": "",
        "email": named["email"], "email_source_url": None,
        "purpose": card.get("purpose"), "voice": card.get("voice"), "length": card.get("length"),
        "student_note": "", "why": _clip(f"Suggested by {who} in their reply.", 600),
        "sources": [], "research": {"status": "referred", "from_contact": card["id"]},
        "referred_by": card["id"],
    })


async def _write(task_kind: str, reply_kind: str, *, card: dict, reply_text: str, record_text: str,
                 profile: dict, times: str, referral: Optional[dict], flagged: bool = False,
                 flags: Optional[list] = None) -> dict:
    """One owed message from replies/write.py, held to the columns:
    {"subject", "body", "claims", "notes"} (the last two only for the page
    that asked: the table keeps the words). card is the one who replied,
    whose research and thread the message stands on; for a referral too (they
    are the one copied, and the one the email says suggested it). Raises
    DraftFailed (or anything the call raises). flagged and flags: the reply
    was flagged and the student chose to draft anyway (write.py then holds the
    draft to stricter rules)."""
    research = svc._research_of(card)
    if not isinstance(research.get("person"), dict):
        # A card the student added by hand, or a referral's: who they are is all there is.
        research = {"person": {"name": _person(card), "title": card.get("title") or "",
                               "organization": card.get("organization") or "", "profile_url": ""}, "facts": []}
    got = await writer.write_owed(
        task_kind=task_kind, reply_kind=reply_kind, research=research, record_text=record_text,
        student_name=profile.get("full_name") or "", grade=str(profile.get("grade_level") or ""),
        thread_subject=str(card.get("subject") or ""), reply_text=reply_text, times=times, referral=referral,
        flagged=bool(flagged), flags=list(flags or []))
    if not isinstance(got, dict) or not str(got.get("body") or "").strip():
        raise DraftFailed(DRAFT_FAILED)
    return {"subject": str(got.get("subject") or "")[:MAX_SUBJECT_CHARS],
            "body": str(got.get("body") or "")[:MAX_BODY_CHARS],
            "claims": [c for c in _list(got.get("claims")) if isinstance(c, dict)][:20],
            "notes": [n for n in _list(got.get("notes")) if isinstance(n, str)][:6]}


async def draft(user_id: str, reply_id, body: dict, tz_hint: Optional[str] = None) -> dict:
    """Draft what the student owes for one reply, and keep each thing owed as
    a task. body {"go_ahead", "kind"?, "times"?}. Everything that can refuse
    is checked before a unit is spent: the reply and its card, the kind, the
    go-ahead on a flagged reply (409 needs_go_ahead, with flags_said), the
    times for a call or visit, an address for a referral, and enough reply
    drafts for every message drafted now. Returns {"tasks", "contacts",
    "failed", "message"}."""
    svc._require_enabled()
    body = body if isinstance(body, dict) else {}
    rid = svc._uuid(reply_id, "no_reply", NO_REPLY)
    reply = await asyncio.to_thread(_reply_row, user_id, rid)
    if not reply:
        raise _error(404, "no_reply", NO_REPLY)
    card = await svc._card_or_404(user_id, reply["contact_id"])
    if body.get("kind") not in (None, ""):
        if body["kind"] not in REPLY_KINDS:
            raise _error(422, "bad_kind", BAD_KIND)
        kind = body["kind"]
    else:
        kind = reply.get("kind")
    if kind not in REPLY_KINDS:
        raise _error(422, "needs_kind", NEEDS_KIND)
    flagged = _flagged(reply)
    if flagged and body.get("go_ahead") is not True:
        raise _error(409, "needs_go_ahead", NEEDS_GO_AHEAD, {"flags_said": flags_said(reply)})
    tz = await asyncio.to_thread(svc._resolve_tz, user_id, tz_hint)
    today = svc._local_today(tz)
    read = _read_of(reply)
    plan = _plan(kind, read, today)
    times = _times(body)
    if any(t["kind"] == "schedule" for t in plan) and not times:
        raise _error(422, "needs_times", NEEDS_TIMES)
    named, reuse = None, None
    if any(t["kind"] == "referral" for t in plan):
        named = read.get("named") if isinstance(read.get("named"), dict) else {}
        email = str(named.get("email") or "").strip().lower()
        seen = [a.lower() for a in rules.addresses_in(reply["body"])]
        if not google.valid_address(email) or email not in seen:
            # An address the read did not name is never picked for them: a
            # quoted thread or a signature carries addresses too.
            own = svc._recipient_key(card.get("email") or "")
            others = [a for a in seen if svc._recipient_key(a) != own]
            raise _error(422, "no_address", NO_ADDRESS_UNSURE if others else NO_ADDRESS)
        if card.get("email") and svc._recipient_key(email) == svc._recipient_key(card["email"]):
            raise _error(422, "no_address", SAME_PERSON)
        named = {**named, "email": email}
        how, reuse = await _referral_target(user_id, card, email)
        if how == "skip":
            # Their card and its note are already on the board, still to send.
            plan = [t for t in plan if t["kind"] != "referral"]
            named, reuse = None, None

    with svc._busy(f"replydraft:{rid}", DRAFT_BUSY):
        # Again under the lock: a draft that ended a moment ago may have made these.
        reply = await asyncio.to_thread(_reply_row, user_id, rid)
        if not reply:
            raise _error(404, "no_reply", NO_REPLY)
        earlier = await asyncio.to_thread(_tasks_of_reply, user_id, rid)
        # By its tasks, not its status: the "drafted" mark is written after
        # them and can be lost. A check-in is the card's, not this reply's.
        if any(t.get("status") != "dismissed" and t.get("kind") != "check_in" for t in earlier):
            raise _error(409, "already_drafted", ALREADY_DRAFTED)
        if not plan:
            await asyncio.to_thread(_mark_drafted, user_id, rid, kind, flagged)
            return {"tasks": [], "contacts": [c for c in [await asyncio.to_thread(_contact, user_id, card["id"], tz)]
                                              if c], "failed": 0, "message": NOTHING_OWED}
        now = [t for t in plan if t["draft"]]
        await _spend_replies(user_id, len(now))
        return await _draft_plan(user_id, reply, card, kind, plan, flagged=flagged, times=times, named=named,
                                 tz=tz, spent=len(now), reuse_card=reuse)


async def _referral_target(user_id: str, card: dict, email: str) -> tuple[str, Optional[dict]]:
    """Where a referral's note goes, checked before anything is spent: ("new",
    None) for a new card; ("reuse", card) for the unsent card this card's
    reply already pointed to; ("skip", card) when that card still has its
    note open. Refused when the person was already emailed (by this student
    or from their Gmail) or is on the board as another card."""
    key = svc._recipient_key(email)

    def look() -> tuple[list, list, str]:
        rows = (_sb().from_("outreach_contacts").select("id, name, email, referred_by").eq("user_id", user_id)
                .limit(1000).execute().data or [])
        same = [r for r in rows if r.get("id") != card["id"] and r.get("email")
                and svc._recipient_key(r["email"]) == key]
        notes = []
        if same:
            ids = {r["id"] for r in same}
            notes = [t for t in (_sb().from_("outreach_tasks").select("id, contact_id, kind, status")
                                 .eq("user_id", user_id).eq("kind", "referral").eq("status", "open")
                                 .limit(1000).execute().data or []) if t.get("contact_id") in ids]
        try:
            gmail = str((google.connection(user_id) or {}).get("email") or "").strip().lower()
        except Exception:
            gmail = ""
        return same, notes, gmail
    same, notes, gmail = await asyncio.to_thread(look)
    if await svc._Ledger(user_id, gmail).emailed(key):
        raise _error(409, "already_emailed", ALREADY_WROTE)
    mine = next((r for r in same if r.get("referred_by") == card["id"]), None)
    if mine:
        return ("skip" if any(t.get("contact_id") == mine["id"] for t in notes) else "reuse"), mine
    if same:
        name = _person(same[0])
        raise _error(409, "already_on_board", ON_BOARD.format(as_name=f" as {name}" if name else ""))
    return "new", None


def _mark_drafted(user_id: str, reply_id: str, kind: str, went_ahead: bool) -> None:
    fields = {"status": "drafted", "kind": kind}
    if went_ahead:
        fields["went_ahead"] = True
    _sb().from_("outreach_replies").update(fields).eq("id", reply_id).eq("user_id", user_id).execute()


def _insert_task(row: dict) -> Optional[dict]:
    try:
        return _first(_sb().from_("outreach_tasks").insert(row).execute().data or [])
    except Exception as exc:
        logger.error(f"[replies] could not save a {row.get('kind')} task for {row.get('user_id')}: "
                     f"{type(exc).__name__}")
        return None


async def _draft_plan(user_id: str, reply: dict, card: dict, kind: str, plan: list[dict], *, flagged: bool,
                      times: str, named: Optional[dict], tz: Optional[str], spent: int,
                      reuse_card: Optional[dict] = None) -> dict:
    """The tasks of one reply, with Beaker's drafts on the ones owed now. The
    `spent` reply units are already taken: each draft that does not come back
    gives its own back (through reply_back), and so does one whose task could
    not be saved (outright: that is not the student's to repeat). flagged:
    the student went ahead on a flagged reply. reuse_card: the referral's card
    already on the board (_referral_target)."""
    cid, rid = card["id"], reply["id"]
    unspent = spent

    def refund_rest() -> None:
        nonlocal unspent
        n, unspent = unspent, 0
        for _ in range(n):
            usage.refund(user_id, AGENT, "reply")

    new_card = None
    if named is not None:
        new_card = reuse_card or await asyncio.to_thread(_new_referral_card, user_id, card, named)
        if not new_card:
            await asyncio.to_thread(refund_rest)
            raise _error(500, "server_error", svc.COULD_NOT_SAVE)
    if _found_unusual(reply):
        # Only for something really found: a read that never came back is
        # waited on (the go-ahead) but is not "something unusual".
        await asyncio.to_thread(svc._update_card, user_id, cid, {"flagged": True})
    flags = _flags_of(reply)
    try:
        record_text, record = await asyncio.to_thread(student_context, user_id)
    except Exception as exc:
        logger.error(f"[replies] could not read the record of {user_id}: {type(exc).__name__}")
        await asyncio.to_thread(refund_rest)
        raise _error(500, "server_error", svc.SERVER_ERROR)
    profile = record.get("profile") or {}
    referral = _referral_of(card, named) if named is not None else None

    tasks, failed, gave_back = [], 0, 0

    async def one(item: dict) -> None:
        nonlocal unspent, failed, gave_back
        task_kind = item["kind"]
        target = new_card if task_kind == "referral" and new_card else card
        words = {"subject": "", "body": "", "claims": [], "notes": []}
        drafted_now = item["draft"]
        if drafted_now:
            try:
                words = await _write(task_kind, kind, card=card, reply_text=reply["body"],
                                     record_text=record_text, profile=profile, times=times, referral=referral,
                                     flagged=flagged, flags=flags)
            except Exception as exc:
                logger.warning(f"[replies] the {task_kind} draft for reply {rid} of {user_id} failed: "
                               f"{type(exc).__name__}")
                failed += 1
                unspent -= 1
                gave_back += bool(await asyncio.to_thread(_give_back, user_id, "reply"))
                drafted_now = False
        row = {
            "user_id": user_id, "contact_id": target["id"], "reply_id": rid, "kind": task_kind,
            "status": "open", "due_on": item["due_on"].isoformat(), "subject": words["subject"],
            "body": words["body"], "attach": "portfolio" if task_kind == "send_cv" else "none",
            "cc": card.get("email") if task_kind == "referral" and card.get("email") else None,
            "to_contact_id": new_card["id"] if task_kind == "referral" and new_card else None,
        }
        saved = await asyncio.to_thread(_insert_task, row)
        if drafted_now:
            unspent -= 1
            if not saved:
                await asyncio.to_thread(usage.refund, user_id, AGENT, "reply")
        if saved:
            tasks.append({**task_payload(saved), "claims": words["claims"], "notes": words["notes"]})

    try:
        for item in plan:
            await one(item)
    finally:
        # Anything spent and not settled above (a stop half way) goes back.
        await asyncio.shield(asyncio.to_thread(refund_rest))
    if not tasks:
        raise _error(500, "server_error", svc.COULD_NOT_SAVE)
    try:
        await asyncio.to_thread(_mark_drafted, user_id, rid, kind, flagged)
    except Exception as exc:
        logger.error(f"[replies] could not mark reply {rid} of {user_id} drafted: {type(exc).__name__}")
    contacts = [c for c in [await asyncio.to_thread(_contact, user_id, cid, tz),
                            await asyncio.to_thread(_contact, user_id, new_card["id"], tz) if new_card else None]
                if c]
    logger.info(f"[replies] reply {rid} of {user_id} ({kind}): {len(tasks)} tasks, {failed} drafts failed")
    message = ""
    if failed:
        message = SOME_FAILED.strip() + (GAVE_BACK if gave_back else "")
    return {"tasks": tasks, "contacts": contacts, "failed": failed, "message": message}


# ── The To do list ────────────────────────────────────────────────────────────

def _sorted_tasks(rows: list[dict]) -> list[dict]:
    """Open ones first, soonest due first; then the rest, newest change first."""
    open_ = sorted((r for r in rows if r.get("status") == "open"),
                   key=lambda r: (str(r.get("due_on") or ""), str(r.get("created_at") or ""), str(r.get("id"))))
    rest = sorted((r for r in rows if r.get("status") != "open"),
                  key=lambda r: str(r.get("updated_at") or r.get("created_at") or ""), reverse=True)
    return open_ + rest


async def tasks(user_id: str) -> dict:
    """Every task of the student's: {"tasks": [...]}, open ones first by due date."""
    def load() -> list[dict]:
        return (_sb().from_("outreach_tasks").select("*").eq("user_id", user_id).limit(500).execute().data or [])
    return {"tasks": [task_payload(r) for r in _sorted_tasks(await asyncio.to_thread(load))]}


async def _task_or_404(user_id: str, task_id) -> dict:
    tid = svc._uuid(task_id, "no_task", NO_TASK)
    row = await asyncio.to_thread(_task_row, user_id, tid)
    if not row:
        raise _error(404, "no_task", NO_TASK)
    return row


async def update_task(user_id: str, task_id, body: dict, tz_hint: Optional[str] = None) -> dict:
    """Done, dismissed or open again, and a new due date (from today to two
    years on, in the student's own day). {"task"}."""
    body = body if isinstance(body, dict) else {}
    task = await _task_or_404(user_id, task_id)
    fields: dict = {}
    if "status" in body:
        if body["status"] not in TASK_STATUSES:
            raise _error(422, "bad_status", BAD_STATUS)
        if body["status"] == "open" and task.get("sent_at"):
            raise _error(409, "already_sent", REOPEN_SENT)
        fields["status"] = body["status"]
    if "due_on" in body:
        tz = await asyncio.to_thread(svc._resolve_tz, user_id, tz_hint)
        today = svc._local_today(tz)
        due = _day(body["due_on"])
        if not due or not today <= due <= today + timedelta(days=DATE_AHEAD_DAYS):
            raise _error(422, "bad_date", BAD_DATE)
        fields["due_on"] = due.isoformat()
    if not fields:
        raise _error(422, "nothing_to_change", NOTHING_TO_CHANGE)

    def save() -> Optional[dict]:
        return _first(_sb().from_("outreach_tasks").update({**fields, "updated_at": svc._iso_now()})
                      .eq("id", task["id"]).eq("user_id", user_id).execute().data or [])
    saved = await asyncio.to_thread(save)
    if not saved:
        raise _error(404, "no_task", NO_TASK)
    return {"task": task_payload(saved)}


def _referrer_of(user_id: str, card: dict) -> Optional[dict]:
    """The card whose reply pointed to this one, or None (never referred, or
    since deleted). Sync."""
    return svc._card_row(user_id, card["referred_by"]) if card.get("referred_by") else None


def _sources_for_task(task: dict, card: dict, first: Optional[dict]) -> tuple[dict, Optional[dict]]:
    """What a task's message stands on: (the card of the person who replied,
    the referral or None). A referral's task is on the new card, so its words
    stand on the card that referred them (first, which redraft loads and
    requires), and the new person is the referral."""
    if task.get("kind") != "referral":
        return card, None
    return first, _referral_of(first, {"name": _person(card), "email": card.get("email") or ""})


async def redraft(user_id: str, task_id, body: Optional[dict] = None, tz_hint: Optional[str] = None) -> dict:
    """A new draft of one owed message (REDRAFTS_PER_TASK each, a reply unit
    each, taken before the call). A model answer that does not come back
    gives both back (the unit through reply_back); a result that comes back to
    a task sent or edited meanwhile is not saved. {"task"}."""
    svc._require_enabled()
    body = body if isinstance(body, dict) else {}
    task = await _task_or_404(user_id, task_id)
    if task.get("status") != "open" or task.get("sent_at"):
        raise _error(409, "task_closed", TASK_CLOSED)
    if task.get("kind") not in MESSAGE_KINDS:
        raise _error(422, "not_an_email", NOT_AN_EMAIL)
    used = svc._int(task.get("redrafts_used"))
    if used >= REDRAFTS_PER_TASK:
        raise _error(409, "redrafts_spent", REDRAFTS_SPENT)
    times = _times(body)
    if task["kind"] == "schedule" and not times:
        raise _error(422, "needs_times", NEEDS_TIMES)
    card = await svc._card_or_404(user_id, task["contact_id"])
    first = None
    if task["kind"] == "referral":
        # Who suggested writing must be a real card: never the new person themselves.
        first = await asyncio.to_thread(_referrer_of, user_id, card)
        if not first:
            raise _error(409, "referrer_gone", REFERRER_GONE)
    reply = await asyncio.to_thread(_reply_row, user_id, task["reply_id"]) if task.get("reply_id") else None
    reply_kind = (reply or {}).get("kind") if (reply or {}).get("kind") in REPLY_KINDS else "other"
    flagged = bool(reply) and _flagged(reply)
    reply_text = (reply or {}).get("body") or ""
    if flagged and not reply.get("went_ahead"):
        # A flagged reply the student never chose to answer (a check-in tied to
        # the newest reply): the model is not shown it.
        reply_text = ""

    def take() -> bool:
        return bool(_sb().from_("outreach_tasks").update({"redrafts_used": used + 1})
                    .eq("id", task["id"]).eq("user_id", user_id).eq("redrafts_used", used).execute().data)

    def give() -> None:
        try:
            _sb().from_("outreach_tasks").update({"redrafts_used": used}).eq("id", task["id"]) \
                .eq("user_id", user_id).eq("redrafts_used", used + 1).execute()
        except Exception as exc:
            logger.warning(f"[replies] could not give back a redraft on {task['id']}: {type(exc).__name__}")

    with svc._busy(f"task:{task['id']}", TASK_BUSY):
        if not await asyncio.to_thread(take):
            raise _error(409, "busy", TASK_BUSY)
        try:
            if not await _spend(user_id, "reply"):
                raise _error(429, "NO_REPLIES", NO_REPLIES)
        except svc.AgentError:
            await asyncio.to_thread(give)
            raise
        try:
            record_text, record = await asyncio.to_thread(student_context, user_id)
            source, referral = _sources_for_task(task, card, first)
            words = await _write(task["kind"], reply_kind, card=source, reply_text=reply_text,
                                 record_text=record_text, profile=record.get("profile") or {}, times=times,
                                 referral=referral, flagged=flagged, flags=_flags_of(reply or {}))
        except Exception as exc:
            logger.warning(f"[replies] a redraft of {task['id']} for {user_id} failed: {type(exc).__name__}")
            await asyncio.to_thread(give)
            gave = await asyncio.to_thread(_give_back, user_id, "reply")
            message = exc.message if isinstance(exc, DraftFailed) and exc.message else DRAFT_FAILED
            raise _error(502, "redraft_failed", message + (GAVE_BACK if gave else ""))

        def save() -> tuple[Optional[dict], str]:
            current = _task_row(user_id, task["id"])
            if not current:
                return None, "gone"
            if current.get("status") != "open" or current.get("sent_at"):
                return None, "closed"
            if svc._text_of(current.get("subject"), current.get("body")) != svc._text_of(task.get("subject"),
                                                                                          task.get("body")):
                return None, "changed"
            rows = (_sb().from_("outreach_tasks").update({"subject": words["subject"], "body": words["body"],
                                                          "updated_at": svc._iso_now()})
                    .eq("id", task["id"]).eq("user_id", user_id).eq("status", "open").is_("sent_at", "null")
                    .execute().data or [])
            return (_first(rows), "") if rows else (None, "changed")
        saved, why = await asyncio.to_thread(save)
    if not saved:
        await asyncio.to_thread(give)
        if why == "changed":
            # An edit can be repeated at will, so the unit it cost stays spent.
            raise _error(409, "changed", CHANGED)
        await asyncio.to_thread(usage.refund, user_id, AGENT, "reply")
        if why == "closed":
            raise _error(409, "task_closed", TASK_CLOSED)
        raise _error(404, "no_task", NO_TASK)
    return {"task": {**task_payload(saved), "claims": words["claims"], "notes": words["notes"]}}


# ── Sending an owed message ───────────────────────────────────────────────────

_SAFE_NAME = re.compile(r"[^A-Za-z0-9 ._()-]+")


def _file_name(raw) -> str:
    """The student's own file name, cut down to what a mail header carries
    plainly, always ending in .pdf."""
    stem = str(raw or "").rsplit("/", 1)[-1].rsplit("\\", 1)[-1]
    stem = re.sub(r"\.pdf$", "", stem, flags=re.IGNORECASE)
    stem = " ".join(_SAFE_NAME.sub(" ", stem).split()).strip(" .")[:FILENAME_MAX - 4]
    return (stem or "attachment") + ".pdf"


def own_pdf(file) -> tuple[str, bytes, str]:
    """The student's own PDF, checked: at most ATTACH_MAX bytes and a real PDF
    by its first bytes. Read only to be attached: never stored or logged.
    file is (filename, bytes) or None."""
    if not isinstance(file, (tuple, list)) or len(file) < 2 or not isinstance(file[1], (bytes, bytearray)) \
            or not file[1]:
        raise _error(422, "no_file", NO_FILE)
    data = bytes(file[1])
    if len(data) > ATTACH_MAX:
        raise _error(413, "attachment_too_big", TOO_BIG)
    if not data.startswith(b"%PDF-"):
        raise _error(422, "not_a_pdf", NOT_A_PDF)
    return _file_name(file[0]), data, "application/pdf"


def _scrub(value):
    """A line of the record as the attached résumé prints it: no phone number
    and no street address (an activity can name the families' hotline or the
    club's meeting house). draft.py's own patterns, on a copy."""
    if not isinstance(value, str) or not value:
        return value
    text = drafting._US_PHONE.sub("", value)
    text = drafting._INTL_PHONE.sub(lambda m: "" if 8 <= len(re.sub(r"\D", "", m.group(0))) <= 15 else m.group(0),
                                    text)
    for _ in range(10):
        street = drafting.street_address(text)
        if not street:
            break
        text = text.replace(street, "", 1)
    text = re.sub(r"[ \t]+([,;:.])", r"\1", re.sub(r"[ \t]{2,}", " ", text))
    return text.strip()


_PRINTED = {"activities": ("title", "position", "organization", "description"),
            "awards": ("title", "description"), "courses": ("name",), "scores": ("subject",)}


def _scrubbed(rows: list, section: str) -> list[dict]:
    fields = _PRINTED[section]
    return [{**r, **{k: _scrub(r[k]) for k in fields if k in r}} for r in rows]


def _resume_name(full_name: str) -> str:
    """The résumé's file name: the student's name and "resume", as a recipient
    would save it."""
    return _file_name(f"{_clip(full_name, 60)} resume").replace(" ", "_")


async def beaker_resume(user_id: str, *, gmail: Optional[str] = None) -> bytes:
    """The Portfolio's résumé as Beaker attaches it: every activity, award,
    course taken (not one only planned) and score the student has, their GPA
    and name, and a contact line of only their Gmail address: never a street
    address, never a phone. Built with the Portfolio's own LaTeX and
    Tectonic, without touching its one export. gmail: the connected address,
    looked up when not given. A phone number or street address written in
    an activity, award or course is left out too (_scrub)."""
    try:
        record = await asyncio.to_thread(load_student_record, user_id, True)
        if gmail is None:
            gmail = ((await asyncio.to_thread(google.connection, user_id)) or {}).get("email")
    except Exception as exc:
        logger.warning(f"[replies] could not read the record of {user_id} for a résumé: {type(exc).__name__}")
        raise _error(503, "resume_unavailable", RESUME_FAILED)
    profile = record.get("profile") or {}
    selection = {
        "academics": {"gpa_unweighted": profile.get("gpa_unweighted"), "gpa_weighted": profile.get("gpa_weighted"),
                      "gpa_scale": profile.get("gpa_scale")},
        "activities": _scrubbed([a for a in _list(record.get("activities")) if isinstance(a, dict)], "activities"),
        "awards": _scrubbed([a for a in _list(record.get("awards")) if isinstance(a, dict)], "awards"),
        "courses": _scrubbed([c for c in _list(record.get("courses")) if isinstance(c, dict) and not c.get("planned")],
                             "courses"),
        "scores": _scrubbed([s for s in _list(record.get("scores")) if isinstance(s, dict)], "scores"),
    }
    contact = {"email": gmail.strip().lower()} if isinstance(gmail, str) and google.valid_address(gmail.strip()) \
        else {}
    try:
        tex = build_resume_tex(_clip(profile.get("full_name"), 120), contact, selection)
    except ValueError:
        raise _error(422, "empty_resume", EMPTY_RESUME)
    try:
        pdf = await compile_tex_to_pdf(tex)
    except PdfEngineUnavailable as exc:
        logger.error(f"[replies] the résumé engine is unavailable: {type(exc).__name__}")
        raise _error(503, "resume_unavailable", RESUME_UNAVAILABLE)
    except ValueError:
        raise _error(422, "resume_failed", RESUME_FAILED)
    if not isinstance(pdf, (bytes, bytearray)) or not bytes(pdf).startswith(b"%PDF-"):
        raise _error(422, "resume_failed", RESUME_FAILED)
    if len(pdf) > ATTACH_MAX:
        raise _error(413, "attachment_too_big", RESUME_TOO_BIG)
    return bytes(pdf)


async def resume_pdf(user_id: str) -> bytes:
    """The résumé preview (GET resume.pdf): RESUME per UTC day, given back
    when the build fails."""
    svc._require_enabled()
    with svc._busy(f"resume:{user_id}", TASK_BUSY):
        if not await _spend(user_id, "resume"):
            raise _error(429, "NO_RESUMES", NO_RESUMES)
        try:
            return await beaker_resume(user_id)
        except BaseException:
            await asyncio.to_thread(usage.refund, user_id, AGENT, "resume")
            raise


async def send_task(user_id: str, task_id, form: dict, tz_hint: Optional[str] = None) -> dict:
    """Send one owed message from the student's Gmail, on their own tap.
    form {"subject", "body", "attach", "file": (filename, bytes) | None}. In
    the card's thread (a reply), or for a referral a first email to the new
    card with the first person copied. The attachment is built or checked
    before anything is spent, and the send itself is service.send_owed with
    its checks in their order. {"task", "contact"}."""
    svc._require_enabled()
    form = form if isinstance(form, dict) else {}
    task = await _task_or_404(user_id, task_id)
    if task.get("sent_at"):
        raise _error(409, "already_sent", ALREADY_SENT)
    if task.get("status") != "open":
        raise _error(409, "task_closed", TASK_CLOSED)
    if task.get("kind") not in MESSAGE_KINDS:
        raise _error(422, "not_an_email", NOT_AN_EMAIL)
    attach = form.get("attach") or "none"
    if attach not in ATTACHMENTS:
        raise _error(422, "bad_attach", BAD_ATTACH)
    own = own_pdf(form.get("file")) if attach == "own" else None
    card = await svc._card_or_404(user_id, task["contact_id"])
    subject = _clip(form.get("subject"), MAX_SUBJECT_CHARS)
    text = _text(form.get("body"), MAX_BODY_CHARS + 1)
    referral = task.get("kind") == "referral" and bool(task.get("to_contact_id"))
    if referral:
        target = card if task["to_contact_id"] == card["id"] else await svc._card_or_404(user_id, task["to_contact_id"])
        kind, words = "first", {"to": target.get("email") or "", "subject": subject, "body": text}
        if not target.get("email"):
            raise _error(422, "no_address", svc.NO_ADDRESS)
    else:
        target = card
        kind, words = "reply", {"subject": subject, "body": text}

    with svc._busy(f"task:{task['id']}", TASK_BUSY):
        from_email = await svc._gmail_ready(user_id)      # before a résumé is built for nothing
        attachments = None
        if attach == "portfolio":
            name = await asyncio.to_thread(svc._full_name, user_id)
            attachments = [(_resume_name(name), await beaker_resume(user_id, gmail=from_email), "application/pdf")]
        elif own:
            attachments = [own]
        try:
            sent = await svc.send_owed(user_id, target["id"], kind=kind, body=words, tz_hint=tz_hint,
                                       cc=task.get("cc") if referral else None, attachments=attachments,
                                       max_words=REPLY_WORDS_MAX)
        except svc.AgentError as exc:
            if exc.code == "send_unconfirmed":
                # It may have gone out: closed, so a second tap cannot send it twice.
                await asyncio.to_thread(_close_unconfirmed, user_id, task["id"])
                raise _error(exc.status, exc.code, exc.message + UNCONFIRMED_KEPT)
            raise
        sent_subject = svc._reply_subject(str(card.get("subject") or "").strip()) if kind == "reply" else subject

        def record() -> Optional[dict]:
            try:
                rows = (_sb().from_("outreach_tasks").update({
                    "status": "done", "sent_at": svc._iso_now(), "subject": sent_subject[:MAX_SUBJECT_CHARS],
                    "body": text[:MAX_BODY_CHARS], "attach": attach, "updated_at": svc._iso_now(),
                }).eq("id", task["id"]).eq("user_id", user_id).execute().data or [])
            except Exception as exc:
                logger.error(f"[replies] sent task {task['id']} of {user_id} but could not mark it: "
                             f"{type(exc).__name__}")
                rows = []
            reply = _reply_row(user_id, task["reply_id"]) if task.get("reply_id") else None
            ended = rules.outcome_for((reply or {}).get("kind") or "")
            if ended and task.get("kind") == "thank_you":
                # A kind no (no room): the thank-you was the last word.
                try:
                    svc._update_card(user_id, card["id"], {"outcome": ended, "stage": "closed"})
                except Exception as exc:
                    logger.error(f"[replies] could not close {card['id']} of {user_id}: {type(exc).__name__}")
            return _first(rows) or _task_row(user_id, task["id"])
        saved = await asyncio.to_thread(record)
        tz = await asyncio.to_thread(svc._stored_zone, user_id)
        contact = await asyncio.to_thread(_contact, user_id, card["id"], tz)
    logger.info(f"[replies] {user_id} sent task {task['id']} ({task.get('kind')}, attachment {attach})")
    return {"task": task_payload(saved or task), "contact": contact or sent.get("contact")}


def _close_unconfirmed(user_id: str, task_id: str) -> None:
    try:
        _sb().from_("outreach_tasks").update({"status": "done", "updated_at": svc._iso_now()}) \
            .eq("id", task_id).eq("user_id", user_id).eq("status", "open").execute()
    except Exception as exc:
        logger.error(f"[replies] could not close unconfirmed task {task_id} of {user_id}: {type(exc).__name__}")


# ── How it ended ──────────────────────────────────────────────────────────────

async def set_outcome(user_id: str, contact_id, body: dict, tz_hint: Optional[str] = None) -> dict:
    """How the conversation ended, or null to clear it. An outcome closes the
    card. {"contact"}."""
    body = body if isinstance(body, dict) else {}
    outcome = body.get("outcome")
    if outcome is not None and outcome not in OUTCOMES:
        raise _error(422, "bad_outcome", BAD_OUTCOME)
    card = await svc._card_or_404(user_id, contact_id)
    fields = {"outcome": outcome}
    if outcome is not None:
        fields["stage"] = "closed"
    saved = await asyncio.to_thread(svc._update_card, user_id, card["id"], fields)
    if not saved:
        raise _error(404, "no_contact", NO_CONTACT)
    tz = await asyncio.to_thread(svc._resolve_tz, user_id, tz_hint)
    return {"contact": await asyncio.to_thread(_contact, user_id, card["id"], tz) or svc.contact_payload(saved, tz)}


# ── Check-ins, and what the board counts ──────────────────────────────────────

def check_ins(user_id: str, tz: Optional[str], cards: Optional[list] = None) -> int:
    """A check-in task, once per reply, for a card that heard back, got an
    owed message from the student, and has been quiet for CHECK_IN_DAYS since
    (no reply pasted after it). Never while the card has a task open, and
    never after a "not now" (its write-again is the one message). Due today, with no draft: the student redrafts
    or writes it. Sync; the number made. Raises when the tasks cannot be read
    (board_counts catches it)."""
    if cards is None:
        cards = (_sb().from_("outreach_contacts").select("*").eq("user_id", user_id).eq("stage", "heard_back")
                 .limit(500).execute().data or [])
    quiet = [c for c in cards if c.get("stage") == "heard_back" and c.get("id")]
    if not quiet:
        return 0
    rows = _sb().from_("outreach_tasks").select("*").eq("user_id", user_id).limit(1000).execute().data or []
    now, today, made = svc._now(), svc._local_today(tz), 0
    newest_reply: dict[str, dict] = {}

    def newest_of(contact_id: str) -> dict:
        if not newest_reply:
            for r in (_sb().from_("outreach_replies").select("id, contact_id, kind, created_at").eq("user_id", user_id)
                      .order("created_at", desc=True).limit(1000).execute().data or []):
                newest_reply.setdefault(r["contact_id"], r)
            newest_reply.setdefault("", {})        # read once, even when there are none
        return newest_reply.get(contact_id) or {}

    for card in quiet:
        mine = [t for t in rows if t.get("contact_id") == card["id"]]
        if any(t.get("status") == "open" for t in mine):
            continue                     # something is still owed or waited for (write again in May, apply)
        if any(t.get("kind") == "write_again" for t in mine):
            continue                     # "try again later": one message on their date, then stop
        sent = [s for s in (svc._instant(t.get("sent_at")) for t in mine if t.get("kind") in MESSAGE_KINDS) if s]
        if not sent:
            continue
        last_owed = max(sent)
        heard = svc._instant(card.get("last_reply_at"))
        if heard and heard > last_owed:
            continue                     # they wrote again: what is owed now is the new reply's
        if now - last_owed < timedelta(days=CHECK_IN_DAYS):
            continue
        since = heard or last_owed - timedelta(days=3650)
        if any(t.get("kind") == "check_in" and (svc._instant(t.get("created_at")) or now) > since for t in mine):
            continue                     # once per reply
        latest = newest_of(card["id"])
        if latest.get("kind") == "not_now":
            continue                     # they asked the student to wait
        if _insert_task({"user_id": user_id, "contact_id": card["id"], "reply_id": latest.get("id"),
                         "kind": "check_in", "status": "open", "due_on": today.isoformat(), "subject": "",
                         "body": "", "attach": "none", "cc": None, "to_contact_id": None}):
            made += 1
    if made:
        logger.info(f"[replies] {made} check-ins suggested for {user_id}")
    return made


def board_counts(user_id: str, tz: Optional[str], cards: Optional[list] = None) -> tuple[int, int]:
    """(open tasks, open tasks due today or earlier) for status, after any
    check-in owed is made. Sync, and never raises: (0, 0) when the tasks
    cannot be read, since the board must still open."""
    try:
        check_ins(user_id, tz, cards)
    except Exception as exc:
        logger.warning(f"[replies] could not suggest check-ins for {user_id}: {type(exc).__name__}")
    try:
        rows = (_sb().from_("outreach_tasks").select("id, status, due_on").eq("user_id", user_id)
                .eq("status", "open").limit(1000).execute().data or [])
    except Exception as exc:
        logger.warning(f"[replies] could not count the tasks of {user_id}: {type(exc).__name__}")
        return 0, 0
    today = svc._local_today(tz)
    due = sum(1 for r in rows if (_day(r.get("due_on")) or today) <= today)
    return len(rows), due

