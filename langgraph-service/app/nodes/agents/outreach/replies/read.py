"""
Reading a reply the student pasted: one Haiku call.

The code screen (rules.screen_reply) has already run by the time this is
called; this adds what a rule cannot see: the kind of reply, the dates it
names, what was promised, a person it points to, and the model's own safety
flag. Everything the model returns goes through rules.clean_read: a date
counts only when its words are in the reply, an address only when the reply
writes it, and a missing safety flag counts as raised.

The reply is another adult's words: it is fenced as data, and nothing of it
(nor of the model's answer) is ever logged. Logs carry the kind of failure
only. Any failure is None, and the caller gives the read back.
"""
import asyncio
import logging
from datetime import date
from typing import Optional

from app.llm import ModelUnavailable, tool_completion
from app.models import OUTREACH_REPLY_READ_MODEL
from app.nodes.agents.outreach.replies import prompts
from app.nodes.agents.outreach.replies.rules import REPLY_MAX, clean_read

logger = logging.getLogger(__name__)

READ_SECONDS = 45.0             # the student is waiting on the page
READ_MAX_TOKENS = 1400          # a read is a few hundred tokens; Haiku 5.5 counts about a third more


async def read_reply(text: str, *, contact: dict, first_email: str, today: date) -> Optional[dict]:
    """{"kind", "safety", "summary", "dates", "promises", "named", "deadline",
    "return_on"} as rules.clean_read makes it, or None when the model could
    not be reached or gave nothing usable. Never raises (a cancelled caller
    still cancels)."""
    if not isinstance(text, str) or not text.strip():
        return None
    reply = text.strip()[:REPLY_MAX]
    prompt = prompts.read_prompt(reply=reply, contact=contact, first_email=first_email or "", today=today)
    try:
        raw = await asyncio.wait_for(
            tool_completion(model=OUTREACH_REPLY_READ_MODEL, prompt=prompt, tool=prompts.READ_TOOL,
                            max_tokens=READ_MAX_TOKENS, label="outreach_reply_read"),
            READ_SECONDS)
    except (ModelUnavailable, asyncio.TimeoutError) as exc:
        logger.warning(f"[outreach_reply_read] no answer: {type(exc).__name__}")
        return None
    except Exception as exc:
        logger.warning(f"[outreach_reply_read] stopped: {type(exc).__name__}")
        return None
    if not isinstance(raw, dict):
        logger.warning("[outreach_reply_read] no usable read")
        return None
    return clean_read(raw, reply, today)
