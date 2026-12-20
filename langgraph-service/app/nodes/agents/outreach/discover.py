"""
Beaker's discovery: one goal becomes up to 60 real people or organizations
within reach of this student, and any formal programs the same searches show.
A fixed pipeline (Talon's shape, finder/graph.py), not a model deciding what to
do:

- plan: Haiku writes DISCOVERY_QUERIES short web searches (most for people,
  PROGRAM_QUERIES for programs) and names what on the record is work in this
  field; match.settle_depth keeps only real rows, and that decides whether
  senior people are open to this student. Code writes the searches from the
  goal when the model cannot, and then the depth is "none".
- search-1..n: Tavily runs them at once (search_pool, each search recorded in
  the cost ledger there). With no key, or when no key can answer, Anthropic's
  web search tool searches instead (about ten times dearer).
- pages: up to DIRECTORY_PAGES results that look like lists of people (a staff
  page, a lab's members) are opened, because one such page names many people.
- pick: Haiku reads the results and those pages (fenced as data) in up to
  READ_PARALLEL calls side by side, names the candidates by result number and
  says how within reach each one is. clean_candidates_v2 checks every one in
  code, and match.py settles the reach.

Pages are opened only through pages.fetch_page (by way of
research._fetch_cached), only when a search returned their link, and only
their first useful DIRECTORY_CHARS reach a prompt. A candidate's own pages are
read only once the student ticks them (facts.py). No database.

The rules in code (clean_candidates_v2): the link must be one the searches
returned (research.usable_url: https, not a blocked site), and a public URL
pages.py could fetch; a person's last name must be in what that result or page
says; nobody who looks like a school student
(research.looks_like_a_school_student), and no undergraduates; nobody past the
student's reach; one person per lab; one entry per name, and one per
organization's domain for an organization; nobody already on the student's
board; org_domain is the source link's own domain, never the model's word, and
a department or a lab is kept only when the page says it. The list is as long
as it honestly is: it is never padded.

The student's name never reaches a model or a search: the record goes through
names.research_record, the goal through names.without_name, and every search
loses the full name in code. Goals, searches and names are never logged; log
lines carry counts and error types.

Time: the caller stops the whole find at FIND_DEADLINE, so every stage has its
own limit and the reading gets what is left. One search, page or reading that
fails or is too slow is left out, and the rest goes on.

None means no search could run, or no model could read the results: the
caller refunds. No candidates means it ran and nothing usable came back.
"""
import asyncio
import json
import logging
import math
import re
import time
from datetime import date
from typing import Iterable, Optional
from urllib.parse import urlsplit

from app import search_pool
from app.llm import ModelUnavailable, search_completion, tool_completion
from app.models import OUTREACH_FIND_MODEL
from app.nodes.agents import screen
from app.nodes.agents.finder.research import _student_names, _without_names
from app.nodes.agents.finder.rules import AGGREGATOR_SITES
from app.nodes.agents.names import research_record, without_name
from app.nodes.agents.outreach import match, pages, prompts
from app.nodes.agents.outreach.facts import owns_site, people_page_score
from app.nodes.agents.outreach.research import (
    OUTREACH_BLOCKED, Emit, _fetch_cached, _found_label, _name_key, _SearchLines, _stayed,
    looks_like_a_school_student, looks_like_an_undergraduate, progress_line, usable_url,
)
from app.nodes.agents.outreach.voices import DEFAULT_ASK, PURPOSES, valid_ask
from app.nodes.common import clean_text

logger = logging.getLogger(__name__)

FIND_MIN = 40                   # what a find aims for; fewer is fine, and said
FIND_MAX = 60                   # the most a find shows
FIND_KEEP_MIN = 3               # fewer usable than this and the service refunds the find
DISCOVERY_QUERIES = 12
PROGRAM_QUERIES = 2             # of those, the ones for formal programs
GOAL_MAX = 300                  # one limit everywhere, chat's hand-off included
FIND_DEADLINE = 120.0           # seconds the service gives a whole find

# Each stage's own limit, so that together they stay inside FIND_DEADLINE. The
# reading is last and gets what is left, up to READ_SECONDS.
PLAN_SECONDS = 18.0
SEARCH_SECONDS = 22.0
FALLBACK_SEARCH_SECONDS = 45.0
PAGES_SECONDS = 12.0
READ_SECONDS = 70.0
SPARE_SECONDS = 4.0             # for the checks in code after the last reply

QUERY_CHARS = 120
QUERY_MIN_WORDS = 2
QUERY_MAX_WORDS = 12
AREA_CHARS = 80
RESULTS_SHOWN = 120             # results the candidate readers see, every search's best first
FALLBACK_SEARCHES = 5
DIRECTORY_PAGES = 10            # results opened because they look like a list of people
DIRECTORY_CHARS = 8000          # of each one's text, in a prompt
DIRECTORY_PER_SITE = 2          # so one university's pages do not take every place
READ_PARALLEL = 4               # readings side by side, each with its share of the results
CHUNK_RESULTS = 30              # results in a reading before there is a second one
PAGE_WEIGHT = 10                # an opened page is about this many plain results' worth of text
RAW_MAX = 40                    # model entries looked at, per reading
READ_TOKENS = 12000
PROGRAMS_MAX = 6
REASON_CHARS = 140
WHY_CHARS = 300
UNIT_CHARS = 160
URL_CHARS = 500                 # a longer link would crowd people out of the stored list
# What the stored lists may weigh, under the service's and the columns' caps.
CANDIDATES_FIT = 108_000
PROGRAMS_FIT = 7_600

DEFAULT_PURPOSE = "informational"
DEFAULT_REASONS = {
    "person": "A named person is more likely to read it and write back.",
    "inbox": "A shared inbox reaches whoever handles questions like yours.",
}


# ── The searches ─────────────────────────────────────────────────────────────

def _clean_query(value, names: list[str]) -> str:
    text = _without_names(clean_text(value, 400), names)
    text = text.replace('"', " ").replace("“", " ").replace("”", " ")
    return clean_text(" ".join(text.split()[:QUERY_MAX_WORDS]), QUERY_CHARS)


# For when the model gives fewer searches than it should: the goal with the
# roles and places that answer high school students, by what is being asked.
_LAB_ANGLES = ("lab members", "assistant professor", "postdoctoral researcher", "graduate students",
               "lab manager", "community college faculty", "regional university faculty", "research staff",
               "nonprofit staff", "outreach coordinator", "museum staff", "field station staff")
_WORK_ANGLES = ("staff", "our team", "small business owner", "local nonprofit staff", "assistant professor",
                "community college faculty", "graduate students", "outreach coordinator", "museum staff",
                "agency staff directory", "volunteer coordinator", "regional university faculty")
_PROGRAM_ANGLES = {
    "call": ("high school summer program", "program for high school students"),
    "shadow": ("high school shadowing program", "high school volunteer program"),
    "research": ("high school summer research program", "high school research internship"),
}
_NAMES_A_PLACE = re.compile(r"\b(?:in|near|at|around|from|close to)\s+(?:the\s+)?[A-Z]")


def _with_suffix(base: str, suffix: str) -> str:
    """The goal's first words, then the whole suffix, inside QUERY_MAX_WORDS."""
    return " ".join(base.split()[:QUERY_MAX_WORDS - len(suffix.split())] + [suffix])


def _fallback_queries(goal: str, ask: str = DEFAULT_ASK, area: str = "") -> list[str]:
    """The goal itself, then plain angles on it. Every other one is placed
    near the student when the goal names no place."""
    near = f" near {area}" if area and not _NAMES_A_PLACE.search(goal) else ""
    angles = _LAB_ANGLES if ask == "research" else _WORK_ANGLES
    return [goal] + [_with_suffix(goal, a + (near if n % 2 else "")) for n, a in enumerate(angles)]


def _fallback_programs(goal: str, ask: str = DEFAULT_ASK, area: str = "") -> list[str]:
    near = f" near {area}" if area and not _NAMES_A_PLACE.search(goal) else ""
    return [_with_suffix(goal, a + (near if n else "")) for n, a in enumerate(_PROGRAM_ANGLES[ask])]


def _names(record_text: str, names) -> list[str]:
    """The student's name: the ones the caller gave (the profile's), and the
    record's "Name:" line when it still has one."""
    given = [n.strip() for n in (names or []) if isinstance(n, str) and n.strip()]
    return list(dict.fromkeys(given + _student_names(record_text)))


def _strings(raw, key: str) -> list:
    value = raw.get(key) if isinstance(raw, dict) else None
    return value if isinstance(value, list) else []


async def write_queries(goal: str, *, record_text: str, names=None, ask: str = DEFAULT_ASK,
                        area: str = "") -> tuple[list[str], list]:
    """(DISCOVERY_QUERIES short web searches for the goal, the ones for people
    first and never carrying the student's name; what the model says on the
    record is work in this field, unchecked). Code-built searches fill in for
    any the model did not give, so this never fails; then there is no depth."""
    names = _names(record_text, names)
    goal = _private(clean_text(goal, GOAL_MAX), names)
    area = _private(clean_text(area, AREA_CHARS), names)
    ask = ask if valid_ask(ask) else DEFAULT_ASK
    for_people = DISCOVERY_QUERIES - PROGRAM_QUERIES
    try:
        raw = await asyncio.wait_for(tool_completion(
            model=OUTREACH_FIND_MODEL, tool=prompts.DISCOVER_QUERIES_TOOL, max_tokens=1600, label="outreach_queries",
            prompt=prompts.discover_queries_prompt(goal=goal, record_text=_private(research_record(record_text), names),
                                                   count=for_people, programs=PROGRAM_QUERIES, ask=ask, area=area)),
            PLAN_SECONDS)
    except Exception as exc:                # a cancelled caller still cancels
        logger.warning(f"[outreach_queries] model unavailable: {type(exc).__name__}")
        raw = None
    queries: list[str] = []
    seen: set[str] = set()

    def take(values: Iterable, upto: int) -> None:
        for value in values:
            if len(queries) >= upto:
                return
            query = _clean_query(value, names)
            if len(query.split()) >= QUERY_MIN_WORDS and query.lower() not in seen:
                seen.add(query.lower())
                queries.append(query)

    take(_strings(raw, "queries"), for_people)
    take(_fallback_queries(goal, ask, area), for_people)
    # The programs' searches come last, and the people's angles fill any gap.
    take(_strings(raw, "program_queries")[:PROGRAM_QUERIES], DISCOVERY_QUERIES)
    take(_fallback_programs(goal, ask, area), DISCOVERY_QUERIES)
    take(_fallback_queries(goal, ask, area), DISCOVERY_QUERIES)
    return queries, _strings(raw, "depth_items")


def _private(text: str, names: list[str]) -> str:
    """text without the student's name (the whole of it, or a part standing
    as a name: "I'm Ada" too), for a prompt, a search or a progress line."""
    for full in names:
        text = without_name(text, full)
    return text


async def _tavily(queries: list[str], emit: Optional[Emit]) -> Optional[list[list[dict]]]:
    """Each query's results, run at once. None when not one search went
    through, so the caller can fall back."""
    async def one(n: int, query: str) -> Optional[list[dict]]:
        line = f"search-{n}"
        await progress_line(emit, line, f"Searching: {clean_text(query, 55)}", "active")
        await screen.search(emit, line, query)
        try:
            found = await asyncio.wait_for(search_pool.tavily.web_search(query, blocked=OUTREACH_BLOCKED),
                                           SEARCH_SECONDS)
        except Exception as exc:            # one search that fails, however it does, is only one search
            if not isinstance(exc, search_pool.SearchUnavailable):
                logger.warning(f"[outreach_search] a search stopped: {type(exc).__name__}")
            await progress_line(emit, line, "That search did not go through", "failed")
            await screen.search(emit, line, query, [], status="failed")
            return None
        await progress_line(emit, line, _found_label(len(found), _domains(found)), "done")
        await screen.search(emit, line, query, found, status="done")
        return found

    got = await asyncio.gather(*[one(n, q) for n, q in enumerate(queries, start=1)])
    if all(g is None for g in got):
        return None
    return [g for g in got if g is not None]


def _domains(results: list[dict]) -> list[str]:
    out: list[str] = []
    for r in results:
        host = pages.domain_of(r.get("url"))
        if host and host not in out:
            out.append(host)
    return out[:3]


async def _anthropic_search(goal: str, queries: list[str], emit: Optional[Emit],
                            first: int) -> Optional[list[dict]]:
    """Results from Anthropic's web search tool, kept only when a search
    really returned them, titles only (a snippet the model wrote is not one
    the search returned). None when it could not search."""
    lines = _SearchLines(emit, first=first)
    await lines.start()
    try:
        raw, found, stats = await asyncio.wait_for(search_completion(
            model=OUTREACH_FIND_MODEL, prompt=prompts.discover_search_prompt(goal=goal, queries=queries),
            submit_tool=prompts.DISCOVER_SEARCH_TOOL, max_tokens=4000, label="outreach_search",
            max_searches=FALLBACK_SEARCHES, blocked_domains=OUTREACH_BLOCKED, on_event=lines.on_event),
            FALLBACK_SEARCH_SECONDS)
    except (ModelUnavailable, asyncio.TimeoutError) as exc:
        logger.warning(f"[outreach_search] Anthropic's web search is unavailable: {type(exc).__name__}")
        await lines.finish()
        return None
    await lines.finish()
    # "Nothing found" is honest only when a search ran and came back.
    if not found and not (stats.get("searches", 0) > 0 and stats.get("errors", 0) == 0):
        logger.warning(f"[outreach_search] no search ran cleanly: {stats}")
        return None
    out: list[dict] = []
    seen: set[str] = set()
    submitted = raw.get("results") if isinstance(raw, dict) and isinstance(raw.get("results"), list) else []
    for item in submitted:
        url = item.get("url").strip() if isinstance(item, dict) and isinstance(item.get("url"), str) else ""
        if url in found and url not in seen:
            seen.add(url)
            out.append({"title": clean_text(item.get("title"), 160), "url": url, "snippet": ""})
    if not out:                         # the model submitted nothing usable: the search's own results
        out = [{"title": "", "url": u, "snippet": ""} for u in sorted(found)]
    return out


async def _search(goal: str, queries: list[str], emit: Optional[Emit]) -> Optional[list[dict]]:
    """Up to RESULTS_SHOWN distinct, fetchable, unblocked results, every
    search's first result before any search's second. None when no search
    could run."""
    results: Optional[list[dict]] = None
    first_line = 1
    if search_pool.tavily.configured():
        lists = await _tavily(queries, emit)
        if lists is not None:
            results = [x[i] for i in range(max((len(x) for x in lists), default=0)) for x in lists if i < len(x)]
        else:
            logger.warning("[outreach_search] Tavily could not answer; using Anthropic's web search instead")
            first_line = len(queries) + 1
    if results is None:
        results = await _anthropic_search(goal, queries, emit, first_line)
        if results is None:
            return None

    kept: list[dict] = []
    seen: set[str] = set()
    allowed = {r.get("url") for r in results if isinstance(r, dict)}
    for r in results:
        url = usable_url(r.get("url"), allowed) if isinstance(r, dict) else None
        if not url or url in seen or len(url) > URL_CHARS or pages.checked_url(url) is None:
            continue
        seen.add(url)
        kept.append({"title": clean_text(r.get("title"), 160), "url": url,
                     "snippet": clean_text(r.get("snippet"), 400)})
        if len(kept) == RESULTS_SHOWN:
            break
    return kept


# ── Pages that list people ───────────────────────────────────────────────────

# Words a list of people is full of, and a page's menu is not.
_PEOPLE_WORDS = re.compile(
    r"\b(?:professor|lecturer|instructor|ph\.?d|postdoc\w*|student|manager|coordinator|director|scientist|researcher"
    r"|technician|specialist|educator|curator|engineer|founder|owner|assistant|associate)\b|@", re.IGNORECASE)


def people_window(text: str, size: int = DIRECTORY_CHARS) -> str:
    """The stretch of a page with the most people in it, at most `size`
    characters: a university page can open with thousands of characters of
    menus."""
    if len(text) <= size:
        return text
    step = max(1, size // 8)
    counts = [len(_PEOPLE_WORDS.findall(text, i, i + step)) for i in range(0, len(text), step)]
    run = sum(counts[:8])
    best, at = run, 0
    for i in range(8, len(counts)):
        run += counts[i] - counts[i - 8]
        if run > best:
            best, at = run, i - 7
    return text[at * step:at * step + size]


def _directories(results: list[dict]) -> list[dict]:
    """The results worth opening: the ones that look most like a list of
    people, best ranked first, at most DIRECTORY_PER_SITE of one site."""
    scored = [(people_page_score(r["url"], r["title"]), n, r) for n, r in enumerate(results)]
    out: list[dict] = []
    sites: dict[str, int] = {}
    for score, _, r in sorted(scored, key=lambda x: (-x[0], x[1])):
        site = pages.site_of(r["url"])
        if score < 1 or len(out) == DIRECTORY_PAGES:
            break
        if sites.get(site, 0) < DIRECTORY_PER_SITE:
            sites[site] = sites.get(site, 0) + 1
            out.append(r)
    return out


async def _open_directories(results: list[dict], emit: Optional[Emit]) -> None:
    """Adds "page", the text of the part that lists people, to each result
    worth opening that could be read in PAGES_SECONDS. Never fails."""
    wanted = _directories(results)
    if not wanted:
        return
    n_pages = f"{len(wanted)} staff and lab page{'s' if len(wanted) != 1 else ''}"
    await progress_line(emit, "pages", f"Opening {n_pages}", "active")
    fetched: dict = {}

    async def one(n: int, result: dict) -> None:
        shot, url = f"page-{n}", result["url"]
        await screen.page(emit, shot, url, title=result["title"])
        page = None
        try:
            page = await asyncio.wait_for(_fetch_cached(url, fetched), PAGES_SECONDS)
        except Exception as exc:
            logger.info(f"[outreach_pages] a people page could not be read: {type(exc).__name__}")
        if page is None or not page.text or not _stayed(url, page):
            await screen.page(emit, shot, url, title=result["title"], status="failed")
            return
        result["page"] = people_window(page.text)
        result["title"] = result["title"] or clean_text(page.title, 160)
        await screen.page(emit, shot, url, title=page.title or result["title"], text=result["page"], status="done")

    await asyncio.gather(*[one(n, r) for n, r in enumerate(wanted, start=1)])
    read = sum(1 for r in wanted if r.get("page"))
    if read:
        await progress_line(emit, "pages", f"Read {read} staff and lab page{'s' if read != 1 else ''}", "done")
    else:
        await progress_line(emit, "pages", "Those pages would not open, using the search results", "failed")


# ── The candidates ───────────────────────────────────────────────────────────

def _exclude_keys(exclude) -> set[str]:
    """Name keys of everyone on the student's board. The service may pass
    names or keys already made by research._name_key; a key is its own key."""
    names = (exclude or {}).get("names") if isinstance(exclude, dict) else None
    out: set[str] = set()
    for value in names or ():
        key = _name_key(value) if isinstance(value, str) else ""
        if key:
            out.add(key)
    return out


# What has no place in a line the student reads about somebody: a link, a
# handle, a phone number, a request to act or to keep something quiet. The
# model writes these lines from pages anyone can edit.
_YEARS = re.compile(r"\b(?:19|20)\d\d\s?[-\u2013]\s?(?:(?:19|20)?\d\d)\b")
_NOT_PLAIN = re.compile(
    r"https?:|www\.|@|\d(?:[\s().-]{0,2}\d){6,}|\b(?:don['\u2019]?t|do not|never) (?:tell|mention|share|show)\b"
    r"|\bkeep (?:this|it|that) (?:a |between |quiet|private|secret)|\b(?:secret|secretly)\b(?= from)"
    r"|(?:^|[.!?:;,]\s+)(?:please |just |or |and |then )*(?:text|call|message|dm|email|click|send|add|follow|visit|reply"
    r"|whatsapp|contact) (?:me|us|him|her|them|this|that|the|your|here|now|on|at|to|\+?\d)\b", re.IGNORECASE)


def _plain_line(value, limit: int, fallback: str = "") -> str:
    """A model's line for the student, or the fallback when it carries
    anything it should not."""
    line = clean_text(value, limit)
    return fallback if _NOT_PLAIN.search(_YEARS.sub(" ", line)) else line


def _said(value, text: str, limit: int) -> str:
    """The value, cleaned and clipped, when these very words are in the text
    (case, spacing and punctuation aside); "" when they are not."""
    value = clean_text(value, limit)
    wanted = match.squash(value)
    return value if wanted and f" {wanted} " in f" {text} " else ""


def _names_them(name: str, text: str) -> bool:
    """Whether the (squashed) text has this person's last name. A hyphenated
    one may be written as two words."""
    last = match.last_name(name)
    return f" {last} " in f" {text} " or ("-" in name and last in text.replace(" ", ""))


_A_LAB = re.compile(r"\b(?:lab|labs|laboratory|research group)\b", re.IGNORECASE)


def clean_candidates_v2(raw, allowed: set[str], *, exclude: dict, limit: int, depth: str = "none",
                        texts: Optional[dict] = None, tally: Optional[dict] = None) -> list[dict]:
    """The model's candidates that hold up, numbered from 0 (the stored and
    shown shape, spec 3.3). Each one's link is a search result's
    (research.usable_url) that pages.py could fetch, and its org_domain is
    that link's own domain. Nobody who looks like a school student, no
    undergraduates, nobody on the board (exclude["names"]), one entry per
    name, one organization per domain, one person per lab (match.cap_labs).
    Every text field is cleaned and clipped. exclude["emails"] is the
    service's to use at send time: a candidate has no address yet.

    depth ("none" or "some", match.settle_depth) decides who is within reach:
    the model's word and the title are settled by match.settle_reach, and
    anyone past match.allowed_reach(depth) is left out and counted in
    tally["left_out"].

    texts maps each link to what the search or the opened page said there. A
    person whose last name is not in it is dropped (the model brought the name
    from somewhere else), and a title, a department or a lab it does not say
    is "". A link missing from texts has none of them. A person with no title
    left counts as senior, unless the page writes one right after their name;
    and what it writes there stands against a title from elsewhere on the
    page (match.role_beside).

    Two people of each department come before anyone's third, since only two
    can be written to; otherwise the order is the model's."""
    excluded = _exclude_keys(exclude)
    reachable = match.allowed_reach(depth)
    said = {url: match.squash(text, pages.MAX_PARSE_CHARS) for url, text in (texts or {}).items()}
    left_out = 0
    out: list[dict] = []
    names: set[str] = set()
    orgs: set[str] = set()
    for item in (raw if isinstance(raw, list) else [])[:RAW_MAX * READ_PARALLEL]:
        if not isinstance(item, dict):
            continue
        name = clean_text(item.get("name"), 120)
        key = _name_key(name)
        title = _plain_line(item.get("title"), 160)
        organization = clean_text(item.get("organization"), 160)
        kind = item.get("kind") if item.get("kind") in ("person", "org") else ("person" if key else "org")
        url = usable_url(item.get("source_url"), allowed)
        if not url or len(url) > URL_CHARS or pages.checked_url(url) is None:
            continue
        org_domain = pages.site_of(url)
        if not org_domain or looks_like_an_undergraduate(title):
            continue
        # A school itself is fine to write to; somebody at one needs an adult's role.
        if (kind == "person" or key or title) and looks_like_a_school_student(title, organization):
            continue
        text = said.get(url, "")
        if kind == "person":
            if not key or key in names or key in excluded or not (title or organization):
                continue
            if texts is not None and not _names_them(name, text):
                continue
        else:
            if not organization or org_domain in orgs:
                continue
            if _name_key(organization) in excluded or (key and (key in names or key in excluded)):
                orgs.add(org_domain)        # an organization on the board keeps its domain's twins out too
                continue
        page = (texts or {}).get(url)
        given = title                       # still judged: not showing "Dean" must not make a dean reachable
        if texts is not None and not match.title_said(title, text):
            title = ""                      # not the page's own words
        why = _plain_line(item.get("why"), WHY_CHARS, _plain_line(" at ".join(x for x in (title, organization) if x),
                                                                  WHY_CHARS))
        if kind == "person":
            # What the result says about this person, never about the others on its page.
            reach = match.settle_reach(item.get("reach"), title=given, organization=organization,
                                       texts=(why, match.about_person(page, name), url))
            if texts is not None:
                beside = match.role_beside(page, name, title, organization)
                if beside or not title:
                    reach = match.stricter(reach, beside or match.SENIOR)
        else:
            reach = match.settle_reach(item.get("reach"), title="", organization=organization)
        if reach not in reachable:
            left_out += 1
            names.add(key)                  # named twice, left out once
            names.discard("")
            if kind == "org":
                orgs.add(org_domain)
            continue
        if kind == "org":
            orgs.add(org_domain)
            if key and match.title_reach(given, organization) == match.OUT_OF_REACH:
                name = key = title = ""     # the organization is fine; its chief is not who reads it
        if key:
            names.add(key)
        if kind == "person":
            suggest, reason = "person", ""
        else:
            suggest = item.get("suggest") if item.get("suggest") in ("person", "inbox") else "person"
            reason = _plain_line(item.get("suggest_reason"), REASON_CHARS) or DEFAULT_REASONS[suggest]
        hint = item.get("purpose_hint") if item.get("purpose_hint") in PURPOSES else DEFAULT_PURPOSE
        unit, lab = _said(item.get("unit"), text, UNIT_CHARS), _said(item.get("lab"), text, UNIT_CHARS)
        if not lab and _A_LAB.search(unit):
            unit, lab = "", unit            # a lab given as the department
        if not lab and kind == "org" and _A_LAB.search(organization):
            lab = organization              # the lab itself: not listed beside one of its people
        out.append({
            "index": len(out),
            "kind": kind,
            "name": name,
            "title": title,
            "organization": organization,
            "org_domain": org_domain,
            "why": why,
            "source_url": url,
            "source_title": clean_text(item.get("source_title"), 160) or pages.domain_of(url),
            "suggest": suggest,
            "suggest_reason": reason,
            "purpose_hint": hint,
            "reach": reach,
            "role": match.role_of(title) if kind == "person" else match.OTHER,
            "unit": unit,
            "lab": lab,
            "unit_key": match.unit_key(org_domain, unit)[:200],
        })
    if tally is not None:
        tally["left_out"] = tally.get("left_out", 0) + left_out
    return _numbered(_departments_in_turn(match.cap_labs(out))[:limit])


def _numbered(candidates: list[dict]) -> list[dict]:
    for index, candidate in enumerate(candidates):
        candidate["index"] = index
    return candidates


def _departments_in_turn(candidates: list[dict]) -> list[dict]:
    """The first PER_DEPARTMENT of every department, in order, then the next
    ones: one university with a long staff page does not push everyone else
    down, or off the end."""
    seen: dict[str, int] = {}
    rounds: list[int] = []
    for candidate in candidates:
        n = seen.get(candidate["unit_key"], 0)
        seen[candidate["unit_key"]] = n + 1
        rounds.append(n // match.PER_DEPARTMENT)
    return [c for _, c in sorted(zip(rounds, candidates), key=lambda x: x[0])]


def _weight(rows: list[dict]) -> int:
    """Bytes of the list as the jsonb column counts them."""
    return len(json.dumps(rows, ensure_ascii=False).encode("utf-8"))


def fit(rows: list[dict], limit: int, *, also: tuple = ()) -> list[dict]:
    """The same rows, light enough to store: every "why" is shortened first,
    then the fields in `also`, and only if that is not enough do the last
    rows go. A link is never cut."""
    for field, sizes in (("why", (220, 160, 110, 70)), *((f, (110, 70, 45)) for f in also)):
        for size in sizes:
            if _weight(rows) <= limit:
                return rows
            for row in rows:
                row[field] = clean_text(row.get(field), size)
    while rows and _weight(rows) > limit:
        rows.pop()
    return rows


# ── Programs ─────────────────────────────────────────────────────────────────

_AGE = r"(1\d|2[0-5])"
_MIN_AGES = (
    re.compile(rf"\b(?:ages?|aged|age requirement)\s*[:\-\u2013]?\s*(?:of\s*)?{_AGE}\b(?!\s*(?:and|or|&)\s*(?:under|younger|below))", re.IGNORECASE),
    re.compile(rf"\b{_AGE}\s*(?:-|\u2013|to|through)\s*\d\d[\s-]*(?:years?|yrs?)[\s-]*(?:olds?|of age)\b",
               re.IGNORECASE),
    re.compile(rf"\b{_AGE}\s*(?:(?:years?|yrs?)?\s*\+(?!\s*(?:hours?|hrs?|weeks?|days?|credits?|students?|points?))"
               rf"|(?:years?|yrs?)?\s*(?:old|of age)?\s*(?:and|or|&)\s*(?:older|up|over|above)\b)",
               re.IGNORECASE),
    re.compile(rf"\b(?:at least|minimum age(?:\s+is|\s+of|:)?|must be(?: at least)?|turned?|over the age of)\s*{_AGE}\b"
               rf"(?!\s*(?:and|or|&)\s*(?:under|younger|below))(?=\s*(?:years?\s*(?:old|of age)|yrs? old|by\b|on\b|at\b"
               rf"|to\b|when\b|before\b|[.,;)]|$))", re.IGNORECASE),
)


def min_age(text) -> Optional[int]:
    """The lowest age a program's own words ask for ("ages 14 to 18", "16+",
    "must be at least 16 years old"), or None when they state none."""
    text = text[:2000] if isinstance(text, str) else ""
    found = [int(m.group(1)) for pattern in _MIN_AGES for m in pattern.finditer(text)]
    return min(found) if found else None


def _aggregator(url: str) -> bool:
    host = pages.domain_of(url)
    return any(host == s or host.endswith("." + s) for s in AGGREGATOR_SITES)


def clean_programs(raw, results_by_url: dict, *, age_band: str, limit: int = PROGRAMS_MAX) -> list[dict]:
    """The formal programs that hold up: on a link the searches returned, the
    page of whoever runs it (not a list of programs, not a news story), with
    ages and a deadline only in the page's own words. For a student under 16,
    one that asks for 16 or older is left out. A deadline from an earlier year
    is blanked: the page has not been updated, and the date would mislead."""
    out: list[dict] = []
    seen: set[str] = set()
    for item in (raw if isinstance(raw, list) else [])[:RAW_MAX]:
        if not isinstance(item, dict):
            continue
        url = usable_url(item.get("source_url"), set(results_by_url))
        name, organization = clean_text(item.get("name"), 120), clean_text(item.get("organization"), 120)
        if not url or not name or url in seen or match.squash(name) in seen or pages.checked_url(url) is None:
            continue
        if _aggregator(url) or not owns_site(pages.site_of(url), {"organization": organization or name}):
            continue
        result = results_by_url[url]
        text = match.squash(_result_text(result), pages.MAX_PARSE_CHARS)
        ages, deadline = _said(item.get("ages"), text, 80), _said(item.get("deadline"), text, 80)
        if age_band == "under_16":
            # Its ages as shown, else what the search's own snippet says.
            lowest = min_age(ages) or min_age(f"{result.get('title')}. {result.get('snippet')}")
            if lowest is not None and lowest > 15:
                continue
        years = [int(y) for y in re.findall(r"\b20\d\d\b", deadline)]
        if years and max(years) < date.today().year:
            deadline = ""
        seen |= {url, match.squash(name)}
        out.append({"name": name, "organization": organization, "url": url,
                    "why": _plain_line(item.get("why"), 200), "ages": ages, "deadline": deadline})
        if len(out) == limit:
            break
    return fit(out, PROGRAMS_FIT, also=("organization", "name"))


# ── Reading the results ──────────────────────────────────────────────────────

def _result_text(result: dict) -> str:
    """Everything the search and the opened page said at one result's link,
    the link's own words included (a profile at /people/maria-lee)."""
    try:
        path = urlsplit(result["url"]).path
    except ValueError:
        path = ""
    return ". ".join(str(x) for x in (result.get("title"), result.get("snippet"), result.get("page"), path) if x)


def _with_sources(raw: list, results: list[dict]) -> list:
    """The model names each candidate by result number; the link and title
    are taken from that result here, so a link is never the model's own."""
    out = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        n = item.get("result")
        if isinstance(n, int) and not isinstance(n, bool) and 1 <= n <= len(results):
            item = {**item, "source_url": results[n - 1]["url"], "source_title": results[n - 1]["title"]}
        else:
            item = {k: v for k, v in item.items() if k not in ("source_url", "source_title")}
        out.append(item)
    return out


def _chunks(results: list[dict]) -> list[list[dict]]:
    """The results dealt into 1 to READ_PARALLEL readings of about the same
    size, each with its share of the best ones and of the opened pages."""
    weight = sum(PAGE_WEIGHT if r.get("page") else 1 for r in results)
    n = min(READ_PARALLEL, max(1, math.ceil(weight / CHUNK_RESULTS)))
    opened = [r for r in results if r.get("page")]
    plain = [r for r in results if not r.get("page")]
    chunks: list[list[dict]] = [[] for _ in range(n)]
    for i, r in enumerate(opened):
        chunks[i % n].append(r)
    loads = [len(c) * PAGE_WEIGHT for c in chunks]
    for r in plain:
        lightest = loads.index(min(loads))
        chunks[lightest].append(r)
        loads[lightest] += 1
    return [c for c in chunks if c]


async def _read(goal: str, record_text: str, results: list[dict], *, ask: str, depth: str, high: int,
                seconds: float) -> Optional[dict]:
    """One reading of one share of the results: {"candidates", "programs"}
    with each entry's link taken from its result, or None when it failed."""
    try:
        raw = await asyncio.wait_for(tool_completion(
            model=OUTREACH_FIND_MODEL, tool=prompts.CANDIDATES_TOOL, max_tokens=READ_TOKENS,
            label="outreach_candidates",
            prompt=prompts.candidates_prompt(goal=goal, record_text=record_text, results=results, high=high, ask=ask,
                                             depth=depth)), seconds)
    except Exception as exc:                # a cancelled caller still cancels
        logger.warning(f"[outreach_candidates] a reading failed: {type(exc).__name__}")
        return None
    if not isinstance(raw, dict) or not isinstance(raw.get("candidates"), list):
        logger.warning("[outreach_candidates] no usable reply")
        return None
    return {"candidates": _with_sources(raw["candidates"][:RAW_MAX], results),
            "programs": _with_sources(_strings(raw, "programs")[:RAW_MAX], results)}


def _in_turn(lists: list[list]) -> list:
    """Every reading's first, then every reading's second, and so on."""
    return [x[i] for i in range(max((len(x) for x in lists), default=0)) for x in lists if i < len(x)]


def _empty(depth: str, depth_items: list[str]) -> dict:
    return {"candidates": [], "programs": [], "depth": depth, "depth_items": depth_items, "left_out": 0}


async def discover(goal: str, *, record_text: str, record: dict, ask: str, age_band: str, exclude: dict, emit,
                   names=None) -> Optional[dict]:
    """{"candidates": up to FIND_MAX (clean_candidates_v2's shape), "programs":
    up to PROGRAMS_MAX, "depth": "none" or "some", "depth_items": the record's
    own rows behind it, "left_out": people past this student's reach}.
    None when no search could run or no model could read the results (the
    caller refunds); no candidates when it ran and nothing usable came back.

    record is the record itself (load_student_record's shape): depth is
    settled against its rows, and profile.location_general, when the caller
    has it, places the searches of a goal that names no place.

    exclude = {"names": the name keys (or names) on the student's board,
    "emails": recipient keys already sent to}.

    names: the student's name (the service gives the profile's, since the
    record it passes has lost its "Name:" line; a record that still has one
    adds it). The goal is where the name can hide (a student, or the chat
    advisor, writing "I'm Ada Chen..."), so it is taken out first, whole or
    a part standing as a name, before any query, prompt, search or progress
    line is made from the goal."""
    ends = time.monotonic() + FIND_DEADLINE - SPARE_SECONDS
    names = _names(record_text, names)
    goal = _private(clean_text(goal, GOAL_MAX), names)
    record_text = _private(research_record(record_text), names)
    record = record if isinstance(record, dict) else {}
    profile = record.get("profile") if isinstance(record.get("profile"), dict) else {}
    ask = ask if valid_ask(ask) else DEFAULT_ASK

    await progress_line(emit, "plan", "Planning the searches", "active")
    queries, shown = await write_queries(goal, record_text=record_text, names=names, ask=ask,
                                         area=profile.get("location_general"))
    depth, depth_items = match.settle_depth(shown, record)
    await progress_line(emit, "plan", f"Planned {len(queries)} searches", "done")

    results = await _search(goal, queries, emit)
    if results is None:
        await progress_line(emit, "pick", "The searches did not go through", "failed")
        return None
    if not results:
        await progress_line(emit, "pick", "The searches found no pages", "failed")
        return _empty(depth, depth_items)
    await _open_directories(results, emit)

    await progress_line(emit, "pick", f"Reading {len(results)} results for people to write to", "active")
    chunks = _chunks(results)
    # More than FIND_MAX between them, since the checks and the caps drop some.
    high = min(RAW_MAX, math.ceil(FIND_MAX * 1.6 / len(chunks)))
    seconds = max(1.0, min(READ_SECONDS, ends - time.monotonic()))
    readings = [r for r in await asyncio.gather(*[
        _read(goal, record_text, chunk, ask=ask, depth=depth, high=high, seconds=seconds) for chunk in chunks])
        if r is not None]
    if not readings:
        await progress_line(emit, "pick", "Beaker could not read the results", "failed")
        return None

    by_url = {r["url"]: r for r in results}
    tally: dict = {}
    proposed = _in_turn([r["candidates"] for r in readings])
    found = clean_candidates_v2(proposed, set(by_url), exclude=exclude, limit=FIND_MAX, depth=depth,
                                texts={url: _result_text(r) for url, r in by_url.items()}, tally=tally)
    found = fit(found, CANDIDATES_FIT, also=("source_title", "suggest_reason", "unit_key", "lab", "unit", "title",
                                             "organization"))
    programs = clean_programs(_in_turn([r["programs"] for r in readings]), by_url, age_band=age_band)
    left_out = tally.get("left_out", 0)
    logger.info(f"[outreach_candidates] {len(readings)} of {len(chunks)} reading(s), {len(proposed)} proposed, "
                f"{len(found)} kept, {left_out} past reach, {len(programs)} program(s), depth {depth}")
    if found:
        await progress_line(emit, "pick", f"Found {len(found)} people and organizations", "done")
    else:
        await progress_line(emit, "pick", "Nobody on those pages was a good fit", "failed")
    return {"candidates": found, "programs": programs, "depth": depth, "depth_items": depth_items,
            "left_out": left_out}
