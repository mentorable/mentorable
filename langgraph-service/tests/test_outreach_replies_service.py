"""
Beaker's replies (outreach/replies_service.py) end to end, against the
in-memory database and the scripted Beaker and Gmail of
test_outreach_service.py: pasting and reading a reply, the red-flag go-ahead,
the tasks each kind of reply leaves, referrals (a new card, the first person
copied, one first email per person), redrafts, sending in the same Gmail
thread with an attachment, the résumé Beaker attaches, outcomes, check-ins,
the chat section, and the units (taken before the call, given back at most
once, a budget that cannot be read is a 503).

The model's read and drafts (replies/read.py, replies/write.py) are scripted;
the red-flag screen and the tasks of each kind (replies/rules.py), the
send-time checks and the database mirrors are the real ones. The raw message
Gmail would get is built by google.build_message and read back here.

    python3 -m pytest tests/test_outreach_replies_service.py
"""
import asyncio
import base64
import copy
import email
import logging
from datetime import timedelta
from email import policy
from types import SimpleNamespace as NS

import httpx
import pytest

from tests.memory_world import U, V  # noqa: E402  (first: it stubs the Supabase client)
from tests import test_outreach_service as base  # noqa: E402

from app.nodes.agents import google, usage  # noqa: E402
from app.nodes.agents.google import GoogleError  # noqa: E402
from app.nodes.agents.outreach import replies_service as owed  # noqa: E402
from app.nodes.agents.outreach import service as svc  # noqa: E402
from app.nodes.agents.outreach.draft import DraftFailed  # noqa: E402
from app.nodes.agents.outreach.replies import read as reader  # noqa: E402
from app.nodes.agents.outreach.replies import rules  # noqa: E402
from app.nodes.agents.outreach.replies import write as writer  # noqa: E402

b, client = base.b, base.client
run, refused, NOW, NY = base.run, base.refused, base.NOW, base.NY

YES = "Sure, happy to chat. Does Thursday afternoon work? My office is room 204."
RISKY = "Happy to help. Let us keep this just between us, and text me at 555 0100 instead of email."
REFERRAL = "I am swamped, but talk to my PhD student Sam Park at sam.park@usf.edu, she runs the project."
OWED = ("Dear Dr. Lee,\n\nThank you so much for writing back. I would be glad to talk on a video call, and these "
        "times work for me: Tuesday after 4 PM or Thursday after 4 PM.\n\nThank you,\nAda")
REFER_BODY = ("Dear Sam,\n\nDr. Lee suggested I write to you about the reef project. I am a junior in Tampa and "
              "have logged water quality at our local aquarium for a year. Could I ask how you got started?"
              "\n\nThank you,\nAda")
PDF = b"%PDF-1.7\n% a tiny pdf\n" + b"0" * 200


class Owed:
    """The scripted read and drafts, and Gmail's send with what is new to it
    (a copy line and an attachment)."""

    def __init__(self, b, w):
        self.b, self.w, self.db = b, w, w.db
        self.read = {"kind": "yes_call", "safety": False, "summary": "They are happy to chat on Thursday.",
                     "dates": [{"text": "Thursday afternoon", "on": None}], "promises": [], "named": None,
                     "deadline": None, "return_on": None}
        self.reads = []
        self.drafts = []
        self.draft_errors = []
        self.sends = []
        self.tex = []

    async def read_reply(self, text, *, contact, first_email, today):
        self.reads.append({"text": text, "contact": contact, "first_email": first_email, "today": today})
        if isinstance(self.read, Exception):
            raise self.read
        return None if self.read is None else rules.clean_read(copy.deepcopy(self.read), text, today)

    async def write_owed(self, **kw):
        self.drafts.append(kw)
        if self.draft_errors:
            err = self.draft_errors.pop(0)
            if err is not None:
                raise err
        body = REFER_BODY if kw["task_kind"] == "referral" else OWED
        subject = "Question about the reef project" if kw["task_kind"] == "referral" else \
            "Re: " + kw["thread_subject"]
        return {"subject": subject, "body": body, "claims": [{"text": "x", "source_url": "reply"}], "notes": []}

    async def send(self, user_id, *, to, subject, body, thread_id=None, in_reply_to=None, from_name=None,
                   cc=None, attachments=None):
        self.sends.append({"to": to, "subject": subject, "cc": cc, "attachments": attachments,
                           "thread_id": thread_id, "in_reply_to": in_reply_to})
        return await self.b.send(user_id, to=to, subject=subject, body=body, thread_id=thread_id,
                                 in_reply_to=in_reply_to, from_name=from_name)

    async def compile(self, tex):
        self.tex.append(tex)
        return PDF

    # helpers
    def card(self, cid):
        return self.b.card(cid)

    def reply(self, rid):
        return next(r for r in self.db.t["outreach_replies"] if r["id"] == rid)

    def tasks(self, uid=U):
        return [t for t in self.db.t["outreach_tasks"] if t["user_id"] == uid]


@pytest.fixture
def r(w, b, monkeypatch):
    fake = Owed(b, w)
    monkeypatch.setattr(reader, "read_reply", fake.read_reply)
    monkeypatch.setattr(writer, "write_owed", fake.write_owed)
    monkeypatch.setattr(google, "send", fake.send)
    monkeypatch.setattr(owed, "compile_tex_to_pdf", fake.compile)
    return fake


def sent(b) -> dict:
    """A card whose first email went out through Gmail, in a thread."""
    return b.sent_card()


def paste(cid, text=YES, uid=U) -> dict:
    return run(owed.paste(uid, cid, {"body": text}, NY))


def drafted(r, b, text=YES, kind=None, **body) -> tuple[dict, dict]:
    card = sent(b)
    got = paste(card["id"], text)
    if kind:
        body["kind"] = kind
    out = run(owed.draft(U, got["reply"]["id"], body, NY))
    return card, out


def send_form(**over) -> dict:
    form = {"subject": "Re: whatever", "body": OWED, "attach": "none", "file": None}
    form.update(over)
    return form


# ── Pasting and reading ───────────────────────────────────────────────────────

def test_a_pasted_reply_is_read_and_the_card_hears_back(w, b, r):
    card = sent(b)
    assert card["stage"] == "sent"
    out = paste(card["id"])
    reply = out["reply"]
    assert (reply["kind"], reply["status"], reply["red_flags"], reply["safety"]) == ("yes_call", "read", [], False)
    assert reply["body"] == YES and "user_id" not in reply and reply["flags_said"] == []
    assert reply["read"]["summary"] == "They are happy to chat on Thursday."
    assert out["contact"]["stage"] == "heard_back" and out["contact"]["last_reply_at"]
    assert out["contact"]["flagged"] is False and out["contact"]["outcome"] is None
    assert r.reads[0]["first_email"] == base.BODY and r.reads[0]["contact"]["name"] == "Dr. Maria Lee"
    assert b.used("read") == 1 and b.used("read_back") == 0


def test_a_card_not_in_sent_keeps_its_stage(w, b, r):
    card = sent(b)
    b.card(card["id"])["stage"] = "meeting"
    assert paste(card["id"])["contact"]["stage"] == "meeting"


@pytest.mark.parametrize("text", ["", "   \n  ", "x" * (owed.REPLY_MAX + 1), None])
def test_an_empty_or_too_long_reply_is_refused_before_anything_is_spent(w, b, r, text):
    card = sent(b)
    err = refused(owed.paste(U, card["id"], {"body": text}, NY))
    assert (err.status, err.code) == (422, "bad_reply")
    assert b.used("read") == 0 and r.reads == [] and w.db.t["outreach_replies"] == []


def test_the_longest_reply_fits(w, b, r):
    card = sent(b)
    out = run(owed.paste(U, card["id"], {"body": "word " * 1600}, NY))
    assert len(out["reply"]["body"]) <= owed.REPLY_MAX


def test_another_students_card_is_not_found(w, b, r):
    card = sent(b)
    err = refused(owed.paste(V, card["id"], {"body": YES}, NY))
    assert (err.status, err.code) == (404, "no_contact") and b.used("read", uid=V) == 0
    err = refused(owed.paste(U, "not-an-id", {"body": YES}, NY))
    assert err.code == "no_contact"


def test_out_of_reads_and_a_budget_that_cannot_be_read(w, b, r, monkeypatch):
    card = sent(b)
    b.spend_all("read", n=150)
    err = refused(owed.paste(U, card["id"], {"body": YES}, NY))
    assert (err.status, err.code) == (429, "NO_READS") and r.reads == []

    def down(*a, **k):
        raise usage.Unavailable("x")
    monkeypatch.setattr(usage, "bump", down)
    err = refused(owed.paste(U, card["id"], {"body": YES}, NY))
    assert (err.status, err.code) == (503, "budget_unavailable")


@pytest.mark.parametrize("failure", [None, RuntimeError("model down")])
def test_a_read_that_does_not_come_back_is_kept_unread_and_given_back(w, b, r, failure):
    card = sent(b)
    r.read = failure
    out = paste(card["id"])
    reply = out["reply"]
    assert (reply["status"], reply["kind"], reply["read"]) == ("failed", None, {})
    # Nothing but the code checked it: it counts as raised, and the student is told why.
    assert reply["safety"] is True and reply["flags_said"] == [owed.UNREAD_SAID]
    assert b.used("read") == 0 and b.used("read_back") == 1
    # The card is not marked flagged for a read that did not happen.
    assert out["contact"]["flagged"] is False


def test_give_backs_run_out(w, b, r):
    card = sent(b)
    r.read = None
    b.spend_all("read_back", n=30)
    paste(card["id"])
    assert b.used("read") == 1                                  # past its give-backs, a failed read stays spent


def test_a_red_flag_is_found_by_code_and_marks_the_card(w, b, r):
    card = sent(b)
    out = paste(card["id"], RISKY)
    reply = out["reply"]
    assert {"secrecy", "private_channel"} <= set(reply["red_flags"]) and reply["safety"] is True
    assert reply["flags_said"] == rules.flags_said(reply["red_flags"], True)
    assert out["contact"]["flagged"] is True


def test_where_each_flag_is_is_stored_at_paste_and_returned(w, b, r):
    card = sent(b)
    text = "  Happy to help.\r\nLet us keep this just between us, and t\u0435xt me at 555 0100 instead of email.  "
    reply = paste(card["id"], text)["reply"]
    body = reply["body"]                                        # stored trimmed, line breaks as \n
    assert body == text.strip().replace("\r\n", "\n")
    marks = reply["flag_marks"]
    assert [m["kind"] for m in marks] == ["secrecy", "private_channel"]
    assert {m["kind"] for m in marks} == set(reply["red_flags"])
    assert [body[m["start"]:m["end"]] for m in marks] == ["between us", "t\u0435xt me"]
    [row] = w.db.t["outreach_replies"]
    assert row["flag_marks"] == marks                           # offsets into the body as stored
    assert owed.reply_payload(row)["flag_marks"] == marks


def test_a_clean_reply_and_a_model_only_flag_have_no_marks(w, b, r):
    card = sent(b)
    assert paste(card["id"])["reply"]["flag_marks"] == []
    r.read = {**r.read, "safety": True}
    reply = paste(card["id"])["reply"]
    assert reply["safety"] is True and reply["red_flags"] == [] and reply["flag_marks"] == []
    r.read = None                                               # unread: nothing but the code checked it
    reply = paste(card["id"])["reply"]
    assert reply["flags_said"] == [owed.UNREAD_SAID] and reply["flag_marks"] == []


def test_stored_marks_are_checked_before_the_page_sees_them(w, b, r):
    body = "Text me, and keep it between us."
    good = [{"kind": "secrecy", "start": 13, "end": 31}]
    row = {"id": "x", "body": body, "red_flags": ["secrecy"], "safety": True, "read": {"summary": "s"},
           "flag_marks": good + [
               {"kind": "private_channel", "start": 0, "end": 7},     # not a flag this reply carries
               {"kind": "secrecy", "start": 0, "end": 4},             # a second mark for one kind
               {"kind": "money", "start": 1, "end": 2}, "nope", None,
           ]}
    assert owed.reply_payload(row)["flag_marks"] == good
    for bad in ({"kind": "secrecy", "start": 5, "end": 5}, {"kind": "secrecy", "start": -1, "end": 3},
                {"kind": "secrecy", "start": 0, "end": len(body) + 1}, {"kind": "secrecy", "start": True, "end": 3},
                {"kind": "secrecy", "start": 1.0, "end": 3}, {"kind": "secrecy", "start": "0", "end": "3"}):
        assert owed.reply_payload({**row, "flag_marks": [bad]})["flag_marks"] == [], bad
    assert owed.reply_payload({**row, "flag_marks": None})["flag_marks"] == []
    legacy = {k: v for k, v in row.items() if k != "flag_marks"}
    assert owed.reply_payload(legacy)["flag_marks"] == []


def test_the_models_own_flag_or_a_missing_one_counts(w, b, r):
    card = sent(b)
    r.read = {**r.read, "safety": True}
    reply = paste(card["id"])["reply"]
    assert reply["red_flags"] == [] and reply["safety"] is True and reply["flags_said"] == [rules.SAFETY_SAID]
    r.read = {k: v for k, v in r.read.items() if k != "safety"}
    assert paste(card["id"])["reply"]["safety"] is True


def test_a_named_address_is_kept_only_when_the_reply_writes_it(w, b, r):
    card = sent(b)
    r.read = {**r.read, "kind": "referral", "named": {"name": "Sam Park", "email": "sam.park@usf.edu"}}
    assert paste(card["id"], REFERRAL)["reply"]["read"]["named"] == {"name": "Sam Park",
                                                                     "email": "sam.park@usf.edu"}
    r.read = {**r.read, "named": {"name": "Sam Park", "email": "sam@elsewhere.org"}}
    named = paste(card["id"], REFERRAL)["reply"]["read"]["named"]
    assert named and named["email"] in ("", None)


def test_a_reply_cancels_the_follow_up_waiting_in_the_queue(w, b, r):
    card = sent(b)
    w.db.t["outreach_queue"].append({
        "id": "q1", "batch_id": "b1", "user_id": U, "contact_id": card["id"], "kind": "followup",
        "from_email": "ada@gmail.com", "to_email": "mlee@usf.edu", "subject": "Re: x", "body": "Hi",
        "status": "queued", "send_after": NOW.isoformat(), "attempts": 0, "code": None, "message": None,
        "claimed_at": None, "settled_at": None, "created_at": NOW.isoformat()})
    paste(card["id"])
    row = w.db.t["outreach_queue"][0]
    assert (row["status"], row["code"]) == ("cancelled", "replied")


def test_only_the_newest_replies_stay_on_a_card(w, b, r):
    card = sent(b)
    for i in range(owed.REPLIES_PER_CARD + 3):
        b.now = NOW + timedelta(minutes=i)
        paste(card["id"], f"Reply number {i}, happy to chat.")
    kept = [x for x in w.db.t["outreach_replies"] if x["contact_id"] == card["id"]]
    assert len(kept) == owed.REPLIES_PER_CARD
    assert not any(x["body"].startswith("Reply number 0,") for x in kept)


def test_the_student_deletes_a_reply_and_its_tasks_stay(w, b, r):
    card, out = drafted(r, b, times="Tuesday after 4 PM")
    rid = r.tasks()[0]["reply_id"]
    err = refused(owed.delete_reply(V, rid))
    assert err.code == "no_reply"
    assert run(owed.delete_reply(U, rid)) == {"deleted": True, "id": rid}
    assert w.db.t["outreach_replies"] == [] and r.tasks()[0]["reply_id"] is None
    assert refused(owed.delete_reply(U, rid)).code == "no_reply"


def test_deleting_the_card_takes_its_replies_and_tasks(w, b, r):
    card, _ = drafted(r, b, times="Tuesday after 4 PM")
    w.db.from_("outreach_contacts").delete().eq("id", card["id"]).eq("user_id", U).execute()
    assert w.db.t["outreach_replies"] == [] and w.db.t["outreach_tasks"] == []


# ── Drafting what is owed ─────────────────────────────────────────────────────

def test_a_yes_needs_the_students_times_then_drafts_an_offer(w, b, r):
    card = sent(b)
    rid = paste(card["id"])["reply"]["id"]
    err = refused(owed.draft(U, rid, {}, NY))
    assert (err.status, err.code) == (422, "needs_times") and b.used("reply") == 0 and r.drafts == []
    out = run(owed.draft(U, rid, {"times": "Tuesday after 4 PM or Thursday after 4 PM"}, NY))
    (task,) = out["tasks"]
    assert (task["kind"], task["status"], task["due_on"]) == ("schedule", "open", "2026-10-02")
    assert task["body"] == OWED and task["subject"].startswith("Re: ") and task["redrafts_left"] == 3
    assert task["is_email"] is True and "user_id" not in task and task["claims"]
    assert r.drafts[0]["times"] == "Tuesday after 4 PM or Thursday after 4 PM"
    assert r.drafts[0]["reply_text"] == YES and r.drafts[0]["thread_subject"] == base.SUBJECT
    assert b.used("reply") == 1 and r.reply(rid)["status"] == "drafted"
    assert out["failed"] == 0 and [c["id"] for c in out["contacts"]] == [card["id"]]


def test_the_kind_can_be_changed_and_must_be_one_of_the_list(w, b, r):
    card = sent(b)
    rid = paste(card["id"])["reply"]["id"]
    assert refused(owed.draft(U, rid, {"kind": "lunch"}, NY)).code == "bad_kind"
    out = run(owed.draft(U, rid, {"kind": "send_cv"}, NY))
    assert [t["kind"] for t in out["tasks"]] == ["send_cv"] and out["tasks"][0]["attach"] == "portfolio"
    assert r.reply(rid)["kind"] == "send_cv"


def test_an_unread_reply_needs_a_kind_and_a_go_ahead(w, b, r):
    card = sent(b)
    r.read = None
    rid = paste(card["id"])["reply"]["id"]
    assert refused(owed.draft(U, rid, {"go_ahead": True}, NY)).code == "needs_kind"
    err = refused(owed.draft(U, rid, {"kind": "question"}, NY))
    assert err.code == "needs_go_ahead" and err.extra == {"flags_said": [owed.UNREAD_SAID]}
    assert [t["kind"] for t in run(owed.draft(U, rid, {"kind": "question", "go_ahead": True}, NY))["tasks"]] \
        == ["answer"]


def test_a_flagged_reply_waits_for_the_go_ahead(w, b, r, client):
    card = sent(b)
    rid = paste(card["id"], RISKY)["reply"]["id"]
    err = refused(owed.draft(U, rid, {"times": "Tuesday"}, NY))
    assert (err.status, err.code) == (409, "needs_go_ahead") and err.extra["flags_said"]
    assert b.used("reply") == 0 and r.drafts == []
    res = client.post(f"/agents/outreach/replies/{rid}/draft", json={"times": "Tuesday"})
    assert res.status_code == 409
    detail = res.json()["detail"]
    assert detail["error"] == "needs_go_ahead" and detail["flags_said"] == err.extra["flags_said"]
    out = run(owed.draft(U, rid, {"go_ahead": True, "times": "Tuesday after 4 PM"}, NY))
    assert out["tasks"] and r.reply(rid)["went_ahead"] is True and b.card(card["id"])["flagged"] is True


def test_a_second_draft_of_one_reply_is_refused_unless_its_tasks_were_dismissed(w, b, r):
    card, out = drafted(r, b, times="Tuesday after 4 PM")
    rid = out["tasks"][0]["reply_id"]
    assert refused(owed.draft(U, rid, {"times": "x"}, NY)).code == "already_drafted"
    run(owed.update_task(U, out["tasks"][0]["id"], {"status": "dismissed"}, NY))
    assert run(owed.draft(U, rid, {"times": "Monday after 3 PM"}, NY))["tasks"]
    assert b.used("reply") == 2


def test_not_now_drafts_a_thank_you_and_keeps_the_second_try_for_its_day(w, b, r):
    r.read = {**r.read, "kind": "not_now", "return_on": "2027-05-04", "dates": []}
    card, out = drafted(r, b, text="Not now, try again in May 2027.")
    kinds = {t["kind"]: t for t in out["tasks"]}
    assert set(kinds) == {"thank_you", "write_again"}
    assert kinds["write_again"]["due_on"] == "2027-05-04" and kinds["write_again"]["body"] == ""
    assert kinds["thank_you"]["body"] == OWED and b.used("reply") == 1


def test_out_of_office_drafts_nothing_and_spends_nothing(w, b, r):
    r.read = {**r.read, "kind": "out_of_office", "return_on": "2026-10-20", "dates": []}
    card, out = drafted(r, b, text="I am out of the office until October 20.")
    (task,) = out["tasks"]
    assert (task["kind"], task["due_on"], task["body"]) == ("write_again", "2026-10-23", "")
    assert b.used("reply") == 0 and r.drafts == []


def test_a_program_leaves_a_reminder_that_is_not_an_email(w, b, r):
    r.read = {**r.read, "kind": "program", "deadline": "2026-11-15", "dates": []}
    card, out = drafted(r, b, text="Apply to our summer program by November 15.")
    apply = next(t for t in out["tasks"] if t["kind"] == "apply")
    assert apply["is_email"] is False and apply["due_on"] == "2026-11-15"
    assert refused(owed.redraft(U, apply["id"], {}, NY)).code == "not_an_email"
    assert refused(owed.send_task(U, apply["id"], send_form(), NY)).code == "not_an_email"


def test_a_draft_that_does_not_come_back_leaves_the_task_empty_and_gives_back(w, b, r):
    r.draft_errors = [DraftFailed("no")]
    card, out = drafted(r, b, times="Tuesday after 4 PM")
    (task,) = out["tasks"]
    assert task["body"] == "" and out["failed"] == 1 and "given back" in out["message"]
    assert b.used("reply") == 0 and b.used("reply_back") == 1


def test_not_enough_reply_drafts_spends_none(w, b, r):
    b.spend_all("reply", n=149)
    r.read = {**r.read, "kind": "referral", "named": {"name": "Sam Park", "email": "sam.park@usf.edu"}}
    card = sent(b)
    rid = paste(card["id"], REFERRAL)["reply"]["id"]
    err = refused(owed.draft(U, rid, {}, NY))
    assert (err.status, err.code) == (429, "NO_REPLIES") and b.used("reply") == 149 and r.drafts == []
    assert len(w.db.t["outreach_contacts"]) == 1                 # no new card either


def test_another_student_cannot_draft_from_a_reply(w, b, r):
    card = sent(b)
    rid = paste(card["id"])["reply"]["id"]
    assert refused(owed.draft(V, rid, {"times": "x"}, NY)).code == "no_reply"
    assert refused(owed.draft(U, "nope", {}, NY)).code == "no_reply"


# ── Referrals ─────────────────────────────────────────────────────────────────

def referred(r, b):
    r.read = {**r.read, "kind": "referral", "named": {"name": "Sam Park", "email": "sam.park@usf.edu"}}
    return drafted(r, b, text=REFERRAL)


def test_a_referral_makes_a_card_for_the_new_person_with_the_first_one_copied(w, b, r):
    card, out = referred(r, b)
    new = next(c for c in out["contacts"] if c["id"] != card["id"])
    assert (new["name"], new["email"], new["referred_by"], new["email_source_url"]) == (
        "Sam Park", "sam.park@usf.edu", card["id"], None)
    assert new["stage"] == "drafted" and new["created_by"] == "agent" and "research" not in new
    assert b.card(new["id"])["research"] == {"status": "referred", "from_contact": card["id"]}
    kinds = {t["kind"]: t for t in out["tasks"]}
    assert kinds["thank_you"]["contact_id"] == card["id"] and kinds["thank_you"]["cc"] is None
    ref = kinds["referral"]
    assert (ref["contact_id"], ref["to_contact_id"], ref["cc"]) == (new["id"], new["id"], "mlee@usf.edu")
    # Both drafts stand on the first person's research; the new person rides as the referral.
    assert all(d["research"]["person"]["name"] == "Dr. Maria Lee" for d in r.drafts)
    assert all(d["referral"]["email"] == "sam.park@usf.edu" for d in r.drafts)
    assert b.used("reply") == 2


def test_a_referral_without_an_address_in_the_reply_is_refused(w, b, r):
    r.read = {**r.read, "kind": "referral", "named": {"name": "Sam Park", "email": ""}}
    card = sent(b)
    rid = paste(card["id"], "Try my PhD student Sam Park.")["reply"]["id"]
    err = refused(owed.draft(U, rid, {}, NY))
    assert (err.status, err.code) == (422, "no_address") and b.used("reply") == 0
    assert len(w.db.t["outreach_contacts"]) == 1


def test_a_referral_to_the_same_person_is_refused(w, b, r):
    r.read = {**r.read, "kind": "referral", "named": {"name": "Maria Lee", "email": "mlee@usf.edu"}}
    card = sent(b)
    rid = paste(card["id"], "Write to me at mlee@usf.edu instead.")["reply"]["id"]
    assert refused(owed.draft(U, rid, {}, NY)).message == owed.SAME_PERSON


def test_the_referral_goes_as_a_first_email_with_the_copy_and_only_once(w, b, r):
    card, out = referred(r, b)
    ref = next(t for t in out["tasks"] if t["kind"] == "referral")
    form = send_form(subject="Question about the reef project", body=REFER_BODY)
    got = run(owed.send_task(U, ref["id"], form, NY))
    last = r.sends[-1]
    assert (last["to"], last["cc"], last["thread_id"], last["in_reply_to"]) == (
        "sam.park@usf.edu", "mlee@usf.edu", None, None)
    assert got["task"]["status"] == "done" and got["task"]["sent_at"]
    assert b.used("send_total") == 2                                     # the first email to Lee, and this one
    firsts = [s for s in w.db.t["outreach_sends"] if s["kind"] == "first"]
    assert {s["to_email"] for s in firsts} == {"mlee@usf.edu", "sam.park@usf.edu"}
    assert b.card(ref["contact_id"])["stage"] == "sent"
    # Opened again by hand, it still cannot go twice.
    w.db.t["outreach_tasks"][-1].update(status="open", sent_at=None)
    assert refused(owed.send_task(U, ref["id"], form, NY)).code == "already_emailed"


# ── The To do list ────────────────────────────────────────────────────────────

def test_tasks_list_open_first_and_change_status_and_date(w, b, r):
    r.read = {**r.read, "kind": "program", "deadline": "2026-11-15", "dates": []}
    card, out = drafted(r, b, text="Apply by November 15.")
    listed = run(owed.tasks(U))["tasks"]
    assert [t["kind"] for t in listed] == ["thank_you", "apply"]
    assert run(owed.tasks(V)) == {"tasks": []}
    tid = listed[0]["id"]
    assert run(owed.update_task(U, tid, {"due_on": "2026-10-05"}, NY))["task"]["due_on"] == "2026-10-05"
    for bad in ("2026-09-30", "2029-01-01", "soon", None):
        assert refused(owed.update_task(U, tid, {"due_on": bad}, NY)).code == "bad_date"
    assert refused(owed.update_task(U, tid, {"status": "later"}, NY)).code == "bad_status"
    assert refused(owed.update_task(U, tid, {}, NY)).code == "nothing_to_change"
    assert refused(owed.update_task(V, tid, {"status": "done"}, NY)).code == "no_task"
    run(owed.update_task(U, tid, {"status": "done"}, NY))
    assert [t["kind"] for t in run(owed.tasks(U))["tasks"]] == ["apply", "thank_you"]


def test_a_sent_task_cannot_be_reopened(w, b, r):
    card, out = drafted(r, b, times="Tuesday after 4 PM")
    tid = out["tasks"][0]["id"]
    run(owed.send_task(U, tid, send_form(), NY))
    assert refused(owed.update_task(U, tid, {"status": "open"}, NY)).code == "already_sent"


def test_status_counts_open_and_due_tasks(w, b, r):
    r.read = {**r.read, "kind": "program", "deadline": "2026-11-15", "dates": []}
    drafted(r, b, text="Apply by November 15.")
    out = run(svc.status(U, NY))
    assert (out["tasks_open"], out["tasks_due"], out["replies_left"], out["reads_left"]) == (2, 0, 149, 149)
    b.now = NOW + timedelta(days=2)
    assert run(svc.status(U, NY))["tasks_due"] == 1


def test_status_still_opens_when_the_tasks_cannot_be_read(w, b, r, monkeypatch):
    monkeypatch.setattr(owed, "check_ins", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("down")))
    real = w.db.from_

    def broken(table):
        if table == "outreach_tasks":
            raise RuntimeError("down")
        return real(table)
    monkeypatch.setattr(w.db, "from_", broken)
    out = run(svc.status(U, NY))
    assert (out["tasks_open"], out["tasks_due"]) == (0, 0)


# ── Redrafts ──────────────────────────────────────────────────────────────────

def test_a_redraft_spends_a_reply_and_three_is_the_most(w, b, r):
    card, out = drafted(r, b, times="Tuesday after 4 PM")
    tid = out["tasks"][0]["id"]
    assert refused(owed.redraft(U, tid, {}, NY)).code == "needs_times"
    for n in range(owed.REDRAFTS_PER_TASK):
        got = run(owed.redraft(U, tid, {"times": "Monday after 3 PM"}, NY))["task"]
        assert got["redrafts_left"] == owed.REDRAFTS_PER_TASK - n - 1
    assert b.used("reply") == 1 + owed.REDRAFTS_PER_TASK
    assert refused(owed.redraft(U, tid, {"times": "x"}, NY)).code == "redrafts_spent"
    assert refused(owed.redraft(V, tid, {"times": "x"}, NY)).code == "no_task"


def test_a_failed_redraft_gives_both_back(w, b, r):
    card, out = drafted(r, b, times="Tuesday after 4 PM")
    tid = out["tasks"][0]["id"]
    r.draft_errors = [DraftFailed("Beaker could not.")]
    err = refused(owed.redraft(U, tid, {"times": "Monday"}, NY))
    assert (err.status, err.code) == (502, "redraft_failed") and "given back" in err.message
    assert r.tasks()[0]["redrafts_used"] == 0 and b.used("reply") == 1 and b.used("reply_back") == 1


def test_a_redraft_never_saves_over_the_students_edit(w, b, r, monkeypatch):
    card, out = drafted(r, b, times="Tuesday after 4 PM")
    tid = out["tasks"][0]["id"]

    async def edit_meanwhile(**kw):
        r.tasks()[0]["body"] = "My own words."
        return {"subject": "Re: x", "body": OWED, "claims": [], "notes": []}
    monkeypatch.setattr(writer, "write_owed", edit_meanwhile)
    assert refused(owed.redraft(U, tid, {"times": "Monday"}, NY)).code == "changed"
    assert r.tasks()[0]["body"] == "My own words." and r.tasks()[0]["redrafts_used"] == 0
    assert b.used("reply") == 2                                    # an edit can be repeated, so it stays spent


def test_a_write_again_is_drafted_on_its_day(w, b, r):
    r.read = {**r.read, "kind": "not_now", "return_on": "2027-05-04", "dates": []}
    card, out = drafted(r, b, text="Try again in May 2027.")
    later = next(t for t in out["tasks"] if t["kind"] == "write_again")
    got = run(owed.redraft(U, later["id"], {}, NY))["task"]
    assert got["body"] == OWED and r.drafts[-1]["task_kind"] == "write_again"
    assert r.drafts[-1]["reply_text"] == "Try again in May 2027."


# ── Sending in the thread ─────────────────────────────────────────────────────

def test_an_owed_reply_goes_in_the_first_emails_thread(w, b, r):
    card, out = drafted(r, b, times="Tuesday after 4 PM")
    tid = out["tasks"][0]["id"]
    before = b.used("send_total")
    got = run(owed.send_task(U, tid, send_form(subject="anything the page sent"), NY))
    last = r.sends[-1]
    assert last["to"] == "mlee@usf.edu" and last["cc"] is None and last["attachments"] is None
    assert last["subject"] == "Re: " + base.SUBJECT                         # the thread's subject, whatever was typed
    assert last["thread_id"] == card["gmail_thread_id"] and last["in_reply_to"] == card["message_id_header"]
    assert got["task"]["status"] == "done" and got["task"]["subject"] == "Re: " + base.SUBJECT
    after = b.card(card["id"])
    assert after["stage"] == "heard_back" and after["follow_ups_sent"] == 0       # not a nudge
    assert b.used("send_total") == before and b.used("send") == 2                  # the day's count, not a first email
    kinds = [s["kind"] for s in w.db.t["outreach_sends"]]
    assert kinds == ["first", "reply"] and w.db.t["outreach_sends"][-1]["status"] == "sent"
    assert got["contact"]["id"] == card["id"]
    assert refused(owed.send_task(U, tid, send_form(), NY)).code == "already_sent"


def test_an_owed_reply_counts_against_the_day(w, b, r):
    card, out = drafted(r, b, times="Tuesday after 4 PM")
    b.spend_all("send", bucket=NOW.date().isoformat(), n=50)
    err = refused(owed.send_task(U, out["tasks"][0]["id"], send_form(), NY))
    assert err.code == "SEND_LIMIT" and r.tasks()[0]["status"] == "open"


def test_the_send_checks_hold_for_an_owed_reply(w, b, r):
    card, out = drafted(r, b, times="Tuesday after 4 PM")
    tid = out["tasks"][0]["id"]
    err = refused(owed.send_task(U, tid, send_form(body="Call me at 813-555-0100 any time."), NY))
    assert err.code == "bad_content"
    err = refused(owed.send_task(U, tid, send_form(body="word " * 200), NY))
    assert err.code == "bad_content"
    assert refused(owed.send_task(U, tid, send_form(attach="zip"), NY)).code == "bad_attach"
    b.card(card["id"])["gmail_thread_id"] = None
    assert refused(owed.send_task(U, tid, send_form(), NY)).code == "not_sent"
    assert r.tasks()[0]["status"] == "open" and len(r.sends) == 1             # the first email only


def test_a_first_email_sent_by_hand_means_the_reply_goes_by_hand_too(w, b, r):
    b.connect()
    card = b.drafted()
    b.card(card["id"]).update(stage="sent", manual_sent_at=NOW.isoformat(), sent_via="manual")
    rid = paste(card["id"])["reply"]["id"]
    tid = run(owed.draft(U, rid, {"times": "Tuesday"}, NY))["tasks"][0]["id"]
    err = refused(owed.send_task(U, tid, send_form(), NY))
    assert err.code == "not_sent" and "yourself" in err.message


def test_gmail_not_connected_builds_no_resume(w, b, r):
    card, out = drafted(r, b, kind=None, times="Tuesday after 4 PM")
    w.db.t["google_connections"].clear()
    err = refused(owed.send_task(U, out["tasks"][0]["id"], send_form(attach="portfolio"), NY))
    assert err.code == "gmail_not_connected" and r.tex == []


def test_a_lost_answer_closes_the_task_so_it_is_never_sent_twice(w, b, r):
    card, out = drafted(r, b, times="Tuesday after 4 PM")
    b.send_errors = [GoogleError("send_failed", "lost", maybe_sent=True)]
    err = refused(owed.send_task(U, out["tasks"][0]["id"], send_form(), NY))
    assert err.code == "send_unconfirmed" and r.tasks()[0]["status"] == "done"
    assert refused(owed.send_task(U, out["tasks"][0]["id"], send_form(), NY)).code == "task_closed"


def test_a_kind_no_closes_the_card_once_the_thank_you_goes(w, b, r):
    r.read = {**r.read, "kind": "no_room", "dates": []}
    card, out = drafted(r, b, text="Sorry, we have no room this year.")
    (task,) = out["tasks"]
    assert task["kind"] == "thank_you"
    got = run(owed.send_task(U, task["id"], send_form(), NY))
    assert (got["contact"]["outcome"], got["contact"]["stage"]) == ("declined", "closed")


# ── Attachments ───────────────────────────────────────────────────────────────

def cv_task(r, b):
    r.read = {**r.read, "kind": "send_cv", "dates": []}
    return drafted(r, b, text="Please send me your CV.")


def test_the_portfolio_resume_is_attached(w, b, r):
    record(w)
    card, out = cv_task(r, b)
    run(owed.send_task(U, out["tasks"][0]["id"], send_form(attach="portfolio"), NY))
    ((name, data, mime),) = r.sends[-1]["attachments"]
    assert data == PDF and mime == "application/pdf" and name.endswith(".pdf") and "Ada" in name
    assert r.tasks()[0]["attach"] == "portfolio"


def test_the_students_own_pdf_is_attached_and_checked(w, b, r):
    card, out = cv_task(r, b)
    tid = out["tasks"][0]["id"]
    assert refused(owed.send_task(U, tid, send_form(attach="own"), NY)).code == "no_file"
    assert refused(owed.send_task(U, tid, send_form(attach="own", file=("cv.pdf", b"PK\x03\x04zip")), NY)).code \
        == "not_a_pdf"
    big = refused(owed.send_task(U, tid, send_form(attach="own", file=("cv.pdf", b"%PDF-" + b"0" * owed.ATTACH_MAX)),
                                 NY))
    assert (big.status, big.code) == (413, "attachment_too_big")
    assert len(r.sends) == 1 and r.tex == []                                   # the first email only
    run(owed.send_task(U, tid, send_form(attach="own", file=("../../My CV\r\n<b>.PDF", PDF)), NY))
    ((name, data, mime),) = r.sends[-1]["attachments"]
    assert data == PDF and mime == "application/pdf" and name == "My CV b.pdf"
    assert not w.db.t["outreach_tasks"][0].get("file")                         # never stored


def test_the_send_route_takes_a_multipart_form(w, b, r, client):
    card, out = cv_task(r, b)
    tid = out["tasks"][0]["id"]
    res = client.post(f"/agents/outreach/tasks/{tid}/send",
                      data={"subject": "Re: x", "body": OWED, "attach": "own"},
                      files={"file": ("cv.pdf", PDF, "application/pdf")}, headers={"X-Timezone": NY})
    assert res.status_code == 200, res.text
    assert res.json()["task"]["status"] == "done" and r.sends[-1]["attachments"][0][1] == PDF


# ── The résumé ────────────────────────────────────────────────────────────────

def record(w):
    w.profile.update(gpa_unweighted=3.9, gpa_weighted=4.3, gpa_scale="4.0",
                     resume_contact={"phone": "813-555-0100", "location": "12 Palm Street, Tampa"})
    w.db.t["student_activities"].append({"id": "a1", "user_id": U, "title": "Reef Club", "position": "President",
                                         "organization": "Tampa High", "description": "Ran beach cleanups.",
                                         "order_index": 0})
    w.db.t["student_awards"].append({"id": "w1", "user_id": U, "title": "Science Fair, 1st", "level": "regional",
                                     "year": 2026, "order_index": 0})
    w.db.t["student_courses"] += [{"id": "c1", "user_id": U, "name": "AP Biology", "level": "ap", "planned": False,
                                   "order_index": 0},
                                  {"id": "c2", "user_id": U, "name": "AP Physics", "level": "ap", "planned": True,
                                   "order_index": 1}]
    w.db.t["student_test_scores"].append({"id": "t1", "user_id": U, "test_type": "sat", "score": 1500})


def test_the_resume_has_the_record_and_only_the_gmail_address(w, b, r):
    record(w)
    b.connect()
    pdf = run(owed.beaker_resume(U))
    assert pdf == PDF
    (tex,) = r.tex
    for kept in ("Ada", "President", "Tampa High", "Science Fair", "AP Biology", "SAT: 1500", "3.9", "ada@gmail.com"):
        assert kept in tex, kept
    for gone in ("AP Physics", "555", "Palm Street"):
        assert gone not in tex, gone


def test_an_empty_record_has_no_resume(w, b, r):
    err = refused(owed.beaker_resume(U))
    assert (err.status, err.code) == (422, "empty_resume") and r.tex == []


def test_the_preview_route_is_capped_per_day_and_given_back_on_failure(w, b, r, client, monkeypatch):
    record(w)
    res = client.get("/agents/outreach/resume.pdf")
    assert res.status_code == 200 and res.content == PDF
    assert res.headers["content-type"] == "application/pdf" and res.headers["content-disposition"].startswith("inline")
    assert b.used("resume") == 1

    async def broken(tex):
        raise ValueError("bad")
    monkeypatch.setattr(owed, "compile_tex_to_pdf", broken)
    res = client.get("/agents/outreach/resume.pdf")
    assert res.status_code == 422 and res.json()["detail"]["error"] == "resume_failed" and b.used("resume") == 1
    monkeypatch.setattr(owed, "compile_tex_to_pdf", r.compile)
    b.spend_all("resume", bucket=NOW.date().isoformat(), n=10)
    res = client.get("/agents/outreach/resume.pdf")
    assert res.status_code == 429 and res.json()["detail"]["error"] == "NO_RESUMES"


def test_a_resume_over_the_limit_is_refused(w, b, r, monkeypatch):
    record(w)

    async def huge(tex):
        return b"%PDF-" + b"0" * owed.ATTACH_MAX
    monkeypatch.setattr(owed, "compile_tex_to_pdf", huge)
    assert refused(owed.beaker_resume(U)).code == "attachment_too_big"


# ── The message Gmail gets ────────────────────────────────────────────────────

def parsed(raw: str):
    return email.message_from_bytes(base64.urlsafe_b64decode(raw.encode()), policy=policy.default)


def test_the_raw_message_is_multipart_with_the_pdf_and_threads(monkeypatch):
    raw = google.build_message(from_email="ada@gmail.com", to="mlee@usf.edu", subject="Re: Coral question",
                               body="Dear Dr. Lee,\n\nMy resume is attached.\n\nAda", message_id="<m2@gmail.com>",
                               in_reply_to="<m1@mail.gmail.com>", from_name="Ada Lovelace", cc="sam@usf.edu",
                               attachments=[("Ada_resume.pdf", PDF, "application/pdf")])
    msg = parsed(raw)
    assert msg.get_content_type() == "multipart/mixed"
    assert (msg["To"], msg["Cc"], msg["Subject"]) == ("mlee@usf.edu", "sam@usf.edu", "Re: Coral question")
    assert msg["In-Reply-To"] == msg["References"] == "<m1@mail.gmail.com>"
    text, pdf = list(msg.iter_parts())
    assert text.get_content_type() == "text/plain" and "My resume is attached." in text.get_content()
    assert pdf.get_content_type() == "application/pdf" and pdf.get_filename() == "Ada_resume.pdf"
    assert pdf["Content-Transfer-Encoding"] == "base64" and pdf.get_content() == PDF
    assert pdf.get_content_disposition() == "attachment"
    assert all(len(line) <= 998 for line in base64.urlsafe_b64decode(raw).split(b"\r\n"))


def test_a_message_without_attachments_is_the_plain_text_it_always_was():
    raw = google.build_message(from_email="ada@gmail.com", to="mlee@usf.edu", subject="Hi", body="Hello there",
                               message_id="<m2@gmail.com>")
    msg = parsed(raw)
    assert msg.get_content_type() == "text/plain" and msg["Cc"] is None


@pytest.mark.parametrize("over, why", [
    ({"cc": "not an address"}, "cc"),
    ({"cc": "mlee@usf.edu"}, "cc address is the to"),
    ({"cc": "a@b.co\r\nBcc: x@y.co"}, "line break"),
    ({"attachments": [("cv\r\n.pdf", PDF, "application/pdf")]}, "line break"),
    ({"attachments": [("cv.pdf", b"", "application/pdf")]}, "empty"),
    ({"attachments": [("cv.pdf", PDF, "application/pdf; x")]}, "type"),
    ({"attachments": [("cv.pdf", PDF, "application/pdf")] * 2}, "at most"),
    ({"attachments": [("cv.pdf", PDF)]}, "must be"),
])
def test_a_bad_copy_line_or_attachment_is_refused(over, why):
    args = dict(from_email="ada@gmail.com", to="mlee@usf.edu", subject="Hi", body="Hello", message_id="<m@g.com>")
    with pytest.raises(ValueError) as info:
        google.build_message(**{**args, **over})
    assert why in str(info.value)


class FakeHttp:
    def __init__(self, sent):
        self.sent = sent

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False

    async def post(self, url, json=None, headers=None, data=None):
        self.sent.append(json)
        return httpx.Response(200, json={"id": "g1", "threadId": (json or {}).get("threadId") or "t9"},
                              request=httpx.Request("POST", url))


def test_gmail_gets_the_thread_and_a_too_big_file_never_reaches_it(monkeypatch):
    sent, tokens = [], []

    async def token(user_id):
        tokens.append(user_id)
        return "ya29", "ada@gmail.com"
    monkeypatch.setattr(google, "access_token", token)
    monkeypatch.setattr(google, "_http", lambda: FakeHttp(sent))
    got = asyncio.run(google.send(U, to="mlee@usf.edu", subject="Re: Coral", body="Attached.", thread_id="t1",
                                  in_reply_to="<m1@mail.gmail.com>", cc="sam@usf.edu",
                                  attachments=[("cv.pdf", PDF, "application/pdf")]))
    assert got["gmail_thread_id"] == "t1" and sent[0]["threadId"] == "t1"
    msg = parsed(sent[0]["raw"])
    assert msg["Cc"] == "sam@usf.edu" and [p.get_filename() for p in msg.iter_attachments()] == ["cv.pdf"]
    with pytest.raises(GoogleError) as info:
        asyncio.run(google.send(U, to="mlee@usf.edu", subject="Re: Coral", body="x",
                                attachments=[("cv.pdf", b"%PDF-" + b"0" * google.ATTACH_MAX, "application/pdf")]))
    assert info.value.code == "attachment_too_big" and len(tokens) == 1 and len(sent) == 1
    assert "2 MB" in info.value.message


def test_the_whole_message_is_capped(monkeypatch):
    monkeypatch.setattr(google, "MAX_RAW", 1000)
    with pytest.raises(ValueError):
        google.build_message(from_email="ada@gmail.com", to="mlee@usf.edu", subject="Hi", body="Hello",
                             message_id="<m@g.com>", attachments=[("cv.pdf", PDF * 10, "application/pdf")])


# ── How it ended ──────────────────────────────────────────────────────────────

def test_an_outcome_closes_the_card_and_can_be_cleared(w, b, r, client):
    card = sent(b)
    got = run(owed.set_outcome(U, card["id"], {"outcome": "shadow"}, NY))["contact"]
    assert (got["outcome"], got["stage"]) == ("shadow", "closed")
    assert refused(owed.set_outcome(U, card["id"], {"outcome": "great"}, NY)).code == "bad_outcome"
    assert refused(owed.set_outcome(V, card["id"], {"outcome": "shadow"}, NY)).code == "no_contact"
    assert run(owed.set_outcome(U, card["id"], {"outcome": None}, NY))["contact"]["outcome"] is None
    res = client.post(f"/agents/outreach/contacts/{card['id']}/outcome", json={"outcome": "declined"})
    assert res.status_code == 200 and res.json()["contact"]["outcome"] == "declined"


# ── Check-ins ─────────────────────────────────────────────────────────────────

def test_a_quiet_spell_after_an_owed_message_suggests_one_check_in(w, b, r):
    card, out = drafted(r, b, times="Tuesday after 4 PM")
    run(owed.send_task(U, out["tasks"][0]["id"], send_form(), NY))
    b.now = NOW + timedelta(days=owed.CHECK_IN_DAYS - 1)
    run(svc.status(U, NY))
    assert [t["kind"] for t in r.tasks()] == ["schedule"]
    b.now = NOW + timedelta(days=owed.CHECK_IN_DAYS + 1)
    out = run(svc.status(U, NY))
    check = [t for t in r.tasks() if t["kind"] == "check_in"]
    assert len(check) == 1 and check[0]["due_on"] == b.now.astimezone(svc._zone(NY)).date().isoformat()
    assert check[0]["body"] == "" and check[0]["reply_id"] and (out["tasks_open"], out["tasks_due"]) == (1, 1)
    run(svc.status(U, NY))
    assert len([t for t in r.tasks() if t["kind"] == "check_in"]) == 1          # once


def test_no_check_in_when_they_wrote_again(w, b, r):
    card, out = drafted(r, b, times="Tuesday after 4 PM")
    run(owed.send_task(U, out["tasks"][0]["id"], send_form(), NY))
    b.now = NOW + timedelta(days=3)
    paste(card["id"], "Thanks, Tuesday works.")
    b.now = NOW + timedelta(days=30)
    run(svc.status(U, NY))
    assert not [t for t in r.tasks() if t["kind"] == "check_in"]


# ── Chat sees what is owed, never the reply ───────────────────────────────────

def test_chat_sees_the_task_kinds_and_dates_and_never_the_reply(w, b, r, monkeypatch):
    from tests.test_chat_graph import Model, drive, inputs
    import app.graphs.chat as graph_mod
    import app.nodes.chat.advisor as advisor
    secret = "Our grant renewal was denied this spring."
    r.read = {**r.read, "kind": "send_cv", "dates": [], "summary": "They want the CV. " + secret[:20]}
    card, out = drafted(r, b, text="Please send me your CV. " + secret)
    run(owed.set_outcome(U, card["id"], {"outcome": None}, NY))
    model = Model([{"stop": "end_turn", "texts": ["Hi."]}])
    monkeypatch.setattr(advisor, "_anthropic", NS(messages=model))
    drive(graph_mod.create_chat_graph(), inputs())
    student = model.calls[0]["system"][1]["text"]
    assert "owes their CV by Oct 2" in student
    assert "grant" not in student and "CV. Our" not in student and OWED[:30] not in student
    assert "They replied" in model.calls[0]["system"][0]["text"] + student


# ── Privacy ───────────────────────────────────────────────────────────────────

def test_the_logs_and_analytics_hold_no_words_names_or_addresses(w, b, r, client, monkeypatch, caplog):
    tracked = []
    monkeypatch.setattr(base.routes, "_track", lambda uid, event, **props: tracked.append((event, props)))
    caplog.set_level(logging.DEBUG)
    r.read = {**r.read, "kind": "referral", "named": {"name": "Sam Park", "email": "sam.park@usf.edu"}}
    card = sent(b)
    caplog.clear()
    res = client.post(f"/agents/outreach/contacts/{card['id']}/replies", json={"body": REFERRAL})
    assert res.status_code == 200
    rid = res.json()["reply"]["id"]
    tasks = client.post(f"/agents/outreach/replies/{rid}/draft", json={}).json()["tasks"]
    ref = next(t for t in tasks if t["kind"] == "referral")
    client.post(f"/agents/outreach/tasks/{ref['id']}/send",
                data={"subject": "Question about the reef project", "body": REFER_BODY, "attach": "none"})
    said = " ".join(rec.getMessage() for rec in caplog.records)
    for secret in ("swamped", "Sam Park", "sam.park", "mlee", "Maria", "reef", "Thursday", "Dear"):
        assert secret not in said, secret
    assert tracked == [("outreach_reply_read", {"kind": "referral", "flags": 0})]


def test_nothing_a_student_reads_here_has_an_em_dash():
    copy_lines = [v for k, v in vars(owed).items() if k.isupper() and isinstance(v, str)]
    copy_lines += [google.MESSAGES["attachment_too_big"]]
    assert copy_lines and not any("\u2014" in line or " \u00b7 " in line for line in copy_lines)


# ── The whole path over HTTP, as the pages call it (integration) ──────────────

H = {"X-Timezone": NY}
KINDS_OVER_HTTP = {
    # kind: (pasted text, what the read adds, the tasks it leaves)
    "yes_call": ("Sure, let's talk Thursday.", {}, ["schedule"]),
    "yes_visit": ("Come by the lab next week.", {}, ["schedule"]),
    "send_cv": ("Please send me your CV.", {}, ["send_cv"]),
    "referral": (REFERRAL, {"named": {"name": "Sam Park", "email": "sam.park@usf.edu"}}, ["referral", "thank_you"]),
    "not_now": ("Try again in May.", {"return_on": "2027-05-01"}, ["thank_you", "write_again"]),
    "no_room": ("Sorry, no room this year.", {}, ["thank_you"]),
    "program": ("Apply to our program by March 1.", {"deadline": "2027-03-01"}, ["apply", "thank_you"]),
    "question": ("What grade are you in?", {}, ["answer"]),
    "out_of_office": ("I am away until January 5.", {"return_on": "2027-01-05"}, ["write_again"]),
    "other": ("Thanks for writing.", {}, ["thank_you"]),
}


@pytest.mark.parametrize("kind", list(KINDS_OVER_HTTP))
def test_each_kind_from_paste_to_send_over_http(w, b, r, client, kind):
    text, extra, expect = KINDS_OVER_HTTP[kind]
    r.read = {**r.read, "kind": kind, "dates": [], **extra}
    record(w)
    card = sent(b)
    got = client.post(f"/agents/outreach/contacts/{card['id']}/replies", json={"body": text}, headers=H)
    assert got.status_code == 200, got.text
    rid = got.json()["reply"]["id"]
    body = {"go_ahead": False}
    if kind in ("yes_call", "yes_visit"):
        res = client.post(f"/agents/outreach/replies/{rid}/draft", json=body, headers=H)
        assert (res.status_code, res.json()["detail"]["error"]) == (422, "needs_times")
        body["times"] = "Tuesday after 4 PM"
    res = client.post(f"/agents/outreach/replies/{rid}/draft", json=body, headers=H)
    assert res.status_code == 200, res.text
    made = res.json()["tasks"]
    assert sorted(t["kind"] for t in made) == expect
    status = client.get("/agents/outreach/status", headers=H).json()
    assert status["tasks_open"] == len(expect)
    for t in made:
        if not (t["is_email"] and t["body"]):
            continue
        res = client.post(f"/agents/outreach/tasks/{t['id']}/send",
                          data={"subject": t["subject"], "body": t["body"], "attach": t["attach"]}, headers=H)
        assert res.status_code == 200, (t["kind"], res.text)
        assert res.json()["task"]["status"] == "done"
    if kind == "no_room":
        assert (b.card(card["id"])["outcome"], b.card(card["id"])["stage"]) == ("declined", "closed")


def test_a_new_offer_of_times_needs_the_times_again(w, b, r, client):
    card = sent(b)
    rid = paste(card["id"])["reply"]["id"]
    task = run(owed.draft(U, rid, {"times": "Tuesday after 4 PM"}, NY))["tasks"][0]
    res = client.post(f"/agents/outreach/tasks/{task['id']}/redraft", json={}, headers=H)
    assert (res.status_code, res.json()["detail"]["error"]) == (422, "needs_times")
    assert b.used("reply") == 1
    res = client.post(f"/agents/outreach/tasks/{task['id']}/redraft", json={"times": "Wednesday at 5 PM"}, headers=H)
    assert res.status_code == 200 and r.drafts[-1]["times"] == "Wednesday at 5 PM" and b.used("reply") == 2


def test_an_own_pdf_at_the_cap_goes_and_one_over_is_refused_over_http(w, b, r, client):
    card, out = cv_task(r, b)
    tid = out["tasks"][0]["id"]
    for size, want in ((owed.ATTACH_MAX + 1, 413), (owed.ATTACH_MAX, 200)):
        pdf = b"%PDF-" + b"0" * (size - 5)
        res = client.post(f"/agents/outreach/tasks/{tid}/send", data={"subject": "x", "body": OWED, "attach": "own"},
                          files={"file": ("cv.pdf", pdf, "application/pdf")}, headers=H)
        assert res.status_code == want, res.text
    ((name, data, mime),) = r.sends[-1]["attachments"]
    assert len(data) == owed.ATTACH_MAX
    # The real message builder takes a 2 MB PDF under Gmail's cap.
    assert google.build_message(from_email="ada@gmail.com", to="mlee@usf.edu", subject="Re: x", body=OWED,
                                message_id="<m@mail.gmail.com>", attachments=[(name, data, mime)])


# ── Review fixes (2026-12-23) ─────────────────────────────────────────────────

def test_a_flagged_reply_is_drafted_under_the_stricter_rules(w, b, r):
    card = sent(b)
    rid = paste(card["id"], RISKY)["reply"]["id"]
    run(owed.draft(U, rid, {"go_ahead": True, "times": "Tuesday after 4 PM"}, NY))
    assert r.drafts[-1]["flagged"] is True and {"secrecy", "private_channel"} <= set(r.drafts[-1]["flags"])
    tid = r.tasks()[0]["id"]
    run(owed.redraft(U, tid, {"times": "Monday after 3 PM"}, NY))
    assert r.drafts[-1]["flagged"] is True and r.drafts[-1]["reply_text"] == RISKY     # they went ahead


def test_an_ordinary_reply_is_drafted_under_the_usual_rules(w, b, r):
    drafted(r, b, times="Tuesday after 4 PM")
    assert r.drafts[-1]["flagged"] is False and r.drafts[-1]["flags"] == []


def test_a_check_in_tied_to_a_flagged_reply_they_never_answered_does_not_show_it(w, b, r):
    card, out = drafted(r, b, times="Tuesday after 4 PM")
    b.now = NOW + timedelta(hours=1)
    flagged = paste(card["id"], RISKY)["reply"]["id"]                  # read, never drafted
    b.now = NOW + timedelta(hours=2)
    run(owed.send_task(U, out["tasks"][0]["id"], send_form(), NY))     # the first reply's task, sent after it
    b.now = NOW + timedelta(days=owed.CHECK_IN_DAYS + 1)
    run(svc.status(U, NY))
    (check,) = [t for t in r.tasks() if t["kind"] == "check_in"]
    assert check["reply_id"] == flagged
    run(owed.redraft(U, check["id"], {}, NY))
    assert r.drafts[-1]["reply_text"] == "" and r.drafts[-1]["flagged"] is True


def test_a_referral_with_no_name_is_never_named_by_its_address(w, b, r):
    from app.nodes.chat.build_prompt import _outreach_line
    r.read = {**r.read, "kind": "referral", "named": {"name": "", "email": "jane.doe@gmail.com"}}
    card, out = drafted(r, b, text="Please write to jane.doe@gmail.com about it.")
    new = next(c for c in out["contacts"] if c["id"] != card["id"])
    assert new["name"] == owed.REFERRAL_NAME and new["email"] == "jane.doe@gmail.com"
    assert "jane" not in _outreach_line(b.card(new["id"])).lower()
    assert all(d["referral"]["name"] == "" for d in r.drafts)
    ref = next(t for t in out["tasks"] if t["kind"] == "referral")
    run(owed.redraft(U, ref["id"], {}, NY))
    assert r.drafts[-1]["referral"]["name"] == "" and r.drafts[-1]["research"]["person"]["name"] == "Dr. Maria Lee"
    # A reply pasted on the new card reads them as nameless, never as the placeholder.
    paste(new["id"], "Happy to help.")
    assert r.reads[-1]["contact"]["name"] == ""


def test_no_check_in_after_they_said_not_now(w, b, r):
    r.read = {**r.read, "kind": "not_now", "return_on": "2027-05-04", "dates": []}
    card, out = drafted(r, b, text="Try again in May 2027.")
    kinds = {t["kind"]: t for t in out["tasks"]}
    run(owed.send_task(U, kinds["thank_you"]["id"], send_form(), NY))
    b.now = NOW + timedelta(days=owed.CHECK_IN_DAYS + 1)
    run(svc.status(U, NY))
    assert not [t for t in r.tasks() if t["kind"] == "check_in"]          # the write-again is still open
    run(owed.redraft(U, kinds["write_again"]["id"], {}, NY))
    run(owed.send_task(U, kinds["write_again"]["id"], send_form(), NY))
    b.now = NOW + timedelta(days=4 * owed.CHECK_IN_DAYS)
    run(svc.status(U, NY))
    assert not [t for t in r.tasks() if t["kind"] == "check_in"]          # one message on their date, then stop


def test_no_check_in_while_a_task_is_open(w, b, r):
    r.read = {**r.read, "kind": "program", "deadline": "2027-03-01", "dates": []}
    card, out = drafted(r, b, text="Apply to our program by March 1.")
    thanks = next(t for t in out["tasks"] if t["kind"] == "thank_you")
    run(owed.send_task(U, thanks["id"], send_form(), NY))
    b.now = NOW + timedelta(days=owed.CHECK_IN_DAYS + 1)
    run(svc.status(U, NY))
    assert not [t for t in r.tasks() if t["kind"] == "check_in"]


def test_a_referral_whose_first_card_was_deleted_is_not_redrafted(w, b, r):
    card, out = referred(r, b)
    ref = next(t for t in out["tasks"] if t["kind"] == "referral")
    w.db.from_("outreach_contacts").delete().eq("id", card["id"]).eq("user_id", U).execute()
    before = b.used("reply")
    err = refused(owed.redraft(U, ref["id"], {}, NY))
    assert (err.status, err.code, err.message) == (409, "referrer_gone", owed.REFERRER_GONE)
    assert b.used("reply") == before and r.tasks()[0]["redrafts_used"] == 0
    assert len(r.drafts) == 2                                             # no model call


def test_a_referral_pasted_twice_makes_one_card_and_one_note(w, b, r):
    card, out = referred(r, b)
    assert len(w.db.t["outreach_contacts"]) == 2 and b.used("reply") == 2
    again = run(owed.draft(U, paste(card["id"], REFERRAL)["reply"]["id"], {}, NY))
    assert [t["kind"] for t in again["tasks"]] == ["thank_you"]           # the note to Sam is already on the board
    assert len(w.db.t["outreach_contacts"]) == 2 and b.used("reply") == 3
    # Both dismissed: drafted again, onto the same card.
    for t in out["tasks"]:
        run(owed.update_task(U, t["id"], {"status": "dismissed"}, NY))
    redo = run(owed.draft(U, out["tasks"][0]["reply_id"], {}, NY))
    ref = next(t for t in redo["tasks"] if t["kind"] == "referral")
    first_ref = next(t for t in out["tasks"] if t["kind"] == "referral")
    assert ref["contact_id"] == first_ref["contact_id"] and len(w.db.t["outreach_contacts"]) == 2
    # Once the note went, a new reply naming Sam spends nothing and makes no card.
    run(owed.send_task(U, ref["id"], send_form(subject="Question about the reef project", body=REFER_BODY), NY))
    used, drafts = b.used("reply"), len(r.drafts)
    err = refused(owed.draft(U, paste(card["id"], REFERRAL)["reply"]["id"], {}, NY))
    assert (err.status, err.code, err.message) == (409, "already_emailed", owed.ALREADY_WROTE)
    assert b.used("reply") == used and len(r.drafts) == drafts and len(w.db.t["outreach_contacts"]) == 2


def test_a_referral_to_someone_already_on_the_board_is_refused(w, b, r):
    svc._insert_card(U, {"stage": "drafted", "name": "Sam Park", "title": "", "organization": "",
                         "email": "Sam.Park@usf.edu", "email_source_url": None, "student_note": "", "why": "",
                         "sources": [], "research": {}})
    r.read = {**r.read, "kind": "referral", "named": {"name": "Sam Park", "email": "sam.park@usf.edu"}}
    card = sent(b)
    err = refused(owed.draft(U, paste(card["id"], REFERRAL)["reply"]["id"], {}, NY))
    assert (err.status, err.code) == (409, "already_on_board") and "as Sam Park" in err.message
    assert b.used("reply") == 0 and r.drafts == [] and len(w.db.t["outreach_contacts"]) == 2


def test_a_read_that_failed_does_not_mark_the_card_unusual(w, b, r):
    card = sent(b)
    r.read = None
    rid = paste(card["id"], "Thanks for writing.")["reply"]["id"]
    run(owed.draft(U, rid, {"kind": "other", "go_ahead": True}, NY))
    reply = r.reply(rid)
    assert (reply["status"], reply["went_ahead"]) == ("drafted", True)
    assert b.card(card["id"])["flagged"] is False
    assert owed.reply_payload(reply)["flags_said"] == [owed.UNREAD_SAID]


def test_a_lost_drafted_mark_still_stops_a_second_set_of_tasks(w, b, r, monkeypatch):
    card = sent(b)
    rid = paste(card["id"])["reply"]["id"]
    real, calls = owed._mark_drafted, []

    def lost_once(*a):
        calls.append(a)
        if len(calls) == 1:
            raise RuntimeError("connection reset")
        return real(*a)
    monkeypatch.setattr(owed, "_mark_drafted", lost_once)
    run(owed.draft(U, rid, {"times": "Tuesday after 4 PM"}, NY))
    assert r.reply(rid)["status"] == "read"
    assert refused(owed.draft(U, rid, {"times": "Tuesday after 4 PM"}, NY)).code == "already_drafted"
    assert b.used("reply") == 1 and len(r.tasks()) == 1


def test_a_referral_picked_by_hand_says_why_there_is_no_address(w, b, r):
    card = sent(b)
    r.read = None
    rid = paste(card["id"], "Please write to sam.park@usf.edu instead.")["reply"]["id"]
    err = refused(owed.draft(U, rid, {"kind": "referral", "go_ahead": True}, NY))
    assert (err.code, err.message) == ("no_address", owed.NO_ADDRESS_UNSURE)
    rid = paste(card["id"], "Reach me at mlee@usf.edu any time.")["reply"]["id"]
    err = refused(owed.draft(U, rid, {"kind": "referral", "go_ahead": True}, NY))
    assert (err.code, err.message) == ("no_address", owed.NO_ADDRESS)
    assert b.used("reply") == 0 and len(w.db.t["outreach_contacts"]) == 1


def test_the_resume_leaves_out_phone_numbers_and_street_addresses(w, b, r):
    record(w)
    w.db.t["student_activities"].append({
        "id": "a2", "user_id": U, "title": "Food Bank (call 813-555-0199)", "position": "Lead",
        "organization": "Helping Hands, 12 Palm Street", "order_index": 1,
        "description": "Families call (415) 555-0132; we meet at 44 Oak Street. Served 300 meals."})
    run(owed.beaker_resume(U))
    (tex,) = r.tex
    for gone in ("555-0132", "555-0199", "Oak Street", "Palm Street"):
        assert gone not in tex, gone
    for kept in ("Families call", "Served 300 meals", "Helping Hands", "Lead"):
        assert kept in tex, kept
    assert "555-0132" in w.db.t["student_activities"][-1]["description"]        # the record itself is untouched


def _form_request(headers, body=b""):
    from starlette.requests import Request
    reads = []

    async def receive():
        reads.append(1)
        return {"type": "http.request", "body": body, "more_body": False}
    scope = {"type": "http", "method": "POST", "path": "/", "query_string": b"",
             "headers": [(k.encode(), v.encode()) for k, v in headers.items()]}
    return Request(scope, receive), reads


@pytest.mark.parametrize("length, status", [(None, 411), ("lots", 411), (str(base.routes.SEND_FORM_MAX + 1), 413),
                                            (str(500 * 1024 * 1024), 413)])
def test_a_send_form_too_big_or_unsized_is_refused_before_it_is_read(length, status):
    from fastapi import HTTPException
    headers = {"content-type": "multipart/form-data; boundary=x"}
    if length is not None:
        headers["content-length"] = length
    req, reads = _form_request(headers)
    with pytest.raises(HTTPException) as caught:
        run(base.routes._send_form(req))
    assert caught.value.status_code == status and reads == []
    if status == 413:
        assert caught.value.detail == {"error": "attachment_too_big", "message": owed.TOO_BIG}


def test_an_attachment_beaker_accepts_stays_in_memory():
    from starlette.formparsers import MultiPartParser
    assert MultiPartParser.spool_max_size >= base.routes.SEND_FORM_MAX > owed.ATTACH_MAX
