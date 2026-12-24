"""
The message a student owes after a reply: a thank-you, times for a call, the
resume they were asked for, the note to the person they were pointed to, an
answer, a check-in.

Written the way the first email is (draft.write_batch_draft): one Sonnet 5.5
call with structured output at low effort, the rules and the student's block
cached (they are the same for every message one student owes), and one repair
call, told exactly what was wrong, only when a check fails. A second failure
is DraftFailed, whose message is fit to show.

What code checks on every draft, whatever the prompt said:
- draft.email_problems with REPLY_WORDS_MAX (FOLLOWUP_MAX_WORDS for a
  write-again or a check-in): length, no phone number, street address, ID
  number or bracketed placeholder; em dashes and middle dots are cleaned.
- rules.agrees_to_risk is empty: Beaker's draft never agrees to, or even
  brings up, secrecy, a private channel, money, a ride, meeting alone or
  somewhere private, or sharing a home address, an ID or a photo. The student
  can still write anything themselves in the editor.
- A scheduling message names a video call or a public place (their office,
  lab or a campus building), never a phone call, and carries the times the
  student typed.
- Nothing is said to be attached unless this is the CV reply, and the CV reply
  says the resume is attached.
- A referral names who suggested it; a "no room" thank-you asks nothing.
- When the reply was flagged (the student tapped "Draft anyway"), the draft
  does not accept their plan in open words ("sounds great", "works for me",
  "see you then", "the way you described"), and any message that names a day
  or time or a meeting says it is a video call or at their office or lab.
- Claims: a sentence about the person is highlighted only when its source is
  one of the research's URLs, or the reply itself and its words are the
  reply's. Facts about the student come only from their record and what they
  typed.

The reply and the draft are never logged: logs carry counts only.
"""
import json
import logging
import re
from typing import Optional

import anthropic

import app.llm as llm
from app import costs
from app.models import OUTREACH_REPLY_DRAFT_EFFORT, OUTREACH_REPLY_DRAFT_MODEL
from app.nodes.agents.outreach.draft import (
    ADD_YOUR_NAME, FALLBACK_BETA, UNAVAILABLE, DraftFailed, _clean_subject, _signed, clean_body, email_problems,
    first_name, ground_claims, research_urls,
)
from app.nodes.agents.outreach.prompts import correction
from app.nodes.agents.outreach.replies import prompts, rules
from app.nodes.agents.outreach.voices import FOLLOWUP_MAX_WORDS

logger = logging.getLogger(__name__)

__all__ = ["DraftFailed", "write_owed", "check_owed", "owed_system"]

OWED_MAX_TOKENS = 8000          # a ceiling shared by thinking and the reply; a reply is a few hundred tokens
USE_FALLBACK = True             # a classifier refusal is retried on the next model down, as the first email does
MIN_OWED_WORDS = 15
SHORT_TASKS = frozenset(("write_again", "check_in"))
MAX_NOTES = 4
NOTE_CHARS = 160
TIMES_CHARS = 300
REPLY_OVERLAP = 0.6             # of a claim's longer words, the share the reply must contain

COULD_NOT_WRITE = ("Beaker could not write this message within its rules this time. Please try again, or write "
                   "it yourself.")
NOTHING_TO_WRITE = "There is nothing for Beaker to write for this one."
NO_REPLY = "No usable email came back. Write the whole email as JSON."
IN_THREAD_SUBJECT = "Reply"     # stands in for a subject code writes, so email_problems checks the body alone


def owed_system(*, record_text: str, first: str, grade: str) -> list[dict]:
    """The system blocks every message one student owes shares: OWED_SYSTEM,
    then the student, marked for the cache."""
    student = prompts.owed_student_block(record_text=record_text, first_name=first, grade=grade)
    return [{"type": "text", "text": prompts.OWED_SYSTEM},
            {"type": "text", "text": student, "cache_control": {"type": "ephemeral"}}]


# ── Checking one reply ───────────────────────────────────────────────────────

_LONG_WORD = re.compile(r"[a-z0-9']{4,}")
# Open-ended yes to what a flagged reply proposed (read on rules.plain text).
_ACCEPTS = re.compile(
    r"\bsounds? (?:good|great|perfect|wonderful|fine|lovely|fun|amazing|awesome|like a plan)\b|\b(?:that|this|it|"
    r"which) (?:all )?works\b|\bworks? for me\b|\bsee you (?:then|there|soon|on|at|this|next|tonight|tomorrow|"
    r"monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b|\bi(?:'ll| will) be there\b|\b(?:the|just) way "
    r"you (?:described|said|suggested|asked|wanted|planned)\b|\bas you (?:described|suggested|said|asked|planned)\b|"
    r"\bi agree\b|\bcount me in\b|\bi'm in\b|\bit's a date\b|\bi accept\b")
# A day, a time or a meeting named in a message.
_WHEN_OR_MEETING = re.compile(
    r"\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b|\b(?:tomorrow|tonight|weekend|next week|this "
    r"week|this morning|this afternoon|this evening|noon|o'clock)\b|\b\d{1,2}(?::\d\d)? ?(?:am|pm|a\.m\.|p\.m\.)|"
    r"\b(?:visit|visiting|come (?:by|over|in)|coming (?:by|over|in)|stop by|meet|meeting|see you|get together|hang "
    r"out)\b")
FLAGGED_ACCEPTS = ("Their reply asked for something unusual, so do not accept or confirm what they proposed: no "
                   "\"sounds great\", \"works for me\", \"see you then\" or \"the way you described\". Thank them "
                   "and keep to email, a video call, or their office or lab during the day.")
FLAGGED_MEETING = ("Their reply asked for something unusual, so any day, time or meeting in this message is a video "
                   "call or at their office or lab during the day. Say which.")
_SUFFIXES = {"jr", "sr", "ii", "iii", "phd", "md", "dds", "esq"}


def _last_name(name) -> str:
    words = [w.strip(".'-") for w in rules.plain(name, 160).replace(",", " ").split()]
    words = [w for w in words if w and w not in _SUFFIXES and w.isalpha()]
    return words[-1] if words else ""


def _tidy(body: str) -> str:
    """No middle-dot separators, line by line (clean_body already took the em
    dashes)."""
    return "\n".join(rules.line(part, 4000) if "\u00b7" in part or "\u2022" in part else part
                     for part in body.split("\n"))


def _claims(raw, body: str, allowed: set[str], reply_text: str) -> list[dict]:
    """The model's claims that hold up, as ground_claims keeps them. One that
    cites the reply must also be the reply's words: most of its longer words
    are in it."""
    said = set(_LONG_WORD.findall(rules.plain(reply_text)))
    shaped = []
    for claim in (raw if isinstance(raw, list) else []):
        if not isinstance(claim, dict):
            continue
        if claim.get("source") == prompts.REPLY_SOURCE:
            words = set(_LONG_WORD.findall(rules.plain(claim.get("text"), 600)))
            if not words or len(words & said) < REPLY_OVERLAP * len(words):
                continue
        shaped.append({"text": claim.get("text"), "source_url": claim.get("source")})
    return ground_claims(shaped, body, allowed)


def _notes(raw, first: str) -> list[str]:
    out: list[str] = []
    for item in (raw if isinstance(raw, list) else []):
        text = rules.line(item, NOTE_CHARS)
        if text and text.lower() not in {x.lower() for x in out}:
            out.append(text)
        if len(out) == MAX_NOTES:
            break
    if not first and ADD_YOUR_NAME not in out:
        out.insert(0, ADD_YOUR_NAME)
    return out


def check_owed(raw, *, task_kind: str, reply_kind: str, thread_subject: str, first: str, allowed: set[str],
               reply_text: str, times: str = "", referrer: str = "",
               flagged: bool = False) -> tuple[Optional[dict], list[str]]:
    """(the cleaned draft {"subject", "body", "claims", "notes"}, the problems
    that need a retry). flagged: the reply was flagged and the student chose
    to draft anyway, so the draft is held to the stricter rules. Pure apart
    from the cleaning it shares with draft.py."""
    if not isinstance(raw, dict):
        return None, [NO_REPLY]
    body = _signed(_tidy(clean_body(raw.get("body"))), first)
    in_thread = task_kind != "referral" and bool(rules.re_subject(thread_subject))
    subject = rules.re_subject(thread_subject) if in_thread else _clean_subject(raw.get("subject"))
    limit = FOLLOWUP_MAX_WORDS if task_kind in SHORT_TASKS else rules.REPLY_WORDS_MAX
    problems = email_problems(IN_THREAD_SUBJECT if in_thread else subject, body, max_words=limit,
                              min_words=MIN_OWED_WORDS)

    for kind in rules.agrees_to_risk(body if in_thread else f"{subject}\n{body}"):
        problems.append(f"It brings up {rules.RISK_WORDS[kind]}. Leave that out completely: keep to email, a video "
                        "call, or their office or lab during the day.")
    if task_kind == "schedule":
        if not rules.safe_meeting(body):
            problems.append("Say how it will happen: a video call, or at their office, lab or another campus "
                            "building.")
        if rules.proposes_phone_call(body):
            problems.append("Propose a video call, not a phone call.")
        if not rules.times_used(times, body):
            problems.append("Offer the times the student typed, copied as they wrote them.")
    mentions = rules.mentions_attachment(body)
    if task_kind == "send_cv" and not mentions:
        problems.append("Say in one sentence that the resume is attached.")
    elif task_kind != "send_cv" and mentions:
        problems.append("Nothing is attached to this email. Do not say anything is attached or enclosed.")
    if task_kind == "referral":
        last = _last_name(referrer)
        if last and last not in set(re.findall(r"[a-z0-9'-]+", rules.plain(body))):
            problems.append(f"Say in the first two sentences that {referrer} suggested writing.")
    if flagged:
        flat = rules.plain(body)
        if _ACCEPTS.search(flat):
            problems.append(FLAGGED_ACCEPTS)
        if _WHEN_OR_MEETING.search(flat) and not rules.safe_meeting(body):
            problems.append(FLAGGED_MEETING)
    if reply_kind == "no_room" and task_kind == "thank_you" and "?" in body:
        problems.append("Ask nothing in this one: no questions at all.")

    draft = {"subject": subject, "body": body,
             "claims": _claims(raw.get("claims"), body, allowed, reply_text), "notes": _notes(raw.get("notes"), first)}
    return draft, problems


# ── The call ─────────────────────────────────────────────────────────────────

async def _structured(system: list[dict], prompt: str) -> Optional[dict]:
    """One structured call: the parsed reply, or None when it could not be
    read. Raises DraftFailed when the model cannot be reached."""
    try:
        if USE_FALLBACK:
            try:
                return await _send(system, prompt, fallback=True)
            except anthropic.BadRequestError:
                logger.warning("[outreach_reply_draft] the fallback beta was refused (400); sending without it")
        return await _send(system, prompt, fallback=False)
    except Exception as exc:
        logger.warning(f"[outreach_reply_draft] model unavailable: {type(exc).__name__}")
        raise DraftFailed(UNAVAILABLE) from exc


async def _send(system: list[dict], prompt: str, *, fallback: bool) -> Optional[dict]:
    kwargs: dict = {
        "model": OUTREACH_REPLY_DRAFT_MODEL,
        "max_tokens": OWED_MAX_TOKENS,
        "system": system,
        "messages": [{"role": "user", "content": prompt}],
    }
    body: dict = {"output_config": {"effort": OUTREACH_REPLY_DRAFT_EFFORT,
                                    "format": {"type": "json_schema", "schema": prompts.owed_schema()}}}
    if fallback:
        body["fallbacks"] = "default"
        kwargs["extra_headers"] = {"anthropic-beta": FALLBACK_BETA}
    kwargs["extra_body"] = body
    message = await llm._anthropic.messages.create(**kwargs)

    stop = getattr(message, "stop_reason", None)
    usage = getattr(message, "usage", None)
    served = getattr(message, "model", None)
    costs.record_anthropic("outreach_reply_draft",
                           served if isinstance(served, str) and served else OUTREACH_REPLY_DRAFT_MODEL, usage)
    logger.info(f"[outreach_reply_draft] stop={stop} in={getattr(usage, 'input_tokens', '?')} "
                f"cache_read={getattr(usage, 'cache_read_input_tokens', '?')} "
                f"out={getattr(usage, 'output_tokens', '?')}")
    if stop in ("refusal", "max_tokens"):
        return None
    for block in reversed(list(getattr(message, "content", None) or [])):
        if getattr(block, "type", None) == "text":
            try:
                parsed = json.loads(getattr(block, "text", "") or "")
            except (TypeError, ValueError):
                return None
            return parsed if isinstance(parsed, dict) else None
    return None


async def write_owed(*, task_kind: str, reply_kind: str, research: dict, record_text: str, student_name: str,
                     grade: str, thread_subject: str, reply_text: str, times: str = "",
                     referral: dict | None = None, flagged: bool = False, flags=()) -> dict:
    """The message the student owes: {"subject", "body", "claims", "notes"}.

    research is the card's own research (for a referral, the first card's:
    the person who replied, who is copied). referral is the new person,
    {"name", "email"} from the reply (rules.clean_read's "named"). subject is
    "Re: <thread_subject>" for a message in the thread; a referral, a first
    email to someone new, gets its own. claims cite a research URL or "reply".
    times are the student's typed windows (<= 300 characters), used only by a
    scheduling message. flagged (with the flag kinds, flags): the reply was
    flagged and the student chose to draft anyway; the prompt names what must
    not be accepted and check_owed holds the draft to it. Raises DraftFailed."""
    if task_kind not in rules.WRITTEN_TASKS or task_kind not in prompts.TASK_GUIDE:
        raise DraftFailed(NOTHING_TO_WRITE)
    if task_kind == "referral" and not isinstance(referral, dict):
        raise DraftFailed("Beaker needs the new person from the reply before it can write to them.")
    research = research if isinstance(research, dict) else {}
    person = research.get("person") if isinstance(research.get("person"), dict) else {}
    referrer = rules.line(person.get("name") or person.get("organization") or "", 120)
    first = first_name(student_name)
    reply = (reply_text if isinstance(reply_text, str) else "").strip()[:rules.REPLY_MAX]
    typed = rules.line(times, TIMES_CHARS) if task_kind == "schedule" else ""
    subject = thread_subject if isinstance(thread_subject, str) else ""
    allowed = research_urls(research) | {prompts.REPLY_SOURCE}

    system = owed_system(record_text=record_text or "", first=first, grade=grade)
    prompt = prompts.owed_prompt(task_kind=task_kind, reply_kind=reply_kind, research=research,
                                 thread_subject=_clean_subject(subject), reply_text=reply, times=typed,
                                 referral=referral, referrer=referrer, flagged=bool(flagged), flags=flags or ())
    extra = ""
    for attempt in (1, 2):
        raw = await _structured(system, prompt + extra)
        result, problems = check_owed(raw, task_kind=task_kind, reply_kind=reply_kind, thread_subject=subject,
                                      first=first, allowed=allowed, reply_text=reply, times=typed,
                                      referrer=referrer, flagged=bool(flagged))
        if not problems:
            return result
        logger.info(f"[outreach_reply_draft] attempt {attempt} rejected: {len(problems)} problem(s)")
        extra = correction(problems, tool=False)
    raise DraftFailed(COULD_NOT_WRITE)
