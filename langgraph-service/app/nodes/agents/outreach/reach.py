"""
How within reach a person the student named is: one small model call.

Only for the named-person path, where no list was read and so nobody has
judged them yet. The answer is a suggestion: callers pass it through
match.settle_reach, where the rules decide, and on that path only
"out_of_reach" changes anything (Beaker says so once, and the student can
still go ahead).

The person's own words on their pages are fenced as data. Nothing is logged
but the kind of failure, and any failure is None.
"""
import asyncio
import logging
from typing import Optional

from app.llm import ModelUnavailable, tool_completion
from app.models import OUTREACH_REACH_MODEL
from app.nodes.agents.outreach import prompts
from app.nodes.agents.outreach.match import REACHES
from app.nodes.common import clean_text

logger = logging.getLogger(__name__)

REACH_SECONDS = 20.0            # the student is waiting, and a missing answer only skips a warning
FACTS_READ = 6


async def judge_reach(person: dict, facts: list[dict]) -> Optional[str]:
    """"approachable", "senior" or "out_of_reach" as the model sees it, or
    None when it could not say. Never raises (a cancelled caller still
    cancels)."""
    person = person if isinstance(person, dict) else {}
    who = {"name": clean_text(person.get("name"), 120), "title": clean_text(person.get("title"), 160),
           "organization": clean_text(person.get("organization"), 160)}
    if not who["name"] and not who["title"]:
        return None
    said = [{"text": clean_text(f.get("text"), 240)} for f in (facts if isinstance(facts, list) else [])
            if isinstance(f, dict)][:FACTS_READ]
    try:
        raw = await asyncio.wait_for(
            tool_completion(model=OUTREACH_REACH_MODEL, tool=prompts.REACH_TOOL, max_tokens=300,
                            label="outreach_reach", prompt=prompts.reach_prompt(person=who, facts=said)),
            REACH_SECONDS)
    except (ModelUnavailable, asyncio.TimeoutError) as exc:
        logger.warning(f"[outreach_reach] no answer: {type(exc).__name__}")
        return None
    except Exception as exc:
        logger.warning(f"[outreach_reach] stopped: {type(exc).__name__}")
        return None
    word = raw.get("reach") if isinstance(raw, dict) else None
    return word if isinstance(word, str) and word in REACHES else None
