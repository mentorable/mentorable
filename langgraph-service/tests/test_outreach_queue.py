"""
Beaker's send queue (outreach/queue.py): "Send all", the sender, cancel,
pause and resume, against the in-memory database and the scripted Gmail of
test_outreach_service.py. The claim is fakedb.py's mirror of the SQL function
(supabase/tests/outreach_queue_guard.sql tests the real one).

What matters most here is that no email is ever sent twice: two backends
during a deploy, a process killed at any point of a send, Send all pressed
twice, Send pressed on a waiting card, a cancel while one is on its way, one
mailbox on two cards, and a failure that was really a success each have a test.

    python3 -m pytest tests/test_outreach_queue.py
"""
import asyncio
import copy
import json
from datetime import datetime, timedelta

import pytest

from tests.memory_world import REAL_SLEEP, U, V  # noqa: E402  (first: it stubs the Supabase client)
from tests import test_outreach_service as base  # noqa: E402

from app.nodes.agents import google, registry  # noqa: E402
from app.nodes.agents.google import GoogleError  # noqa: E402
from app.nodes.agents.outreach import queue as q  # noqa: E402
from app.nodes.agents.outreach import service as svc  # noqa: E402

# The scripted Beaker and the test client, as fixtures of this file too.
b, client = base.b, base.client
run, refused, NOW, NY = base.run, base.refused, base.NOW, base.NY
BUDGETS = registry.get_agent("outreach").budgets
ADA = "ada@gmail.com"
LOST = "Gmail did not confirm the email. Check your Sent folder before trying again."


@pytest.fixture(autouse=True)
def quiet_queue():
    q._INFLIGHT.clear()
    yield
    assert q._bell is None, "a sender was left running"
    q._INFLIGHT.clear()


def drafts(w, n, uid=U, **over) -> list[str]:
    """n drafted cards, each to its own address in its own department."""
    ids = []
    for i in range(n):
        row = {"user_id": uid, "name": f"Dr. Card {i}", "stage": "drafted", "created_by": "agent",
               "email": f"c{i}@usf.edu", "subject": base.SUBJECT, "body": base.BODY.replace("Dr. Lee", f"Dr. Card {i}"),
               "research": {**copy.deepcopy(base.FOUND), "unit_key": f"usf.edu|unit {i}"}, **over}
        ids.append(w.db.from_("outreach_contacts").insert(row).execute().data[0]["id"])
    return ids


def everything(ids, kind="first", from_email=ADA) -> dict:
    return {"kind": kind, "contact_ids": ids, "from_email": from_email}


def send_all(ids, uid=U, **over) -> dict:
    return run(q.send_all(uid, everything(ids, **over), NY))


def rows(w, uid=U) -> list[dict]:
    return sorted((r for r in w.db.t["outreach_queue"] if r["user_id"] == uid), key=lambda r: r["send_after"])


def row_of(w, contact_id) -> dict:
    return next(r for r in reversed(w.db.t["outreach_queue"]) if r["contact_id"] == contact_id)


async def turn() -> bool:
    """One turn of the sender, and every send it started."""
    busy = await q._turn()
    while q._INFLIGHT:
        await asyncio.wait(list(q._INFLIGHT.values()))
    return busy


def drain(b, w, turns=200) -> None:
    """Run the sender, ten seconds a turn, until nothing is waiting."""
    async def go():
        for _ in range(turns):
            if not await turn():
                return
            b.now += timedelta(seconds=q.POLL_BUSY)
        raise AssertionError("the queue never emptied")
    run(go())


def to(b) -> list[str]:
    return [c["to"] for c in b.calls["send"]]


# ── Send all ──────────────────────────────────────────────────────────────────

def test_send_all_queues_what_was_approved_and_sends_and_spends_nothing_yet(w, b):
    b.connect()
    ids = drafts(w, 3)
    out = send_all(ids)
    assert (out["queued"], out["skipped"]) == (3, [])
    assert not b.calls["send"] and b.used("send") == b.used("send_total") == 0 and w.db.t["outreach_sends"] == []
    for row in rows(w):
        card = b.card(row["contact_id"])
        assert (row["status"], row["kind"], row["from_email"], row["to_email"]) == ("queued", "first", ADA, card["email"])
        assert (row["subject"], row["body"]) == (card["subject"], card["body"])
    assert len({r["batch_id"] for r in rows(w)}) == 1
    queue = out["queue"]
    assert {k: queue[k] for k in ("kind", "total", "sent", "waiting", "failed", "cancelled", "paused", "reason")} == {
        "kind": "first", "total": 3, "sent": 0, "waiting": 3, "failed": 0, "cancelled": 0, "paused": False,
        "reason": None}
    assert {r["name"] for r in queue["rows"]} == {"Dr. Card 0", "Dr. Card 1", "Dr. Card 2"}
    said = json.dumps(out)
    assert "usf.edu" not in said and "coral" not in said        # never the address or the words


def test_the_queue_counts_what_waits_from_every_send_all(w, b):
    b.connect()
    first = drafts(w, 3)
    second = drafts(w, 1, email="d1@ut.edu") + drafts(w, 1, email="d2@ut.edu")
    assert send_all(first)["queue"]["waiting_all"] == 3
    for r in rows(w):
        r["created_at"] = (NOW - timedelta(minutes=1)).isoformat()
    queue = send_all(second)["queue"]
    assert (queue["total"], queue["waiting"], queue["waiting_all"]) == (2, 2, 5)    # the newest batch, then all of them
    theirs = drafts(w, 1, uid=V, email="v@ut.edu")
    b.db.t["google_connections"].append({**b.db.t["google_connections"][0], "user_id": V})
    run(q.send_all(V, everything(theirs), NY))
    assert run(q.queue_status(U))["queue"]["waiting_all"] == 5                      # never another student's
    run(turn())
    assert run(q.queue_status(U))["queue"]["waiting_all"] == 4
    assert run(q.cancel(U))["queue"]["waiting_all"] == 0


def test_they_go_about_a_minute_apart_and_never_two_to_one_department_in_a_row(w, b):
    b.connect()
    ids = []
    for unit in ("biology", "biology", "chemistry", "chemistry", "physics", "physics"):
        n = len(ids)
        ids += drafts(w, 1, email=f"x{n}@usf.edu", research={**base.FOUND, "unit_key": f"usf.edu|{unit}"})
    out = send_all(ids)
    times = [datetime.fromisoformat(r["send_after"]) for r in rows(w)]
    assert times[0] == NOW                                      # the first one goes now
    gaps = [(y - x).total_seconds() for x, y in zip(times, times[1:])]
    assert all(45 <= g <= 75 for g in gaps) and len(set(gaps)) > 1
    units = [b.card(r["contact_id"])["research"]["unit_key"] for r in rows(w)]
    assert all(x != y for x, y in zip(units, units[1:]))
    assert out["queue"]["finishes_at"] == rows(w)[-1]["send_after"]
    # A second list starts a gap after the first one ends.
    more = drafts(w, 1, email="late@usf.edu")
    send_all(more)
    assert 45 <= (datetime.fromisoformat(row_of(w, more[0])["send_after"]) - times[-1]).total_seconds() <= 75


@pytest.mark.parametrize("body", [
    {}, {"kind": "first"}, {"kind": "first", "contact_ids": []}, {"kind": "first", "contact_ids": "x"},
    {"kind": "first", "contact_ids": ["not-a-uuid"]}, {"kind": "first", "contact_ids": [None]},
    {"kind": "first", "contact_ids": [U, U]}, {"kind": "third", "contact_ids": [U]},
    {"kind": ["first"], "contact_ids": [U]},
    {"kind": "first", "contact_ids": [f"{i:08d}-0000-4000-8000-000000000000" for i in range(51)]},
])
def test_a_bad_list_is_refused(w, b, body):
    b.connect()
    err = refused(q.send_all(U, {**body, "from_email": ADA}, NY))
    assert (err.status, err.code) == (400, "bad_list") and w.db.t["outreach_queue"] == []


def test_gmail_is_checked_first_and_must_be_the_address_the_confirm_named(w, b):
    ids = drafts(w, 1)
    assert refused(q.send_all(U, everything(ids), NY)).code == "gmail_not_connected"
    b.connect()
    for named in ("someone@gmail.com", "", None, 7):
        err = refused(q.send_all(U, everything(ids, from_email=named), NY))
        assert (err.status, err.code, err.message) == (409, "from_changed", svc.FROM_CHANGED)
    assert w.db.t["outreach_queue"] == []
    assert send_all(ids, from_email=" Ada@Gmail.com ")["queued"] == 1


def test_a_card_that_fails_a_check_is_left_out_with_its_reason(w, b):
    b.connect()
    ids = drafts(w, 8)
    b.card(ids[1])["email"] = None
    b.card(ids[2])["body"] += " Call me at (813) 555-0142."
    b.card(ids[3])["email"] = "kim@yahoo.com"
    b.card(ids[4])["manual_sent_at"] = NOW.isoformat()
    w.db.t["outreach_sends"].append({"id": "s", "user_id": U, "contact_id": None, "to_email": "C5@usf.edu",
                                     "to_key": "c5@usf.edu", "from_email": None, "kind": "first", "status": "sent",
                                     "sent_at": NOW.isoformat()})
    # The same Gmail from another account already wrote to card 6's address.
    w.db.t["outreach_sends"].append({"id": "t", "user_id": V, "contact_id": None, "to_email": "c6@usf.edu",
                                     "to_key": "c6@usf.edu", "from_email": ADA, "kind": "first", "status": "sent",
                                     "sent_at": NOW.isoformat()})
    b.card(ids[7])["email"] = "C0+lab@usf.edu"                  # card 0's mailbox, spelled another way
    theirs = drafts(w, 1, uid=V)
    out = send_all(ids + theirs)
    assert out["queued"] == 1 and rows(w)[0]["contact_id"] == ids[0]
    why = {s["contact_id"]: s["message"] for s in out["skipped"]}
    assert set(why) == {*ids[1:], *theirs}
    assert why[ids[1]] == svc.NO_ADDRESS and "phone number" in why[ids[2]] and "personal address" in why[ids[3]]
    assert "marked this email as sent" in why[ids[4]] and "already emailed" in why[ids[5]]
    assert "already emailed" in why[ids[6]] and why[ids[7]] == q.SAME_MAILBOX
    assert why[theirs[0]] == "That contact was not found."
    assert next(s for s in out["skipped"] if s["contact_id"] == theirs[0])["name"] == ""
    assert not [r for r in w.db.t["outreach_queue"] if r["user_id"] == V]


def test_a_single_send_and_send_all_refuse_for_the_same_reasons(w, b):
    b.connect()
    changes = [{"email": "dr..lee@usf.edu"}, {"email": "kim@yahoo.com"}, {"subject": ""}, {"body": " "},
               {"sent_at": NOW.isoformat()}, {"manual_sent_at": NOW.isoformat()}]
    for n, change in enumerate(changes):
        (cid,) = drafts(w, 1, **{"email": f"z{n}@usf.edu", **change})
        card = b.card(cid)
        single = refused(svc.send(U, cid, {"kind": "first", "to": card["email"], "subject": card["subject"],
                                           "body": card["body"]}, NY))
        err = refused(q.send_all(U, everything([cid]), NY))
        assert (err.status, err.code, err.message) == (422, "nothing_to_send", single.message), change


def test_nobody_left_to_send_to_says_why(w, b):
    b.connect()
    ids = drafts(w, 2, email=None)
    err = refused(q.send_all(U, everything(ids), NY))
    assert (err.status, err.code) == (422, "nothing_to_send")
    assert err.message == f"{q.NOTHING_TO_SEND} {svc.NO_ADDRESS}" and w.db.t["outreach_queue"] == []


def test_the_caps_count_what_is_already_waiting(w, b):
    b.connect()
    send_all(drafts(w, 2))
    more = drafts(w, 4, name="Dr. More")
    for n, cid in enumerate(more):
        b.card(cid)["email"] = f"more{n}@usf.edu"
    b.spend_all(kind="send", bucket="2026-10-01", n=BUDGETS["send"][1] - 5)       # five left, two waiting
    err = refused(q.send_all(U, everything(more), NY))
    assert (err.status, err.code) == (429, "SEND_LIMIT") and "3 more" in err.message
    assert len(rows(w)) == 2                                    # all or nothing
    b.spend_all(kind="send", bucket="2026-10-01", n=0)
    b.spend_all(kind="send_total", n=BUDGETS["send_total"][1] - 3)                # three left in all, two waiting
    err = refused(q.send_all(U, everything(more), NY))
    assert (err.status, err.code) == (429, "SEND_LIMIT") and "1 more" in err.message
    assert send_all(more[:1])["queued"] == 1
    err = refused(q.send_all(U, everything(more[1:]), NY))
    assert err.message == "That's the 100 emails this demo allows."


def test_caps_that_cannot_be_read_are_not_a_limit_reached(w, b, monkeypatch):
    b.connect()
    ids = drafts(w, 1)

    def broken(*_a):
        raise RuntimeError("down")
    monkeypatch.setattr(q.usage, "left", broken)
    err = refused(q.send_all(U, everything(ids), NY))
    assert (err.status, err.code) == (503, "budget_unavailable") and w.db.t["outreach_queue"] == []


# ── Never twice ───────────────────────────────────────────────────────────────

def test_pressing_send_all_twice_queues_once(w, b):
    b.connect()
    ids = drafts(w, 2)
    send_all(ids)
    err = refused(q.send_all(U, everything(ids), NY))
    assert err.code == "nothing_to_send" and q.ALREADY_WAITING in err.message
    new = drafts(w, 1, email="new@usf.edu")
    out = send_all(ids + new)                                   # only the one that was not waiting
    assert out["queued"] == 1 and [s["message"] for s in out["skipped"]] == [q.ALREADY_WAITING] * 2
    drain(b, w)
    assert sorted(to(b)) == ["c0@usf.edu", "c1@usf.edu", "new@usf.edu"]


def test_two_send_alls_racing_past_the_checks_are_stopped_by_the_database(w, b, monkeypatch):
    b.connect()
    ids = drafts(w, 3)
    real = q._checked

    async def slow(*a):
        out = await real(*a)
        await REAL_SLEEP(0.02)                                  # both have read "nothing waiting"
        return out
    monkeypatch.setattr(q, "_checked", slow)

    async def scenario():
        async def press(which):
            svc._WORKING.discard(f"queue:{U}")                  # as from two backends: no shared lock
            return await q.send_all(U, everything(which), NY)
        return await asyncio.gather(press(ids[:2]), press(ids[1:]), return_exceptions=True)
    out = run(scenario())
    (won,), (lost,) = [o for o in out if isinstance(o, dict)], [o for o in out if not isinstance(o, dict)]
    assert won["queued"] == 2
    assert (lost.status, lost.code) == (409, "busy") and len(rows(w)) == 2    # none of the other list


def test_one_list_at_a_time_in_one_process(w, b):
    b.connect()
    ids = drafts(w, 1)

    async def scenario():
        return await asyncio.gather(*(q.send_all(U, everything(ids), NY) for _ in range(2)), return_exceptions=True)
    out = run(scenario())
    assert sorted(type(o).__name__ for o in out) == ["AgentError", "dict"] and len(rows(w)) == 1


def test_a_waiting_card_cannot_be_sent_rewritten_or_followed_up_by_hand(w, b):
    b.connect()
    (cid,) = drafts(w, 1)
    send_all([cid])
    card = b.card(cid)
    for status in ("queued", "sending", "paused"):
        rows(w)[0]["status"] = status
        for call in (svc.send(U, cid, {"kind": "first", "to": card["email"], "subject": card["subject"],
                                       "body": card["body"]}, NY),
                     svc.rewrite(U, cid, {"style": "warmer", "subject": card["subject"], "body": card["body"]})):
            err = refused(call)
            assert (err.status, err.code, err.message) == (409, "queued", svc.QUEUED)
    (sent,) = base.sent_cards(w, 1)
    b.card(sent)["followup_body"] = base.FOLLOWUP
    send_all([sent], kind="followup")
    assert refused(svc.followup(U, sent)).code == "queued"
    assert not b.calls["send"] and b.used("write") == b.used("nudge") == b.used("send") == 0


def test_a_single_send_is_refused_when_the_queue_cannot_be_read(w, b, monkeypatch):
    b.connect()
    (cid,) = drafts(w, 1)

    def broken(*_a):
        raise RuntimeError("down")
    monkeypatch.setattr(q, "waiting_row", broken)
    with pytest.raises(RuntimeError):
        run(svc.send(U, cid, base.send_body(), NY))
    assert not b.calls["send"]


def test_two_backends_never_send_one_row_twice_or_two_of_one_student_at_once(w, b):
    b.connect(U)
    b.db.t["google_connections"].append({**b.db.t["google_connections"][0], "user_id": V})
    send_all(drafts(w, 2))
    theirs = drafts(w, 1, uid=V, email="v@ut.edu")
    run(q.send_all(V, everything(theirs), NY))
    b.now += timedelta(minutes=5)                               # everything is due

    async def slow_send(user_id, **kw):
        at_once.append(user_id)
        assert at_once.count(user_id) == 1
        await REAL_SLEEP(0.01)
        at_once.remove(user_id)
        return await b.send(user_id, **kw)
    at_once = []

    async def scenario(monkey):
        monkey.setattr(google, "send", slow_send)
        await asyncio.gather(turn(), turn(), turn())
    with pytest.MonkeyPatch.context() as monkey:
        run(scenario(monkey))
    assert len(to(b)) == 2 and "v@ut.edu" in to(b)              # one each, however many asked
    assert sorted(r["status"] for r in rows(w)) == ["queued", "sent"]


def test_the_same_row_handed_to_two_senders_goes_out_once(w, b):
    b.connect()
    (cid,) = drafts(w, 1)
    send_all([cid])
    row = q._claim()[0]

    async def both():
        # The second as another process would run it: without this one's in-process guard.
        first = asyncio.create_task(q._send_one(row))
        await REAL_SLEEP(0)
        svc._SENDING.clear()
        await asyncio.gather(first, q._send_one(copy.deepcopy(row)))
    run(both())
    assert to(b) == ["c0@usf.edu"] and len(w.db.t["outreach_sends"]) == 1
    assert b.used("send") == b.used("send_total") == 1


def test_a_process_that_wakes_up_late_cannot_touch_a_row_claimed_since(w, b):
    b.connect()
    (cid,) = drafts(w, 1)
    send_all([cid])
    old = q._claim()[0]
    b.now += timedelta(minutes=11)
    q._settle_stuck()                                           # nothing in the ledger: back in line
    assert rows(w)[0]["status"] == "queued"
    b.now += timedelta(seconds=q.RETRY_AFTER)
    new = q._claim()[0]
    for late in (lambda: q._settle(old, "failed", "x", "x"), lambda: q._try_again(old, "x", "x")):
        late()
        assert (rows(w)[0]["status"], rows(w)[0]["claimed_at"]) == ("sending", new["claimed_at"])


def test_one_mailbox_on_two_cards_gets_one_email(w, b):
    b.connect()
    ids = drafts(w, 2, email="lab@usf.edu")
    out = send_all(ids)
    assert out["queued"] == 1 and out["skipped"][0]["message"] == q.SAME_MAILBOX
    # A second list, while the first still waits, to the same mailbox.
    err = refused(q.send_all(U, everything([ids[1]]), NY))
    assert err.message == q.SAME_MAILBOX
    # And one sent by hand from the other card meanwhile: the queued one is refused at the door.
    card = b.card(ids[1])
    run(svc.send(U, ids[1], {"kind": "first", "to": "Lab+x@usf.edu", "subject": card["subject"],
                             "body": card["body"]}, NY))
    drain(b, w)
    assert to(b) == ["Lab+x@usf.edu"]
    row = row_of(w, ids[0])
    assert (row["status"], row["code"], row["message"]) == ("failed", "already_emailed", svc.ALREADY_EMAILED_PICK)
    assert "@" not in json.dumps(run(q.queue_status(U)))
    assert b.used("send") == b.used("send_total") == 1


def test_a_lost_answer_is_never_tried_again(w, b):
    b.connect()
    (cid,) = drafts(w, 1)
    send_all([cid])
    b.send_errors = [GoogleError("send_failed", LOST, maybe_sent=True)]
    drain(b, w)
    assert len(to(b)) == 1
    row = rows(w)[0]
    assert (row["status"], row["code"], row["message"]) == ("failed", "send_unconfirmed", q.UNCONFIRMED)
    assert b.used("send") == b.used("send_total") == 1          # it may have gone: the units stay spent
    # Putting the card in a new list does not send it again either.
    assert "already emailed" in refused(q.send_all(U, everything([cid]), NY)).message


def test_an_unexpected_error_once_gmail_was_called_counts_as_a_lost_answer(w, b):
    b.connect()
    (cid,) = drafts(w, 1)
    send_all([cid])
    b.send_errors = [RuntimeError("the connection broke in a new way")]
    drain(b, w)
    assert len(to(b)) == 1 and rows(w)[0]["code"] == "send_unconfirmed"
    assert [s["status"] for s in w.db.t["outreach_sends"]] == ["sending"]


def test_an_unexpected_error_before_gmail_is_tried_again(w, b, monkeypatch):
    b.connect()
    (cid,) = drafts(w, 1)
    send_all([cid])
    real, broken = svc._full_name, [1]

    def flaky(user_id):
        if broken:
            broken.pop()
            raise RuntimeError("blip")
        return real(user_id)
    monkeypatch.setattr(svc, "_full_name", flaky)
    run(turn())
    assert (rows(w)[0]["status"], rows(w)[0]["code"]) == ("queued", "interrupted")
    assert b.used("send") == b.used("send_total") == 0 and w.db.t["outreach_sends"] == []
    drain(b, w)
    assert len(to(b)) == 1 and rows(w)[0]["status"] == "sent" and b.used("send") == 1


@pytest.mark.parametrize("marked, status, code", [(True, "sent", None), (False, "failed", "send_unconfirmed")])
def test_an_email_that_went_out_but_could_not_be_recorded_is_not_sent_again(w, b, monkeypatch, marked, status, code):
    b.connect()
    (cid,) = drafts(w, 1)
    send_all([cid])

    def down(*_a, **_k):
        raise RuntimeError("database down")
    if not marked:
        real_from = w.db.from_
        gone = []

        def from_(table):
            if table == "outreach_sends" and b.calls["send"] and not gone:
                gone.append(1)
                raise RuntimeError("database down")
            return real_from(table)
        monkeypatch.setattr(w.db, "from_", from_)
    monkeypatch.setattr(svc, "_update_card", down)
    real_card, reads = svc._card_row, []

    def card_row(user_id, contact_id):
        reads.append(1)
        return down() if b.calls["send"] else real_card(user_id, contact_id)
    monkeypatch.setattr(svc, "_card_row", card_row)
    drain(b, w)
    assert len(to(b)) == 1 and (rows(w)[0]["status"], rows(w)[0]["code"]) == (status, code)


# ── A process that stops mid-send ─────────────────────────────────────────────

def kill_at(monkeypatch, module, name, after=False):
    """Stop the send dead at module.name, as a killed process would: no undo,
    no settling."""
    real = getattr(module, name)

    def dead(*a, **k):
        if after:
            real(*a, **k)
        raise asyncio.CancelledError
    monkeypatch.setattr(module, name, dead)
    return real


def stop_mid_send(w, b, monkeypatch, module, name, *, kind="first", after=False) -> str:
    b.connect()
    if kind == "first":
        (cid,) = drafts(w, 1)
    else:
        (cid,) = base.sent_cards(w, 1)
        b.card(cid)["followup_body"] = base.FOLLOWUP
    send_all([cid], kind=kind)
    with pytest.MonkeyPatch.context() as monkey:
        kill_at(monkey, module, name, after)

        async def go():
            await q._turn()
            await asyncio.wait(list(q._INFLIGHT.values()))
        run(go())
    assert rows(w)[0]["status"] == "sending"
    svc._SENDING.clear()
    q._INFLIGHT.clear()
    return cid


@pytest.mark.parametrize("kind", ["first", "followup"])
def test_killed_before_the_reservation_it_is_tried_again_after_ten_minutes(w, b, monkeypatch, kind):
    cid = stop_mid_send(w, b, monkeypatch, svc, "_gmail_ready", kind=kind)
    b.now += timedelta(minutes=9)
    run(turn())
    assert rows(w)[0]["status"] == "sending" and not b.calls["send"]      # it may still be running somewhere
    b.now += timedelta(minutes=2)
    drain(b, w)
    assert len(to(b)) == 1 and row_of(w, cid)["status"] == "sent" and row_of(w, cid)["attempts"] == 2


@pytest.mark.parametrize("kind", ["first", "followup"])
def test_killed_after_the_reservation_it_is_never_sent_again(w, b, monkeypatch, kind):
    cid = stop_mid_send(w, b, monkeypatch, svc, "_reserve", kind=kind, after=True)
    assert w.db.t["outreach_sends"][-1]["status"] == "sending"
    b.now += timedelta(minutes=11)
    drain(b, w)
    assert not b.calls["send"]
    assert (row_of(w, cid)["status"], row_of(w, cid)["code"]) == ("failed", "send_unconfirmed")


def test_killed_after_it_was_recorded_it_counts_as_sent(w, b, monkeypatch):
    cid = stop_mid_send(w, b, monkeypatch, svc, "_update_card")
    assert len(to(b)) == 1 and w.db.t["outreach_sends"][0]["status"] == "sent"
    b.now += timedelta(minutes=11)
    drain(b, w)
    assert len(to(b)) == 1 and row_of(w, cid)["status"] == "sent"


def test_the_last_follow_up_is_not_mistaken_for_this_one(w, b, monkeypatch):
    cid = base.sent_cards(w, 1)[0]
    week_ago = (NOW - timedelta(days=7)).isoformat()
    b.card(cid).update(follow_ups_sent=1, last_sent_at=week_ago, followup_body=base.FOLLOWUP)
    w.db.from_("outreach_sends").insert({"user_id": U, "contact_id": cid, "to_email": "s0@usf.edu", "kind": "followup",
                                         "status": "sent", "sent_at": week_ago}).execute()
    b.connect()
    send_all([cid], kind="followup")
    q._claim()                                                  # claimed, then the process stopped
    b.now += timedelta(minutes=11)
    drain(b, w)
    assert len(to(b)) == 1 and b.card(cid)["follow_ups_sent"] == 2


def test_rows_this_process_is_still_sending_are_not_stuck(w, b):
    b.connect()
    send_all(drafts(w, 1))
    row = q._claim()[0]
    b.now += timedelta(minutes=30)

    async def go():
        q._INFLIGHT[row["id"]] = asyncio.current_task()
        q._settle_stuck()
        q._INFLIGHT.clear()
    run(go())
    assert rows(w)[0]["status"] == "sending"


# ── The sender ────────────────────────────────────────────────────────────────

def test_a_list_goes_out_one_at_a_time_and_spends_as_it_leaves(w, b):
    b.connect()
    ids = drafts(w, 4)
    send_all(ids)
    order = [b.card(r["contact_id"])["email"] for r in rows(w)]
    run(turn())
    assert to(b) == order[:1] and b.used("send") == b.used("send_total") == 1
    b.now += timedelta(seconds=10)
    run(turn())
    assert len(to(b)) == 1
    b.now += timedelta(minutes=30)                              # the queue fell behind: still one at a time
    run(turn())
    run(turn())
    assert len(to(b)) == 2
    drain(b, w)
    assert to(b) == order and b.used("send") == b.used("send_total") == 4
    assert {b.card(i)["stage"] for i in ids} == {"sent"}
    done = run(q.queue_status(U))["queue"]
    assert (done["sent"], done["waiting"], done["finishes_at"]) == (4, 0, None)
    b.now += timedelta(hours=25)
    assert run(q.queue_status(U)) == {"queue": None}            # over, and no longer news


def test_what_was_approved_goes_whatever_the_card_says_by_then(w, b):
    b.connect()
    (cid,) = drafts(w, 1)
    (nudge,) = base.sent_cards(w, 1)
    b.card(nudge)["followup_body"] = base.FOLLOWUP
    send_all([cid])
    send_all([nudge], kind="followup")
    b.card(cid).update(subject="Something else", body="Something else entirely.", email="other@usf.edu")
    b.card(nudge).update(subject="Another subject", followup_body="Other words.", email="other@usf.edu")
    drain(b, w)
    first, second = b.calls["send"]
    assert (first["to"], first["subject"]) == ("c0@usf.edu", base.SUBJECT) and "Dr. Card 0" in first["body"]
    assert (second["to"], second["subject"], second["body"]) == ("s0@usf.edu", "Re: " + base.SUBJECT, base.FOLLOWUP)
    assert second["thread_id"] == "t0" and second["in_reply_to"] == "<s0@mail.gmail.com>"
    assert b.card(cid)["body"] == first["body"] and b.card(cid)["email"] == "c0@usf.edu"     # the board shows what went


def test_a_refusal_is_tried_three_times_then_fails_with_everything_given_back(w, b):
    b.connect()
    (cid,) = drafts(w, 1)
    send_all([cid])
    b.send_errors = [GoogleError("send_failed")] * 5
    run(turn())
    row = rows(w)[0]
    assert (row["status"], row["attempts"]) == ("queued", 1)
    assert datetime.fromisoformat(row["send_after"]) == b.now + timedelta(seconds=q.RETRY_AFTER)
    drain(b, w)
    row = rows(w)[0]
    assert len(to(b)) == q.ATTEMPTS_MAX == 3 and (row["status"], row["code"]) == ("failed", "send_failed")
    assert row["message"] == google.MESSAGES["send_failed"] and row["settled_at"]
    assert b.used("send") == b.used("send_total") == 0 and w.db.t["outreach_sends"] == []
    note = next(c for c in run(svc.status(U, NY))["contacts"] if c["id"] == cid)["queue"]
    assert note["status"] == "failed" and note["message"] == row["message"]
    b.send_errors = []
    assert send_all([cid])["queued"] == 1                       # and may be put in a new list
    drain(b, w)
    assert next(c for c in run(svc.status(U, NY))["contacts"] if c["id"] == cid)["queue"] is None


def test_a_refusal_then_a_success_is_one_email_and_one_unit(w, b):
    b.connect()
    send_all(drafts(w, 1))
    b.send_errors = [GoogleError("send_failed")]
    drain(b, w)
    assert rows(w)[0]["status"] == "sent" and rows(w)[0]["code"] is None
    assert b.used("send") == b.used("send_total") == 1 and len(w.db.t["outreach_sends"]) == 1


def test_a_budget_that_cannot_be_read_waits_and_tries_again(w, b, monkeypatch):
    b.connect()
    send_all(drafts(w, 1))
    with pytest.MonkeyPatch.context() as monkey:
        base.break_rpc(w, monkey, lambda fn, p: fn == "agent_bump_usage")
        run(turn())
    assert (rows(w)[0]["status"], rows(w)[0]["code"]) == ("queued", "budget_unavailable") and not b.calls["send"]
    drain(b, w)
    assert rows(w)[0]["status"] == "sent"


def test_a_limit_reached_by_then_fails_in_its_own_words(w, b):
    b.connect()
    send_all(drafts(w, 1))
    b.spend_all(kind="send", bucket="2026-10-01", n=BUDGETS["send"][1])
    run(turn())
    assert (rows(w)[0]["status"], rows(w)[0]["code"]) == ("failed", "SEND_LIMIT")
    assert rows(w)[0]["message"] == "That's 50 today. Send the rest tomorrow." and not b.calls["send"]
    assert b.used("send_total") == 0


def test_a_send_the_student_is_making_by_hand_is_waited_out(w, b):
    b.connect()
    (cid,) = drafts(w, 1)
    send_all([cid])
    svc._SENDING.add((U, cid))
    try:
        run(turn())
    finally:
        svc._SENDING.discard((U, cid))
    assert (rows(w)[0]["status"], rows(w)[0]["code"]) == ("queued", "busy")


def test_a_follow_up_is_not_sent_once_they_replied(w, b):
    b.connect()
    ids = base.sent_cards(w, 3)
    for cid in ids:
        b.card(cid)["followup_body"] = base.FOLLOWUP
    b.card(ids[2])["stage"] = "heard_back"
    out = send_all(ids, kind="followup")
    assert out["queued"] == 2 and out["skipped"][0]["message"] == q.REPLIED
    b.card(ids[0])["stage"] = "heard_back"                      # marked while it waited
    b.card(ids[1])["stage"] = "closed"
    drain(b, w)
    assert not b.calls["send"] and b.used("send") == 0
    assert [(row_of(w, c)["status"], row_of(w, c)["message"]) for c in ids[:2]] == [
        ("cancelled", q.REPLIED), ("cancelled", q.MOVED)]


def test_a_reply_marked_while_the_follow_up_is_on_its_way_stands(w, b, monkeypatch):
    b.connect()
    (cid,) = base.sent_cards(w, 1)
    b.card(cid)["followup_body"] = base.FOLLOWUP
    send_all([cid], kind="followup")

    async def send(user_id, **kw):
        b.card(cid)["stage"] = "heard_back"
        return await b.send(user_id, **kw)
    monkeypatch.setattr(google, "send", send)
    run(turn())
    assert b.card(cid)["stage"] == "heard_back" and b.card(cid)["follow_ups_sent"] == 1
    assert rows(w)[0]["status"] == "sent"


def test_a_row_that_waited_two_days_is_not_sent(w, b):
    b.connect()
    send_all(drafts(w, 1))
    rows(w)[0]["created_at"] = (NOW - timedelta(hours=49)).isoformat()
    run(turn())
    assert (rows(w)[0]["status"], rows(w)[0]["message"]) == ("cancelled", q.TOO_OLD) and not b.calls["send"]


def test_a_deleted_card_takes_its_waiting_email_with_it(w, b):
    b.connect()
    (cid,) = drafts(w, 1)
    send_all([cid])
    w.db.from_("outreach_contacts").delete().eq("id", cid).execute()
    drain(b, w)
    assert w.db.t["outreach_queue"] == [] and not b.calls["send"]


# ── Cancel ────────────────────────────────────────────────────────────────────

def test_cancel_stops_everything_that_has_not_left(w, b):
    b.connect()
    send_all(drafts(w, 3))
    theirs = drafts(w, 1, uid=V, email="v@ut.edu")
    b.db.t["google_connections"].append({**b.db.t["google_connections"][0], "user_id": V})
    run(q.send_all(V, everything(theirs), NY))
    run(turn())
    out = run(q.cancel(U))
    assert out["cancelled"] == 2
    assert (out["queue"]["sent"], out["queue"]["cancelled"], out["queue"]["waiting"]) == (1, 2, 0)
    drain(b, w)
    assert len([c for c in b.calls["send"] if c["user_id"] == U]) == 1
    assert b.used("send") == b.used("send_total") == 1          # nothing spent, nothing to give back
    assert rows(w, V)[0]["status"] == "sent"                    # another student's goes on
    assert run(q.cancel(U))["cancelled"] == 0


@pytest.mark.parametrize("error, status, code", [
    (None, "sent", None),                                        # it went: the truth stands
    (GoogleError("send_failed"), "cancelled", "cancelled"),      # it did not: never tried again
    (GoogleError("reconnect"), "cancelled", "cancelled"),
    (GoogleError("send_failed", LOST, maybe_sent=True), "failed", "send_unconfirmed"),
])
def test_cancelling_while_one_is_on_its_way(w, b, monkeypatch, error, status, code):
    b.connect()
    send_all(drafts(w, 2))

    async def send(user_id, **kw):
        assert (await q.cancel(U))["cancelled"] == 1            # the other one; this one cannot be called back
        if error:
            b.send_errors = [error]
        return await b.send(user_id, **kw)
    monkeypatch.setattr(google, "send", send)
    run(turn())
    first, second = rows(w)
    assert (first["status"], first["code"]) == (status, code) and second["status"] == "cancelled"
    monkeypatch.setattr(google, "send", b.send)
    drain(b, w)
    assert len(to(b)) == 1


# ── Pause and resume ──────────────────────────────────────────────────────────

@pytest.mark.parametrize("lose", ["disconnect", "revoked", "mid-send"])
def test_gmail_lost_halfway_pauses_the_rest_until_it_is_back(w, b, lose):
    b.connect()
    send_all(drafts(w, 3))
    run(turn())
    b.now += timedelta(minutes=2)
    if lose == "disconnect":
        b.db.t["google_connections"].clear()
    elif lose == "revoked":
        b.token_error = GoogleError("reconnect")
    else:
        b.send_errors = [GoogleError("reconnect")]
    run(turn())
    assert [r["status"] for r in rows(w)] == ["sent", "paused", "paused"]
    queue = run(q.queue_status(U))["queue"]
    assert (queue["paused"], queue["reason"], queue["waiting"], queue["finishes_at"]) == (True, q.RECONNECT, 2, None)
    assert b.used("send") == b.used("send_total") == 1
    assert run(turn()) is False                                 # nothing to do, and nothing is claimed
    if lose != "mid-send":
        assert refused(q.resume(U)).code in ("gmail_not_connected", "gmail_reconnect")
        assert [r["status"] for r in rows(w)] == ["sent", "paused", "paused"]

    b.token_error = None
    if lose == "disconnect":
        b.connect()
    b.now += timedelta(hours=3)
    out = run(q.resume(U))
    assert out["resumed"] == 2 and out["queue"]["paused"] is False
    times = [datetime.fromisoformat(r["send_after"]) for r in rows(w) if r["status"] == "queued"]
    assert times[0] == b.now and 45 <= (times[1] - times[0]).total_seconds() <= 75      # fresh times
    drain(b, w)
    assert {r["status"] for r in rows(w)} == {"sent"} and b.used("send") == 3


def test_another_gmail_address_never_sends_what_was_approved_from_this_one(w, b, monkeypatch):
    b.connect()
    send_all(drafts(w, 2))
    real = b.access_token

    async def other(user_id):
        return "ya29.token", "Ada.Other@gmail.com"
    monkeypatch.setattr(google, "access_token", other)
    run(turn())
    assert not b.calls["send"] and [r["status"] for r in rows(w)] == ["paused"] * 2
    assert run(q.queue_status(U))["queue"]["reason"] == q.OTHER_GMAIL
    err = refused(q.resume(U))
    assert (err.status, err.code, err.message) == (409, "from_changed", q.OTHER_GMAIL)
    # What is approved from the new address goes, and the old list stays put.
    more = drafts(w, 1, email="new@usf.edu")
    send_all(more, from_email="ada.other@gmail.com")
    drain(b, w)
    assert to(b) == ["new@usf.edu"]
    monkeypatch.setattr(google, "access_token", real)
    assert run(q.resume(U))["resumed"] == 2
    drain(b, w)
    assert len(to(b)) == 3


def test_resuming_after_two_days_drops_what_waited_too_long(w, b):
    b.connect()
    send_all(drafts(w, 2))
    b.token_error = GoogleError("reconnect")
    run(turn())
    b.token_error = None
    rows(w)[0]["created_at"] = (NOW - timedelta(hours=60)).isoformat()
    for r in rows(w)[1:]:
        r["created_at"] = NOW.isoformat()
    assert run(q.resume(U))["resumed"] == 1
    assert sorted((r["status"], r["message"]) for r in rows(w)) == [("cancelled", q.TOO_OLD), ("queued", None)]


def test_resume_with_nothing_paused_asks_google_nothing(w, b):
    assert run(q.resume(U)) == {"resumed": 0, "queue": None} and b.calls["access_token"] == 0


def test_connecting_gmail_again_sends_the_rest(w, b, client, monkeypatch):
    b.connect()
    send_all(drafts(w, 1))
    b.token_error = GoogleError("reconnect")
    run(turn())
    b.token_error = None
    monkeypatch.setattr(google, "save_connection", lambda *a: None)
    code = google.hold_pending(U, ADA, google.GMAIL_SEND_SCOPE, "r-ada")
    assert client.post("/agents/google/finish", json={"code": code}).status_code == 200
    for _ in range(100):
        if rows(w)[0]["status"] == "queued":
            break
        client.get("/agents/outreach/queue")                    # lets the background task run
    assert rows(w)[0]["status"] == "queued"
    run(q.resume_after_connect(V))                              # never raises


# ── The loop ──────────────────────────────────────────────────────────────────

def test_the_loop_wakes_survives_a_bad_turn_and_stops(w, b, monkeypatch):
    b.connect()
    monkeypatch.setattr(q, "POLL_IDLE", 30)
    monkeypatch.setattr(q, "POLL_BUSY", 0.01)
    real, turns = q._turn, []

    async def sometimes():
        turns.append(1)
        if len(turns) == 2:
            raise RuntimeError("database down")
        return await real()
    monkeypatch.setattr(q, "_turn", sometimes)

    async def scenario():
        stop = asyncio.Event()
        loop = asyncio.create_task(q.run_sender(stop))
        await REAL_SLEEP(0.02)
        assert len(turns) == 1                                  # idle: it waits for the next poll or a wake
        q.wake()                                                # this turn fails, and the loop goes on
        await REAL_SLEEP(0.02)
        await q.send_all(U, everything(drafts(w, 1)), NY)       # which wakes it by itself
        for _ in range(100):
            if b.calls["send"]:
                break
            await REAL_SLEEP(0.01)
        stop.set()
        await asyncio.wait_for(loop, 2)
    run(scenario())
    assert len(to(b)) == 1 and rows(w)[0]["status"] == "sent" and len(turns) >= 3
    q.wake()                                                    # nothing is running: nothing happens


def test_stopping_waits_for_the_email_on_its_way_and_claims_no_more(w, b, monkeypatch):
    b.connect()
    monkeypatch.setattr(q, "POLL_BUSY", 0.01)
    monkeypatch.setattr(q, "MIN_GAP", 0)
    send_all(drafts(w, 2))
    b.now += timedelta(minutes=5)                               # both due

    async def scenario():
        began = asyncio.Event()

        async def slow(user_id, **kw):
            began.set()
            await REAL_SLEEP(0.1)
            return await b.send(user_id, **kw)
        monkeypatch.setattr(google, "send", slow)
        stop = asyncio.Event()
        loop = asyncio.create_task(q.run_sender(stop))
        await began.wait()
        stop.set()
        await asyncio.wait_for(loop, 2)
    run(scenario())
    assert len(to(b)) == 1 and sorted(r["status"] for r in rows(w)) == ["queued", "sent"]


def test_an_idle_turn_is_one_small_query(w, b):
    w.db.calls.clear()
    assert run(q._turn()) is False
    assert w.db.calls == [("outreach_queue", "select")]


@pytest.mark.parametrize("switch, render, runs", [
    (None, "true", True), ("", "true", True), (" On ", None, True), ("on", "true", True),
    (None, None, False), (None, "false", False), ("", "", False),          # a laptop: never by default
    (" Off ", "true", False), ("off", None, False), ("yes", None, False), ("maybe", "true", False),
])
def test_the_sender_runs_on_render_or_where_it_is_switched_on(w, b, monkeypatch, switch, render, runs):
    for name, value in (("OUTREACH_SENDER", switch), ("RENDER", render)):
        monkeypatch.delenv(name, raising=False)
        if value is not None:
            monkeypatch.setenv(name, value)
    assert q.enabled() is runs
    b.configured = False
    assert not q.enabled()


def test_the_app_starts_the_sender_with_its_lifespan_and_not_on_import(w, b, monkeypatch, caplog):
    import app.main as main
    from fastapi.testclient import TestClient
    seen = []

    async def fake(stop):
        seen.append("started")
        await stop.wait()
        seen.append("stopped")
    monkeypatch.setattr(q, "run_sender", fake)
    monkeypatch.setattr(main.posthog_client, "flush", lambda: None)
    caplog.set_level("INFO")
    monkeypatch.setenv("RENDER", "true")
    monkeypatch.setenv("OUTREACH_SENDER", "off")
    with TestClient(main.app):
        assert seen == []
    monkeypatch.delenv("OUTREACH_SENDER")
    monkeypatch.delenv("RENDER")
    with TestClient(main.app):                                      # a laptop with Gmail set up
        assert seen == [] and "the sender is off in this process" in caplog.text
    monkeypatch.setenv("RENDER", "true")
    with TestClient(main.app) as c:
        assert c.get("/health").status_code == 200
    assert seen == ["started", "stopped"]


# ── What the student and the logs see ─────────────────────────────────────────

def test_the_routes_and_another_students_queue(w, b, client, monkeypatch):
    tracked = []
    monkeypatch.setattr(base.routes, "_track", lambda uid, event, **props: tracked.append((event, props)))
    b.connect()
    ids = drafts(w, 2) + drafts(w, 1, email=None)
    res = client.post("/agents/outreach/send-all", json=everything(ids), headers={"X-Timezone": NY})
    assert res.status_code == 200 and res.json()["queued"] == 2
    assert tracked == [("outreach_send_all", {"kind": "first", "queued": 2, "skipped": 1})]
    assert client.get("/agents/outreach/queue").json()["queue"]["waiting"] == 2
    assert run(q.queue_status(V)) == {"queue": None}
    assert run(q.cancel(V))["cancelled"] == 0
    assert client.get("/agents/outreach/status").json()["queue"]["total"] == 2
    res = client.post("/agents/outreach/queue/cancel")
    assert res.status_code == 200 and res.json()["cancelled"] == 2
    assert client.post("/agents/outreach/queue/resume").json()["resumed"] == 0
    res = client.post("/agents/outreach/send-all", json={"kind": "first"})
    assert res.status_code == 400 and res.json()["detail"]["error"] == "bad_list"


def test_the_board_opens_when_the_queue_cannot_be_read(w, b, monkeypatch):
    drafts(w, 1)

    def broken(_user_id):
        raise RuntimeError("down")
    monkeypatch.setattr(q, "_rows", broken)
    out = run(svc.status(U, NY))
    assert out["queue"] is None and len(out["contacts"]) == 1


def test_the_logs_hold_no_address_name_subject_or_words(w, b, caplog):
    caplog.set_level("DEBUG")
    b.connect()
    ids = drafts(w, 4)
    send_all(ids)
    b.send_errors = [GoogleError("send_failed"), RuntimeError("c0@usf.edu broke"),
                     GoogleError("send_failed", LOST, maybe_sent=True)]
    drain(b, w)
    run(q.cancel(U))
    said = "\n".join(r.getMessage() for r in caplog.records if r.name.startswith("app."))
    assert said
    for secret in ("usf.edu", "gmail.com", "Dr. Card", "coral", base.SUBJECT):
        assert secret not in said, secret


def test_nothing_a_student_reads_here_has_an_em_dash():
    words = [v for k, v in vars(q).items() if k.isupper() and isinstance(v, str)]
    words += [svc.QUEUED, svc.FROM_CHANGED, svc.VERY_WELL_KNOWN, svc.TOO_MANY_IN_DEPARTMENT, *svc.FLAG_REASONS.values()]
    assert len(words) > 10 and not [t for t in words if "\u2014" in t or "\u00b7" in t]
