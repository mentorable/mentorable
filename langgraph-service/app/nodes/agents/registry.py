"""
The agents: playful specialists on the Agents page, each with its own screen,
its own prompt and its own budgets. This is the backend's list of them.

A budget is (period, limit): "total" is a lifetime cap (the demo's three
finds, no monthly reset), "day" resets at midnight UTC. Not the student's own
midnight: profiles.timezone is theirs to edit, and moving it would start a new
day, so a daily cap counted in it could be spent several times over in one.
usage.py spends and refunds them; the counts live in agent_usage.

Adding an agent is one entry here, plus its package under app/nodes/agents/.
The frontend keeps its own registry (src/lib/agents/registry.js) for the
mascot, the copy and the "coming soon" teasers.
"""
from dataclasses import dataclass


@dataclass(frozen=True)
class AgentSpec:
    id: str
    name: str
    enabled: bool
    budgets: dict[str, tuple[str, int]]


AGENTS: dict[str, AgentSpec] = {
    # Beaker the pelican: finds real people within the student's reach for a
    # goal, researches the ones the student keeps, drafts a sourced email to
    # each, and sends them through the student's own Gmail: one at a time from
    # the review page, or a whole list with one "Send all", which a queue
    # sends about a minute apart (outreach/queue.py).
    # A find is one search pass for a goal that shows up to 60 people. It is
    # given back when the search fails or keeps fewer than three people.
    # A draft is one picked person researched and written to (or one named
    # person, from the Who step or from chat). Spent up front, one per pick,
    # and given back for each pick that fails, at most once. 110 is the 100
    # first emails plus room for a few that are never sent.
    # A write is a rewrite, and a nudge is a follow-up draft (one card's, or
    # the whole list's): apart, so drafting follow-ups for 50 people does not
    # use up the rewrites. 200 is two follow-ups for each of 100 emails.
    # Each card has its own caps (3 of each), but students can add cards by
    # hand, and a rewrite can be made to fail on purpose, so the per-card counts
    # (given back when the model's answer is unusable) cannot bound the spend.
    # Both are taken before the call and not given back, so a failure cannot
    # be repeated for free. One exception: the whole list's follow-ups, which
    # the page starts by itself. A failure there gives the nudge back and
    # keeps the card's own use instead, so it is bounded at 3 per card.
    # send counts first emails and follow-ups together per UTC day; send_total
    # counts first emails only, for the life of the demo. Both are spent when
    # an email leaves, not when it is queued, so cancelling a queue gives
    # nothing back: nothing was taken. A send that Gmail refused gives both
    # back; one Gmail may have sent keeps them.
    # The old "try" and "search" units are gone; their agent_usage rows stay.
    # find_back and draft_back count the finds and drafts given back after a
    # paid run that did not land (Quill's pattern), and are never given back
    # themselves. Once one is spent, a failed run keeps its unit. Without them
    # a goal nobody fits, a name that does not exist, or a batch whose picks
    # always fail could be run again for free for ever, each run paying for
    # searches and model calls. Sized for honest retries, so a student's paid
    # runs are bounded at 6 finds and 170 drafts. Not counted: anything that
    # ran no search (a write that failed, a batch cut off by a restart), and
    # someone who turned out to be out of reach on their own page (Beaker
    # picked them, and they cannot be researched again: service.py).
    # Replies (outreach/replies_service.py): a read is one pasted reply read
    # by the small model (after the code screen, which is free), a reply is one
    # owed message Beaker drafts from it (a thank-you, the CV note, times for a
    # call, the email to someone they were pointed to) or a redraft of one.
    # Both are taken before the call. read_back and reply_back count the ones
    # given back when the model's answer did not come back or could not be
    # used, and are never given back themselves, so a reply that always fails
    # cannot be read or drafted for free for ever. resume is one build of the
    # Portfolio's résumé as Beaker attaches it, for the preview (a compile,
    # no model), per UTC day and given back when the build fails.
    "outreach": AgentSpec("outreach", "Beaker", True,
                          {"find": ("total", 3), "draft": ("total", 110), "write": ("total", 20),
                           "nudge": ("total", 200), "send": ("day", 50), "send_total": ("total", 100),
                           "find_back": ("total", 3), "draft_back": ("total", 60),
                           "read": ("total", 150), "reply": ("total", 150), "read_back": ("total", 30),
                           "reply_back": ("total", 30), "resume": ("day", 10)}),
    # Talon the hawk: finds real scholarships and activities, checks each one
    # against its own page, and keeps the ones the student wants on a board.
    # A find is one brief searched once, in either lane, given back when the
    # search fails or nothing it found could be checked or saved. A search is
    # the paid run behind it and is never given back, so failed finds cannot
    # be retried for free forever: four finds need at most four, and the rest
    # covers a few honest retries. A recheck re-reads one saved listing's own
    # page (no search, one model call) and is never given back either; each
    # listing also has its own cap of three (service.RECHECKS_PER_ITEM).
    "finder": AgentSpec("finder", "Talon", True,
                        {"find": ("total", 4), "search": ("total", 12), "recheck": ("total", 20)}),
    # Quill the owl: a place to write the personal statement and supplements,
    # ideas for what to write about, and feedback on a draft. It never writes
    # or edits any part of an essay, and it looks nothing up on the web.
    # A review is one draft read once, given back when the model's answer is
    # unusable, the call fails or times out, or the writing gets the hand-off
    # to a trusted adult instead. A topics unit is one read of the record for
    # areas to write about, given back when it fails or finds nothing new. A
    # talk unit is one model turn of a brainstorm (a brainstorm is at most six
    # questions and a closing line); when they run out a talk just ends, it
    # never refuses. Writing, saving and versions cost nothing, and the caps on
    # essays (8) and versions per essay (30) are counts in service.py, not
    # budgets.
    # The three "_back" budgets count the units given back, and are never
    # given back themselves. Once one is spent, a run that does not land keeps
    # its unit. Without them a run that never lands costs nothing and can be
    # repeated for ever: a draft that trips the checks every time, a hand-off
    # (which stores nothing, so nothing stops the same draft being sent
    # again), a read of a record whose areas are all on the board already.
    # Quill has no search to charge the way Beaker and Talon do, so it is the
    # giving back that is capped. Each is sized for honest retries: as many
    # again as the budget itself for reviews and for reads of the record, and
    # twelve talk turns (a real brainstorm gets one turn back at most, the one
    # the model took no part in, and 24 turns are four brainstorms or so).
    # So a student's model runs are bounded: 16 reviews, 6 reads, 36 turns.
    "essay": AgentSpec("essay", "Quill", True,
                       {"review": ("total", 8), "topics": ("total", 3), "talk": ("total", 24),
                        "review_back": ("total", 8), "topics_back": ("total", 3), "talk_back": ("total", 12)}),
    # Poise the heron: a mock interview by voice (college or internship) on
    # ElevenLabs, then written feedback on each answer with a 1 to 5 score on
    # four rubric lines. It never writes an answer for the student and never
    # predicts an admission or an offer.
    # A mock is one call of up to ten minutes, taken before the signed URL is
    # asked for (the call is what costs, on ElevenLabs' side). It is given back
    # when the call never really happened: ElevenLabs has no conversation for
    # it, or the student said fewer than 40 words. A finished mock is never
    # given back, and neither is one whose feedback could not be written (its
    # retries are free and capped per mock in service.py). Two give-backs are
    # outright and do not count against mock_back: a signed URL that could not
    # be had (no call was possible), and the hand-off (the student said they
    # are in danger now; nothing is kept).
    # mock_back counts the other give-backs and is never given back itself.
    # Past it, a call that was too short still counts: without it, a short
    # call on purpose would be a free voice session every time. So a student's
    # calls are bounded: 6 in all, at most 3 of them full length.
    "interview": AgentSpec("interview", "Poise", True, {"mock": ("total", 3), "mock_back": ("total", 3)}),
}


def get_agent(agent_id: str) -> AgentSpec:
    """The agent's spec. KeyError if there is no such agent."""
    return AGENTS[agent_id]
