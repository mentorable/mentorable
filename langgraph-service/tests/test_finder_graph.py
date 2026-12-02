"""
Talon's find as a LangGraph (app/nodes/agents/finder/graph.py): queries ->
search -> read -> check -> fit, with one more look when the first leaves
nothing usable.

The model calls are scripted per job, the search API and the pages are fakes,
and the judge (rules.check_listing, rules.rank) is the real one. Nothing here
touches the network. Run from langgraph-service/:

    python3 -m pytest tests/test_finder_graph.py
"""
import asyncio
import os
import sys
import types
from datetime import date

for _k in ("SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "ANTHROPIC_API_KEY",
           "DATABASE_URL", "CORS_ORIGIN"):
    os.environ.setdefault(_k, "stub")
_stub = types.ModuleType("app.db.supabase")
_stub.get_supabase = lambda: None
sys.modules.setdefault("app.db.supabase", _stub)

import pytest  # noqa: E402

from app import config, search_pool  # noqa: E402
from app.llm import ModelUnavailable  # noqa: E402
from app.nodes.agents.finder import graph, research  # noqa: E402
from app.nodes.agents.outreach import pages  # noqa: E402

TODAY = date(2026, 12, 1)
BRIEF = {"lane": "scholarship", "want": "marine biology scholarship", "state": "FL", "grade": 11,
         "interests": ["marine biology"], "chips": [], "citizenship": "us_citizen"}
RECORD = "Name: Ana Ruiz\nActivities: Marine Biology Club (president)"
ITEMS = ["Marine Biology Club"]

Q1 = ["marine biology scholarship high school 2027", "ocean science foundation scholarship students",
      "Florida marine science scholarship for juniors"]
Q2 = ["coral reef research scholarship teens 2027", "university marine program scholarship high school",
      "aquarium foundation award for high school students"]

CORAL = "https://www.coralfutures.org/scholarship"
CORAL_FAQ = "https://www.coralfutures.org/faq"
OLD = "https://www.seagrant-awards.org/award"
REEF = "https://www.reefkeepers.org/award"

CORAL_TEXT = ("The Coral Futures Scholarship awards $2,000 to high school students in Florida who study the ocean. "
              "Applications close March 15, 2027. Applicants must submit a short essay and a transcript. ") * 3
FAQ_TEXT = "Questions about the Coral Futures program and how the foundation reviews essays from students. " * 4
OLD_TEXT = ("The Sea Grant Student Award gives $1,000 to a high school student who studies coastal science. "
            "Applications closed October 1, 2026. Applicants must submit a short essay. ") * 3
REEF_TEXT = ("The Reef Keepers Award gives $1,500 to high school students who volunteer on reef cleanups. "
             "Applications close April 30, 2027. Applicants must submit a letter of recommendation. ") * 3


def run(coro):
    return asyncio.run(coro)


class Events(list):
    async def __call__(self, event):
        self.append(event)

    def lines(self):
        return [(e["id"], e["status"], e["label"]) for e in self if e.get("type") == "progress"]

    def shots(self):
        return [(e["id"], e["kind"], e["status"]) for e in self if e.get("type") == "screen"]

    def sequence(self):
        return [(e["type"], e["id"], e["status"]) for e in self]


def entry(title, deadline, *, page=1, amount="", requirements=()):
    return {"page": page, "own_page": True, "title": title, "provider": "", "kind": "scholarship",
            "summary": "", "deadline_text": deadline, "amount_text": amount, "amount_usd": None,
            "cost_text": "", "cost_usd": None, "aid": None, "dates_text": "", "location_text": "",
            "eligibility": [], "requirements": list(requirements), "grades": [], "states": [],
            "citizenship": "unknown", "restricted_to": []}


class Models:
    """Scripted replies per job (queries, extract, fit); records each prompt."""

    def __init__(self, monkeypatch, *, queries=(), extract=(), fit=None):
        self.queries = list(queries)
        self.extract = list(extract)
        self.fit = fit
        self.calls = []

        async def ask(*, label, prompt, tool, max_tokens, openai_model, expect):
            self.calls.append((label, prompt))
            script = self.queries if label == "finder_queries" else self.extract
            return script.pop(0) if script else None

        async def tool_completion(*, model, prompt, tool, max_tokens, label):
            self.calls.append((label, prompt))
            if self.fit is None:
                raise ModelUnavailable("no fit model")
            return self.fit

        monkeypatch.setattr(research, "_ask", ask)
        monkeypatch.setattr(graph, "tool_completion", tool_completion)

    def labels(self):
        return [label for label, _ in self.calls]

    def prompts(self, label):
        return [prompt for got, prompt in self.calls if got == label]


@pytest.fixture
def web(monkeypatch):
    """Tavily on, with a fake index; pages served from a dict; Anthropic's
    search refuses unless a test scripts it."""
    world = types.SimpleNamespace(index={}, pages={}, queries=[], fetched=[], down=False)
    monkeypatch.setattr(config, "TAVILY_API_KEYS", ["k1"])

    async def web_search(query, *, blocked=None, count=10, client=None):
        world.queries.append(query)
        if world.down:
            raise search_pool.SearchUnavailable("out")
        return world.index.get(query, [])

    async def fetch_page(url):
        world.fetched.append(url)
        text = world.pages.get(url)
        return pages.Page(url=url, final_url=url, title="Page", text=text) if text else None

    async def search_completion(**kw):
        raise ModelUnavailable("no anthropic search here")

    monkeypatch.setattr(search_pool.tavily, "web_search", web_search)
    monkeypatch.setattr(pages, "fetch_page", fetch_page)
    monkeypatch.setattr(graph, "search_completion", search_completion)
    return world


def result(url, title="Result"):
    return {"title": title, "url": url, "snippet": "s"}


def find(events, known=()):
    return run(research.find_listings(BRIEF, record_text=RECORD, record_items=ITEMS, known_urls=set(known),
                                      today=TODAY, emit=events))


FIT = {"fits": [{"index": 1, "record_item": "Marine Biology Club",
                 "reason": "Your Marine Biology Club work fits a scholarship for students who study the ocean."}]}

# The events a plain find sent before it became a graph (captured from the
# old find_listings on main with this same script): the graph must not change
# what the student watches.
NORMAL_SEQUENCE = [
    ("progress", "queries", "active"), ("progress", "queries", "done"),
    ("progress", "search-1", "active"), ("screen", "search-1", "active"),
    ("progress", "search-1", "done"), ("screen", "search-1", "done"),
    ("progress", "search-2", "active"), ("screen", "search-2", "active"),
    ("progress", "search-2", "done"), ("screen", "search-2", "done"),
    ("progress", "search-3", "active"), ("screen", "search-3", "active"),
    ("progress", "search-3", "done"), ("screen", "search-3", "done"),
    ("progress", "read", "active"),
    ("screen", "page-1", "active"), ("screen", "page-1", "done"),
    ("screen", "page-2", "active"), ("screen", "page-2", "done"),
    ("progress", "read", "done"),
    ("progress", "check", "active"), ("progress", "check", "done"),
    ("progress", "fit", "active"), ("progress", "fit", "done"),
]
NORMAL_LABELS = [
    ("queries", "active", "Writing 3 searches"), ("queries", "done", "Wrote 3 searches"),
    ("search-1", "active", f"Searching: {Q1[0]}"), ("search-1", "done", "Found 1 page on coralfutures.org"),
    ("search-2", "active", f"Searching: {Q1[1]}"), ("search-2", "done", "Found 1 page on coralfutures.org"),
    ("search-3", "active", f"Searching: {Q1[2]}"), ("search-3", "done", "That search found nothing"),
    ("read", "active", "Reading 2 pages"), ("read", "done", "Read 2 pages"),
    ("check", "active", "Checking what 2 pages say"), ("check", "done", "Checked 1 listing, kept 1"),
    ("fit", "active", "Explaining why each one fits you"), ("fit", "done", "Explained why each one fits you"),
]


def normal_world(web):
    web.index = {Q1[0]: [result(CORAL)], Q1[1]: [result(CORAL_FAQ)]}
    web.pages = {CORAL: CORAL_TEXT, CORAL_FAQ: FAQ_TEXT}


# ── The normal path ─────────────────────────────────────────────────────────

def test_a_plain_find_runs_each_step_once(monkeypatch, web):
    normal_world(web)
    models = Models(monkeypatch, queries=[{"queries": Q1}],
                    extract=[{"listings": [entry("Coral Futures Scholarship", "March 15, 2027", amount="$2,000",
                                                 requirements=["a short essay"])]}], fit=FIT)
    events = Events()
    out = find(events)

    assert models.labels() == ["finder_queries", "finder_extract", "finder_fit"]
    assert web.queries == Q1
    assert sorted(web.fetched) == sorted([CORAL, CORAL_FAQ])
    assert [x["title"] for x in out["listings"]] == ["Coral Futures Scholarship"]
    listing = out["listings"][0]
    assert listing["deadline"] == "2027-03-15" and listing["record_ref"] == "Marine Biology Club"
    assert out["dropped"] == [] and out["already"] == 0


def test_the_events_come_out_as_they_did_before(monkeypatch, web):
    normal_world(web)
    Models(monkeypatch, queries=[{"queries": Q1}],
           extract=[{"listings": [entry("Coral Futures Scholarship", "March 15, 2027", amount="$2,000")]}], fit=FIT)
    events = Events()
    find(events)
    assert events.sequence() == NORMAL_SEQUENCE
    assert events.lines() == NORMAL_LABELS
    search_shot = next(e for e in events if e["type"] == "screen" and e["id"] == "search-1" and e["status"] == "done")
    assert search_shot["query"] == Q1[0] and search_shot["results"][0]["url"] == CORAL


def test_the_state_carries_every_key_between_nodes():
    """LangGraph drops keys a node returns that FindState does not declare."""
    declared = set(graph.FindState.__annotations__)
    for key in ("brief", "lane", "known", "today", "queries", "results", "read", "kept", "dropped", "already",
                "checked", "looks", "searches", "used_queries", "looked_at", "retry_note", "failed", "result"):
        assert key in declared, key


# ── One more look ───────────────────────────────────────────────────────────

def test_a_first_look_with_nothing_usable_looks_again_once_with_the_reason(monkeypatch, web):
    web.index = {Q1[0]: [result(OLD)], Q2[0]: [result(REEF)], Q2[1]: [result(OLD)]}
    web.pages = {OLD: OLD_TEXT, REEF: REEF_TEXT}
    models = Models(monkeypatch, queries=[{"queries": Q1}, {"queries": Q2}],
                    extract=[{"listings": [entry("Sea Grant Student Award", "October 1, 2026", amount="$1,000")]},
                             {"listings": [entry("Reef Keepers Award", "April 30, 2027", amount="$1,500")]}],
                    fit=FIT)
    events = Events()
    out = find(events)

    assert models.labels() == ["finder_queries", "finder_extract", "finder_queries", "finder_extract", "finder_fit"]
    again = models.prompts("finder_queries")[1]
    assert "deadline has passed" in again.lower()
    assert all(q in again for q in Q1)                       # told what it already tried
    assert web.queries == Q1 + Q2
    assert web.fetched == [OLD, REEF]                        # the page it already read is not read again
    assert [x["title"] for x in out["listings"]] == ["Reef Keepers Award"]
    assert [d["reason"] for d in out["dropped"]] == ["past_deadline"]

    ids = [line for line, _, _ in events.lines()]
    assert ids.count("queries") == 2 and ids.count("queries-2") == 2
    assert {"search-1", "search-2", "search-3"} <= set(ids)
    second = [i for i in ids if i.startswith("search-") and i not in ("search-1", "search-2", "search-3")]
    assert len(set(second)) == 3                             # the second look's lines never reuse the first's
    assert "read-2" in ids and "check-2" in ids
    page_shots = [i for i, kind, _ in events.shots() if kind == "page"]
    assert len(set(page_shots)) == 2


def test_it_looks_again_at_most_once(monkeypatch, web):
    web.index = {}
    models = Models(monkeypatch, queries=[{"queries": Q1}, {"queries": Q2}, {"queries": Q1}])
    events = Events()
    out = find(events)
    assert models.labels() == ["finder_queries", "finder_queries"]
    assert len(web.queries) == 2 * research.QUERY_COUNT <= research.SEARCHES_PER_FIND
    assert out == {"listings": [], "dropped": [], "already": 0}


def test_a_second_look_with_no_new_searches_stops(monkeypatch, web):
    """The model is out both times, so code writes the same three searches:
    nothing new to run, so no second search is paid for."""
    models = Models(monkeypatch)
    events = Events()
    out = find(events)
    assert models.labels() == ["finder_queries", "finder_queries"]
    assert len(web.queries) == research.QUERY_COUNT
    assert out == {"listings": [], "dropped": [], "already": 0}
    assert ("queries-2", "failed") in [(i, s) for i, s, _ in events.lines()]


def test_results_already_on_the_board_count_and_trigger_one_more_look(monkeypatch, web):
    web.index = {Q1[0]: [result(CORAL)]}
    Models(monkeypatch, queries=[{"queries": Q1}, {"queries": Q2}])
    out = find(Events(), known={CORAL})
    assert out == {"listings": [], "dropped": [], "already": 1}
    assert web.queries == Q1 + Q2


# ── Nothing could run ───────────────────────────────────────────────────────

def test_no_search_available_gives_none_so_the_caller_refunds(monkeypatch, web):
    web.down = True
    models = Models(monkeypatch, queries=[{"queries": Q1}])
    events = Events()
    assert find(events) is None
    assert models.labels() == ["finder_queries"]             # no second look after a failed search
    # Three Tavily searches fail, then Anthropic's search (its line follows them) fails too.
    assert [(i, s) for i, s, _ in events.lines() if s == "failed"] == [
        ("search-1", "failed"), ("search-2", "failed"), ("search-3", "failed"), ("search-4", "failed")]
    assert not any(i in ("read", "check", "fit") for i, _, _ in events.lines())


def test_no_model_to_read_the_pages_gives_none(monkeypatch, web):
    normal_world(web)
    models = Models(monkeypatch, queries=[{"queries": Q1}], extract=[])
    events = Events()
    assert find(events) is None
    assert models.labels() == ["finder_queries", "finder_extract"]
    assert events.lines()[-1] == ("check", "failed", "Couldn't read those pages just now")
