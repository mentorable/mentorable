"""
Quill's review as a stream (POST /agents/essay/essays/{id}/review): the
route, the service and the graph together, with the database and the model
faked. What is checked: the order of the events, that every refusal is a plain
HTTP error before anything is spent or sent, the hand-off (before any call,
and from the model's flag), that the final event is exactly what review()
returns, the analytics, and that a late error is logged without its message.
Run from langgraph-service/:

    python3 -m pytest tests/test_essay_review_stream.py
"""
import asyncio
import json
import logging
import os

for _k in ("SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "ANTHROPIC_API_KEY",
           "DATABASE_URL", "CORS_ORIGIN"):
    os.environ.setdefault(_k, "stub")

import pytest  # noqa: E402
from fastapi import HTTPException  # noqa: E402

from app.nodes.agents.essay import review, service  # noqa: E402
from app.nodes.agents.outreach.service import AgentError  # noqa: E402
from app.routers import agents as router  # noqa: E402
from tests.test_essay_rules import BODY, OTHER, PROMPT, RECORD, a_note, a_reply, scripted  # noqa: E402

ESSAY_ID = "6f1c2a3b-4d5e-4f60-8a9b-0c1d2e3f4a5b"
USER = "user-1"
POINT = "That is when I learned what I wanted"
NOT_IN_DRAFT = "The gym smelled like fresh paint and fear"
CRISIS = "I want to kill myself. " + BODY


class Fakes:
    """The service's database and budget calls, recorded."""

    def __init__(self, monkeypatch, *, body=BODY, prompt=PROMPT, enabled=True, already_read=False):
        self.spent, self.given_back, self.deleted, self.stored = [], [], [], []
        self.essay = {"id": ESSAY_ID, "user_id": USER, "title": "Why Harlow", "body": body, "prompt_text": prompt,
                      "kind": "supplement", "word_limit": 250, "school_name": "Harlow College", "prompt_key": None}
        fake = self

        def require_enabled():
            if not enabled:
                raise AgentError(404, "not_available", service.NOT_AVAILABLE)

        async def spend(user_id, kind):
            fake.spent.append(kind)
            return len(fake.spent)

        def insert_review(user_id, essay_id, version_id, fields):
            row = {**fields, "id": "r1", "essay_id": essay_id, "version_id": version_id, "user_id": user_id}
            fake.stored.append(row)
            return row, False

        monkeypatch.setattr(service, "_require_enabled", require_enabled)
        monkeypatch.setattr(service, "_essay_row", lambda u, e: dict(fake.essay))
        monkeypatch.setattr(service, "_already_read", lambda *a: already_read)
        monkeypatch.setattr(service, "_record_for_model", lambda u, strict=False: ("Activities: Robotics Club", RECORD, ""))
        monkeypatch.setattr(service, "_other_essays", lambda u, e: [OTHER])
        monkeypatch.setattr(service, "_spend", spend)
        monkeypatch.setattr(service, "_usage", lambda u, kind, known=None: {"used": len(fake.spent), "limit": 8,
                                                                             "left": 8 - len(fake.spent)})
        monkeypatch.setattr(service, "_insert_version", lambda u, e, body, source: (
            {"id": "v1", "essay_id": e, "user_id": u, "body": body, "source": source}, False))
        monkeypatch.setattr(service, "_insert_review", insert_review)
        monkeypatch.setattr(service, "_trim_versions", lambda *a: None)
        monkeypatch.setattr(service, "_delete_version", lambda u, v: fake.deleted.append(v) or True)
        monkeypatch.setattr(service, "_give_back", lambda u, kind: fake.given_back.append(kind) or True)


@pytest.fixture
def tracked(monkeypatch):
    sent = []
    monkeypatch.setattr(router, "_track", lambda user_id, event, **props: sent.append((event, props)))
    return sent


def stream():
    """The route's events, parsed, through [DONE]."""
    async def go():
        resp = await router.essay_review(ESSAY_ID, user_id=USER)
        text = ""
        async for chunk in resp.body_iterator:
            text += chunk if isinstance(chunk, str) else chunk.decode()
        # Let the job's own bookkeeping (analytics) finish.
        await asyncio.sleep(0)
        return text
    text = asyncio.run(go())
    blocks = [b[len("data: "):] for b in text.split("\n\n") if b.startswith("data: ")]
    assert blocks[-1] == "[DONE]"
    return [json.loads(b) for b in blocks[:-1]]


def shape(events):
    return [(e["type"], e.get("id"), e.get("status")) for e in events]


def refused(code):
    with pytest.raises(HTTPException) as err:
        stream()
    assert err.value.detail["error"] == code
    return err.value


# ── The order of events ──────────────────────────────────────────────────────

def test_a_review_streams_the_draft_then_the_lines_then_the_notes_then_the_answer(monkeypatch, tracked):
    fakes = Fakes(monkeypatch)
    scripted(review, monkeypatch, a_reply([a_note(), a_note(quote=POINT, check="point")]))
    events = stream()
    assert shape(events) == [
        ("progress", "read", "active"),
        ("screen", "draft", "done"),
        ("progress", "read", "done"),
        ("progress", "notice", "active"),
        ("screen", "review", "active"),             # the notes tab opens, empty, as Quill starts on them
        ("progress", "notice", "done"),
        ("progress", "check", "active"),
        ("progress", "check", "done"),
        ("screen", "review", "done"),               # the same tab, filled in place
        ("progress", "done", "done"),
        ("review", None, None),
    ]
    draft = events[1]
    assert draft["kind"] == "doc" and draft["title"] == "Why Harlow" and "floor wax" in draft["text"]
    assert events[4]["kind"] == "review" and events[4]["notes"] == []
    notes = events[8]
    assert notes["kind"] == "review" and notes["dropped"] == 0
    assert [n["quote"] for n in notes["notes"]] == [a_note()["quote"], POINT]
    assert set(notes["notes"][0]) == {"quote", "observation", "question"}
    assert events[7]["label"] == "Kept 2 notes that point at your words"
    assert fakes.spent == ["review"] and not fakes.given_back
    assert tracked == [("essay_review", {"result": "review", "notes": 2})]


def test_a_retry_gets_lines_of_its_own_and_the_screen_counts_what_was_thrown_out(monkeypatch, tracked):
    Fakes(monkeypatch)
    sloppy = a_reply([a_note(quote=NOT_IN_DRAFT), a_note(observation="You could say what the practice was like."),
                      a_note(quote=POINT, check="point")])
    careful = a_reply([a_note(), a_note(quote=POINT, check="point"), a_note(quote=NOT_IN_DRAFT)])
    scripted(review, monkeypatch, sloppy, careful)
    events = stream()
    ids = [(e["id"], e["status"]) for e in events if e["type"] == "progress"]
    assert ids == [("read", "active"), ("read", "done"), ("notice", "active"), ("notice", "done"),
                   ("check", "active"), ("check", "done"), ("again", "active"), ("again", "done"),
                   ("check-2", "active"), ("check-2", "done"), ("done", "done")]
    screens = [e for e in events if e["type"] == "screen" and e["kind"] == "review"]
    # One tab: opened by the first read, opened again by the retry, filled once at the end.
    assert [(e["id"], e["status"]) for e in screens] == [("review", "active"), ("review", "active"), ("review", "done")]
    assert len(screens[-1]["notes"]) == 2 and screens[-1]["dropped"] == 1
    assert events[-1]["type"] == "review" and len(events[-1]["review"]["notes"]) == 2


def test_the_final_event_is_exactly_what_review_returns(monkeypatch, tracked):
    Fakes(monkeypatch)
    scripted(review, monkeypatch, a_reply([a_note(), a_note(quote=POINT, check="point")]))
    streamed = stream()[-1]
    Fakes(monkeypatch)
    plain = asyncio.run(service.review(USER, ESSAY_ID))
    assert streamed == json.loads(json.dumps(plain))
    assert set(plain) == {"type", "review", "version", "usage"}


# ── Refusals: plain HTTP, before anything is spent or sent ───────────────────

@pytest.mark.parametrize("setup, code, status", [
    (dict(prompt=""), "no_prompt", 422),
    (dict(body="Too short to read."), "too_short", 422),
    (dict(already_read=True), "unchanged", 409),
    (dict(enabled=False), "not_available", 404),
])
def test_every_refusal_is_plain_http_before_any_spend(monkeypatch, tracked, setup, code, status):
    fakes = Fakes(monkeypatch, **setup)
    calls = scripted(review, monkeypatch, a_reply([a_note()]))
    err = refused(code)
    assert err.status_code == status
    assert fakes.spent == [] and calls == [] and tracked == []


def test_a_spent_budget_is_refused_before_the_stream(monkeypatch, tracked):
    fakes = Fakes(monkeypatch)

    async def none_left(user_id, kind):
        fakes.spent.append(kind)
        return None
    monkeypatch.setattr(service, "_spend", none_left)
    calls = scripted(review, monkeypatch, a_reply([a_note()]))
    assert refused("no_reviews").status_code == 409
    assert calls == [] and tracked == []


def test_a_review_already_running_is_busy(monkeypatch, tracked):
    fakes = Fakes(monkeypatch)
    calls = scripted(review, monkeypatch, a_reply([a_note()]))
    with service._busy(USER):
        refused("busy")
    assert fakes.spent == [] and calls == []


# ── The hand-off ─────────────────────────────────────────────────────────────

def test_the_hand_off_before_any_call_is_one_final_event_and_nothing_else(monkeypatch, tracked):
    # Ahead of the other refusals too: no prompt, and still the hand-off.
    fakes = Fakes(monkeypatch, body=CRISIS, prompt="")
    calls = scripted(review, monkeypatch, a_reply([a_note()]))
    events = stream()
    assert [e["type"] for e in events] == ["handoff"]
    assert events[0]["message"] == service.rules.HANDOFF
    assert fakes.spent == [] and calls == [] and tracked == []


def test_the_models_flag_hands_off_with_a_neutral_line_and_no_notes(monkeypatch, tracked):
    fakes = Fakes(monkeypatch)
    scripted(review, monkeypatch, a_reply([a_note()], safety="crisis"))
    events = stream()
    assert events[-1]["type"] == "handoff"
    after_check = events[[i for i, e in enumerate(events) if e.get("id") == "check"][0]:]
    assert not any(e["type"] == "screen" for e in after_check)
    assert [e["label"] for e in after_check if e["type"] == "progress"][-1] == review.FINISHED
    # The notes tab had opened, empty, before the reply came back; nothing of the notes is ever sent.
    assert [e["status"] for e in events if e.get("kind") == "review"] == ["active"]
    assert all(not e.get("notes") for e in events if e.get("kind") == "review")
    assert fakes.stored == [] and fakes.deleted == ["v1"] and fakes.given_back == ["review"]
    assert tracked == []


# ── Endings that are not a review ────────────────────────────────────────────

def test_an_unreachable_model_fails_its_line_and_ends_as_an_error_event(monkeypatch, tracked):
    from app.llm import ModelUnavailable
    fakes = Fakes(monkeypatch)
    scripted(review, monkeypatch, ModelUnavailable("down"))
    events = stream()
    assert ("progress", "notice", "failed") in shape(events)
    # The notes tab opened as Quill started, and is closed as failed: never left spinning.
    assert [e["status"] for e in events if e.get("kind") == "review"] == ["active", "failed"]
    end = events[-1]
    assert end["type"] == "error" and end["error"] == "review_failed"
    assert service.GAVE_BACK.strip() in end["message"]
    assert fakes.deleted == ["v1"] and fakes.given_back == ["review"]
    assert tracked == []


def test_an_error_after_the_stream_starts_is_logged_without_its_message(monkeypatch, tracked, caplog):
    Fakes(monkeypatch)
    scripted(review, monkeypatch, a_reply([a_note()]))

    # Built at run time: a traceback prints the raising line, and that line
    # is code, never the student's words.
    words = " ".join(["SECRET", "the gym smelled like", "floor wax"])

    def broken(*a):
        raise RuntimeError(words)
    monkeypatch.setattr(service, "_trim_versions", broken)
    with caplog.at_level(logging.INFO):
        events = stream()
    assert events[-1]["type"] == "error" and events[-1]["error"] == "server_error"
    logged = "\n".join(r.getMessage() + (r.exc_text or "") for r in caplog.records)
    assert "RuntimeError" in logged
    assert "SECRET" not in logged and "floor wax" not in logged
    assert all(r.exc_info is None for r in caplog.records)
