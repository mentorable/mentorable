"""
Beaker's service: the database, the unit accounting, and the order of checks
around every model call and every send. discover.py, facts.py, reach.py,
research.py and draft.py make the model calls and know nothing of the
database; match.py holds the rules for who is within the student's reach;
google.py talks to Gmail; usage.py keeps the budgets; queue.py owns the emails
approved with "Send all" and sends them through send() here, and
replies_service.py owns the replies a student pastes and the tasks they leave,
whose owed messages go through send_owed() here (the same checks, caps and
ledger, kind "reply" in the first email's thread). The endpoints in
app/routers/agents.py only translate HTTP and SSE.

Every query filters on user_id as well as the row id: the backend runs as the
service role, which bypasses RLS, so that filter is the only thing keeping one
student's request away from another student's rows. The Supabase client is
blocking, so every call from async code goes through asyncio.to_thread.
Nothing here logs a name, an address, a goal or an email's words: counts, ids
and error types only.

The units (registry.py): a find is one search pass for a goal, a draft is one
person researched and written to, a write is a rewrite, a nudge is a follow-up
draft, and a send is one email through Gmail (send per UTC day, send_total for
first emails over the whole demo). Every unit is taken before the paid work it
pays for, so two clicks cannot share one, and given back at most once, only
when that work failed.

A find (outreach_finds) turns a goal, what the student would ask for and their
age band into up to 60 real people within their reach (discover.py, match.py):
  searching  spent; discover.py is running
  ready      the candidates are saved and wait for the student's picks
  drafting   a batch is running (or one died with picks still to draft)
  done       a batch finished with at least one draft
  refunded   the search failed, ran out of time, or kept fewer than
             FIND_KEEP_MIN people, and the find went back
  failed     closed, but the refund itself could not be written
A find nobody can finish (the process stopped mid-search) is closed and given
back once it is STUCK_AFTER old, by the status call or the student's next
find; closing is conditional on the row still searching, so it goes back once.

A batch drafts the student's picks from one ready find: one draft unit per
pick, all spent before any work, then each pick researched (facts.py) and
drafted (draft.write_batch_draft) DRAFT_PARALLEL at a time, the first pick's
draft call going first so the others reuse its cached prompt. Each pick that
lands is a card on the board at once; each one that fails gives its draft
back. Past BATCH_DEADLINE, or when the stream's task is cancelled, the picks
still running are stopped, any card already being saved is waited for, and
every pick without a card gives its draft back. One batch at a time per find
(a lock on the find), so a double click cannot draft the same picks twice. At
most match.PER_DEPARTMENT people of one department are written to from a find.
Someone whose own page shows they are out of reach is left out and their draft
goes back outright; the find remembers it, so they are never researched again.
A batch may run longer than STUCK_AFTER, so it touches its find every
BEAT_EVERY: the sweep settles only one nobody is running. When it settles, each
unsent draft gets its flags: what to look at before sending.

A try (outreach_tries) is one named person, start to finish, and costs one
draft. It is spent before any paid work.
  open      spent, and waiting on the student: a pick from the look-alikes,
            a go-ahead for someone very well known, or (from before pass 1) an
            answer to Beaker's one question
  drafted   the draft was delivered on a card; never refunded after this
  refunded  the research failed, the person could not be found, the draft
            could not be written, the run passed its deadline, or the try was
            left where nobody could finish it, and the draft went back
Picking from the look-alikes costs nothing more, and neither does the
go-ahead: the research is already on a card, waiting. Every run has an overall
deadline (RUN_DEADLINE); one that passes it ends with a "timed_out" error and
the draft given back. A try nobody can finish is closed and given back when
the status call or the student's next start sees it: one with nothing to pick
or answer (the process stopped mid-run) once it is STUCK_AFTER old, and any
open try once it is OPEN_FOR old. Closing is conditional on the row still
being open, so a try is given back at most once, and "given back" is only
said when the refund really went through.

Rewrites take a "write", and follow-up drafts a "nudge", from the student's
budget before the model is called and do not give it back when the model fails
(registry.py), except a follow-up of the whole list, which the page asks for by
itself: there the nudge goes back and the card's own use stays counted. Their result is only saved on a card nobody has sent or
rewritten meanwhile, and a card waiting in the send queue takes neither.

A send runs its checks in the contract's order: Gmail, content, address, one
first email per address (or the follow-up rules), then the caps: the lifetime
cap on first emails, then the daily cap. The checks before the caps
(_email_of, _allowed_to_send) are the ones "Send all" runs too, on every card
before it queues any. The daily cap is counted per UTC
day, for the student and for the Gmail address it goes out from (a second
Mentorable account on the same Gmail does not start it over), and the
one-first-email rule holds per student and per Gmail address on the
recipient's canonical address (case, a "+tag" and Gmail's dots do not make a
new person). The outreach_sends row is written before Gmail is called, so the
unique indexes turn a double click into "already emailed". When Gmail
refuses, the row is removed and the send units given back; when Gmail may have
sent it anyway (the answer was lost, or Gmail failed while answering), all are
kept, so a retry cannot send a second first email.

Events for the page's checklist go through `emit`. Everything a request can be
refused for is checked before the first event, so the router can still answer
those with a plain HTTP error; after it, every outcome is a final event.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
import uuid
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from typing import Optional
from zoneinfo import ZoneInfo

from app.db.supabase import get_supabase
from app.nodes.agents import screen
from app.nodes.agents import google, usage
from app.nodes.agents.google import GoogleError
from app.nodes.agents.outreach import discover, facts, match, reach
from app.nodes.agents.outreach import draft as writer
# queue.py and replies_service.py import this module too, so neither uses
# the other while importing.
from app.nodes.agents.outreach import queue as outbox
from app.nodes.agents.outreach import replies_service as owed
from app.nodes.agents.names import research_record
from app.nodes.agents.outreach import research, voices
from app.nodes.agents.outreach.draft import DraftFailed
from app.nodes.agents.outreach.research import Emit, progress_line
from app.nodes.agents.registry import get_agent
from app.nodes.common import student_context, valid_zone

logger = logging.getLogger(__name__)

AGENT = "outreach"

REWRITES_PER_CARD = 3
FOLLOWUP_DRAFTS_PER_CARD = 3
FOLLOWUPS_PER_CARD = 2
FOLLOWUP_AFTER_DAYS = 7
FOLLOWUP_PARALLEL = 4          # follow-ups drafted at once for the whole list
FOLLOWUP_BATCH_MAX = 50        # and at most this many in one go
FOLLOWUPS_DEADLINE = 240.0     # none is started after this; the ones running finish

GOAL_MIN, GOAL_MAX = 8, 300     # one limit everywhere, chat included
NOTE_MAX = 300
ANSWER_MAX = 600
MAX_AMBIGUOUS = 3
MAX_BODY_CHARS = 4000          # outreach_contacts.body
MAX_SUBJECT_CHARS = 200        # outreach_contacts.subject

# A find shows FIND_MIN to FIND_MAX people (discover.py's numbers); one that
# keeps fewer than FIND_KEEP_MIN is given back. A batch drafts at most
# PICK_MAX of them, DRAFT_PARALLEL at a time.
FIND_MIN, FIND_MAX = discover.FIND_MIN, discover.FIND_MAX
FIND_KEEP_MIN = discover.FIND_KEEP_MIN
PICK_MAX = 50
DRAFT_PARALLEL = 6
CANDIDATES_BYTES = 110000      # under outreach_finds.candidates' 120000 cap
PROGRAMS_BYTES = 7600          # and programs' 8000
DEPTH_ITEMS_MAX, DEPTH_ITEMS_BYTES = 8, 1900    # and depth_items' 8 and 2000

# How long a run may take in all (research, draft and every check), and when an
# open try or a searching find counts as one nobody will finish.
RUN_DEADLINE = 150.0           # one named person
FIND_DEADLINE = discover.FIND_DEADLINE   # discover.py, from the queries to the cleaned list
BATCH_DEADLINE = 900.0         # every pick of one batch, researched and drafted
BEAT_EVERY = 60.0              # how often a running batch touches its find, well inside STUCK_AFTER
CACHE_WAIT = 30.0              # the longest a pick waits for the first pick's cached prompt
STUCK_AFTER = timedelta(minutes=5)   # nothing to pick or answer: the run died
OPEN_FOR = timedelta(hours=1)        # anything still open this long

AGE_BANDS = ("under_16", "16_17", "18_plus")

# Personal mailboxes. A first email goes to one of these only when the research
# found that exact address on a page the search itself returned: a student
# typing a stranger's personal address is what the rails are there to stop.
# This is a soft rail (a personal domain of someone's own is not on any list),
# so it is broad: the providers below under any country domain (yahoo.fr,
# outlook.co.uk, hotmail.com.br), the exact domains after them, and the
# subdomains of the internet providers that hand out addresses per town.
FREE_MAIL_BRANDS = frozenset({
    "gmail", "googlemail", "yahoo", "ymail", "rocketmail", "hotmail", "outlook", "live", "msn", "windowslive",
    "aol", "icloud", "gmx", "yandex", "protonmail", "rediffmail", "naver", "hanmail", "libero", "btinternet",
    "bigpond", "sympatico", "rambler", "seznam", "t-online",
})
FREE_MAIL = frozenset({
    "me.com", "mac.com", "aim.com", "proton.me", "pm.me", "mail.com", "email.com", "usa.com", "myself.com",
    "zoho.com", "zohomail.com", "mail.ru", "bk.ru", "list.ru", "inbox.ru", "inbox.lv", "inbox.com", "ukr.net",
    "qq.com", "foxmail.com", "163.com", "126.com", "yeah.net", "sina.com", "sina.cn", "sohu.com", "aliyun.com",
    "daum.net", "nate.com", "rediff.com", "fastmail.com", "fastmail.fm", "hey.com", "tutanota.com", "tutanota.de",
    "tuta.io", "tuta.com", "hushmail.com", "posteo.de", "posteo.net", "mailbox.org", "startmail.com", "web.de",
    "mail.de", "orange.fr", "wanadoo.fr", "free.fr", "sfr.fr", "laposte.net", "virgilio.it", "tiscali.it",
    "alice.it", "wp.pl", "o2.pl", "onet.pl", "interia.pl", "abv.bg", "sky.com", "talktalk.net",
    "virginmedia.com", "blueyonder.co.uk", "ntlworld.com", "optusnet.com.au", "shaw.ca", "rogers.com",
    "telus.net", "videotron.ca", "bell.net", "comcast.net", "verizon.net", "att.net", "sbcglobal.net",
    "bellsouth.net", "pacbell.net", "prodigy.net", "ameritech.net", "flash.net", "snet.net", "cox.net",
    "charter.net", "spectrum.net", "earthlink.net", "mindspring.com", "juno.com", "netzero.net", "netzero.com",
    "frontier.com", "frontiernet.net", "windstream.net", "centurylink.net", "embarqmail.com", "q.com",
    "optonline.net", "optimum.net", "roadrunner.com", "twc.com", "mchsi.com", "suddenlink.net", "wowway.com",
    "hughes.net", "gci.net", "ptd.net",
})
FREE_MAIL_PARENTS = ("rr.com", "comcast.net", "verizon.net", "att.net", "charter.net", "cox.net")
_BRAND_DOMAIN = re.compile(r"(?P<brand>[a-z0-9-]+)\.(?:[a-z]{2,3}|(?:co|com|net|org)\.[a-z]{2})")
GMAIL_DOMAINS = frozenset({"gmail.com", "googlemail.com"})

# ── Copy (plain, no em dashes: the student reads every one) ───────────────────

NO_FINDS = ("You have used all your searches. Your board still works: add people by hand, or write to someone "
            "you have in mind.")
NO_DRAFTS = "You have used all the drafts this demo allows."
NO_WRITES = "You have used all the rewrites this demo allows. You can still edit the email yourself."
NO_NUDGES = "You have used all the follow-up drafts this demo allows. You can still write one yourself."
SEND_TOTAL_SPENT = "That's the {limit} emails this demo allows."
SEND_DAY_SPENT = "That's {limit} today. Send the rest tomorrow."
BUDGET_UNAVAILABLE = "Beaker couldn't check your limits just now. Try again in a minute."
TIMED_OUT = "Beaker took too long on this one and stopped."
TOO_SHORT = ("This email is already short, so Beaker cannot make it any shorter. "
             "Try another option, or edit it yourself.")
BUSY = "Beaker is already working on one for you. Give it a moment."
BATCH_BUSY = "Beaker is already writing these. Give it a moment."
SEARCH_FAILED = "Beaker could not finish searching just now. Please try again in a minute."
NO_CANDIDATES = "Beaker could not find enough people who fit that goal. Try describing it another way."
NOT_FOUND = "Beaker could not find enough about {name} to write an email with sources."
COULD_NOT_SAVE = "Beaker could not save its work just now. Please try again."
FIND_NOT_FOUND = "That search was not found."
FIND_NOT_READY = "Those people have already been written to. Start a new search to write to more."
BAD_PICKS = f"Pick 1 to {PICK_MAX} people from the list who do not have a draft yet."
ALREADY_EMAILED_PICK = "You have already emailed this address. Beaker sends one first email to each person."
SAME_ADDRESS_PICK = "Another pick in this batch has the same address, so Beaker wrote to it once."
GAVE_BACK = {"draft": " Your draft was given back.", "find": " Your search was given back."}
SERVER_ERROR = "Something went wrong. Try again."
TOO_MANY_IN_DEPARTMENT = (f"Beaker writes to at most {match.PER_DEPARTMENT} people in one department. "
                          "Untick one and try again.")
QUEUED = "This email is already waiting to be sent. Cancel it on the board first."
FROM_CHANGED = "Your connected Gmail changed. Check the address and press Send all again."
NO_ADDRESS = "There is no email address on this one yet."
VERY_WELL_KNOWN = ("{name} is very well known, so a reply to a high school student is unlikely. Beaker can look for "
                   "people doing similar work who are easier to reach.")
GO_AHEAD_FIRST = "Tell Beaker whether to write to them anyway."
LET_GO = "Beaker left this one out."
FLAG_REASONS = {
    "no_address": "Beaker found no address it could check for this one.",
    "team_inbox": "This goes to a shared inbox, so it may take longer to reach the right person.",
    "one_fact": "Beaker could check only one fact about them.",
    "no_claims": "Beaker could not tie what this one says about them to a page it read. Read it before it goes.",
    "shared_phrase": "Much of this one reads the same as another email on your list.",
}


class AgentError(Exception):
    """An expected refusal, with the HTTP status and a message for the student.
    extra: more the page needs beside them (a reply's flags_said), sent with
    the error and message."""

    def __init__(self, status: int, code: str, message: str, extra: Optional[dict] = None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.extra = extra or {}


# ── Small helpers ─────────────────────────────────────────────────────────────

def _sb():
    return get_supabase()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso_now() -> str:
    return _now().isoformat()


def _first(rows):
    return rows[0] if rows else None


def _int(value, default: int = 0) -> int:
    if isinstance(value, bool):
        return default
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _clip(value, limit: int) -> str:
    """The student's own words on one line, cut to `limit`, never rewritten."""
    if not isinstance(value, str):
        return ""
    return " ".join(value.split())[:limit].strip()


def _uuid(value, code: str, message: str) -> str:
    try:
        return str(uuid.UUID(str(value)))
    except (ValueError, TypeError, AttributeError):
        raise AgentError(404, code, message)


def _instant(value) -> Optional[datetime]:
    if not value:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def _zone(tz_name: Optional[str]) -> ZoneInfo:
    return ZoneInfo(valid_zone(tz_name) or "UTC")


def _local_today(tz_name: Optional[str]) -> date:
    return _now().astimezone(_zone(tz_name)).date()


def _local_date(moment: datetime, tz_name: Optional[str]) -> date:
    return moment.astimezone(_zone(tz_name)).date()


def _day_label(d: date) -> str:
    return f"{d:%B} {d.day}"


def _research_of(row: dict) -> dict:
    research_data = (row or {}).get("research")
    return research_data if isinstance(research_data, dict) else {}


def _last_sent(row: dict) -> Optional[datetime]:
    """When the last email on this card went out, by Gmail or by hand."""
    row = row or {}
    return _instant(row.get("last_sent_at")) or _instant(row.get("sent_at")) or _instant(row.get("manual_sent_at"))


def _free_mail(address: str) -> bool:
    """A personal mailbox provider's address (see FREE_MAIL)."""
    domain = str(address or "").rsplit("@", 1)[-1].strip().lower().rstrip(".")
    if domain.rsplit(".", 1)[-1] in ("edu", "gov", "mil"):
        return False
    if domain in FREE_MAIL or any(domain.endswith("." + parent) for parent in FREE_MAIL_PARENTS):
        return True
    brand = _BRAND_DOMAIN.fullmatch(domain)
    return bool(brand and brand.group("brand") in FREE_MAIL_BRANDS)


def _recipient_key(address) -> str:
    """One key per mailbox, for the one-first-email rule: lowercase, without a
    "+tag" (mlee+2@usf.edu reaches mlee@usf.edu at most schools and companies),
    and for Gmail without the dots it ignores. Never what the email is sent to."""
    text = str(address or "").strip().lower()
    local, at, domain = text.rpartition("@")
    if not at:
        return text
    local = local.split("+", 1)[0] or local
    if domain in GMAIL_DOMAINS:
        local, domain = local.replace(".", "") or local, "gmail.com"
    return f"{local}@{domain}"


def _limit(kind: str) -> int:
    return get_agent(AGENT).budgets[kind][1]


def _resolve_tz(user_id: str, hint: Optional[str]) -> Optional[str]:
    """The student's zone, for the dates they see (a follow-up's due day): the
    stored one wins, and the browser's is saved the first time we see one.
    Budgets never use it (they count in UTC). None means UTC."""
    try:
        stored = usage.student_tz(user_id)
    except Exception as exc:                        # a date is not worth a 500 after a paid draft
        logger.warning(f"[outreach] could not read the time zone for {user_id}: {exc}")
        stored = None
    if stored:
        return stored
    hinted = valid_zone(hint)
    if hinted:
        try:
            _sb().from_("profiles").update({"timezone": hinted}).eq("id", user_id).execute()
        except Exception as exc:
            logger.warning(f"[outreach] could not save the time zone for {user_id}: {exc}")
    return hinted


def _stored_zone(user_id: str) -> Optional[str]:
    """The saved zone, or None (UTC) when it cannot be read."""
    try:
        return usage.student_tz(user_id)
    except Exception as exc:
        logger.warning(f"[outreach] could not read the time zone for {user_id}: {exc}")
        return None


def _reset_label(tz_name: Optional[str]) -> str:
    """When the daily cap starts over (midnight UTC), in the student's own time:
    "8 PM today", "12 AM tomorrow"."""
    reset = (_now() + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    local = reset.astimezone(_zone(tz_name))
    clock = local.strftime("%I:%M %p").lstrip("0").replace(":00 ", " ")
    return f"{clock} {'today' if local.date() == _local_today(tz_name) else 'tomorrow'}"


def _full_name(user_id: str) -> str:
    """The student's name as it goes on the From line: no control characters,
    which a mail header cannot carry."""
    rows = _sb().from_("profiles").select("full_name").eq("id", user_id).limit(1).execute().data or []
    name = (_first(rows) or {}).get("full_name")
    return _clip(re.sub(r"[\x00-\x1f\x7f]", " ", name) if isinstance(name, str) else "", 80)


# One flow at a time per student (a find or a named draft), one batch at a time
# per find, and one send at a time per card. The service runs as a single
# process (render.yaml), so this in-process guard is enough to stop a double
# click spending twice; the database still guards the money and the
# one-first-email rule on its own.
_WORKING: set[str] = set()
_SENDING: set[tuple[str, str]] = set()
# The picks of a running batch that failed, by find id then index, with the
# message the student sees. Only while the batch runs: after it a failed pick
# simply has no card (its draft went back).
_FAILURES: dict[str, dict[int, str]] = {}


@contextmanager
def _busy(key: str, message: str = BUSY):
    if key in _WORKING:
        raise AgentError(409, "busy", message)
    _WORKING.add(key)
    try:
        yield
    finally:
        _WORKING.discard(key)


def _batch_key(find_id: str) -> str:
    return f"find:{find_id}"


# ── The payload the page gets ─────────────────────────────────────────────────

HIDDEN_COLUMNS = ("user_id", "research")


def _next_followup_on(row: dict, tz_name: Optional[str]) -> Optional[date]:
    """The first day a follow-up may go, or None: nothing sent, or both sent."""
    last = _last_sent(row)
    if not last or _int(row.get("follow_ups_sent")) >= FOLLOWUPS_PER_CARD:
        return None
    return _local_date(last, tz_name) + timedelta(days=FOLLOWUP_AFTER_DAYS)


def _live_flags(row: dict) -> list[dict]:
    """The card's flags that still hold: an address the student has added
    since clears "no address"."""
    flags = row.get("flags") if isinstance(row.get("flags"), list) else []
    return [f for f in flags if isinstance(f, dict) and not (f.get("kind") == "no_address" and row.get("email"))]


def _queue_note(row: dict, waiting: Optional[dict]) -> Optional[dict]:
    """What the card says about the send queue, from its newest row there: one
    still on its way, or one that failed and has not been sent since."""
    if not waiting or waiting.get("status") not in (*outbox.LIVE, "failed"):
        return None
    if waiting["status"] == "failed":
        sent, queued = _last_sent(row), _instant(waiting.get("created_at"))
        if sent and queued and sent > queued:
            return None
    return {"status": waiting["status"], "send_after": waiting.get("send_after"), "message": waiting.get("message")}


def contact_payload(row: dict, tz_name: Optional[str] = None, waiting: Optional[dict] = None) -> dict:
    """A card as the page sees it: every column except user_id and research,
    plus what is left of each per-card allowance. tz_name only sets the day
    next_followup_on falls on (UTC when not given); waiting is the card's
    newest row in the send queue."""
    row = row or {}
    out = {k: v for k, v in row.items() if k not in HIDDEN_COLUMNS}
    verified = _research_of(row).get("verified_email")
    email = row.get("email")
    out["email_verified"] = bool(isinstance(email, str) and isinstance(verified, str) and verified.strip()
                                 and email.strip().lower() == verified.strip().lower())
    out["rewrites_left"] = max(0, REWRITES_PER_CARD - _int(row.get("rewrites_used")))
    out["followup_drafts_left"] = max(0, FOLLOWUP_DRAFTS_PER_CARD - _int(row.get("followup_drafts_used")))
    out["followups_left"] = max(0, FOLLOWUPS_PER_CARD - _int(row.get("follow_ups_sent")))
    due = _next_followup_on(row, tz_name)
    out["next_followup_on"] = due.isoformat() if due else None
    out["flags"] = _live_flags(row)
    out["queue"] = _queue_note(row, waiting)
    # How it ended, and what replies left on it (20261223_beaker_replies.sql);
    # missing on a row read before that migration.
    for column, empty in (("outcome", None), ("flagged", False), ("meeting_on", None), ("referred_by", None),
                          ("last_reply_at", None)):
        out.setdefault(column, empty)
    out["flagged"] = bool(out["flagged"])
    return out


def _awaits_go_ahead(try_row: dict, card: Optional[dict]) -> bool:
    """Whether an open try waits on "write to them anyway?" (its card holds
    the research on someone out of reach), not on an older question."""
    return bool(try_row.get("pending_question") and (card or {}).get("reach") == match.OUT_OF_REACH)


def _try_payload(row: dict, card: Optional[dict] = None) -> dict:
    return {
        "id": row["id"], "mode": row.get("mode"), "goal": row.get("goal") or "",
        "candidates": row.get("candidates") if isinstance(row.get("candidates"), list) else [],
        "pending_question": row.get("pending_question"), "contact_id": row.get("contact_id"),
        "reach": _awaits_go_ahead(row, card),
    }


def _card_index(row: dict) -> Optional[int]:
    """Which candidate of its find a batch card was drafted for (kept in its
    research, which the page never sees). None for any other card."""
    index = _research_of(row).get("find_index")
    return index if isinstance(index, int) and not isinstance(index, bool) and index >= 0 else None


def _sent(row: dict) -> bool:
    return bool((row or {}).get("sent_at") or (row or {}).get("manual_sent_at"))


def _list(value) -> list:
    return value if isinstance(value, list) else []


def find_payload(row: dict, contacts: Optional[list] = None) -> dict:
    """A find as the page sees it. default_picks are the people who start
    ticked. cards, keyed by the candidate's index: one
    per card drafted from this find ("drafted" while it holds an email, with
    "sent" once it went out and "verified" while it has an address), and,
    only while a batch runs, the picks that failed in it ("failed", with the
    message)."""
    row = row or {}
    cards: dict[str, dict] = {}
    for card in contacts or []:
        index = _card_index(card) if isinstance(card, dict) else None
        if index is None or not card.get("id"):
            continue
        has_body = bool(str(card.get("body") or "").strip())
        cards[str(index)] = {
            "contact_id": card["id"], "status": "drafted" if has_body else (card.get("stage") or "drafted"),
            "address_kind": card.get("address_kind"), "message": "", "sent": _sent(card),
            "verified": bool(card.get("email")), "flags": _live_flags(card),
        }
    drafted = set(cards)
    for index, message in (_FAILURES.get(str(row.get("id"))) or {}).items():
        cards.setdefault(str(index), {"contact_id": None, "status": "failed", "address_kind": None,
                                      "message": message, "sent": False, "verified": False, "flags": []})
    candidates = [c for c in _list(row.get("candidates")) if isinstance(c, dict)]
    open_to = [c for c in candidates if str(c.get("index")) not in drafted and c.get("reach") != match.OUT_OF_REACH]
    return {
        "id": row.get("id"), "status": row.get("status"), "goal": row.get("goal") or "",
        "purpose_hint": row.get("purpose_hint"),
        # NULL or missing on a find from before v3.
        "ask": row.get("ask"), "age_band": row.get("age_band"), "depth": row.get("depth"),
        "depth_items": _list(row.get("depth_items")),
        "programs": [p for p in _list(row.get("programs")) if isinstance(p, dict)],
        "default_picks": match.default_picks(open_to, PICK_MAX),
        "candidates": candidates,
        "cards": cards,
    }


# ── Status ────────────────────────────────────────────────────────────────────

def _gmail_status(user_id: str) -> dict:
    configured = google.is_configured()
    try:
        conn = google.connection(user_id)
    except Exception as exc:
        logger.warning(f"[outreach] could not read the Gmail connection for {user_id}: {exc}")
        conn = None
    return {"configured": configured, "connected": bool(conn), "email": (conn or {}).get("email")}


async def gmail_status(user_id: str) -> dict:
    """{"configured", "connected", "email"} (section 4.7)."""
    return await asyncio.to_thread(_gmail_status, user_id)


def _find_row(user_id: str, find_id: str) -> Optional[dict]:
    return _first(
        _sb().from_("outreach_finds").select("*").eq("id", find_id).eq("user_id", user_id)
        .limit(1).execute().data or []
    )


def _find_cards(user_id: str, find_id: str) -> list[dict]:
    return (_sb().from_("outreach_contacts").select("*").eq("user_id", user_id).eq("find_id", find_id)
            .execute().data or [])


def _open_find(user_id: str) -> Optional[dict]:
    """The newest find still waiting on picks or being drafted, as the page
    sees it, or None."""
    row = _first(
        _sb().from_("outreach_finds").select("*").eq("user_id", user_id).in_("status", ["ready", "drafting"])
        .order("created_at", desc=True).limit(1).execute().data or []
    )
    return find_payload(row, _find_cards(user_id, row["id"])) if row else None


async def status(user_id: str, tz_hint: Optional[str]) -> dict:
    """What the board and the flow need before anything is spent. Settles any
    try or find nobody can finish first, so what it shows is spendable.
    open_find is the newest find still waiting on picks or being drafted;
    open_try the newest named-person try still open; queue the emails on their
    way (queue.py)."""
    def load() -> dict:
        tz = _resolve_tz(user_id, tz_hint)  # saved the first time, for the dates the page shows
        if user_id not in _WORKING:        # a run in progress owns its try or its find
            _sweep_tries(user_id)
            _sweep_finds(user_id)
        latest = _first(
            _sb().from_("outreach_tries").select("*").eq("user_id", user_id).eq("status", "open")
            .order("created_at", desc=True).limit(1).execute().data or []
        )
        cards = (_sb().from_("outreach_contacts").select("*").eq("user_id", user_id).order("position")
                 .limit(500).execute().data or [])
        queue_rows = outbox.rows_of(user_id)
        waiting = outbox.newest_by_card(queue_rows)
        tried = next((c for c in cards if latest and c.get("id") == latest.get("contact_id")), None)
        # Settles any check-in owed first (replies_service.check_ins), so the
        # counts include it. Never raises: the board opens without them.
        tasks_open, tasks_due = owed.board_counts(user_id, tz, cards)
        return {
            "finds_left": usage.left(user_id, AGENT, "find"),
            "drafts_left": usage.left(user_id, AGENT, "draft"),
            "sends_left_today": usage.left(user_id, AGENT, "send"),
            "sends_left_total": usage.left(user_id, AGENT, "send_total"),
            "writes_left": usage.left(user_id, AGENT, "write"),
            "nudges_left": usage.left(user_id, AGENT, "nudge"),
            "reads_left": usage.left(user_id, AGENT, "read"),
            "replies_left": usage.left(user_id, AGENT, "reply"),
            "tasks_open": tasks_open,
            "tasks_due": tasks_due,
            "limits": {
                "rewrites_per_card": REWRITES_PER_CARD,
                "followup_drafts_per_card": FOLLOWUP_DRAFTS_PER_CARD,
                "followups_per_card": FOLLOWUPS_PER_CARD,
                "followup_after_days": FOLLOWUP_AFTER_DAYS,
                "max_words": voices.MAX_WORDS,
                "pick_max": PICK_MAX,
                "per_department": match.PER_DEPARTMENT,
                "reply_max": owed.REPLY_MAX,
                "redrafts_per_task": owed.REDRAFTS_PER_TASK,
                "attach_max": google.ATTACH_MAX,
            },
            "gmail": _gmail_status(user_id),
            "open_find": _open_find(user_id),
            "open_try": _try_payload(latest, tried) if latest else None,
            "followups_due": sum(_followup_due(c, waiting.get(c.get("id")), tz) for c in cards),
            "queue": outbox.payload(queue_rows, {c.get("id"): c.get("name") for c in cards}),
            "contacts": [contact_payload(c, tz, waiting.get(c.get("id"))) for c in cards],
        }
    return await asyncio.to_thread(load)


# ── Units, and the tries of the named-person path ─────────────────────────────

def _require_enabled() -> None:
    if not get_agent(AGENT).enabled:
        raise AgentError(404, "not_available", "Beaker is not available right now.")


async def _spend(user_id: str, kind: str) -> bool:
    """Take one unit of a budget. False when it is spent; a 503 when it cannot
    be checked (a limit the student has not reached is never reported spent)."""
    try:
        return await asyncio.to_thread(usage.spend, user_id, AGENT, kind)
    except usage.Unavailable:
        raise AgentError(503, "budget_unavailable", BUDGET_UNAVAILABLE)


async def _spend_draft(user_id: str) -> None:
    """One draft, for a named person (a batch spends its own, one per pick)."""
    if not await _spend(user_id, "draft"):
        raise AgentError(429, "NO_DRAFTS", NO_DRAFTS)


async def _spend_call(user_id: str, kind: str) -> None:
    """A rewrite ("write") or a follow-up draft ("nudge"): one paid model
    call, not given back when the model fails (see registry.py, and followup
    for the one exception)."""
    if not await _spend(user_id, kind):
        raise AgentError(409, "no_writes", NO_WRITES if kind == "write" else NO_NUDGES)


def _refund_call(user_id: str, kind: str) -> None:
    usage.refund(user_id, AGENT, kind)


def _give_back_unit(user_id: str, kind: str) -> bool:
    """Give back the find or draft of a paid run that did not land. True only
    when it really went back.

    Each give-back is counted first, in a budget of its own that is never
    given back ("find_back", "draft_back", registry.py). Once that is spent
    the unit stays spent: a goal nobody fits, a name that does not exist or a
    pick that always fails would otherwise be a free search (and model calls)
    every time it was repeated. A count that cannot be read holds nothing
    back: a limit that could not be checked is not a limit reached. Sync (two
    database calls): async callers use asyncio.to_thread."""
    try:
        if not usage.bump(user_id, AGENT, f"{kind}_back").get("allowed"):
            logger.info(f"[outreach] {user_id} has no {kind} give-backs left; the {kind} stays spent")
            return False
    except usage.Unavailable:
        pass
    return usage.refund(user_id, AGENT, kind)


async def _new_try(user_id: str, *, mode: str, goal: str) -> dict:
    """The ledger row for a try just spent. If it cannot be written the draft
    goes straight back: nothing was done with it."""
    def insert():
        return _first(_sb().from_("outreach_tries").insert({
            "user_id": user_id, "mode": mode, "goal": goal, "status": "open", "updated_at": _iso_now(),
        }).execute().data or [])
    try:
        row = await asyncio.to_thread(insert)
    except Exception as exc:
        logger.error(f"[outreach] could not record a try for {user_id}: {type(exc).__name__}")
        row = None
    if not row:
        await asyncio.to_thread(usage.refund, user_id, AGENT, "draft")
        raise AgentError(500, "server_error", SERVER_ERROR)
    return row


def _try_row(user_id: str, try_id: str) -> Optional[dict]:
    return _first(
        _sb().from_("outreach_tries").select("*").eq("id", try_id).eq("user_id", user_id)
        .limit(1).execute().data or []
    )


async def _open_try(user_id: str, raw_id) -> dict:
    try_id = _uuid(raw_id, "no_try", "That outreach was not found.")
    row = await asyncio.to_thread(_try_row, user_id, try_id)
    if not row:
        raise AgentError(404, "no_try", "That outreach was not found.")
    if row.get("status") != "open" or row.get("mode") != "person":
        # A goal's try is from before finds: its shortlist cannot be picked from.
        raise AgentError(409, "try_closed", "That outreach is already finished. Start a new one.")
    return row


def _update_open_try(user_id: str, try_id: str, fields: dict) -> bool:
    """Change a try that is still open. False when it is not (or the write failed)."""
    try:
        rows = _sb().from_("outreach_tries").update({**fields, "updated_at": _iso_now()}) \
            .eq("id", try_id).eq("user_id", user_id).eq("status", "open").execute().data
    except Exception as exc:
        logger.error(f"[outreach] could not update try {try_id} for {user_id}: {exc}")
        return False
    return bool(rows)


def _error(code: str, message: str, refunded: bool, unit: str = "draft") -> dict:
    """The final error event; says the unit was given back only when it was."""
    return {"type": "error", "error": code, "message": message + (GAVE_BACK[unit] if refunded else ""),
            "refunded": refunded}


def _drop_card(user_id: str, contact_id: str) -> None:
    """Remove the to_contact card a refunded try left, unless the student has
    written in it since."""
    try:
        _sb().from_("outreach_contacts").delete().eq("id", contact_id).eq("user_id", user_id) \
            .eq("stage", "to_contact").eq("body", "").eq("notes", "").execute()
    except Exception as exc:
        logger.warning(f"[outreach] could not remove card {contact_id} for {user_id}: {exc}")


def _close_try(user_id: str, try_id: str, drop_card: Optional[str] = None) -> bool:
    """End an open try without a draft: mark it refunded and give its draft back.
    Only the call that closes the row refunds it, so a unit never goes back
    twice (a run, the status sweep and a timeout can all reach the same try).
    A close that cannot be written refunds nothing: the try stays open and the
    sweep settles it later. True only when the unit really went back; the
    research card goes only then (a student who still pays for it keeps it)."""
    try:
        rows = _sb().from_("outreach_tries").update({
            "status": "refunded", "pending_question": None, "updated_at": _iso_now(),
        }).eq("id", try_id).eq("user_id", user_id).eq("status", "open").execute().data
    except Exception as exc:
        logger.error(f"[outreach] could not close try {try_id} for {user_id}: {exc}")
        return False
    if not rows:
        return False
    refunded = _give_back_unit(user_id, "draft")
    if refunded and drop_card:
        _drop_card(user_id, drop_card)
    return refunded


async def _give_back(user_id: str, try_id: str, code: str, message: str, *,
                     drop_card: Optional[str] = None) -> dict:
    """Close the try and give it back (_close_try). The final error event for
    the page, which says "given back" only when it was."""
    refunded = await asyncio.to_thread(_close_try, user_id, try_id, drop_card)
    return _error(code, message, refunded)


def _stuck(row: dict, now: datetime) -> bool:
    """An open try nobody can finish: nothing to pick or answer once it is
    STUCK_AFTER old (the run that owned it is gone), or anything at OPEN_FOR."""
    touched = _instant(row.get("updated_at")) or _instant(row.get("created_at"))
    if touched is None:
        return False
    age = now - touched
    if age >= OPEN_FOR:
        return True
    candidates = row.get("candidates")
    resumable = bool(row.get("pending_question")) or (isinstance(candidates, list) and bool(candidates))
    return not resumable and age >= STUCK_AFTER


def _sweep_tries(user_id: str) -> int:
    """Close and give back the student's open tries nobody can finish. Called
    by status (when no run of theirs is in progress) and by every start (under
    the student's lock). Never raises; the number given back."""
    try:
        rows = (_sb().from_("outreach_tries").select("*").eq("user_id", user_id).eq("status", "open")
                .execute().data or [])
    except Exception as exc:
        logger.warning(f"[outreach] could not check the open tries of {user_id}: {exc}")
        return 0
    now, settled = _now(), 0
    for row in rows:
        if _stuck(row, now):
            logger.info(f"[outreach] try {row.get('id')} of {user_id} was left open; giving it back")
            settled += bool(_close_try(user_id, row["id"], row.get("contact_id")))
    return settled


async def _sweep(user_id: str) -> None:
    await asyncio.to_thread(_sweep_tries, user_id)


async def _in_time(user_id: str, try_id: str, work) -> dict:
    """Await a run's work within RUN_DEADLINE. Past it the work is stopped (the
    model calls with it) and the try given back: a stalled model must not keep
    the try and the student's lock for as long as the client's own timeouts."""
    try:
        return await asyncio.wait_for(work, RUN_DEADLINE)
    except asyncio.TimeoutError:
        logger.warning(f"[outreach] a run for {user_id} passed {RUN_DEADLINE:.0f} s; stopping it")
    try:
        row = await asyncio.to_thread(_try_row, user_id, try_id)
        if row and row.get("status") == "drafted" and row.get("contact_id"):
            # It finished just as time ran out: the draft is on the board.
            card = await asyncio.to_thread(_card_row, user_id, row["contact_id"])
            if card:
                tz = await asyncio.to_thread(_stored_zone, user_id)
                return {"type": "draft", "contact": contact_payload(card, tz)}
    except Exception as exc:
        logger.warning(f"[outreach] could not read try {try_id} after its deadline: {exc}")
        row = None
    return await _give_back(user_id, try_id, "timed_out", TIMED_OUT, drop_card=(row or {}).get("contact_id"))


# ── Reading the request ───────────────────────────────────────────────────────

def _goal(body: dict) -> str:
    goal = _clip(body.get("goal"), 1000)
    if not GOAL_MIN <= len(goal) <= GOAL_MAX:
        raise AgentError(400, "bad_goal", f"Describe your goal in {GOAL_MIN} to {GOAL_MAX} characters.")
    return goal


def _choices(body: dict) -> dict:
    purpose = body.get("purpose")
    if not voices.valid_purpose(purpose):
        raise AgentError(422, "bad_purpose", "Pick what you would like from this person.")
    voice = body.get("voice")
    length = body.get("length")
    return {
        "purpose": purpose,
        "voice": voice if voices.valid_voice(voice) else voices.DEFAULT_VOICE,
        "length": length if voices.valid_length(length) else voices.DEFAULT_LENGTH,
        "student_note": _clip(body.get("student_note"), NOTE_MAX),
    }


def _batch_choices(body: dict) -> dict:
    """A batch's details, asked once for every pick: the purpose (required),
    the voice and length (defaults when missing), and the student's note."""
    purpose = body.get("purpose")
    if not voices.valid_purpose(purpose):
        raise AgentError(400, "bad_purpose", "Pick what you would like from these people.")
    voice = body.get("voice")
    length = body.get("length")
    note = body.get("note") if isinstance(body.get("note"), str) else body.get("student_note")
    return {
        "purpose": purpose,
        "voice": voice if voices.valid_voice(voice) else voices.DEFAULT_VOICE,
        "length": length if voices.valid_length(length) else voices.DEFAULT_LENGTH,
        "student_note": _clip(note, NOTE_MAX),
    }


def _ask(body: dict) -> str:
    """What the student would ask for: their tap, else the one that goes with
    the purpose the request names (the chat advisor sends only that)."""
    ask = body.get("ask")
    if isinstance(ask, str) and ask in voices.ASKS:
        return ask
    purpose = body.get("purpose")
    return next((a for a in voices.ASKS if voices.purpose_of(a) == purpose), "call")


def _age_band(body: dict, record: dict) -> str:
    """The student's tap, else what their grade suggests."""
    if body.get("age_band") in AGE_BANDS:
        return body["age_band"]
    grade = _int((record.get("profile") or {}).get("grade_level"))
    return "under_16" if grade in (9, 10) else "16_17"


def _picks(body: dict, candidates: list, drafted: set[int]) -> list[tuple[int, str]]:
    """The batch's picks as [(index, "person" | "inbox")], in the order the
    student ticked them: 1 to PICK_MAX distinct candidates of this find that
    have no card yet, at most match.PER_DEPARTMENT to a department counting
    the ones already drafted. A pick without a choice takes Beaker's
    suggestion."""
    raw = body.get("picks")
    if not isinstance(raw, list) or not 1 <= len(raw) <= PICK_MAX:
        raise AgentError(400, "bad_picks", BAD_PICKS)
    out: list[tuple[int, str]] = []
    seen: set[int] = set()
    for pick in raw:
        index = pick.get("index") if isinstance(pick, dict) else None
        if (not isinstance(index, int) or isinstance(index, bool) or not 0 <= index < len(candidates)
                or not isinstance(candidates[index], dict) or index in seen or index in drafted):
            raise AgentError(400, "bad_picks", BAD_PICKS)
        choice = pick.get("choice")
        if choice is None:
            choice = candidates[index].get("suggest") if candidates[index].get("suggest") in ("person", "inbox") \
                else "person"
        if choice not in ("person", "inbox"):
            raise AgentError(400, "bad_picks", BAD_PICKS)
        seen.add(index)
        out.append((index, choice))
    people = [c for c in candidates if isinstance(c, dict)]
    if seen & set(match.over_department(people, [*sorted(drafted), *(index for index, _ in out)])):
        raise AgentError(400, "bad_picks", TOO_MANY_IN_DEPARTMENT)
    return out


def _person(raw) -> dict:
    raw = raw if isinstance(raw, dict) else {}
    name = _clip(raw.get("name"), 120)
    if len(name) < 2:
        raise AgentError(422, "bad_person", "Add the name of the person you want to write to.")
    url = _clip(raw.get("url"), 2000).replace(" ", "")
    if url and "://" not in url:
        url = "https://" + url
    return {"name": name, "organization": _clip(raw.get("organization"), 160), "url": url}


# ── The research and the draft ────────────────────────────────────────────────

def _plural(n: int, one: str, many: str) -> str:
    return f"{n} {one if n == 1 else many}"


async def _record(user_id: str, emit: Emit, find_id: Optional[str] = None) -> tuple[str, dict]:
    """The student's record for the prompts, as the first checklist line. A
    find's first line also carries its id, so a page whose stream drops
    before the final event can read that find instead of guessing."""
    if find_id:
        try:
            await emit({"type": "progress", "id": "record", "label": "Reading your record", "status": "active",
                        "find_id": str(find_id)})
        except Exception as exc:
            logger.warning(f"[outreach] progress event failed: {type(exc).__name__}")
    else:
        await progress_line(emit, "record", "Reading your record", "active")
    record_text, record = await asyncio.to_thread(student_context, user_id)
    activities = len(record.get("activities") or [])
    awards = len(record.get("awards") or [])
    if activities or awards:
        label = (f"Read your record: {_plural(activities, 'activity', 'activities')} and "
                 f"{_plural(awards, 'award', 'awards')}")
    else:
        label = "Read your record, which has no activities yet"
    await progress_line(emit, "record", label, "done")
    return record_text, record


def _card_fields(found: dict, choice: dict, why: str, seniority: Optional[str] = None) -> dict:
    """The card's columns that come from the research and the student's picks.
    seniority is how senior a named person is (a batch's research says so itself)."""
    seniority = seniority or found.get("reach")
    person = found.get("person") if isinstance(found.get("person"), dict) else {}
    verified = found.get("verified_email")
    email = verified.strip().lower() if isinstance(verified, str) and google.valid_address(verified.strip()) else None
    source = found.get("email_source_url") if email else None
    return {
        "name": _clip(person.get("name"), 120) or "Unknown",
        "title": _clip(person.get("title"), 160),
        "organization": _clip(person.get("organization"), 160),
        "email": email,
        "email_source_url": source[:2000] if isinstance(source, str) and source else None,
        "purpose": choice["purpose"],
        "voice": choice["voice"],
        "length": choice["length"],
        "student_note": choice["student_note"],
        "why": _clip(why, 600),
        "sources": found.get("sources") if isinstance(found.get("sources"), list) else [],
        "research": found,
        "reach": seniority if seniority in (match.APPROACHABLE, match.SENIOR, match.OUT_OF_REACH) else None,
        "unit": _clip(found.get("unit"), 160),
    }


def _draft_fields(result: dict) -> dict:
    return {
        "subject": str(result.get("subject") or "")[:MAX_SUBJECT_CHARS],
        "body": str(result.get("body") or "")[:MAX_BODY_CHARS],
        "claims": result.get("claims") if isinstance(result.get("claims"), list) else [],
        "facts_to_verify": result.get("facts_to_verify") if isinstance(result.get("facts_to_verify"), list) else [],
    }


def _top_position(user_id: str, stage: str) -> float:
    """A position above every card already in the stage, so Beaker's newest
    card shows first (students' own moves can make positions negative)."""
    try:
        rows = _sb().from_("outreach_contacts").select("position").eq("user_id", user_id) \
            .eq("stage", stage).order("position").limit(1).execute().data or []
    except Exception:
        return 0.0
    low = rows[0].get("position") if rows else None
    return (float(low) - 1.0) if isinstance(low, (int, float)) else 0.0


def _insert_card(user_id: str, fields: dict) -> Optional[dict]:
    try:
        return _first(_sb().from_("outreach_contacts").insert({
            **fields, "user_id": user_id, "created_by": "agent",
            "position": _top_position(user_id, fields.get("stage") or "to_contact"),
        }).execute().data or [])
    except Exception as exc:
        # By type only: a refused insert's message quotes the row (a name, an address).
        logger.error(f"[outreach] could not save a card for {user_id}: {type(exc).__name__}")
        return None


def _update_card(user_id: str, contact_id: str, fields: dict) -> Optional[dict]:
    return _first(
        _sb().from_("outreach_contacts").update({**fields, "updated_at": _iso_now()})
        .eq("id", contact_id).eq("user_id", user_id).execute().data or []
    )


def _card_row(user_id: str, contact_id: str) -> Optional[dict]:
    return _first(
        _sb().from_("outreach_contacts").select("*").eq("id", contact_id).eq("user_id", user_id)
        .limit(1).execute().data or []
    )


async def _card_or_404(user_id: str, raw_id) -> dict:
    contact_id = _uuid(raw_id, "no_contact", "That contact was not found.")
    row = await asyncio.to_thread(_card_row, user_id, contact_id)
    if not row:
        raise AgentError(404, "no_contact", "That contact was not found.")
    return row


def _text_of(subject, body) -> tuple[str, str]:
    """An email's words, whitespace aside, to tell an edit from a resave."""
    return " ".join(str(subject or "").split()), " ".join(str(body or "").split())


def _save_if_unchanged(user_id: str, contact_id: str, patch: dict, based_on: list) -> tuple[Optional[dict], str]:
    """Write a model's result onto a card only if nobody sent the email or
    changed its words while the model worked. based_on holds the (subject,
    body) pairs the result may replace: the card's words when the call started
    and, for a rewrite, the editor's words it rewrote (an autosave landing
    meanwhile writes those). The write itself is conditional on the version
    just read, so nothing can slip in between. (row, "") when saved, else
    (None, why) with why "gone", "sent" or "changed"."""
    current = _card_row(user_id, contact_id)
    if not current:
        return None, "gone"
    if current.get("sent_at") or current.get("manual_sent_at"):
        return None, "sent"
    if _text_of(current.get("subject"), current.get("body")) not in {_text_of(s, b) for s, b in based_on}:
        return None, "changed"
    query = (_sb().from_("outreach_contacts").update({**patch, "updated_at": _iso_now()})
             .eq("id", contact_id).eq("user_id", user_id).is_("sent_at", "null").is_("manual_sent_at", "null"))
    if current.get("updated_at") is not None:
        query = query.eq("updated_at", current["updated_at"])
    saved = _first(query.execute().data or [])
    return (saved, "") if saved else (None, "changed")


def _deliver(user_id: str, try_id: str, card: Optional[dict], new_card: dict, draft_only: dict) -> Optional[dict]:
    """Put the draft on the card, then close the try as drafted. From here the
    try is never refunded. The question's card keeps whatever the student
    changed on it while Beaker waited: only the draft is written there, and
    only if they did not write or send an email on it while Beaker drafted. A
    new card (or one to replace a question card deleted, sent or written in
    meanwhile) gets everything."""
    saved = None
    if card:
        patch = dict(draft_only)
        if card.get("stage") == "to_contact":
            patch["stage"] = "drafted"
            patch["position"] = _top_position(user_id, "drafted")
        try:
            saved, why = _save_if_unchanged(user_id, card["id"], patch, [(card.get("subject"), card.get("body"))])
            if why:
                logger.info(f"[outreach] card {card['id']} of {user_id} was {why} while Beaker drafted; "
                            f"the draft goes on a new card")
        except Exception as exc:
            logger.error(f"[outreach] could not update card {card['id']} for {user_id}: {exc}")
    if saved is None:
        saved = _insert_card(user_id, {**new_card, "stage": "drafted"})
    if saved is None:
        return None
    if not _update_open_try(user_id, try_id, {"status": "drafted", "contact_id": saved["id"],
                                              "pending_question": None}):
        logger.error(f"[outreach] draft {saved['id']} delivered but try {try_id} was not marked drafted")
    return saved


async def _write(user_id: str, try_row: dict, found: dict, choice: dict, *, why: str, record_text: str,
                 record: dict, emit: Emit, answer: Optional[str] = None, card: Optional[dict] = None,
                 seniority: Optional[str] = None) -> dict:
    """Draft from research that checked out, in one structured call with the
    code checks and at most one repair (draft.write_batch_draft: no question,
    no second reader). The final event: a draft, or an error (refunded). The
    answer to a question Beaker asked before pass 1 rides in the student's
    note, in their own words."""
    try_id = try_row["id"]
    profile = record.get("profile") or {}
    note = choice["student_note"]
    if answer:
        note = _clip(f"{note} {answer}", NOTE_MAX)
    try:
        result = await writer.write_batch_draft(
            research=found, record_text=record_text, student_name=profile.get("full_name") or "",
            # The raw grade: the prompt turns "11" into "a junior (11th grade) in high school".
            grade=str(profile.get("grade_level") or ""),
            purpose=choice["purpose"], voice=choice["voice"], length=choice["length"],
            student_note=note, emit=emit,
            role=match.role_of((found.get("person") or {}).get("title") or ""),
        )
    except DraftFailed as exc:
        return await _give_back(user_id, try_id, "draft_failed", exc.message,
                                drop_card=card["id"] if card else None)
    except Exception as exc:
        logger.error(f"[outreach] drafting failed for {user_id}: {type(exc).__name__}")
        return await _give_back(user_id, try_id, "draft_failed", writer.COULD_NOT_WRITE,
                                drop_card=card["id"] if card else None)
    if not isinstance(result, dict) or not str(result.get("body") or "").strip():
        return await _give_back(user_id, try_id, "draft_failed", writer.COULD_NOT_WRITE,
                                drop_card=card["id"] if card else None)

    written = _draft_fields(result)
    saved = await asyncio.to_thread(_deliver, user_id, try_id, card,
                                    {**_card_fields(found, choice, why, seniority), **written}, written)
    if not saved:
        return await _give_back(user_id, try_id, "draft_failed", COULD_NOT_SAVE,
                                drop_card=card["id"] if card else None)
    tz = await asyncio.to_thread(_stored_zone, user_id)
    await screen.compose(emit, "compose", to=saved.get("email") or saved.get("name") or "",
                         subject=written["subject"], body=written["body"])
    return {"type": "draft", "contact": contact_payload(saved, tz)}


async def _seniority(found: dict) -> str:
    """How senior a named person is, from the page Beaker read: the model's
    word settled by the rules in match.py. Only out of reach changes anything
    here: the student asked for this person, so they are told once and decide."""
    person = found.get("person") if isinstance(found.get("person"), dict) else {}
    checked = [f for f in _list(found.get("facts")) if isinstance(f, dict)]
    try:
        word = await reach.judge_reach(person, checked)
    except Exception as exc:
        logger.warning(f"[outreach] could not judge a named person's reach: {type(exc).__name__}")
        word = None
    return match.settle_reach(word, title=str(person.get("title") or ""),
                              organization=str(person.get("organization") or ""),
                              texts=[str(f.get("text") or "") for f in checked])


async def _ask_first(user_id: str, try_row: dict, found: dict, choice: dict, why: str) -> dict:
    """Someone very well known: the research waits on a to_contact card and the
    try stays open until the student says to write anyway (no new charge) or
    to let it go. The final "reach" event, or an error (given back)."""
    try_id = try_row["id"]
    fields = _card_fields(found, choice, why, match.OUT_OF_REACH)
    message = VERY_WELL_KNOWN.format(name=_clip(fields["name"], 80))
    card = await asyncio.to_thread(_insert_card, user_id, {**fields, "stage": "to_contact"})
    if not card:
        return await _give_back(user_id, try_id, "draft_failed", COULD_NOT_SAVE)
    if not await asyncio.to_thread(_update_open_try, user_id, try_id,
                                   {"pending_question": message, "contact_id": card["id"]}):
        return await _give_back(user_id, try_id, "draft_failed", COULD_NOT_SAVE, drop_card=card["id"])
    return {"type": "reach", "try_id": try_id, "name": fields["name"], "message": message}


async def _research_and_draft(user_id: str, try_row: dict, target: dict, choice: dict, *, why: str,
                              emit: Emit, may_be_ambiguous: bool, go_ahead: bool = False) -> dict:
    try_id = try_row["id"]
    try:
        record_text, record = await _record(user_id, emit)
        found = await research.research_person(target, emit=emit)
    except Exception as exc:
        logger.error(f"[outreach] research failed for {user_id}: {type(exc).__name__}")
        found = None
    if found is None:
        return await _give_back(user_id, try_id, "search_failed", SEARCH_FAILED)

    state = found.get("status") if isinstance(found, dict) else None
    candidates = found.get("candidates") if state == "ambiguous" else None
    # Look-alikes are offered once, for a name the student typed. A pick that
    # comes back ambiguous again is treated as not found: otherwise picks could
    # search on and on for free.
    if state == "ambiguous" and may_be_ambiguous and isinstance(candidates, list) and candidates:
        candidates = candidates[:MAX_AMBIGUOUS]
        if not await asyncio.to_thread(_update_open_try, user_id, try_id, {"candidates": candidates}):
            return await _give_back(user_id, try_id, "search_failed", COULD_NOT_SAVE)
        return {"type": "ambiguous", "try_id": try_id, "candidates": candidates}
    if state != "found":
        # A refusal (a school student, a private person) says so in its own words.
        message = found.get("message") if isinstance(found.get("message"), str) and found.get("reason") else None
        return await _give_back(user_id, try_id, "not_found", message or NOT_FOUND.format(name=target["name"]))
    await screen.notes(emit, "notes", found.get("facts"), title=f"What checked out about {target['name']}")
    seniority = await _seniority(found)
    if seniority == match.OUT_OF_REACH and not go_ahead:
        return await _ask_first(user_id, try_row, found, choice, why)
    return await _write(user_id, try_row, found, choice, why=why, record_text=record_text, record=record,
                        emit=emit, seniority=seniority)


async def _answer(user_id: str, try_row: dict, body: dict, emit: Emit) -> dict:
    """Beaker is waiting on the student: whether to write to someone very well
    known (go_ahead), or the answer to its one question (only tries from
    before pass 1 have one). Draft from the research saved on the card, with
    the answer when there is one. No search, no charge."""
    card = await asyncio.to_thread(_card_row, user_id, try_row["contact_id"])
    answer = None
    if _awaits_go_ahead(try_row, card):
        if body.get("go_ahead") is False:
            closed = await _give_back(user_id, try_row["id"], "closed", "", drop_card=card["id"])
            return {"type": "closed", "try_id": try_row["id"], "refunded": closed["refunded"],
                    "message": LET_GO + (GAVE_BACK["draft"] if closed["refunded"] else "")}
        if body.get("go_ahead") is not True:
            raise AgentError(422, "go_ahead_needed", GO_AHEAD_FIRST)
    elif isinstance(body.get("answer"), str):
        answer = " ".join(body["answer"].split())[:ANSWER_MAX]
    found = _research_of(card)
    if not card or found.get("status") != "found":
        # The student deleted the card, and the research with it.
        closed = await _give_back(user_id, try_row["id"], "card_deleted", "")
        raise AgentError(409, "card_deleted", "That card was deleted, so Beaker cannot finish this one."
                         + (GAVE_BACK["draft"] if closed["refunded"] else ""))
    choice = {
        "purpose": card.get("purpose") if voices.valid_purpose(card.get("purpose")) else "informational",
        "voice": card.get("voice") if voices.valid_voice(card.get("voice")) else voices.DEFAULT_VOICE,
        "length": card.get("length") if voices.valid_length(card.get("length")) else voices.DEFAULT_LENGTH,
        "student_note": card.get("student_note") or "",
    }
    try:
        record_text, record = await _record(user_id, emit)
    except Exception as exc:
        logger.error(f"[outreach] could not read the record for {user_id}: {type(exc).__name__}")
        return await _give_back(user_id, try_row["id"], "draft_failed", SERVER_ERROR, drop_card=card["id"])
    return await _write(user_id, try_row, found, choice, why=card.get("why") or "", record_text=record_text,
                        record=record, emit=emit, answer=answer, card=card, seniority=card.get("reach"))


async def draft(user_id: str, body: dict, emit: Emit) -> dict:
    """Research a named person and draft the email. A new person spends one
    draft; a pick from the look-alikes, the go-ahead for someone very well
    known, or an answer to a question Beaker asked before pass 1, does not."""
    _require_enabled()
    body = body if isinstance(body, dict) else {}
    with _busy(user_id):
        await _sweep(user_id)
        if body.get("try_id") in (None, ""):
            choice = _choices(body)
            target = _person(body.get("person"))
            await _spend_draft(user_id)
            try_row = await _new_try(user_id, mode="person", goal="")
            return await _in_time(user_id, try_row["id"], _research_and_draft(
                user_id, try_row, target, choice, why="", emit=emit, may_be_ambiguous=True,
                go_ahead=body.get("go_ahead") is True))

        try_row = await _open_try(user_id, body.get("try_id"))
        if try_row.get("pending_question"):
            if not try_row.get("contact_id"):
                closed = await _give_back(user_id, try_row["id"], "card_deleted", "")
                raise AgentError(409, "card_deleted", "That card was deleted, so Beaker cannot finish this one."
                                 + (GAVE_BACK["draft"] if closed["refunded"] else ""))
            return await _in_time(user_id, try_row["id"],
                                  _answer(user_id, try_row, body, emit))

        # A pick from the look-alikes of the name the student typed. Its page
        # came from a search for that name, but the name is the student's, so
        # it is not treated as a search result (no url_source).
        choice = _choices(body)
        candidates = try_row.get("candidates") if isinstance(try_row.get("candidates"), list) else []
        index = _int(body.get("candidate_index"), -1)
        if not 0 <= index < len(candidates) or not isinstance(candidates[index], dict):
            raise AgentError(422, "bad_candidate", "Pick one of the people on the list.")
        picked = candidates[index]
        target = {"name": _clip(picked.get("name"), 120), "organization": _clip(picked.get("organization"), 160),
                  "url": picked.get("source_url") if isinstance(picked.get("source_url"), str) else ""}
        if not target["name"]:
            raise AgentError(422, "bad_candidate", "Pick one of the people on the list.")
        return await _in_time(user_id, try_row["id"], _research_and_draft(
            user_id, try_row, target, choice, why=picked.get("why") or "", emit=emit, may_be_ambiguous=False,
            go_ahead=body.get("go_ahead") is True))


# ── Finds: a goal becomes up to 60 people ─────────────────────────────────────

def _name_key(name) -> str:
    """research.py's key for a person's name (its words sorted, titles and
    initials dropped), so a card on the board and a candidate match whatever
    the honorifics."""
    return " ".join(sorted(research.name_tokens(name)))


def _sent_keys(user_id: str) -> set[str]:
    """Every mailbox the student already sent a first email to (_recipient_key)."""
    return {key for key in (_sent_key(r) for r in _first_sends(user_id)) if key}


def _exclusions(user_id: str) -> dict:
    """Who a new find leaves out: everyone on the student's board, by name,
    and every mailbox they already sent a first email to."""
    board = (_sb().from_("outreach_contacts").select("name").eq("user_id", user_id).limit(1000)
             .execute().data or [])
    names = {key for key in (_name_key(r.get("name")) for r in board) if key}
    return {"names": names, "emails": _sent_keys(user_id)}


async def _new_find(user_id: str, goal: str, ask: str) -> dict:
    """The ledger row for a find just spent. If it cannot be written the find
    goes straight back: nothing was searched with it."""
    def insert():
        return _first(_sb().from_("outreach_finds").insert({
            "user_id": user_id, "status": "searching", "goal": goal, "ask": ask,
            "purpose_hint": voices.purpose_of(ask), "candidates": [], "updated_at": _iso_now(),
        }).execute().data or [])
    try:
        row = await asyncio.to_thread(insert)
    except Exception as exc:
        logger.error(f"[outreach] could not record a find for {user_id}: {type(exc).__name__}")
        row = None
    if not row:
        await asyncio.to_thread(usage.refund, user_id, AGENT, "find")
        raise AgentError(500, "server_error", SERVER_ERROR)
    return row


def _update_find(user_id: str, find_id: str, fields: dict, statuses: tuple) -> Optional[dict]:
    """Change a find whose status is still one of `statuses`. The row, or None
    when it is not (or the write failed)."""
    try:
        rows = (_sb().from_("outreach_finds").update({**fields, "updated_at": _iso_now()})
                .eq("id", find_id).eq("user_id", user_id).in_("status", list(statuses)).execute().data)
    except Exception as exc:
        logger.error(f"[outreach] could not update find {find_id} for {user_id}: {type(exc).__name__}")
        return None
    return _first(rows or [])


def _close_find(user_id: str, find_id: str) -> bool:
    """End a searching find without candidates and give it back. Only the call
    that moves the row out of "searching" refunds it, so a find never goes
    back twice (the run, its deadline and the status sweep can all reach it).
    A refund that cannot be written, or one past the student's give-backs
    (_give_back_unit), leaves the row "failed". True only when the unit
    really went back."""
    if not _update_find(user_id, find_id, {"status": "refunded"}, ("searching",)):
        return False
    if _give_back_unit(user_id, "find"):
        return True
    _update_find(user_id, find_id, {"status": "failed"}, ("refunded",))
    return False


async def _give_back_find(user_id: str, find_id: str, code: str, message: str) -> dict:
    refunded = await asyncio.to_thread(_close_find, user_id, find_id)
    return _error(code, message, refunded, unit="find")


def _settle_batch(user_id: str, row: dict) -> int:
    """Settle a find left drafting by a batch that is no longer running (the
    process stopped mid-batch): done when a card landed, else ready to pick
    from again, and the draft of every pick the batch still owed (outreach_finds
    .picks, written with the "drafting" status and shortened as each pick
    lands or gives its draft back) that has no card goes back.
    Only the call that moves the row out of "drafting" refunds, so the drafts
    never go back twice. Outright, not through the give-backs: a restart is
    not the student's to repeat. Raises when the cards cannot be read (the
    row is left for the next sweep); the number of drafts given back."""
    cards = _find_cards(user_id, row["id"])
    carded = {index for index in (_card_index(c) for c in cards) if index is not None}
    spent = row.get("picks") if isinstance(row.get("picks"), list) else []
    owed = [i for i in spent if isinstance(i, int) and not isinstance(i, bool) and i not in carded]
    if not _update_find(user_id, row["id"], {"status": "done" if cards else "ready", "picks": []}, ("drafting",)):
        return 0
    _save_flags(user_id, str(row["id"]), cards)
    return _refund_drafts(user_id, len(owed)) if owed else 0


def _flags_of(card: dict, alike: dict) -> list[dict]:
    """What to look at on one draft before it goes: [{"kind", "reason"}].
    facts_to_verify is no sign of a weak one: the prompt asks for two to five
    things to check on every draft. One fact behind it, or not one phrase of
    it tied to a source (draft.ground_claims), is."""
    flags = []

    def flag(kind: str, reason: str) -> None:
        flags.append({"kind": kind, "reason": FLAG_REASONS[reason]})
    if not card.get("email"):
        flag("no_address", "no_address")
    elif card.get("address_kind") == "inbox":
        flag("team_inbox", "team_inbox")
    if len(_list(_research_of(card).get("facts"))) <= 1:
        flag("weak_source", "one_fact")
    elif not _list(card.get("claims")):
        flag("weak_source", "no_claims")
    if card.get("id") in alike:
        flag("shared_phrase", "shared_phrase")
    return flags


def _save_flags(user_id: str, find_id: str, cards: Optional[list] = None) -> None:
    """Work out the flags of every unsent draft of a find and save the ones
    that changed. Sync, and never raises: the drafts are on the board either
    way, and a flag is only a pointer. updated_at stays as it was, so an edit
    or a rewrite under way is not mistaken for a changed card."""
    try:
        cards = [c for c in (_find_cards(user_id, find_id) if cards is None else cards)
                 if not _sent(c) and str(c.get("body") or "").strip()]
        note = next((c["student_note"] for c in cards if c.get("student_note")), "")
        alike = match.shared_flags({c["id"]: c["body"] for c in cards}, ignore=note)
        for card in cards:
            flags = _flags_of(card, alike)
            if flags != _list(card.get("flags")):
                _sb().from_("outreach_contacts").update({"flags": flags}).eq("id", card["id"]) \
                    .eq("user_id", user_id).execute()
    except Exception as exc:
        logger.warning(f"[outreach] could not save the flags of find {find_id} for {user_id}: {type(exc).__name__}")


def _sweep_finds(user_id: str) -> int:
    """Close and give back the student's finds left searching (the process
    stopped mid-search) once they are STUCK_AFTER old, and settle any left
    drafting with no batch running on them (_settle_batch: the unfinished
    picks' drafts go back). Called by status (when no run of theirs is in
    progress) and by every find (under the student's lock). Never raises; the
    number of finds given back."""
    try:
        rows = (_sb().from_("outreach_finds").select("id, status, picks, created_at, updated_at")
                .eq("user_id", user_id).in_("status", ["searching", "drafting"]).execute().data or [])
    except Exception as exc:
        logger.warning(f"[outreach] could not check the open finds of {user_id}: {type(exc).__name__}")
        return 0
    now, settled = _now(), 0
    for row in rows:
        touched = _instant(row.get("updated_at")) or _instant(row.get("created_at"))
        if touched is None or now - touched < STUCK_AFTER:
            continue
        if row.get("status") == "searching":
            logger.info(f"[outreach] find {row.get('id')} of {user_id} was left searching; giving it back")
            settled += bool(_close_find(user_id, row["id"]))
        elif _batch_key(str(row["id"])) not in _WORKING:
            logger.info(f"[outreach] find {row.get('id')} of {user_id} was left drafting; settling it")
            try:
                _settle_batch(user_id, row)
            except Exception as exc:
                logger.warning(f"[outreach] could not settle find {row.get('id')}: {type(exc).__name__}")
    return settled


def _kept_candidates(people) -> list[dict]:
    """discover.py's cleaned list as it is stored: dicts only, at most
    FIND_MAX, each one's index its place in the list (the picks name it), and
    small enough for the column (the last ones go first)."""
    kept = [dict(c) for c in people if isinstance(c, dict)][:FIND_MAX] if isinstance(people, list) else []
    for index, candidate in enumerate(kept):
        candidate["index"] = index
    return _small_enough(kept, CANDIDATES_BYTES)


def _small_enough(items: list, limit: int) -> list:
    """The list without its last items until it fits `limit` bytes as JSON
    (the column's CHECK would refuse the whole row)."""
    while items and len(json.dumps(items, ensure_ascii=False).encode("utf-8")) > limit:
        items.pop()
    return items


def _nameless(record: dict) -> dict:
    """The record without the student's name, for work that has no use for it."""
    profile = {k: v for k, v in (record.get("profile") or {}).items() if k != "full_name"}
    return {**record, "profile": profile}


def _general_area(user_id: str) -> str:
    """The city or state on the student's profile, so a goal that names no
    place is searched near them. The record leaves it out, and a search runs
    fine without it, so a failed read is only logged."""
    try:
        rows = _sb().from_("profiles").select("location_general").eq("id", user_id).limit(1).execute().data or []
    except Exception as exc:
        logger.warning(f"[outreach] could not read the area of {user_id}: {type(exc).__name__}")
        return ""
    return _clip((_first(rows) or {}).get("location_general"), discover.AREA_CHARS)


async def find(user_id: str, body: dict, emit: Emit) -> dict:
    """A goal becomes up to FIND_MAX real people within the student's reach.
    Spends a find before the search and gives it back once when the search
    fails, runs out of time or keeps fewer than FIND_KEEP_MIN people. Returns
    {"type": "find", "find", "left_out"} (how many were out of reach, said
    here and nowhere else) or an error event."""
    _require_enabled()
    body = body if isinstance(body, dict) else {}
    goal = _goal(body)
    with _busy(user_id):
        await asyncio.to_thread(_sweep_finds, user_id)
        if not await _spend(user_id, "find"):
            raise AgentError(429, "NO_FINDS", NO_FINDS)
        row = await _new_find(user_id, goal, _ask(body))
        try:
            return await _search(user_id, row, body, emit)
        except asyncio.CancelledError:
            # The stream's own deadline stopped the run: give the find back
            # now rather than leave it to the sweep.
            await asyncio.shield(_give_back_find(user_id, row["id"], "timed_out", TIMED_OUT))
            raise


async def _search(user_id: str, row: dict, body: dict, emit: Emit) -> dict:
    find_id = row["id"]
    try:
        record_text, record = await _record(user_id, emit, find_id)
        exclude = await asyncio.to_thread(_exclusions, user_id)
        # The search's models and searches never see the student's name: not
        # in the record (its "Name:" line goes), and not in the goal, which
        # discover takes the name out of (names: the profile's).
        names = [(record.get("profile") or {}).get("full_name") or ""]
        age_band = _age_band(body, record)
        known = _nameless(record)
        known["profile"]["location_general"] = await asyncio.to_thread(_general_area, user_id)
        got = await asyncio.wait_for(
            discover.discover(row["goal"], record_text=research_record(record_text), record=known,
                              ask=row["ask"], age_band=age_band, exclude=exclude, emit=emit, names=names),
            FIND_DEADLINE)
    except asyncio.TimeoutError:
        logger.warning(f"[outreach] find {find_id} for {user_id} passed {FIND_DEADLINE:.0f} s; stopping it")
        return await _give_back_find(user_id, find_id, "timed_out", TIMED_OUT)
    except Exception as exc:
        logger.error(f"[outreach] find {find_id} for {user_id} failed: {type(exc).__name__}")
        got = None
    if not isinstance(got, dict):
        return await _give_back_find(user_id, find_id, "search_failed", SEARCH_FAILED)
    kept = _kept_candidates(got.get("candidates"))
    if len(kept) < FIND_KEEP_MIN:
        return await _give_back_find(user_id, find_id, "no_candidates", NO_CANDIDATES)
    saved = await asyncio.to_thread(_update_find, user_id, find_id, {
        "status": "ready", "candidates": kept, "age_band": age_band,
        "depth": "some" if got.get("depth") == "some" else "none",
        "depth_items": _small_enough([i for i in _list(got.get("depth_items")) if isinstance(i, str)]
                                     [:DEPTH_ITEMS_MAX], DEPTH_ITEMS_BYTES),
        "programs": _small_enough([p for p in _list(got.get("programs")) if isinstance(p, dict)]
                                  [:discover.PROGRAMS_MAX], PROGRAMS_BYTES),
    }, ("searching",))
    if not saved:
        return await _give_back_find(user_id, find_id, "search_failed", COULD_NOT_SAVE)
    left_out = max(0, _int(got.get("left_out")))
    logger.info(f"[outreach] find {find_id} for {user_id} kept {len(kept)} people and left out {left_out}")
    return {"type": "find", "find": find_payload(saved, []), "left_out": left_out}


async def get_find(user_id: str, find_id) -> dict:
    """One of the student's finds, with its cards: {"find": ...}."""
    fid = _uuid(find_id, "not_found", FIND_NOT_FOUND)
    row, cards = await asyncio.to_thread(_find_and_cards, user_id, fid)
    if not row:
        raise AgentError(404, "not_found", FIND_NOT_FOUND)
    return {"find": find_payload(row, cards)}


# ── Batches: the picks of one find, drafted together ──────────────────────────

def _find_and_cards(user_id: str, find_id: str) -> tuple[Optional[dict], list[dict]]:
    row = _find_row(user_id, find_id)
    return (row, _find_cards(user_id, find_id)) if row else (None, [])


def _batch_request(row: Optional[dict], cards: list[dict], body: dict) -> tuple[list[tuple[int, str]], dict]:
    """The checks on a batch request that need no unit, in the contract's
    order: the find, the picks, the purpose. (picks, choice)."""
    if not row:
        raise AgentError(404, "not_found", FIND_NOT_FOUND)
    if row.get("status") not in ("ready", "drafting"):
        raise AgentError(409, "find_not_ready", FIND_NOT_READY)
    candidates = row.get("candidates") if isinstance(row.get("candidates"), list) else []
    drafted = {index for index in (_card_index(c) for c in cards) if index is not None}
    return _picks(body, candidates, drafted), _batch_choices(body)


def _refund_drafts(user_id: str, n: int) -> int:
    """Give back n drafts; how many really went back."""
    return sum(bool(usage.refund(user_id, AGENT, "draft")) for _ in range(n))


async def _spend_picks(user_id: str, n: int) -> None:
    """One draft per pick, all before any work. If one cannot be taken, the
    ones already taken go back and nothing runs."""
    spent = 0
    try:
        for _ in range(n):
            if not await _spend(user_id, "draft"):
                raise AgentError(429, "NO_DRAFTS", NO_DRAFTS)
            spent += 1
    except AgentError:
        await asyncio.to_thread(_refund_drafts, user_id, spent)
        raise


async def draft_batch(user_id: str, find_id, body: dict, emit: Emit) -> dict:
    """Research and draft the student's picks from one find. Everything that
    can refuse is checked before any draft is spent: the find (the student's
    own, ready or drafting), the picks, the purpose, one batch at a time on
    the find, and enough drafts left for every pick. Returns {"type":
    "batch", "find", "drafted", "failed", "refunded"}."""
    _require_enabled()
    body = body if isinstance(body, dict) else {}
    fid = _uuid(find_id, "not_found", FIND_NOT_FOUND)
    row, cards = await asyncio.to_thread(_find_and_cards, user_id, fid)
    _batch_request(row, cards, body)
    with _busy(_batch_key(fid), BATCH_BUSY):
        # Again under the lock: a batch that ended a moment ago may have drafted some of these picks.
        row, cards = await asyncio.to_thread(_find_and_cards, user_id, fid)
        if row and row.get("status") == "drafting":
            # No batch runs on it (this one holds the find's lock): one cut
            # off by a restart. Its unfinished picks' drafts go back first,
            # before this batch's picks take their place on the row.
            try:
                await asyncio.to_thread(_settle_batch, user_id, row)
            except Exception as exc:
                logger.warning(f"[outreach] could not settle find {fid}: {type(exc).__name__}")
                raise AgentError(500, "server_error", SERVER_ERROR)
            row, cards = await asyncio.to_thread(_find_and_cards, user_id, fid)
        picks, choice = _batch_request(row, cards, body)
        try:
            left = await asyncio.to_thread(usage.left, user_id, AGENT, "draft")
        except Exception as exc:
            logger.warning(f"[outreach] could not read the drafts left for {user_id}: {type(exc).__name__}")
            raise AgentError(503, "budget_unavailable", BUDGET_UNAVAILABLE)
        if left < len(picks):
            raise AgentError(429, "NO_DRAFTS", NO_DRAFTS)
        await _spend_picks(user_id, len(picks))
        # The picks go on the row with the status, so a batch cut off by a
        # restart can still give back the drafts it spent (_settle_batch).
        started = await asyncio.to_thread(_update_find, user_id, fid,
                                          {"status": "drafting", "picks": [index for index, _ in picks]}, ("ready",))
        if not started:
            await asyncio.to_thread(_refund_drafts, user_id, len(picks))
            raise AgentError(500, "server_error", SERVER_ERROR)
        return await _Batch(user_id, started, picks, choice, emit).run()


def _line_emitter(emit: Emit, line_id: str):
    """facts.py's progress as this pick's "<index>:research" checklist line:
    await line(label, status), or line(progress_event)."""
    async def line(label="", status: str = "active", *_, **__):
        if isinstance(label, dict):
            label, status = label.get("label") or "", label.get("status") or status
        await progress_line(emit, line_id, str(label or ""), str(status or "active"))
    return line


def _draft_emitter(emit: Emit, index: int, answered: Optional[asyncio.Event] = None):
    """write_batch_draft's checklist as this pick's "<index>:draft" line (its
    "draft" line, and any line that failed). For the first pick, `answered`
    is set once the model's call has come back, so the others can start
    theirs on the cached prompt it left."""
    async def relay(event):
        if not isinstance(event, dict) or event.get("type") != "progress":
            return
        status = event.get("status")
        if answered is not None and status in ("done", "failed"):
            answered.set()
        if event.get("id") == "draft" or status == "failed":
            try:
                await emit({**event, "id": f"{index}:draft"})
            except Exception as exc:
                logger.warning(f"[outreach] progress event failed: {type(exc).__name__}")
    return relay


class _Batch:
    """One batch of picks from one find, run to its end: every pick lands on
    the board as a card or gives its draft back, once.

    Picks run DRAFT_PARALLEL at a time, in the order ticked. Research needs no
    shared prompt, so it starts for all of them at once; drafting waits until
    the first pick's draft call has come back (or that pick has ended), so the
    others' calls reuse the cached system prompt and record it left."""

    def __init__(self, user_id: str, find: dict, picks: list[tuple[int, str]], choice: dict, emit: Emit):
        self.user_id = user_id
        self.find = find
        self.find_id = str(find["id"])
        self.candidates = find.get("candidates") if isinstance(find.get("candidates"), list) else []
        self.picks = picks
        self.choice = choice
        self.emit = emit
        # A find from before v3 has no depth: its people were listed without
        # it, so nobody on it is refused for being senior.
        self.allowed = match.allowed_reach(find["depth"] if find.get("depth") in ("none", "some") else "some")
        self.too_senior: set[int] = set()           # out of reach on their own page
        self.drafted: dict[int, dict] = {}          # index -> the card saved
        self.started: set[int] = set()              # research began: a paid run
        self.settled: set[int] = set()              # drafted, or failed and given back: never twice
        self.books = asyncio.Lock()                 # one write of the row's picks at a time
        self.settling: set[asyncio.Task] = set()    # give-backs and notes under way: a stop waits for them
        self.refunded: set[int] = set()             # failed picks whose draft really went back
        self.failures = _FAILURES.setdefault(self.find_id, {})
        self.saving: dict[int, asyncio.Future] = {}
        self.closed = False                         # stopped: no new card is saved
        self.claimed: dict[str, int] = {}           # mailbox -> the pick drafting to it, or whose card has it
        self.ended: dict[int, asyncio.Event] = {}   # set when a pick lands or fails
        self.sent_keys: set[str] = set()
        self.answered = asyncio.Event()
        self.gate = asyncio.Semaphore(DRAFT_PARALLEL)
        self.record_text = ""
        self.profile: dict = {}

    async def run(self) -> dict:
        tasks: list[asyncio.Task] = []
        beat = asyncio.ensure_future(self._beat())
        try:
            try:
                self.record_text, record = await _record(self.user_id, self.emit)
                self.profile = record.get("profile") or {}
                self.sent_keys = await asyncio.to_thread(_sent_keys, self.user_id)
            except Exception as exc:
                logger.error(f"[outreach] batch on find {self.find_id} for {self.user_id} could not start: "
                             f"{type(exc).__name__}")
                for index, _ in self.picks:
                    await self._fail(index, SERVER_ERROR, paid=False)
                return await self._finish()
            first = self.picks[0][0]
            tasks = [asyncio.ensure_future(self._pick(index, kind, first=index == first))
                     for index, kind in self.picks]
            _, pending = await asyncio.wait(tasks, timeout=BATCH_DEADLINE)
            if pending:
                logger.warning(f"[outreach] batch on find {self.find_id} for {self.user_id} passed "
                               f"{BATCH_DEADLINE:.0f} s; stopping {len(pending)} picks")
            await self._stop(pending)
            return await self._finish()
        except asyncio.CancelledError:
            # The stream's own deadline stopped the run: settle every pick now.
            await asyncio.shield(self._abandon(tasks))
            raise
        finally:
            beat.cancel()
            _FAILURES.pop(self.find_id, None)

    async def _beat(self) -> None:
        """Touch the find while the batch runs. Another process (two run during
        a deploy) settles a find left drafting for STUCK_AFTER, and a batch of
        50 can take longer than that: untouched, its drafts would go back
        while they were still being written."""
        while True:
            await asyncio.sleep(BEAT_EVERY)
            await asyncio.to_thread(_update_find, self.user_id, self.find_id, {}, ("drafting",))

    def _settled_fields(self) -> dict:
        """The find's columns once every pick has landed or given its draft
        back: nothing is owed, and whoever turned out to be out of reach is
        marked, so a later pick of them is refused without research."""
        fields = {"status": "done" if self.drafted else "ready", "picks": []}
        if self.too_senior:
            fields["candidates"] = [{**c, "reach": match.OUT_OF_REACH} if n in self.too_senior else c
                                    for n, c in enumerate(self.candidates)]
        return fields

    async def _abandon(self, tasks: list[asyncio.Task]) -> None:
        await self._stop({t for t in tasks if not t.done()})
        await asyncio.to_thread(_update_find, self.user_id, self.find_id, self._settled_fields(), ("drafting",))
        await asyncio.to_thread(_save_flags, self.user_id, self.find_id)

    async def _stop(self, pending) -> None:
        """Stop the picks still running: no card is saved from here, a card
        already being saved is waited for, and every pick without a card
        gives its draft back."""
        self.closed = True
        for task in pending:
            task.cancel()
        if pending:
            await asyncio.gather(*pending, return_exceptions=True)
        for index, saving in list(self.saving.items()):
            if index in self.settled:
                continue
            try:
                saved = await saving
            except Exception:
                saved = None
            if saved:
                await self._landed(index, saved)
        for index, _ in self.picks:
            # A pick still waiting for its turn cost nothing but its draft.
            await self._fail(index, TIMED_OUT, paid=index in self.started)
        if self.settling:
            await asyncio.gather(*self.settling, return_exceptions=True)

    async def _finish(self) -> dict:
        # The flags first: a page that sees the find done sees them too.
        await asyncio.to_thread(_save_flags, self.user_id, self.find_id)
        # Every pick is settled here (landed, or its draft went back), so the
        # row's picks are cleared with the status: nothing is owed after.
        fields = self._settled_fields()
        row = await asyncio.to_thread(_update_find, self.user_id, self.find_id, fields, ("drafting",))
        try:
            cards = await asyncio.to_thread(_find_cards, self.user_id, self.find_id)
        except Exception as exc:
            logger.warning(f"[outreach] could not read the cards of find {self.find_id}: {type(exc).__name__}")
            cards = list(self.drafted.values())
        failed = sum(1 for index, _ in self.picks if index not in self.drafted)
        logger.info(f"[outreach] batch on find {self.find_id} for {self.user_id}: {len(self.drafted)} drafted, "
                    f"{failed} failed, {len(self.refunded)} given back")
        return {"type": "batch", "find": find_payload(row or {**self.find, **fields}, cards),
                "drafted": len(self.drafted), "failed": failed, "refunded": len(self.refunded)}

    async def _send(self, event: dict) -> None:
        try:
            await self.emit(event)
        except Exception as exc:
            logger.warning(f"[outreach] card event failed: {type(exc).__name__}")

    def _ended(self, index: int) -> asyncio.Event:
        return self.ended.setdefault(index, asyncio.Event())

    async def _claim(self, key: str, index: int) -> bool:
        """Take a mailbox for this pick's draft. Two picks can find the same
        one (two professors who fall back to one department inbox): the
        first to claim it drafts, and the other waits to see how that ends.
        A card landed means this one is refused (Beaker wrote to it once);
        a failed pick lets this one have it, so a failure never blocks
        another pick with a message that is not true."""
        while True:
            owner = self.claimed.get(key)
            if owner is None or owner == index:
                self.claimed[key] = index
                return True
            if owner in self.drafted:
                return False
            if owner in self.settled:           # it failed: its claim is void
                del self.claimed[key]
                continue
            await self._ended(owner).wait()

    async def _finish_it(self, work) -> None:
        """Run a pick's bookkeeping to its end even when the pick is stopped
        half way: what is marked settled here must also be settled on the
        row and in the budget. _stop waits for what is still running."""
        task = asyncio.ensure_future(work)
        self.settling.add(task)
        task.add_done_callback(self.settling.discard)
        await asyncio.shield(task)

    async def _note_settled(self) -> None:
        """Keep the row's picks to the ones still owed, so a batch cut off by a
        restart gives back only those (_settle_batch). One write at a time,
        each from the picks as they stand then: a late write never puts back
        a pick already settled."""
        async with self.books:
            owed = [index for index, _ in self.picks if index not in self.settled]
            await asyncio.to_thread(_update_find, self.user_id, self.find_id, {"picks": owed}, ("drafting",))

    async def _landed(self, index: int, saved: dict) -> None:
        if index in self.settled:
            return
        self.settled.add(index)
        self._ended(index).set()
        self.drafted[index] = saved
        await self._send({"type": "card", "event": "card", "index": index, "status": "drafted",
                          "contact_id": saved.get("id"), "name": saved.get("name") or "",
                          "address_kind": saved.get("address_kind"), "verified": bool(saved.get("email"))})
        await self._finish_it(self._note_settled())

    async def _fail(self, index: int, message: str, *, paid: bool = True) -> None:
        """A pick that will not get a card: its draft goes back, once. After a
        paid run (research ran) through the give-backs (_give_back_unit), so
        picks that always fail cannot be re-picked for free for ever."""
        if index in self.settled:
            return
        self.settled.add(index)
        self._ended(index).set()
        await self._finish_it(self._return(index, message, paid))

    async def _return(self, index: int, message: str, paid: bool) -> None:
        # Off the row before the refund: cut off in between, the student is
        # one draft short, never one up. A pick whose give-back is refused
        # below is off it too: it is not owed.
        await self._note_settled()
        if paid:
            refunded = await asyncio.to_thread(_give_back_unit, self.user_id, "draft")
        else:
            refunded = await asyncio.to_thread(usage.refund, self.user_id, AGENT, "draft")
        if refunded:
            self.refunded.add(index)
        message = message + (GAVE_BACK["draft"] if refunded else "")
        self.failures[index] = message
        await self._send({"type": "card", "event": "card", "index": index, "status": "failed", "message": message})

    async def _pick(self, index: int, kind: str, *, first: bool) -> None:
        try:
            async with self.gate:
                await self._research_and_write(index, kind, first=first)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.error(f"[outreach] pick {index} of find {self.find_id} for {self.user_id} failed: "
                         f"{type(exc).__name__}")
            await self._fail(index, SERVER_ERROR)
        finally:
            if first:
                self.answered.set()

    async def _research_and_write(self, index: int, kind: str, *, first: bool) -> None:
        candidate = self.candidates[index]
        who = _clip(candidate.get("name") or candidate.get("organization"), 80) or "this person"
        research_line, draft_line = f"{index}:research", f"{index}:draft"
        if candidate.get("reach") == match.OUT_OF_REACH:
            # Found out by an earlier batch on this find. Nothing is read again.
            return await self._fail(index, facts.OUT_OF_REACH, paid=False)
        self.started.add(index)
        await progress_line(self.emit, research_line, f"Reading about {who}", "active")
        try:
            found = await facts.research_candidate(candidate, choice=kind,
                                                   emit_line=_line_emitter(self.emit, research_line),
                                                   allowed=self.allowed)
        except Exception as exc:
            logger.error(f"[outreach] research for pick {index} of find {self.find_id} failed: "
                         f"{type(exc).__name__}")
            found = None
        if not isinstance(found, dict):
            await progress_line(self.emit, research_line, f"Could not finish reading about {who}", "failed")
            return await self._fail(index, SEARCH_FAILED)
        if found.get("status") != "found":
            # facts.py has closed the line; a refusal (a school student, a
            # private person) says why in its own words.
            said = found.get("message")
            said = said if isinstance(said, str) and said.strip() else NOT_FOUND.format(name=who)
            if found.get("out_of_reach"):
                # Beaker's own pick, not the student's: outright, and only
                # once per person (they are marked on the find).
                self.too_senior.add(index)
                return await self._fail(index, said, paid=False)
            return await self._fail(index, said)

        # The department travels with the research, so a Send all can keep two
        # emails to one department apart.
        unit = found.get("unit") or candidate.get("unit") or ""
        found = {**found, "unit": unit, "find_index": index,
                 "unit_key": match.unit_key(candidate.get("org_domain") or "", unit)}
        fields = _card_fields(found, self.choice, candidate.get("why") or "",
                              found.get("reach") or candidate.get("reach"))
        if fields["name"] == "Unknown":
            # A team inbox with nobody named: the card is the organisation's.
            fields["name"] = _clip(candidate.get("name") or candidate.get("organization"), 120) or "Unknown"
        key = _recipient_key(fields["email"]) if fields["email"] else ""
        if key and key in self.sent_keys:
            await progress_line(self.emit, research_line, "You have already emailed this address", "failed")
            return await self._fail(index, ALREADY_EMAILED_PICK)
        if key and not await self._claim(key, index):
            await progress_line(self.emit, research_line, "Another pick has this address", "failed")
            return await self._fail(index, SAME_ADDRESS_PICK)
        kind_found = found.get("address_kind")
        fields["address_kind"] = kind_found if fields["email"] and kind_found in ("person", "inbox") else None

        if not first:
            # The first pick's call leaves the shared prompt cached. Waited
            # for only so long: a slow first call must not hold every other
            # pick (whose research is paid for) until the batch's deadline.
            try:
                await asyncio.wait_for(self.answered.wait(), CACHE_WAIT)
            except asyncio.TimeoutError:
                pass
        await progress_line(self.emit, draft_line, f"Writing to {who}", "active")
        try:
            result = await writer.write_batch_draft(
                research=fields["research"], record_text=self.record_text,
                student_name=self.profile.get("full_name") or "", grade=str(self.profile.get("grade_level") or ""),
                purpose=self.choice["purpose"], voice=self.choice["voice"], length=self.choice["length"],
                student_note=self.choice["student_note"],
                role=found.get("role") or candidate.get("role") or match.LEAD, variant=index,
                emit=_draft_emitter(self.emit, index, self.answered if first else None),
            )
        except DraftFailed as exc:
            await progress_line(self.emit, draft_line, "Could not write a clean draft", "failed")
            return await self._fail(index, exc.message)
        except Exception as exc:
            logger.error(f"[outreach] draft for pick {index} of find {self.find_id} failed: {type(exc).__name__}")
            await progress_line(self.emit, draft_line, "Could not write a clean draft", "failed")
            return await self._fail(index, writer.COULD_NOT_WRITE)
        if not isinstance(result, dict) or not str(result.get("body") or "").strip():
            await progress_line(self.emit, draft_line, "Could not write a clean draft", "failed")
            return await self._fail(index, writer.COULD_NOT_WRITE)

        if self.closed:
            return                      # stopped meanwhile: _stop gives this pick's draft back
        card = {**fields, **_draft_fields(result), "stage": "drafted", "find_id": self.find_id}
        saving = asyncio.ensure_future(asyncio.to_thread(_insert_card, self.user_id, card))
        self.saving[index] = saving
        # Shielded: a stop mid-save waits for the row instead of losing track of it.
        saved = await asyncio.shield(saving)
        if not saved:
            await progress_line(self.emit, draft_line, "Could not save the draft", "failed")
            return await self._fail(index, COULD_NOT_SAVE)
        await progress_line(self.emit, draft_line, "Draft ready", "done")
        await self._landed(index, saved)


# ── Rewrites and follow-up drafts (no find or draft, capped per card) ─────────
# Each takes a per-card use (given back when the model's answer is unusable, so
# the card's "2 left" stays true) and a write or a nudge from the student's
# budget (kept: see registry.py; the whole list's follow-ups are the other way
# round). A result that comes back to a card sent or
# changed meanwhile is not saved. Neither runs on a card waiting in the send
# queue: what was approved is what goes, so new words there would mislead.

def _take(user_id: str, contact_id: str, column: str, current: int) -> bool:
    """Count one use of a per-card allowance, only if nobody else did first."""
    rows = _sb().from_("outreach_contacts").update({column: current + 1}) \
        .eq("id", contact_id).eq("user_id", user_id).eq(column, current).execute().data
    return bool(rows)


def _give(user_id: str, contact_id: str, column: str, current: int) -> None:
    """Undo _take after the work it counted failed."""
    try:
        _sb().from_("outreach_contacts").update({column: current}) \
            .eq("id", contact_id).eq("user_id", user_id).eq(column, current + 1).execute()
    except Exception as exc:
        logger.warning(f"[outreach] could not give back {column} on {contact_id} for {user_id}: {exc}")


async def _refuse_if_queued(user_id: str, contact_id: str) -> None:
    if await asyncio.to_thread(outbox.waiting_row, user_id, contact_id):
        raise AgentError(409, "queued", QUEUED)


async def _take_with(user_id: str, kind: str, contact_id: str, column: str, used: int, busy: str) -> None:
    """A per-card use, then a write or a nudge from the student's budget (the
    per-card use goes back if that is refused)."""
    if not await asyncio.to_thread(_take, user_id, contact_id, column, used):
        raise AgentError(409, "busy", busy)
    try:
        await _spend_call(user_id, kind)
    except AgentError:
        await asyncio.to_thread(_give, user_id, contact_id, column, used)
        raise


async def rewrite(user_id: str, contact_id: str, body: dict, tz_hint: Optional[str] = None) -> dict:
    """The editor's current email rewritten one way (section 4.4). No search:
    only the research saved on the card."""
    body = body if isinstance(body, dict) else {}
    style = body.get("style")
    if not voices.valid_tweak(style):
        raise AgentError(422, "bad_style", "Pick one of the rewrite options.")
    subject = body.get("subject").strip()[:MAX_SUBJECT_CHARS] if isinstance(body.get("subject"), str) else ""
    text = body.get("body").strip()[:MAX_BODY_CHARS] if isinstance(body.get("body"), str) else ""

    card = await _card_or_404(user_id, contact_id)
    found = _research_of(card)
    if found.get("status") != "found":
        raise AgentError(409, "no_research", "Beaker can only rewrite an email it researched.")
    if card.get("sent_at") or card.get("manual_sent_at"):
        raise AgentError(409, "already_sent", "This email has already been sent.")
    await _refuse_if_queued(user_id, card["id"])
    if not text:
        raise AgentError(422, "empty", "There is no email to rewrite yet.")
    if style == "shorter" and writer.word_count(text) <= writer.MIN_REWRITE_WORDS:
        # A rewrite keeps at least MIN_REWRITE_WORDS, so this one could only fail.
        raise AgentError(422, "too_short", TOO_SHORT)
    used = _int(card.get("rewrites_used"))
    if used >= REWRITES_PER_CARD:
        raise AgentError(409, "rewrites_spent", f"You have used all {REWRITES_PER_CARD} rewrites for this email.")
    await _take_with(user_id, "write", card["id"], "rewrites_used", used, "Beaker is already rewriting this one.")

    try:
        record_text, record = await asyncio.to_thread(student_context, user_id)
        result = await writer.rewrite_draft(
            research=found, record_text=record_text,
            student_name=(record.get("profile") or {}).get("full_name") or "",
            subject=subject, body=text, style=style, purpose=card.get("purpose") or "",
            voice=card.get("voice") or voices.DEFAULT_VOICE,
        )
    except DraftFailed as exc:
        await asyncio.to_thread(_give, user_id, card["id"], "rewrites_used", used)
        raise AgentError(502, "rewrite_failed", exc.message)
    except Exception:
        await asyncio.to_thread(_give, user_id, card["id"], "rewrites_used", used)
        raise

    patch = _draft_fields(result)
    if card.get("stage") == "to_contact":
        patch["stage"] = "drafted"
    saved, why = await asyncio.to_thread(_save_if_unchanged, user_id, card["id"], patch,
                                         [(card.get("subject"), card.get("body")), (subject, text)])
    if not saved:
        await asyncio.to_thread(_give, user_id, card["id"], "rewrites_used", used)
        if why == "changed":
            # An edit can be repeated at will, so the write it cost stays spent.
            raise AgentError(409, "changed", "The email changed while Beaker was rewriting it, so Beaker kept "
                                             "your version. Try the rewrite again if you still want it.")
        # A send or a delete cannot be repeated on this card: the write goes back.
        await asyncio.to_thread(_refund_call, user_id, "write")
        if why == "sent":
            raise AgentError(409, "already_sent", "This email was sent while Beaker was rewriting it, "
                                                  "so the rewrite was not saved.")
        raise AgentError(404, "no_contact", "That contact was not found.")
    tz = await asyncio.to_thread(_resolve_tz, user_id, tz_hint)
    return {"contact": contact_payload(saved, tz)}


def _save_followup(user_id: str, contact_id: str, text: str, sent_before: int) -> Optional[dict]:
    """The follow-up draft, unless a follow-up went out while it was written
    (it would be a draft for a follow-up already sent)."""
    return _first(
        _sb().from_("outreach_contacts").update({"followup_body": text, "updated_at": _iso_now()})
        .eq("id", contact_id).eq("user_id", user_id).eq("follow_ups_sent", sent_before).execute().data or []
    )


async def followup(user_id: str, contact_id: str, tz_hint: Optional[str] = None, *, listed: bool = False) -> dict:
    """A short follow-up for the same thread, saved as followup_body (section
    4.5). The first email must have gone out, by Gmail or by hand.

    listed: drafted for the whole list, which the page starts by itself each
    time it opens, so a failure must not cost a nudge every time. The nudge
    goes back and the card's own use stays counted: at most
    FOLLOWUP_DRAFTS_PER_CARD tries, then Beaker leaves that card alone."""
    card = await _card_or_404(user_id, contact_id)
    last = _last_sent(card)
    if not last:
        raise AgentError(409, "not_sent", "Send your first email, or mark it as sent, before drafting a follow-up.")
    sent_before = _int(card.get("follow_ups_sent"))
    if sent_before >= FOLLOWUPS_PER_CARD:
        raise AgentError(409, "followups_spent",
                         f"You have sent both follow-ups for {card.get('name') or 'this contact'}.")
    used = _int(card.get("followup_drafts_used"))
    if used >= FOLLOWUP_DRAFTS_PER_CARD:
        raise AgentError(409, "followup_drafts_spent",
                         f"You have used all {FOLLOWUP_DRAFTS_PER_CARD} follow-up drafts for this contact.")
    if not str(card.get("body") or "").strip():
        raise AgentError(409, "no_email", "Add the email you sent to this card first, so Beaker can follow up on it.")
    await _refuse_if_queued(user_id, card["id"])
    await _take_with(user_id, "nudge", card["id"], "followup_drafts_used", used,
                     "Beaker is already writing this follow-up.")

    found = _research_of(card)
    if not isinstance(found.get("person"), dict):
        # A card the student added by hand: who they are is all there is.
        found = {"person": {"name": card.get("name") or "", "title": card.get("title") or "",
                            "organization": card.get("organization") or "", "profile_url": ""}, "facts": []}
    try:
        name = await asyncio.to_thread(_full_name, user_id)
        text = await writer.write_followup(
            research=found, student_name=name, subject=card.get("subject") or "", body_sent=card.get("body") or "",
            days_since=max(0, (_now() - last).days),
        )
    except Exception as exc:
        if listed:
            await asyncio.to_thread(_refund_call, user_id, "nudge")
        else:
            await asyncio.to_thread(_give, user_id, card["id"], "followup_drafts_used", used)
        if isinstance(exc, DraftFailed):
            raise AgentError(502, "followup_failed", exc.message)
        raise

    saved = await asyncio.to_thread(_save_followup, user_id, card["id"], str(text or "")[:1500], sent_before)
    if not saved:
        # Deleted, or a follow-up went out meanwhile. Neither repeats at will
        # (follow-ups sent are counted by the backend), so the nudge goes back.
        await asyncio.to_thread(_give, user_id, card["id"], "followup_drafts_used", used)
        await asyncio.to_thread(_refund_call, user_id, "nudge")
        if not await asyncio.to_thread(_card_row, user_id, card["id"]):
            raise AgentError(404, "no_contact", "That contact was not found.")
        raise AgentError(409, "changed", "A follow-up went out while Beaker was writing this one, "
                                         "so this draft was not saved.")
    tz = await asyncio.to_thread(_resolve_tz, user_id, tz_hint)
    return {"contact": contact_payload(saved, tz)}


def _followup_due(card: dict, waiting: Optional[dict], tz_name: Optional[str]) -> bool:
    """Whether it is time to nudge this one through Gmail: no reply marked, the
    first email went out in a thread Beaker can answer, a follow-up is left,
    its day has come, and none is waiting in the send queue."""
    if card.get("stage") != "sent" or not (card.get("sent_at") and card.get("gmail_thread_id")
                                           and card.get("message_id_header")):
        return False
    if waiting and waiting.get("status") in outbox.LIVE:
        return False
    due = _next_followup_on(card, tz_name)
    return bool(due and due <= _local_today(tz_name))


def due_followups(user_id: str, tz_name: Optional[str]) -> list[dict]:
    """The cards due a follow-up, the longest waiting first. Sync."""
    cards = (_sb().from_("outreach_contacts").select("*").eq("user_id", user_id).eq("stage", "sent")
             .limit(500).execute().data or [])
    waiting = outbox.newest_by_card(outbox.rows_of(user_id))
    due = [c for c in cards if _followup_due(c, waiting.get(c["id"]), tz_name)]
    return sorted(due, key=lambda c: (str(c.get("last_sent_at") or c.get("sent_at") or ""), str(c["id"])))


async def draft_followups(user_id: str, emit: Emit, tz_hint: Optional[str] = None) -> dict:
    """Draft a follow-up for every due card that has none, FOLLOWUP_PARALLEL
    at a time, through followup() and its budgets. One card event each; one
    that fails never stops the rest. The final event has every due card, so
    the page can show the whole list: {"type": "followups", "contacts",
    "failed"}."""
    _require_enabled()
    with _busy(f"followups:{user_id}", "Beaker is already writing your follow-ups. Give it a moment."):
        tz = await asyncio.to_thread(_resolve_tz, user_id, tz_hint)
        due = (await asyncio.to_thread(due_followups, user_id, tz))[:FOLLOWUP_BATCH_MAX]
        todo = [c["id"] for c in due if not str(c.get("followup_body") or "").strip()]
        gate = asyncio.Semaphore(FOLLOWUP_PARALLEL)
        stop_at = asyncio.get_running_loop().time() + FOLLOWUPS_DEADLINE
        written: dict[str, dict] = {}

        async def one(contact_id: str) -> None:
            async with gate:
                status, message = "failed", SERVER_ERROR
                try:
                    if asyncio.get_running_loop().time() >= stop_at:
                        raise AgentError(504, "timed_out", TIMED_OUT)
                    written[contact_id] = (await followup(user_id, contact_id, tz_hint, listed=True))["contact"]
                    status, message = "drafted", ""
                except AgentError as exc:
                    message = exc.message
                except Exception as exc:
                    logger.error(f"[outreach] follow-up draft on {contact_id} for {user_id} failed: "
                                 f"{type(exc).__name__}")
            try:
                await emit({"type": "card", "contact_id": contact_id, "status": status, "message": message})
            except Exception as exc:
                logger.warning(f"[outreach] card event failed: {type(exc).__name__}")

        await asyncio.gather(*(one(contact_id) for contact_id in todo))
        failed = len(todo) - len(written)
        logger.info(f"[outreach] follow-ups for {user_id}: {len(written)} drafted, {failed} failed")
        return {"type": "followups", "failed": failed,
                "contacts": [written.get(c["id"]) or contact_payload(c, tz) for c in due]}


# ── Sending through Gmail ─────────────────────────────────────────────────────

def _gmail_refusal(exc: GoogleError) -> AgentError:
    if exc.code in ("reconnect", "scope_missing"):
        return AgentError(409, "gmail_reconnect", google.MESSAGES["reconnect"])
    if exc.code == "not_configured":
        return AgentError(503, "not_configured", google.MESSAGES["not_configured"])
    if exc.code == "attachment_too_big":
        return AgentError(413, "attachment_too_big", exc.message)
    return AgentError(502, "send_failed", exc.message)


async def _gmail_ready(user_id: str) -> str:
    """Check 1: Gmail is connected and Google still honours it. The connected
    address, lowercased (the address the email goes out from)."""
    if not google.is_configured():
        raise AgentError(503, "not_configured", google.MESSAGES["not_configured"])
    if not await asyncio.to_thread(google.connection, user_id):
        raise AgentError(409, "gmail_not_connected", "Connect Gmail to send from your own address.")
    try:
        _, from_email = await google.access_token(user_id)
    except GoogleError as exc:
        raise _gmail_refusal(exc)
    return str(from_email or "").strip().lower()


def _sent_key(row: dict) -> str:
    """The canonical recipient of a send row (rows from before to_key existed
    have only to_email)."""
    return _recipient_key(row.get("to_key") or row.get("to_email"))


def _first_sends(user_id: str) -> list[dict]:
    return (_sb().from_("outreach_sends").select("*").eq("user_id", user_id).eq("kind", "first")
            .execute().data or [])


def _first_sent_from(from_email: str, to_key: str) -> bool:
    """Whether this Gmail address already sent a first email to this person,
    from any student's account. Only a yes or no leaves this function: another
    student's rows are never returned."""
    rows = (_sb().from_("outreach_sends").select("id").eq("from_email", from_email).eq("to_key", to_key)
            .eq("kind", "first").limit(1).execute().data or [])
    return bool(rows)


def _first_sent_among(from_email: str, to_keys: list[str]) -> set[str]:
    """_first_sent_from for a list: which of these mailboxes this Gmail address
    already sent a first email to. Only keys the caller asked about come back."""
    if not to_keys:
        return set()
    rows = (_sb().from_("outreach_sends").select("to_key").eq("from_email", from_email).in_("to_key", to_keys)
            .eq("kind", "first").execute().data or [])
    return {r.get("to_key") for r in rows} & set(to_keys)


def _sender_sends_today(from_email: str) -> int:
    """How many emails this Gmail address has sent (or is sending) through
    Beaker since midnight UTC, from any student's account. A count only."""
    midnight = _now().replace(hour=0, minute=0, second=0, microsecond=0).isoformat()
    rows = (_sb().from_("outreach_sends").select("id").eq("from_email", from_email).gte("sent_at", midnight)
            .limit(100).execute().data or [])
    return len(rows)


def _first_send_of(user_id: str, contact_id: str) -> Optional[dict]:
    return _first(
        _sb().from_("outreach_sends").select("*").eq("user_id", user_id).eq("contact_id", contact_id)
        .eq("kind", "first").eq("status", "sent").limit(1).execute().data or []
    )


def _reserve(user_id: str, contact_id: str, to_email: str, to_key: str, from_email: str, kind: str) -> dict:
    row = _first(_sb().from_("outreach_sends").insert({
        "user_id": user_id, "contact_id": contact_id, "to_email": to_email, "to_key": to_key,
        "from_email": from_email or None, "kind": kind, "status": "sending", "sent_at": _iso_now(),
    }).execute().data or [])
    if not row:
        raise RuntimeError("the send reservation came back empty")
    return row


def _release(user_id: str, send_id: Optional[str]) -> None:
    if not send_id:
        return
    try:
        _sb().from_("outreach_sends").delete().eq("id", send_id).eq("user_id", user_id) \
            .eq("status", "sending").execute()
    except Exception as exc:
        logger.error(f"[outreach] could not remove send reservation {send_id} for {user_id}: {type(exc).__name__}")


def _duplicate(exc: Exception) -> bool:
    text = f"{getattr(exc, 'code', '')} {exc}".lower()
    return "23505" in text or "duplicate key" in text


def _reply_subject(subject: str) -> str:
    return subject if subject.lower().startswith("re:") else f"Re: {subject}"


def _published_personal(found: dict, to_key: str) -> bool:
    """A personal (free-mail) address may get a first email only when the
    research found that address on a page the search itself returned
    (email_source_kind "search"), not only on a page the student pointed
    Beaker at. A research without the field counts as not verified."""
    verified = found.get("verified_email")
    return (isinstance(verified, str) and found.get("email_source_kind") == "search"
            and _recipient_key(verified) == to_key)


def _already_emailed(to: str) -> AgentError:
    return AgentError(409, "already_emailed",
                      f"You have already emailed {to}. Beaker sends one first email to each person.")


class _Ledger:
    """What outreach_sends already holds, as the checks before a send ask for
    it. One email asks as it goes; a Send all reads it once for its whole
    list (load)."""

    def __init__(self, user_id: str, from_email: str):
        self.user_id = user_id
        self.from_email = from_email
        self.firsts: Optional[list[dict]] = None
        self.taken: set[str] = set()

    async def load(self, to_keys: list[str]) -> None:
        self.firsts = await asyncio.to_thread(_first_sends, self.user_id)
        self.taken = await asyncio.to_thread(_first_sent_among, self.from_email, to_keys) if self.from_email else set()

    async def emailed(self, to_key: str) -> bool:
        """Whether this mailbox already got a first email, from this student or
        from this Gmail address whichever account sent it."""
        earlier = self.firsts if self.firsts is not None else await asyncio.to_thread(_first_sends, self.user_id)
        if any(_sent_key(r) == to_key for r in earlier):
            return True
        if not self.from_email:
            return False
        if self.firsts is not None:
            return to_key in self.taken
        return await asyncio.to_thread(_first_sent_from, self.from_email, to_key)

    async def first_of(self, contact_id: str) -> Optional[dict]:
        """The card's own first email, once it was sent."""
        if self.firsts is None:
            return await asyncio.to_thread(_first_send_of, self.user_id, contact_id)
        return next((r for r in self.firsts if r.get("contact_id") == contact_id and r.get("status") == "sent"), None)


def _email_of(card: dict, kind: str, body: dict, *, max_words: Optional[int] = None) -> dict:
    """Checks 2 and 3 of a send, the words and the address. The email as it
    would go: {"subject", "text", "to", "to_email", "to_key"}. kind is
    "first", "followup", or "reply" (a message owed after a reply, in the
    first email's thread: replies_service.py); max_words, when given, is the
    cap on the body instead of the kind's own."""
    # 2. Content.
    text = body.get("body") if isinstance(body.get("body"), str) else ""
    text = text.replace("\r\n", "\n").replace("\r", "\n").strip()
    if kind == "first":
        subject = body.get("subject").strip() if isinstance(body.get("subject"), str) else ""
        problems = writer.email_problems(subject, text, max_words=max_words or voices.MAX_WORDS)
    else:
        # A follow-up or a reply keeps the first email's subject, so Gmail threads it.
        thread_subject = str(card.get("subject") or "").strip()
        if not thread_subject and isinstance(body.get("subject"), str):
            thread_subject = body["subject"].strip()
            if thread_subject.lower().startswith("re:"):
                thread_subject = thread_subject[3:].strip()
        cap = max_words or (voices.FOLLOWUP_MAX_WORDS if kind == "followup" else voices.MAX_WORDS)
        problems = writer.email_problems(thread_subject, text, max_words=cap)
        subject = _reply_subject(thread_subject)
    if not problems and (len(text) > MAX_BODY_CHARS or len(subject) > MAX_SUBJECT_CHARS):
        problems = ["The email is too long."]
    if problems:
        raise AgentError(422, "bad_content", " ".join(problems[:3]))

    # 3. Address. to_key is the mailbox (see _recipient_key); the email goes to what was typed.
    to = body.get("to").strip() if isinstance(body.get("to"), str) else ""
    if not google.valid_address(to):
        raise AgentError(422, "bad_address", "That email address does not look right. Check it and try again.")
    to_email = to.lower()
    to_key = _recipient_key(to)
    if kind == "first" and _free_mail(to_email) and not _published_personal(_research_of(card), to_key):
        raise AgentError(422, "personal_address",
                         "That looks like a personal address. Beaker only sends to a school or work address, "
                         "or to one published on the person's own page.")
    return {"subject": subject, "text": text, "to": to, "to_email": to_email, "to_key": to_key}


def _in_thread(card: dict, first: Optional[dict], kind: str) -> None:
    """A follow-up or a reply goes in the first email's Gmail thread, so that
    email must have gone out through Gmail (and be in the ledger)."""
    if card.get("sent_at") and card.get("gmail_thread_id") and card.get("message_id_header") and first:
        return
    what = "this follow-up" if kind == "followup" else "this reply"
    if card.get("manual_sent_at"):
        raise AgentError(409, "not_sent", f"You sent the first email yourself, so send {what} the "
                                          "same way: copy it or open it in your mail app.")
    if kind == "reply" and card.get("sent_at"):
        raise AgentError(409, "not_sent", "Beaker cannot find the Gmail thread of your first email, so copy "
                                          "this reply into it yourself.")
    if kind == "followup":
        raise AgentError(409, "not_sent", "Send the first email with Gmail before sending a follow-up.")
    raise AgentError(409, "not_sent", f"Send the first email with Gmail before sending {what}.")


async def _allowed_to_send(card: dict, kind: str, email: dict, ledger: _Ledger, tz: Optional[str]) -> None:
    """Checks 4 and 5 of a send: whether this card may send this email now."""
    if kind == "first":
        # 4. One first email per person, ever: from this student, and from
        # this Gmail address whichever account sends it.
        if card.get("sent_at"):
            raise AgentError(409, "already_emailed", "You already sent this email with Gmail.")
        if card.get("manual_sent_at"):
            raise AgentError(409, "already_emailed", "You marked this email as sent, so Beaker will not send it again.")
        if await ledger.emailed(email["to_key"]):
            raise _already_emailed(email["to"])
        return
    # 5. The follow-up rules: in the first email's thread, to the same
    # address, at most two, FOLLOWUP_AFTER_DAYS apart. A reply owed after
    # they wrote back keeps the first two and counts against neither of the
    # others: it is an answer, not a nudge.
    first = await ledger.first_of(card["id"])
    _in_thread(card, first, kind)
    if email["to_key"] != _sent_key(first):
        first_to = str(first.get("to_email") or "").lower()
        what = "A follow-up" if kind == "followup" else "A reply"
        raise AgentError(422, "bad_address", f"{what} goes to the same address as your first email, {first_to}.")
    if kind == "reply":
        return
    if _int(card.get("follow_ups_sent")) >= FOLLOWUPS_PER_CARD:
        raise AgentError(409, "followups_spent",
                         f"You have sent both follow-ups for {card.get('name') or 'this contact'}.")
    last = _instant(card.get("last_sent_at")) or _instant(card.get("sent_at")) or _now()
    due = _local_date(last, tz) + timedelta(days=FOLLOWUP_AFTER_DAYS)
    if _local_today(tz) < due:
        raise AgentError(409, "too_soon", f"It is too soon to follow up. You can send one on {_day_label(due)}.")


async def send(user_id: str, contact_id: str, body: dict, tz_hint: Optional[str], *, queued: bool = False) -> dict:
    """Send the first email or a follow-up from the student's Gmail (section
    4.6). Returns {"contact": ...}. queued: the send queue is calling for a row
    it claimed, with the text the student approved and the from_email the
    confirm named; a card with a row waiting there is refused to anyone else."""
    body = body if isinstance(body, dict) else {}
    kind = body.get("kind")
    if kind not in ("first", "followup"):
        raise AgentError(422, "bad_kind", "Say whether this is the first email or a follow-up.")
    try:
        key = (user_id, str(uuid.UUID(str(contact_id))))
    except ValueError:
        key = (user_id, str(contact_id))
    if key in _SENDING:
        raise AgentError(409, "busy", "Already sending this one.")
    _SENDING.add(key)
    try:
        return await _send(user_id, contact_id, kind, body, tz_hint, queued)
    finally:
        _SENDING.discard(key)


async def send_owed(user_id: str, contact_id: str, *, kind: str, body: dict, tz_hint: Optional[str],
                    cc: Optional[str] = None, attachments: Optional[list] = None,
                    max_words: Optional[int] = None) -> dict:
    """A message owed after a reply (replies_service.send_task), through the
    very checks, caps and ledger of every other send. kind "reply": in the
    card's own Gmail thread, to the address the first email went to, with the
    first email's subject and "Re:"; it spends a send for the day, never a
    first email or a follow-up. kind "first": to a referral's new card, a
    first email like any other (the one-first-email rule and the lifetime cap
    hold). body {"subject", "body"} (and "to" for a first email); cc and the
    attachments [(filename, bytes, mime)] go to Gmail as they are. Only the
    student's own tap on Send reaches here. Returns {"contact": ...}."""
    if kind not in ("reply", "first"):
        raise ValueError(f"not an owed message: {kind!r}")
    try:
        key = (user_id, str(uuid.UUID(str(contact_id))))
    except ValueError:
        key = (user_id, str(contact_id))
    if key in _SENDING:
        raise AgentError(409, "busy", "Already sending this one.")
    _SENDING.add(key)
    try:
        return await _send(user_id, contact_id, kind, body if isinstance(body, dict) else {}, tz_hint, False,
                           cc=cc, attachments=attachments, max_words=max_words)
    finally:
        _SENDING.discard(key)


async def _send(user_id: str, contact_id: str, kind: str, body: dict, tz_hint: Optional[str], queued: bool, *,
                cc: Optional[str] = None, attachments: Optional[list] = None,
                max_words: Optional[int] = None) -> dict:
    card = await _card_or_404(user_id, contact_id)
    cid = card["id"]
    if not queued:
        await _refuse_if_queued(user_id, cid)

    # 1. Gmail, and for a queued email the very address the student confirmed.
    from_email = await _gmail_ready(user_id)
    if queued and from_email != str(body.get("from_email") or "").strip().lower():
        raise AgentError(409, "from_changed", FROM_CHANGED)

    if queued and kind == "followup":
        # The thread's subject as approved, whatever the card says by now.
        approved = str(body.get("subject") or "").strip()
        card = {**card, "subject": approved[3:].strip() if approved.lower().startswith("re:") else approved}

    # 2 to 5. The same checks Send all ran before it queued anything. A reply
    # goes where the first email went: the thread is checked before the words.
    ledger = _Ledger(user_id, from_email)
    if kind == "reply":
        first = await ledger.first_of(cid)
        _in_thread(card, first, kind)
        body = {**body, "to": first.get("to_email")}
    email = _email_of(card, kind, body, max_words=max_words)
    subject, text, to, to_email, to_key = (email[k] for k in ("subject", "text", "to", "to_email", "to_key"))
    if cc is not None and (not google.valid_address(cc) or _recipient_key(cc) == to_key):
        raise AgentError(422, "bad_address", "The copy line does not look right. Check it and try again.")
    tz = await asyncio.to_thread(_resolve_tz, user_id, tz_hint)
    today = _local_today(tz)
    await _allowed_to_send(card, kind, email, ledger, tz)
    thread_id = in_reply_to = None
    if kind in ("followup", "reply"):
        thread_id, in_reply_to = card["gmail_thread_id"], card["message_id_header"]
    followups_before = _int(card.get("follow_ups_sent"))

    # 6. The caps: first emails over the whole demo (follow-ups do not
    # count), then every email per UTC day (the student cannot move it by
    # changing their zone). From here every failure gives the units back.
    took_total = False
    if kind == "first":
        try:
            took_total = await asyncio.to_thread(usage.spend, user_id, AGENT, "send_total")
        except usage.Unavailable:
            raise AgentError(503, "budget_unavailable", BUDGET_UNAVAILABLE)
        if not took_total:
            raise AgentError(429, "SEND_LIMIT", SEND_TOTAL_SPENT.format(limit=_limit("send_total")))
    limit = _limit("send")
    try:
        took = await asyncio.to_thread(usage.bump, user_id, AGENT, "send")
    except usage.Unavailable:
        if took_total:
            await asyncio.to_thread(usage.refund, user_id, AGENT, "send_total")
        raise AgentError(503, "budget_unavailable", BUDGET_UNAVAILABLE)
    if not took.get("allowed"):
        if took_total:
            await asyncio.to_thread(usage.refund, user_id, AGENT, "send_total")
        raise AgentError(429, "SEND_LIMIT", SEND_DAY_SPENT.format(limit=limit))

    reservation = None
    took_followup = False

    def undo() -> None:
        _release(user_id, (reservation or {}).get("id"))
        if took_followup:
            _give(user_id, cid, "follow_ups_sent", followups_before)
        usage.refund(user_id, AGENT, "send")
        if took_total:
            usage.refund(user_id, AGENT, "send_total")

    # 7. Reserve, so a second click cannot send it again.
    try:
        if kind == "followup":
            took_followup = await asyncio.to_thread(_take, user_id, cid, "follow_ups_sent", followups_before)
            if not took_followup:
                raise AgentError(409, "busy", "Already sending this one.")
        reservation = await asyncio.to_thread(_reserve, user_id, cid, to_email, to_key, from_email, kind)
    except AgentError:
        await asyncio.to_thread(undo)
        raise
    except Exception as exc:
        await asyncio.to_thread(undo)
        if kind == "first" and _duplicate(exc):
            raise _already_emailed(to)
        raise

    # 8. The same cap for the Gmail address, across every account that sends
    # from it (not for the dev accounts the budget itself lets through).
    # Counted after the reservation, so two sends racing from two accounts
    # each see the other (both may be refused; neither slips past).
    if from_email and not usage.unmetered(took):
        try:
            sender_today = await asyncio.to_thread(_sender_sends_today, from_email)
        except Exception as exc:
            logger.warning(f"[outreach] could not count today's sends from {user_id}'s Gmail: "
                           f"{type(exc).__name__}")
            await asyncio.to_thread(undo)
            raise AgentError(503, "budget_unavailable", BUDGET_UNAVAILABLE)
        if sender_today > limit:
            await asyncio.to_thread(undo)
            raise AgentError(429, "SEND_LIMIT",
                             f"Your Gmail address has sent {limit} emails through Beaker today, the most it sends "
                             f"from one address in a day. You can send more after {_reset_label(tz)}.")

    # 9. Send.
    called = False
    try:
        from_name = await asyncio.to_thread(_full_name, user_id)
        called = True
        # Only what this email has: the send of every other kind is the same call as before.
        extra = {k: v for k, v in (("cc", cc), ("attachments", attachments)) if v}
        sent = await google.send(user_id, to=to, subject=subject, body=text, thread_id=thread_id,
                                 in_reply_to=in_reply_to, from_name=from_name or None, **extra)
    except GoogleError as exc:
        if exc.maybe_sent:
            # It may have gone out: keep the reservation and the spent units, so
            # the one-first-email rule still holds if the student tries again.
            logger.warning(f"[outreach] send {reservation['id']} for {user_id} is unconfirmed; keeping it")
            raise AgentError(502, "send_unconfirmed", exc.message)
        await asyncio.to_thread(undo)
        raise _gmail_refusal(exc)
    except Exception as exc:
        if queued and called:
            # Nobody is watching a queued email, and the queue would try it
            # again: an error nobody expected, once Gmail may have been
            # reached, counts as a lost answer.
            logger.error(f"[outreach] send {reservation['id']} for {user_id} stopped: {type(exc).__name__}; "
                         f"keeping it as unconfirmed")
            raise AgentError(502, "send_unconfirmed", google.MESSAGES["send_unconfirmed"])
        await asyncio.to_thread(undo)
        raise

    # 10. Record it. The email is out, so a failed write here is logged, not undone.
    now_iso = _iso_now()

    def record() -> Optional[dict]:
        try:
            _sb().from_("outreach_sends").update({
                "status": "sent", "sent_at": now_iso,
                "gmail_message_id": (sent.get("gmail_message_id") or None),
                "gmail_thread_id": (sent.get("gmail_thread_id") or None),
            }).eq("id", reservation["id"]).eq("user_id", user_id).execute()
        except Exception as exc:
            logger.error(f"[outreach] sent {reservation['id']} for {user_id} but could not mark it: "
                         f"{type(exc).__name__}")
        patch = {"stage": "sent", "sent_via": "gmail", "last_sent_at": now_iso,
                 "follow_up_on": (today + timedelta(days=FOLLOWUP_AFTER_DAYS)).isoformat()}
        if kind == "reply":
            # An answer after they wrote back: the card stays where it is
            # (heard back, a meeting), and no follow-up is set off by it.
            patch = {"sent_via": "gmail", "last_sent_at": now_iso}
        elif kind == "first":
            patch.update({
                "sent_at": now_iso, "email": to_email, "subject": subject, "body": text,
                "gmail_thread_id": (sent.get("gmail_thread_id") or None),
                "message_id_header": (sent.get("message_id_header") or None),
            })
        else:
            # Sent: clear it, so the page cannot offer the same words again.
            patch["followup_body"] = ""
            if queued:
                # It was "sent" when the queue checked. If the student marked
                # a reply while this was on its way, that stands.
                patch.pop("stage")
        try:
            return _update_card(user_id, cid, patch)
        except Exception as exc:
            logger.error(f"[outreach] sent from card {cid} for {user_id} but could not update it: "
                         f"{type(exc).__name__}")
            return _card_row(user_id, cid)

    saved = await asyncio.to_thread(record)
    return {"contact": contact_payload(saved or card, tz)}
