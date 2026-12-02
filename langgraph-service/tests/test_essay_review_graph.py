"""
Quill's review as a LangGraph (essay/review.py): crisis_check -> call ->
validate -> (retry -> validate) -> pick, driven by scripted model replies.
Pure and offline. Run from langgraph-service/:

    python3 -m pytest tests/test_essay_review_graph.py
"""
import logging
import os

for _k in ("SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "ANTHROPIC_API_KEY",
           "DATABASE_URL", "CORS_ORIGIN"):
    os.environ.setdefault(_k, "stub")

from app.llm import ModelUnavailable  # noqa: E402
from app.nodes.agents.essay import review  # noqa: E402
from tests.test_essay_rules import BODY, OTHER, PROMPT, RECORD, a_note, a_reply, run, scripted  # noqa: E402

GOOD = "Hard work is important and teaches many lessons about life"
POINT = "That is when I learned what I wanted"
NOT_IN_DRAFT = "The gym smelled like fresh paint and fear"


def read(monkeypatch, *replies, body=BODY, trace=None):
    calls = scripted(review, monkeypatch, *replies)
    result = run(review.review_draft(kind="supplement", prompt_text=PROMPT, body=body, word_limit=250,
                                     school_name="Harlow College", record_text="Activities: Robotics Club",
                                     record=RECORD, others=[OTHER], trace=trace))
    return result, calls


def test_the_graph_has_the_planned_nodes():
    nodes = set(review.REVIEW_GRAPH.get_graph().nodes)
    assert {"crisis_check", "call", "validate", "retry", "pick"} <= nodes


def test_a_clean_reply_is_one_call_and_kept_as_it_is(monkeypatch):
    trace: list = []
    result, calls = read(monkeypatch, a_reply([a_note(), a_note(quote=POINT, check="point")]), trace=trace)
    assert result["status"] == "ok" and len(calls) == 1
    assert [n["quote"] for n in result["review"]["notes"]] == [GOOD, POINT]
    assert "COULD NOT BE USED" not in calls[0]["prompt"]
    assert [t["attempt"] for t in trace] == [1] and trace[0]["kept"] == 2


def test_most_notes_dropped_asks_once_more_with_the_reasons_and_keeps_the_better(monkeypatch):
    sloppy = a_reply([a_note(quote=NOT_IN_DRAFT), a_note(observation="You could say what the practice was like."),
                      a_note(quote=POINT, check="point")])
    careful = a_reply([a_note(), a_note(quote=POINT, check="point")])
    trace: list = []
    result, calls = read(monkeypatch, sloppy, careful, trace=trace)
    assert len(calls) == 2 and len(result["review"]["notes"]) == 2
    assert "COULD NOT BE USED" in calls[1]["prompt"]
    assert "the quote was not in the draft" in calls[1]["prompt"]
    assert [t["kept"] for t in trace] == [1, 2]

    # A worse retry does not replace the first answer; nothing is repaired.
    result, calls = read(monkeypatch, sloppy, a_reply([a_note(quote=NOT_IN_DRAFT)]))
    assert len(calls) == 2 and [n["quote"] for n in result["review"]["notes"]] == [POINT]

    # Exactly half dropped is not "most": no second call.
    result, calls = read(monkeypatch, a_reply([a_note(quote=NOT_IN_DRAFT), a_note()]))
    assert len(calls) == 1 and [n["quote"] for n in result["review"]["notes"]] == [GOOD]


def test_every_note_dropped_is_a_failure_not_a_clean_review(monkeypatch):
    emptied = a_reply([a_note(quote=NOT_IN_DRAFT), a_note(observation="You could say what the practice was like.")])
    trace: list = []
    result, calls = read(monkeypatch, emptied, emptied, trace=trace)
    assert result == {"status": "failed"} and len(calls) == 2
    assert [t["kept"] for t in trace] == [0, 0]
    # Unreachable on the retry: still a failure, never "nothing to flag".
    result, calls = read(monkeypatch, emptied, ModelUnavailable("down"))
    assert result == {"status": "failed"} and len(calls) == 2
    # Unreachable at once, and any other error: failed, never raised.
    for broken in (ModelUnavailable("down"), RuntimeError("boom")):
        result, calls = read(monkeypatch, broken)
        assert result == {"status": "failed"} and len(calls) == 1


def test_the_hand_off_comes_before_any_call_and_on_every_reply(monkeypatch):
    result, calls = read(monkeypatch, a_reply([a_note()]), body=BODY + "\nI am going to end my life.")
    assert result == {"status": "handoff"} and calls == []
    result, calls = read(monkeypatch, a_reply(safety="crisis"))
    assert result == {"status": "handoff"} and len(calls) == 1
    # The flag on the retry wins over a usable first answer.
    sloppy = a_reply([a_note(quote=NOT_IN_DRAFT), a_note(quote="Another line nowhere in it"),
                      a_note(quote=POINT, check="point")])
    result, calls = read(monkeypatch, sloppy, a_reply(safety="crisis"))
    assert result == {"status": "handoff"} and len(calls) == 2


def test_logs_carry_counts_and_labels_only(monkeypatch, caplog):
    sloppy = a_reply([a_note(quote=NOT_IN_DRAFT), a_note(observation="You could say what the practice was like."),
                      a_note(quote=POINT, check="point")])
    with caplog.at_level(logging.DEBUG, logger="app.nodes.agents.essay.review"):
        read(monkeypatch, sloppy, a_reply([a_note()]))
        read(monkeypatch, RuntimeError(GOOD))
    text = "\n".join(r.getMessage() for r in caplog.records)
    assert "attempt 1: 3 notes offered, 1 kept" in text
    for secret in (GOOD, POINT, NOT_IN_DRAFT, "floor wax", "practice was like"):
        assert secret not in text
