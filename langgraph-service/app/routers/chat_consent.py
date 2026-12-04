"""
POST /chat/handoff: the student's tap on Start under a chat reply.

The chat advisor never starts a paid agent itself (nodes/chat/handoff.py,
consent.py): its call becomes an offer card holding a sealed token. This route
takes that token back, checks it is this student's, unexpired and unused, and
runs the hand-off. Refusals are plain HTTP before the stream; after that the
stream carries the same events the chat stream did (agent_progress,
agent_screen, then outreach_started or agent_started), a `: ping` every 10 s,
then [DONE].

The run is its own task, kept until it ends, so a closed tab never leaves a
unit half spent (each service also shields its own work).
"""
from __future__ import annotations

import asyncio
import json
import logging

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse

from app.auth import verify_jwt
from app.nodes.chat import consent
from app.nodes.chat.handoff import claim_offer

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/chat", tags=["chat"])

PING_SECONDS = 10.0
_END = object()
_TASKS: set[asyncio.Task] = set()


def _frame(event: dict) -> str:
    return "data: " + json.dumps(event) + "\n\n"


@router.post("/handoff")
async def start_handoff(raw: Request, user_id: str = Depends(verify_jwt)):
    try:
        body = await raw.json()
    except Exception:
        body = None
    token = body.get("token") if isinstance(body, dict) else None
    try:
        entry, args = claim_offer(user_id, token)
    except consent.Refused as exc:
        raise HTTPException(status_code=exc.status, detail={"error": exc.code, "message": exc.message})

    queue: asyncio.Queue = asyncio.Queue()

    async def job():
        try:
            await entry.run(user_id, args, queue.put_nowait)
        except Exception:                    # each run tells its own failures; this is the unexpected rest
            logger.exception(f"[chat_consent] {entry.name} run failed for {user_id}")
            queue.put_nowait({"event": "agent_started", "agent": entry.agent, "outcome": "error",
                              "message": f"{entry.name} could not finish this one."})
        finally:
            queue.put_nowait(_END)

    task = asyncio.ensure_future(job())
    _TASKS.add(task)
    task.add_done_callback(_TASKS.discard)

    async def stream():
        while True:
            try:
                item = await asyncio.wait_for(queue.get(), PING_SECONDS)
            except asyncio.TimeoutError:
                yield ": ping\n\n"
                continue
            if item is _END:
                break
            if isinstance(item, dict) and "event" in item:
                yield _frame(item)
        yield "data: [DONE]\n\n"

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
