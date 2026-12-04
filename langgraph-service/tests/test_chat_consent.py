"""The student's own yes for what the chat advisor cannot be trusted to decide
(app/nodes/chat/consent.py, handoff.offer/claim_offer, tools._delete_portfolio_item,
routers/chat_consent.py).

The advisor reads text from web pages, so a steered call must not be able to
delete a record row or spend an agent unit. A delete call only offers the row
as stored; a paid hand-off only offers a sealed token the model never sees,
which runs once, for its own student, before it expires, and only through
POST /chat/handoff."""
import asyncio
import dataclasses
import json
import time
from types import SimpleNamespace as NS

import pytest

from tests.memory_world import U, V  # noqa: F401  (first: it stubs the Supabase client)

import app.graphs.chat as graph_mod  # noqa: E402
import app.nodes.chat.advisor as advisor  # noqa: E402
import app.nodes.chat.handoff as handoff  # noqa: E402
from app.nodes.agents import registry  # noqa: E402
from app.nodes.chat import consent  # noqa: E402
from tests.test_chat_graph import Model, drive, inputs, tool_use  # noqa: E402


# ── Delete: the card, never the delete ───────────────────────────────────────

def _delete_turn(w, monkeypatch, item_id):
    w.db.t["student_activities"].append({"id": "a1", "user_id": U, "title": "Robotics Club captain",
                                         "organization": "Westview High", "position": "Captain", "order_index": 0})
    w.db.t["student_activities"].append({"id": "b1", "user_id": V, "title": "Someone else's club", "order_index": 0})
    model = Model([
        {"stop": "tool_use", "content": [tool_use("delete_portfolio_item", {"kind": "activity", "id": item_id})]},
        {"stop": "end_turn", "texts": ["Tap Delete if you want it gone."]},
    ])
    monkeypatch.setattr(advisor, "_anthropic", NS(messages=model))
    monkeypatch.setattr(advisor.posthog_client, "capture", lambda *a, **k: None)
    chunks = drive(graph_mod.create_chat_graph(), inputs())
    told = json.loads(model.calls[1]["messages"][-1]["content"][0]["content"])
    return chunks, told


def test_a_delete_call_deletes_nothing_and_offers_the_row_as_stored(w, monkeypatch):
    chunks, told = _delete_turn(w, monkeypatch, "a1")
    assert [r["id"] for r in w.db.t["student_activities"]] == ["a1", "b1"]       # nothing removed
    (offer,) = [c for c in chunks if c.get("event") == "delete_offer"]
    assert offer == {"event": "delete_offer", "kind": "activity", "id": "a1", "title": "Robotics Club captain",
                     "detail": "Captain, Westview High"}
    assert not [c for c in chunks if c.get("event") == "portfolio_changed"]     # no "Removed" toast
    assert told["outcome"] == "offered" and "Never say it has been removed" in told["note"]


def test_another_students_row_is_never_offered(w, monkeypatch):
    chunks, told = _delete_turn(w, monkeypatch, "b1")
    assert told["success"] is False
    assert not [c for c in chunks if c.get("event") == "delete_offer"]
    assert len(w.db.t["student_activities"]) == 2


# ── The sealed offer ─────────────────────────────────────────────────────────

def test_an_offer_opens_only_for_its_own_student():
    token, expires_at = consent.seal(U, "start_finder", {"lane": "scholarship", "want": "Nursing money"})
    assert expires_at > time.time() and "Nursing" not in token            # opaque where it is saved
    assert consent.unseal(token, U)[:2] == ("start_finder", {"lane": "scholarship", "want": "Nursing money"})
    with pytest.raises(consent.Refused) as other:
        consent.unseal(token, V)
    assert other.value.code == "bad_offer"


@pytest.mark.parametrize("bad", [None, "", "x" * 9000, "not-a-token"])
def test_a_forged_or_tampered_offer_is_refused(bad):
    with pytest.raises(consent.Refused) as exc:
        consent.unseal(bad, U)
    assert exc.value.code == "bad_offer" and exc.value.status == 400


def test_a_tampered_token_is_refused():
    token, _ = consent.seal(U, "start_finder", {})
    flipped = token[:-6] + ("A" if token[-6] != "A" else "B") + token[-5:]
    with pytest.raises(consent.Refused):
        consent.unseal(flipped, U)


def test_an_old_offer_says_it_expired(monkeypatch):
    real = time.time
    monkeypatch.setattr(time, "time", lambda: real() - consent.OFFER_TTL - 5)
    token, _ = consent.seal(U, "find_essay_topics", {})
    monkeypatch.setattr(time, "time", real)
    with pytest.raises(consent.Refused) as exc:
        consent.unseal(token, U)
    assert exc.value.status == 410 and exc.value.code == "expired"


@pytest.fixture
def quill(monkeypatch):
    """Quill's hand-off with its run recorded instead of spending anything."""
    runs = []

    async def run(user_id, args, writer):
        runs.append((user_id, args))
        writer({"event": "agent_started", "agent": "essay", "outcome": "topics", "link": "/agents/essay",
                "count": 1, "names": ["Bikes"]})
        return {"success": True, "outcome": "topics"}

    real = handoff.HANDOFFS[handoff.FIND_ESSAY_TOPICS]
    monkeypatch.setitem(handoff.HANDOFFS, handoff.FIND_ESSAY_TOPICS, dataclasses.replace(real, run=run))
    return runs


def _offer(tool, args, user_id=U):
    events = []
    handoff.offer(tool, user_id, args, events.append)
    return events[0]["token"]


def test_an_offer_runs_once(quill):
    token = _offer(handoff.FIND_ESSAY_TOPICS, {})
    asyncio.run(handoff.start_offer(U, token, lambda e: None))
    with pytest.raises(consent.Refused) as again:
        asyncio.run(handoff.start_offer(U, token, lambda e: None))
    assert again.value.code == "already_started" and len(quill) == 1


def test_an_agent_switched_off_after_the_offer_does_not_run(quill, monkeypatch):
    token = _offer(handoff.FIND_ESSAY_TOPICS, {})
    monkeypatch.setitem(registry.AGENTS, "essay", registry.AgentSpec("essay", "Quill", False, {}))
    with pytest.raises(consent.Refused) as exc:
        asyncio.run(handoff.start_offer(U, token, lambda e: None))
    assert exc.value.status == 404 and quill == []


def test_a_free_hand_off_cannot_be_smuggled_through_start(quill):
    token, _ = consent.seal(U, handoff.SUGGEST_MOCK, {"mode": "college"})
    with pytest.raises(consent.Refused):
        asyncio.run(handoff.start_offer(U, token, lambda e: None))


def test_only_the_tools_own_arguments_ride_in_the_offer():
    token = _offer(handoff.START_FINDER, {"lane": "activity", "want": "Free coding camps", "user_id": V,
                                          "try_id": "someone-elses"})
    _, args, _ = consent.unseal(token, U)
    assert args == {"lane": "activity", "want": "Free coding camps"}


def test_a_want_too_short_to_search_gets_no_card():
    events = []
    told = handoff.offer(handoff.START_FINDER, U, {"lane": "scholarship", "want": "money"}, events.append)
    assert told["error"] == "bad_want" and events == []


# ── POST /chat/handoff ───────────────────────────────────────────────────────

def _client(user_id=U):
    from fastapi.testclient import TestClient
    import app.main as main
    from app.auth import verify_jwt
    main.app.dependency_overrides[verify_jwt] = lambda: user_id
    return main.app, TestClient(main.app)


def test_start_streams_the_run_and_a_second_press_is_refused(quill):
    token = _offer(handoff.FIND_ESSAY_TOPICS, {})
    app, client = _client()
    try:
        res = client.post("/chat/handoff", json={"token": token})
        again = client.post("/chat/handoff", json={"token": token})
    finally:
        app.dependency_overrides.clear()
    assert res.status_code == 200 and res.headers["content-type"].startswith("text/event-stream")
    frames = [json.loads(line[6:]) for line in res.text.splitlines()
              if line.startswith("data: ") and line != "data: [DONE]"]
    assert frames == [{"event": "agent_started", "agent": "essay", "outcome": "topics", "link": "/agents/essay",
                       "count": 1, "names": ["Bikes"]}]
    assert res.text.rstrip().endswith("data: [DONE]")
    assert again.status_code == 409 and again.json()["detail"]["error"] == "already_started"
    assert quill == [(U, {})]


def test_start_with_another_students_offer_is_refused_before_anything_runs(quill):
    token = _offer(handoff.FIND_ESSAY_TOPICS, {}, user_id=V)
    app, client = _client(U)
    try:
        res = client.post("/chat/handoff", json={"token": token})
    finally:
        app.dependency_overrides.clear()
    assert res.status_code == 400 and res.json()["detail"]["error"] == "bad_offer" and quill == []
