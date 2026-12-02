"""The chat advisor handing work to Beaker (app/nodes/chat/handoff.py): the
graph routes start_outreach to its own node, Beaker's own service runs with
its own budgets, its checklist streams into the reply, the advisor reads back
what happened (never the email), one hand-off per reply, a refusal said
plainly, a run that finishes even when the student leaves, and no way to send
from chat. Then the same for Talon (start_finder), Quill (find_essay_topics)
and Poise (suggest_mock, a free link that spends nothing), with one hand-off
per reply across all four agents."""
import asyncio
import json
from types import SimpleNamespace as NS

import pytest

from tests.test_chat_graph import drive, faked, inputs, tool_use

import app.nodes.chat.handoff as handoff  # noqa: E402
from app.nodes.agents import registry  # noqa: E402
from app.nodes.agents.outreach import service as beaker  # noqa: E402
from app.nodes.chat import tools as chat_tools  # noqa: E402
from app.nodes.chat import build_prompt  # noqa: E402
from app.nodes.agents import usage  # noqa: E402
from app.nodes.agents.essay import service as quill  # noqa: E402
from app.nodes.agents.finder import service as talon  # noqa: E402
from app.nodes.agents.interview import service as poise  # noqa: E402
from app.graphs.chat import route_after_advisor  # noqa: E402

FIXTURES = (faked,)      # the chat graph with a scripted model, shared with test_chat_graph.py

CONTACT = {"id": "c1", "name": "Dr. Maria Lee", "organization": "USF", "subject": "Coral sensors",
           "body": "Dear Dr. Lee, the whole email", "email": "mlee@usf.edu"}


@pytest.fixture
def service(monkeypatch):
    """Beaker's service, faked: records each run and streams two checklist lines."""
    world = NS(runs=[], final={"type": "draft", "contact": CONTACT}, refuse=None)

    async def run(kind, user_id, body, emit):
        world.runs.append((kind, body))
        if world.refuse:
            raise world.refuse
        await emit({"type": "progress", "id": "record", "label": "Reading your record", "status": "done"})
        await emit({"type": "other", "id": "x"})                       # not a progress line: never forwarded
        await emit({"type": "progress", "id": "pick", "label": "Found Dr. Maria Lee", "status": "done"})
        return world.final

    monkeypatch.setattr(beaker, "draft", lambda u, b, e: run("draft", u, b, e))
    monkeypatch.setattr(beaker, "shortlist", lambda u, b, e: run("shortlist", u, b, e))
    monkeypatch.setattr(handoff.posthog_client, "capture", lambda *a, **k: None)
    return world


def results_sent(call) -> list[dict]:
    """The tool results the advisor was given in this model call."""
    last = call["messages"][-1]["content"]
    return [json.loads(b["content"]) for b in last if b.get("type") == "tool_result"]


def test_a_named_person_goes_to_beaker_and_the_page_gets_its_checklist_and_card(faked, service):
    graph = faked.graph([
        {"stop": "tool_use", "texts": ["Handing this to Beaker. "],
         "content": [tool_use("start_outreach", {"person_name": "Maria Lee", "organization": "USF",
                                                 "purpose": "research"})]},
        {"stop": "end_turn", "texts": ["Beaker drafted an email to Dr. Lee."]},
    ])
    chunks = drive(graph, inputs())
    kind, body = service.runs[0]
    assert kind == "draft" and body["try_id"] is None and body["person"]["name"] == "Maria Lee"
    assert body["purpose"] == "research" and body["voice"] == "warm" and body["length"] == "brief"
    progress = [c["progress"]["id"] for c in chunks if c.get("event") == "agent_progress"]
    assert progress == ["record", "pick"]
    card = next(c for c in chunks if c.get("event") == "outreach_started")
    assert card["outcome"] == "draft" and card["link"] == "/agents/outreach/c1" and card["name"] == "Dr. Maria Lee"
    assert {"tools_ran": True} in chunks                 # the chat message is not given back after this
    told = results_sent(faked.model.calls[1])[0]
    assert told["outcome"] == "draft" and told["subject"] == "Coral sensors"
    assert "the whole email" not in json.dumps(told)    # the advisor never gets the email to paste


def test_a_goal_becomes_a_shortlist_the_student_picks_from_on_the_agents_page(faked, service):
    service.final = {"type": "shortlist", "try_id": "t1", "candidates": [{"name": "Ana Diaz"}, {"name": "Ben Ortiz"}]}
    graph = faked.graph([
        {"stop": "tool_use", "content": [tool_use("start_outreach", {
            "goal": "A marine biologist in Florida who works on seagrass", "purpose": "informational"})]},
        {"stop": "end_turn", "texts": ["Beaker found two people."]},
    ])
    chunks = drive(graph, inputs())
    assert service.runs[0] == ("shortlist", {"goal": "A marine biologist in Florida who works on seagrass"})
    card = next(c for c in chunks if c.get("event") == "outreach_started")
    assert card["outcome"] == "shortlist" and card["link"] == "/agents/outreach/new"
    assert results_sent(faked.model.calls[1])[0]["people"] == ["Ana Diaz", "Ben Ortiz"]


def test_one_hand_off_per_reply(faked, service):
    again = {"stop": "tool_use", "content": [tool_use("start_outreach", {"person_name": "Ben Ortiz",
                                                                          "purpose": "research"}, id="t2")]}
    graph = faked.graph([
        {"stop": "tool_use", "content": [tool_use("start_outreach", {"person_name": "Maria Lee", "purpose": "research"})]},
        again,
        {"stop": "end_turn", "texts": ["Done."]},
    ])
    drive(graph, inputs())
    assert len(service.runs) == 1
    assert results_sent(faked.model.calls[2])[0]["error"] == "one_per_reply"


def test_two_hand_offs_in_one_turn_run_only_the_first(faked, service):
    graph = faked.graph([
        {"stop": "tool_use", "content": [
            tool_use("start_outreach", {"person_name": "Maria Lee", "purpose": "research"}, id="a"),
            tool_use("start_outreach", {"person_name": "Ben Ortiz", "purpose": "research"}, id="b")]},
        {"stop": "end_turn", "texts": ["Done."]},
    ])
    drive(graph, inputs())
    assert len(service.runs) == 1
    sent = results_sent(faked.model.calls[1])
    assert sent[0]["outcome"] == "draft" and sent[1]["error"] == "one_per_reply"


def test_a_refusal_is_told_to_the_advisor_and_shown_on_the_page(faked, service):
    service.refuse = beaker.AgentError(409, "no_tries", "You have used both of your tries.")
    graph = faked.graph([
        {"stop": "tool_use", "content": [tool_use("start_outreach", {"person_name": "Maria Lee", "purpose": "research"})]},
        {"stop": "end_turn", "texts": ["You're out of Beaker tries."]},
    ])
    chunks = drive(graph, inputs())
    told = results_sent(faked.model.calls[1])[0]
    assert told == {"success": False, "outcome": "refused", "error": "no_tries",
                    "message": "You have used both of your tries."}
    card = next(c for c in chunks if c.get("event") == "outreach_started")
    assert card["outcome"] == "error" and "both of your tries" in card["message"]


def test_a_failed_run_says_whether_the_try_came_back(faked, service):
    service.final = {"type": "error", "error": "not_found", "message": "Beaker could not find them. Your try was given back.",
                     "refunded": True}
    graph = faked.graph([
        {"stop": "tool_use", "content": [tool_use("start_outreach", {"person_name": "Maria Lee", "purpose": "research"})]},
        {"stop": "end_turn", "texts": ["No luck."]},
    ])
    drive(graph, inputs())
    told = results_sent(faked.model.calls[1])[0]
    assert told["success"] is False and told["try_given_back"] is True


def test_a_goal_too_thin_to_search_is_refused_before_anything_is_spent(faked, service):
    graph = faked.graph([
        {"stop": "tool_use", "content": [tool_use("start_outreach", {"goal": "a professor", "purpose": "research"})]},
        {"stop": "end_turn", "texts": ["Who would you like to reach?"]},
    ])
    drive(graph, inputs())
    assert service.runs == [] and results_sent(faked.model.calls[1])[0]["error"] == "bad_goal"


def test_ordinary_tools_in_the_same_turn_still_run(faked, service):
    graph = faked.graph([
        {"stop": "tool_use", "content": [
            tool_use("view_portfolio", id="a"),
            tool_use("start_outreach", {"person_name": "Maria Lee", "purpose": "research"}, id="b")]},
        {"stop": "end_turn", "texts": ["Done."]},
    ])
    drive(graph, inputs())
    assert faked.ran == [("view_portfolio", {})] and len(service.runs) == 1


def test_a_run_beaker_started_finishes_when_the_student_leaves(monkeypatch):
    done = []

    async def slow(user_id, body, emit):
        await asyncio.sleep(0.05)
        done.append(body["person"]["name"])
        return {"type": "draft", "contact": CONTACT}

    monkeypatch.setattr(beaker, "draft", slow)
    monkeypatch.setattr(handoff.posthog_client, "capture", lambda *a, **k: None)

    async def go():
        reply = asyncio.ensure_future(handoff.start_outreach("u1", {"person_name": "Maria Lee",
                                                                    "purpose": "research"}, lambda e: None))
        await asyncio.sleep(0.01)
        reply.cancel()                                   # the tab closed mid-reply
        with pytest.raises(asyncio.CancelledError):
            await reply
        await asyncio.sleep(0.1)
    asyncio.run(go())
    assert done == ["Maria Lee"]


def test_chat_offers_the_hand_off_only_while_beaker_is_on_and_never_a_send():
    names = [t["name"] for t in chat_tools.tools_for({})]
    assert "start_outreach" in names
    assert not [n for n in names if "send" in n or "email" in n]
    off = registry.AgentSpec("outreach", "Beaker", False, {})
    try:
        registry.AGENTS["outreach"], real = off, registry.AGENTS["outreach"]
        assert "start_outreach" not in [t["name"] for t in chat_tools.tools_for({})]
    finally:
        registry.AGENTS["outreach"] = real


def test_the_hand_off_wording_carries_no_em_dashes():
    texts = [json.dumps(handoff.START_OUTREACH_TOOL)] + [handoff._summary(f)[0]["note"] for f in (
        {"type": "draft", "contact": CONTACT}, {"type": "shortlist", "candidates": []}, {"type": "question"})]
    assert not [t for t in texts if "—" in t or "–" in t]


# ── Talon, Quill and Poise ────────────────────────────────────────────────────

LISTINGS = [{"id": "i1", "title": "Future Nurses Award", "summary": "The whole listing text", "amount_text": "$2,000"},
            {"id": "i2", "title": "Gulf Coast STEM Scholarship", "summary": "More listing text"}]


@pytest.fixture
def agents(monkeypatch):
    """Talon's and Quill's services, faked, and Poise's made to fail loudly if
    anything calls it or spends a unit."""
    world = NS(finds=[], topics=0, refuse=None, spent=[],
               final={"type": "results", "search": {"id": "s1", "lane": "scholarship"}, "items": LISTINGS})

    async def find(user_id, body, emit):
        world.finds.append(body)
        if world.refuse:
            raise world.refuse
        await emit({"type": "progress", "id": "search", "label": "Searching", "status": "done"})
        await emit({"type": "screen", "id": "search-1", "kind": "search", "status": "done"})
        return world.final

    async def find_topics(user_id):
        world.topics += 1
        if world.refuse:
            raise world.refuse
        return {"topics": [{"id": "a1", "area": "Fixing bikes with my grandfather", "evidence": [{"text": "secret"}]}],
                "usage": {}}

    async def no_mock(*a, **k):
        raise AssertionError("suggest_mock must never start a mock")

    def spend(*a, **k):
        world.spent.append(a)
        return True

    monkeypatch.setattr(talon, "find", find)
    monkeypatch.setattr(quill, "find_topics", find_topics)
    monkeypatch.setattr(poise, "start_mock", no_mock)
    monkeypatch.setattr(usage, "spend", spend)
    monkeypatch.setattr(usage, "bump", spend)
    monkeypatch.setattr(handoff.posthog_client, "capture", lambda *a, **k: None)
    return world


def test_start_finder_runs_talon_and_tells_the_advisor_names_not_listings(faked, agents):
    graph = faked.graph([
        {"stop": "tool_use", "content": [tool_use("start_finder", {
            "lane": "scholarship", "want": "Scholarships for future nurses in Florida", "state": "FL", "grade": 11,
            "chips": ["first_gen", "made_up"], "budget": "free"})]},
        {"stop": "end_turn", "texts": ["Talon found two."]},
    ])
    chunks = drive(graph, inputs())
    body = agents.finds[0]
    assert body["lane"] == "scholarship" and body["want"] == "Scholarships for future nurses in Florida"
    assert body["chips"] == ["first_gen"] and body["grade"] == 11 and body["citizenship"] == "unsure"
    assert [c["agent"] for c in chunks if c.get("event") in ("agent_progress", "agent_screen")] == ["finder", "finder"]
    card = next(c for c in chunks if c.get("event") == "agent_started")
    assert card["agent"] == "finder" and card["outcome"] == "results" and card["link"] == "/agents/finder"
    assert card["count"] == 2 and card["names"] == ["Future Nurses Award", "Gulf Coast STEM Scholarship"]
    assert not [c for c in chunks if c.get("event") == "outreach_started"]
    told = results_sent(faked.model.calls[1])[0]
    assert told["count"] == 2 and told["names"] == card["names"]
    assert "listing text" not in json.dumps(told) and "$2,000" not in json.dumps(told)


def test_a_talon_run_that_found_nothing_says_whether_the_find_came_back(faked, agents):
    agents.final = {"type": "error", "error": "nothing_found", "message": "Nothing. Your find was given back.",
                    "refunded": True}
    graph = faked.graph([
        {"stop": "tool_use", "content": [tool_use("start_finder", {"lane": "activity", "want": "Free coding camps"})]},
        {"stop": "end_turn", "texts": ["No luck."]},
    ])
    chunks = drive(graph, inputs())
    told = results_sent(faked.model.calls[1])[0]
    assert told["success"] is False and told["find_given_back"] is True
    assert next(c for c in chunks if c.get("event") == "agent_started")["outcome"] == "error"


def test_a_refused_find_is_told_to_the_advisor_and_shown_on_the_page(faked, agents):
    agents.refuse = beaker.AgentError(409, "no_finds", "You've used all 4 finds this demo allows.")
    graph = faked.graph([
        {"stop": "tool_use", "content": [tool_use("start_finder", {"lane": "scholarship", "want": "Nursing money"})]},
        {"stop": "end_turn", "texts": ["You're out of finds."]},
    ])
    chunks = drive(graph, inputs())
    assert results_sent(faked.model.calls[1])[0] == {
        "success": False, "outcome": "refused", "error": "no_finds", "message": "You've used all 4 finds this demo allows."}
    card = next(c for c in chunks if c.get("event") == "agent_started")
    assert card == {"event": "agent_started", "agent": "finder", "outcome": "error", "link": "/agents/finder",
                    "message": "You've used all 4 finds this demo allows."}


def test_find_essay_topics_runs_quill_and_tells_the_advisor_area_names_only(faked, agents):
    graph = faked.graph([
        {"stop": "tool_use", "content": [tool_use("find_essay_topics")]},
        {"stop": "end_turn", "texts": ["Quill found one area."]},
    ])
    chunks = drive(graph, inputs())
    assert agents.topics == 1
    card = next(c for c in chunks if c.get("event") == "agent_started")
    assert card["agent"] == "essay" and card["outcome"] == "topics" and card["link"] == "/agents/essay"
    told = results_sent(faked.model.calls[1])[0]
    assert told["areas"] == ["Fixing bikes with my grandfather"] and "secret" not in json.dumps(told)
    assert "never draft" in told["note"]


def test_a_refused_topic_search_is_told_plainly(faked, agents):
    agents.refuse = beaker.AgentError(409, "thin_record", "Quill doesn't have enough on your record yet.")
    graph = faked.graph([
        {"stop": "tool_use", "content": [tool_use("find_essay_topics")]},
        {"stop": "end_turn", "texts": ["Let's brainstorm instead."]},
    ])
    chunks = drive(graph, inputs())
    assert results_sent(faked.model.calls[1])[0]["outcome"] == "refused"
    assert next(c for c in chunks if c.get("event") == "agent_started")["outcome"] == "error"


def test_suggest_mock_is_a_free_link_with_the_setup_in_its_query(faked, agents):
    graph = faked.graph([
        {"stop": "tool_use", "content": [tool_use("suggest_mock", {"mode": "internship", "target": "NASA Ames",
                                                                   "role": "Summer intern"})]},
        {"stop": "end_turn", "texts": ["Here's Poise."]},
    ])
    chunks = drive(graph, inputs())
    card = next(c for c in chunks if c.get("event") == "agent_started")
    assert card["agent"] == "interview" and card["outcome"] == "suggested"
    assert card["link"] == "/agents/interview?mode=internship&target=NASA+Ames&role=Summer+intern"
    assert agents.spent == [] and agents.finds == [] and agents.topics == 0
    told = results_sent(faked.model.calls[1])[0]
    assert told["success"] is True and told["mode"] == "internship"


def test_a_college_mock_carries_no_role(faked, agents):
    graph = faked.graph([
        {"stop": "tool_use", "content": [tool_use("suggest_mock", {"mode": "college", "target": "Rice",
                                                                   "role": "ignored"})]},
        {"stop": "end_turn", "texts": ["Here's Poise."]},
    ])
    chunks = drive(graph, inputs())
    card = next(c for c in chunks if c.get("event") == "agent_started")
    assert card["link"] == "/agents/interview?mode=college&target=Rice" and "role" not in card


def test_one_hand_off_per_reply_across_agents(faked, agents, service):
    graph = faked.graph([
        {"stop": "tool_use", "content": [
            tool_use("start_finder", {"lane": "scholarship", "want": "Nursing scholarships"}, id="a"),
            tool_use("find_essay_topics", id="b")]},
        {"stop": "tool_use", "content": [tool_use("start_outreach", {"person_name": "Maria Lee",
                                                                     "purpose": "research"}, id="c")]},
        {"stop": "tool_use", "content": [tool_use("suggest_mock", {"mode": "college"}, id="d")]},
        {"stop": "end_turn", "texts": ["Done."]},
    ])
    chunks = drive(graph, inputs())
    assert len(agents.finds) == 1 and agents.topics == 0 and service.runs == []
    assert results_sent(faked.model.calls[1])[1]["error"] == "one_per_reply"
    assert results_sent(faked.model.calls[2])[0]["error"] == "one_per_reply"
    assert results_sent(faked.model.calls[3])[0]["error"] == "one_per_reply"
    assert [c["agent"] for c in chunks if c.get("event") == "agent_started"] == ["finder"]


def test_the_routing_sends_every_hand_off_tool_to_the_handoff_node():
    for name in ("start_outreach", "start_finder", "find_essay_topics", "suggest_mock"):
        state = {"_stop_reason": "tool_use", "rounds": 0, "handoffs": 0,
                 "messages": [{"role": "assistant", "content": [{"type": "tool_use", "id": "t", "name": name}]}]}
        assert route_after_advisor(state) == "handoff"
        assert route_after_advisor({**state, "handoffs": 1}) == "tools"
    plain = {"_stop_reason": "tool_use", "rounds": 0, "handoffs": 0,
             "messages": [{"role": "assistant", "content": [{"type": "tool_use", "id": "t", "name": "view_quest"}]}]}
    assert route_after_advisor(plain) == "tools"


def test_chat_offers_each_hand_off_only_while_its_agent_is_on():
    names = [t["name"] for t in chat_tools.tools_for({})]
    assert {"start_outreach", "start_finder", "find_essay_topics", "suggest_mock"} <= set(names)
    real = registry.AGENTS["finder"]
    try:
        registry.AGENTS["finder"] = registry.AgentSpec("finder", "Talon", False, {})
        names = [t["name"] for t in chat_tools.tools_for({})]
        assert "start_finder" not in names and "suggest_mock" in names
    finally:
        registry.AGENTS["finder"] = real


def test_the_prompt_says_to_ask_before_spending_and_always_mentions_poise():
    shared, student = build_prompt.build_system_blocks({}, {})
    assert "start_finder" in shared and "find_essay_topics" in shared and "suggest_mock" in shared
    assert "only after they say yes" in shared
    assert "suggest_mock" in student and "Poise" in student
    assert "—" not in shared + student


def test_the_new_hand_off_wording_carries_no_em_dashes():
    texts = [json.dumps(handoff.HANDOFFS[n].tool) for n in handoff.HANDOFFS]
    texts += [handoff._finder_summary(f)[0].get("note", "") for f in (
        {"type": "results", "items": LISTINGS}, {"type": "error"})]
    assert not [t for t in texts if "—" in t or "–" in t]
