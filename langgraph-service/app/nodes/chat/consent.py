"""
The student's own yes for a chat action that spends something.

The chat advisor reads text the student did not write (listing titles, contact
names and organizations from web pages), so a model call can be steered. A
prompt that says "ask first" is not a control. Here a paid hand-off the
advisor calls never runs from the chat turn: it becomes a sealed offer that
goes to the page (never to the model), and only the student's tap on Start
sends it back (POST /chat/handoff, app/routers/chat_consent.py).

An offer is a Fernet token (encrypted and authenticated) over whose it is,
which hand-off, the exact arguments, and a one-time id. Fernet because the
arguments can hold what Talon is told never to store in plain text (the
eligibility chips and citizenship): the token is saved with the chat message,
and there it is opaque. The key is derived from the service role key, which is
always set and never leaves the backend.

One tap per offer: a used id is remembered until the offer would have expired
anyway. The memory is per process, so a restart forgets it; the worst that
buys is the same student pressing Start on the same offer twice, which spends
their own unit with their own tap, and each service's busy lock still holds.
"""
from __future__ import annotations

import base64
import hashlib
import json
import threading
import time
import uuid

from cryptography.fernet import Fernet, InvalidToken

from app import config

OFFER_TTL = 30 * 60          # seconds an offer can be started after the advisor made it
TOKEN_MAX = 8000             # characters; arguments past this are not an offer anyone typed

_LABEL = b"mentorable/chat-consent/v1"


class Refused(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


EXPIRED = "This offer has expired. Ask in chat again and a new one will appear."
INVALID = "This offer could not be read. Ask in chat again."
USED = "This one has already been started."


def _fernet() -> Fernet:
    secret = str(config.SUPABASE_SERVICE_ROLE_KEY or "").encode()
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(_LABEL + b"\0" + secret).digest()))


def seal(user_id: str, action: str, args: dict) -> tuple[str, int]:
    """(the offer's token, when it expires as a unix time)."""
    payload = {"u": str(user_id), "a": action, "p": args, "n": uuid.uuid4().hex}
    token = _fernet().encrypt(json.dumps(payload, separators=(",", ":")).encode()).decode()
    return token, int(time.time()) + OFFER_TTL


def unseal(token, user_id: str) -> tuple[str, dict, str]:
    """(action, arguments, one-time id) for this student's offer, or Refused.
    An offer made for another student reads as unreadable, never as theirs."""
    if not isinstance(token, str) or not token or len(token) > TOKEN_MAX:
        raise Refused(400, "bad_offer", INVALID)
    f = _fernet()
    try:
        raw = f.decrypt(token.encode(), ttl=OFFER_TTL)
    except InvalidToken:
        try:                                 # authentic but too old, or not ours at all?
            f.decrypt(token.encode())
        except InvalidToken:
            raise Refused(400, "bad_offer", INVALID)
        raise Refused(410, "expired", EXPIRED)
    try:
        payload = json.loads(raw)
    except ValueError:
        raise Refused(400, "bad_offer", INVALID)
    if not isinstance(payload, dict) or payload.get("u") != str(user_id):
        raise Refused(400, "bad_offer", INVALID)
    action, args, nonce = payload.get("a"), payload.get("p"), payload.get("n")
    if not isinstance(action, str) or not isinstance(args, dict) or not isinstance(nonce, str):
        raise Refused(400, "bad_offer", INVALID)
    return action, args, nonce


_USED: dict[str, float] = {}
_LOCK = threading.Lock()


def claim(nonce: str) -> bool:
    """True the first time an offer is started, False after."""
    now = time.time()
    with _LOCK:
        for key in [k for k, until in _USED.items() if until < now]:
            del _USED[key]
        if nonce in _USED:
            return False
        _USED[nonce] = now + OFFER_TTL + 60
        return True
