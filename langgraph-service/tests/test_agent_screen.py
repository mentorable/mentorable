"""
The agent screen's helpers for an agent that reads the student's own words
(app/nodes/agents/screen.py: doc, review, transcript, scores). Every field is
clamped and cut, and a broken emit never stops the work. Run from
langgraph-service/:

    python3 -m pytest tests/test_agent_screen.py
"""
import asyncio
import os

for _k in ("SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "ANTHROPIC_API_KEY",
           "DATABASE_URL", "CORS_ORIGIN"):
    os.environ.setdefault(_k, "stub")

from app.nodes.agents import screen  # noqa: E402


def _run(coro_fn, *args, **kwargs):
    out = []

    async def emit(event):
        out.append(event)

    asyncio.run(coro_fn(emit, *args, **kwargs))
    return out


def test_doc_keeps_the_students_words_and_paragraphs():
    [e] = _run(screen.doc, "draft", title="Why — this", text="One — two.\r\n\r\n\r\n\nThree\x00 four  ")
    assert e["type"] == "screen" and e["kind"] == "doc" and e["status"] == "done" and e["source"] == "text"
    assert e["text"] == "One — two.\n\nThree four"      # the student's dash stays, control chars go
    assert "—" not in e["title"]
    [long] = _run(screen.doc, "d", title="t", text="x" * 50000, status="weird")
    assert len(long["text"]) == screen.DOC_CHARS and long["status"] == "done"


def test_review_keeps_only_pinned_notes_and_counts_dropped():
    notes = [{"quote": "I  stayed — late", "observation": "Specific — good", "question": "What did you see?"},
             {"quote": "", "observation": "no quote"}, {"quote": "q", "observation": ""}, "junk",
             {"quote": "a", "observation": "b"}]
    [e] = _run(screen.review, "review", notes, dropped="3")
    assert e["kind"] == "review" and e["title"] == "What held up" and e["dropped"] == 3
    assert e["notes"][0]["quote"] == "I stayed — late"          # the student's words, untouched but for spaces
    assert e["notes"][0]["question"] == "What did you see?"
    assert "—" not in e["notes"][0]["observation"]              # model text loses its dashes
    assert e["notes"][1] == {"quote": "a", "observation": "b", "question": ""}
    assert len(e["notes"]) == 2
    many = [{"quote": "q", "observation": "o"}] * 40
    [e] = _run(screen.review, "r", many, dropped=10 ** 6)
    assert len(e["notes"]) == screen.REVIEW_NOTES and e["dropped"] == 99
    [e] = _run(screen.review, "r", None, dropped="nope", status="active")
    assert e["notes"] == [] and e["dropped"] == 0 and e["status"] == "active"


def test_transcript_keeps_the_two_speakers():
    lines = [{"speaker": "interviewer", "text": "Hi"}, {"speaker": "bot", "text": "no"},
             {"speaker": "student", "text": "  hello\n there "}, {"speaker": "student", "text": "  "}]
    [e] = _run(screen.transcript, "t", lines)
    assert e["kind"] == "transcript" and e["title"] == "Your interview"
    assert e["lines"] == [{"speaker": "interviewer", "text": "Hi"}, {"speaker": "student", "text": "hello there"}]
    [e] = _run(screen.transcript, "t", [{"speaker": "student", "text": "w"}] * 500)
    assert len(e["lines"]) == screen.TRANSCRIPT_LINES


def test_scores_are_whole_numbers_from_one_to_five():
    rows = [{"label": "Clarity", "score": 7}, {"label": "Pace", "score": True}, {"label": "Depth", "score": "2.6", "note": "ok"},
            {"label": "", "score": 3}, {"label": "Story", "score": -4}, {"label": "Nan", "score": "x"}]
    [e] = _run(screen.scores, "s", rows)
    assert e["kind"] == "scores" and e["title"] == "Rubric"
    assert e["rows"] == [{"label": "Clarity", "score": 5, "note": ""}, {"label": "Depth", "score": 3, "note": "ok"},
                         {"label": "Story", "score": 1, "note": ""}]


def test_a_broken_emit_never_stops_the_work():
    async def bad(event):
        raise RuntimeError("stream gone")

    async def go():
        await screen.doc(bad, "d", title="t", text="x")
        await screen.review(bad, "r", [{"quote": "q", "observation": "o"}])
        await screen.transcript(bad, "t", [{"speaker": "student", "text": "x"}])
        await screen.scores(bad, "s", [{"label": "l", "score": 3}])
        await screen.review(None, "r", [])

    asyncio.run(go())
