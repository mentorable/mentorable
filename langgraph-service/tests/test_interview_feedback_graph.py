"""
Poise's feedback as a LangGraph (interview/feedback.py): crisis_check -> call
-> validate -> (retry -> validate) -> pick, driven by scripted replies from a
fake Anthropic client (the call stays a direct llm._anthropic call with
output_config's json_schema). Pure and offline. Run from langgraph-service/:

    python3 -m pytest tests/test_interview_feedback_graph.py
"""
import asyncio
import json
import logging
import os
from types import SimpleNamespace as NS

for _k in ("SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "ANTHROPIC_API_KEY",
           "DATABASE_URL", "CORS_ORIGIN"):
    os.environ.setdefault(_k, "stub")

import pytest  # noqa: E402

import app.llm as llm  # noqa: E402
from app.nodes.agents.interview import feedback, rules  # noqa: E402
from tests.test_interview_rules import TRANSCRIPT, _q, _raw  # noqa: E402

CHALLENGE = _q(turn=4, worked_text="You named what broke and when.", worked_quote="Our pump broke in July",
               try_text="Try saying what you would do differently next time.",
               try_quote="figure out a gravity system with buckets")
INVENTED = _q(turn=4, worked_quote="words the student never said", try_quote="nor these either")
BAD_SCORES = {k: {"score": 9, "reason": "Fine."} for k in rules.RUBRIC}


def _client(replies: list, calls: list):
    async def create(**kw):
        calls.append(kw)
        reply = replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return NS(stop_reason="end_turn", usage=NS(input_tokens=1, output_tokens=1),
                  content=[NS(type="thinking", thinking=""), NS(type="text", text=json.dumps(reply))])
    return NS(messages=NS(create=create))


def write(monkeypatch, *replies, transcript=TRANSCRIPT, thin=False, trace=None):
    calls: list = []
    monkeypatch.setattr(llm, "_anthropic", _client(list(replies), calls))
    out = asyncio.run(feedback.write_feedback("college", "State University", None, "", transcript,
                                              thin=thin, trace=trace))
    return out, calls


def test_the_graph_has_the_planned_nodes():
    nodes = set(feedback.FEEDBACK_GRAPH.get_graph().nodes)
    assert {"crisis_check", "call", "validate", "retry", "pick"} <= nodes


def test_a_clean_reply_is_one_structured_call(monkeypatch):
    trace: list = []
    out, calls = write(monkeypatch, _raw(questions=[_raw()["questions"][0], CHALLENGE]), trace=trace)
    assert out["safety"] is False and out["scores"] is not None
    assert len(out["feedback"]["questions"]) == 2 and len(out["feedback"]["habits"]) == 1
    assert len(calls) == 1 and [t["attempt"] for t in trace] == [1]
    call = calls[0]
    assert call["model"] == feedback.POISE_FEEDBACK_MODEL and "tool_choice" not in call
    assert call["extra_body"]["output_config"]["format"]["type"] == "json_schema"
    assert "YOUR LAST ANSWER COULD NOT BE USED" not in call["messages"][0]["content"]


def test_half_dropped_with_the_rubric_lost_asks_once_more_and_keeps_the_better(monkeypatch):
    # One of two questions dropped and the rubric thrown out: asked again.
    sloppy = _raw(questions=[_raw()["questions"][0], INVENTED], scores=BAD_SCORES)
    out, calls = write(monkeypatch, sloppy, _raw(questions=[_raw()["questions"][0], CHALLENGE]))
    assert len(calls) == 2 and out["scores"] is not None and len(out["feedback"]["questions"]) == 2
    retry_prompt = calls[1]["messages"][0]["content"]
    assert "YOUR LAST ANSWER COULD NOT BE USED" in retry_prompt
    # A retry that is unreadable does not cost the first answer.
    out, calls = write(monkeypatch, sloppy, {"questions": "none"})
    assert len(calls) == 2 and out["safety"] is False and out["scores"] is None
    assert len(out["feedback"]["questions"]) == 1
    # Half dropped with the rubric intact: kept as it is, no second call.
    out, calls = write(monkeypatch, _raw(questions=[_raw()["questions"][0], INVENTED]))
    assert len(calls) == 1 and out["scores"] is not None and len(out["feedback"]["questions"]) == 1
    # A thin mock has no rubric to lose: one call.
    out, calls = write(monkeypatch, _raw(scores=None), thin=True)
    assert len(calls) == 1 and out["scores"] is None and out["feedback"]["thin"] is True


def test_everything_dropped_is_a_failure(monkeypatch):
    nothing = _raw(questions=[INVENTED], habits=[], scores=BAD_SCORES)
    trace: list = []
    out, calls = write(monkeypatch, nothing, nothing, trace=trace)
    assert out is None and len(calls) == 2
    assert [t["usable"] for t in trace] == [False, False]
    assert "YOUR LAST ANSWER COULD NOT BE USED" in calls[1]["messages"][0]["content"]
    # Unreachable, at once or on the retry: None, never raised.
    out, calls = write(monkeypatch, RuntimeError("down"), RuntimeError("down"))
    assert out is None
    out, calls = write(monkeypatch, nothing, RuntimeError("down"))
    assert out is None and len(calls) == 2


@pytest.mark.parametrize("first", [{"safety": True}, _raw(safety=True)])
def test_the_models_safety_flag_hands_off(monkeypatch, first):
    out, calls = write(monkeypatch, first)
    assert out == {"safety": True, "feedback": None, "scores": None} and len(calls) == 1


def test_the_hand_off_comes_before_any_call_and_on_the_retry(monkeypatch):
    crisis = TRANSCRIPT + [{"who": "student", "text": "I am going to kill myself tonight."}]
    out, calls = write(monkeypatch, _raw(), transcript=crisis)
    assert out == {"safety": True, "feedback": None, "scores": None} and calls == []
    # The flag on the retry wins over a usable first answer.
    out, calls = write(monkeypatch, _raw(scores=BAD_SCORES), {"safety": True})
    assert out["safety"] is True and len(calls) == 2


def test_logs_carry_counts_and_labels_only(monkeypatch, caplog):
    with caplog.at_level(logging.DEBUG, logger="app.nodes.agents.interview.feedback"):
        write(monkeypatch, _raw(questions=[_raw()["questions"][0], INVENTED], scores=BAD_SCORES), _raw())
        write(monkeypatch, RuntimeError("a soil science lab I could join"))
    text = "\n".join(r.getMessage() for r in caplog.records)
    assert "attempt 1: 2 questions offered, 1 kept" in text
    for secret in ("soil science", "words the student never said", "You named one specific thing", "garden"):
        assert secret not in text
