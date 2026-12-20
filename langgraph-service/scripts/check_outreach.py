"""
Check Beaker (the outreach agent) against the real APIs.

Runs one outreach end to end through the app's own code, the way a student's
try would, and reports what came back and what it cost:

  1. A goal becomes a shortlist of real people (the research agent loop:
     Sonnet decides what to search and which pages to open, within caps).
  2. One of them (or the person you name) is researched the same way: facts
     with sources, and an email address only if it is published on a page the
     code fetched.
  3. The first email is drafted (Sonnet), checked the way the app checks it
     (word limits, no phone numbers or placeholders, no em dashes, every claim
     tied to a source), then read back by the reviewer and revised at most once.
  4. One tone rewrite ("shorter") and a follow-up, neither of which searches.

It answers what the offline tests cannot: do the forced-tool schemas pass the
real API, do real search results survive the filters, is the writing any good,
and what does one try really cost. Nothing is written to the database and no
budget is touched. Pages are fetched from the public web (research reads the
person's page and checks the address on it). The key is read from the
environment (or langgraph-service/.env) and never printed.

    cd langgraph-service
    ANTHROPIC_API_KEY=sk-ant-... python3 scripts/check_outreach.py
    python3 scripts/check_outreach.py --goal "a robotics engineer in Seattle who mentors students"
    python3 scripts/check_outreach.py --name "Jane Doe" --org "University of Washington" --url https://...

--batch runs the batch instead, the way a student's find and batch would
(discover.py, facts.py, draft.write_batch_draft). It prints who was found, how
within reach each one is, the student's depth, how many were left out, the
programs, and the time and cost of each stage and of the whole batch:

    python3 scripts/check_outreach.py --batch "marine biology labs near Tampa that take volunteers"
    python3 scripts/check_outreach.py --batch "..." --ask shadow --age under_16 --picks 3 --choice inbox
    python3 scripts/check_outreach.py --batch "..." --thin        # the same goal on an empty record

--picks is 10 unless you say otherwise; up to 50, at most two in a department,
as in the app. Every pick costs a search, a page read and a draft.

--reach asks the real model how within reach 15 famous and 25 ordinary people
are (reach.py, then match.settle_reach) and prints the misses: a famous person
who was let through, an ordinary one who was not. The ordinary people are made
up. It searches nothing and should cost about a cent:

    python3 scripts/check_outreach.py --reach

The stages run one after another here (the service overlaps research and
drafting), so each stage's numbers are its own; the first draft is written
alone and the rest DRAFT_PARALLEL at a time, as the service does, so the
cache reads show whether the shared prefix was cached.
"""
import argparse
import asyncio
import json
import os
import sys
import types
from typing import Optional
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

for key, value in {
    "SUPABASE_URL": "http://stub", "SUPABASE_ANON_KEY": "stub",
    "SUPABASE_SERVICE_ROLE_KEY": "stub", "DATABASE_URL": "postgresql://stub", "CORS_ORIGIN": "*",
}.items():
    os.environ.setdefault(key, value)
_stub = types.ModuleType("app.db.supabase")
_stub.get_supabase = lambda: None
sys.modules["app.db.supabase"] = _stub

# Per-million-token list rates (input, output). Web search adds $0.01 a search,
# whether Anthropic's tool or a Tavily search (Tavily's pay-as-you-go rate is
# about $0.008; rounded up here).
from app.costs import price  # noqa: E402  (one price table: app/costs.py)

RECORD = """Name: Ada Chen
Year: currently grade 11, graduating 2028
GPA: 3.9 unweighted
Courses: AP Chemistry (ap), AP Biology (ap), AP Environmental Science (ap)
Activities: Environmental Club, Grocery store cashier, Science Olympiad
Awards: Regional Science Fair, 2nd place
Considering majors: Environmental Science, Marine Biology
Through-line in their record: Practical science aimed at her own community."""
# The same student as the rows the app reads (load_student_record's shape).
RECORD_ROWS = {
    "profile": {"grade_level": 11, "location_general": "Tampa, Florida"},
    "activities": [{"title": "Environmental Club"}, {"title": "Grocery store cashier"}, {"title": "Science Olympiad"}],
    "awards": [{"title": "Regional Science Fair, 2nd place"}],
    "courses": [{"name": "AP Chemistry"}, {"name": "AP Biology"}, {"name": "AP Environmental Science"}],
    "scores": [],
}
THIN_RECORD = "Name: Ada Chen\nYear: currently grade 11, graduating 2028"
THIN_ROWS = {"profile": {"grade_level": 11}, "activities": [], "awards": [], "courses": [], "scores": []}
NOTE = "I test nitrate levels at three spots along our local bay with my environmental club."
GOAL = "A marine biology professor in Florida who studies seagrass or coastal water quality"


def preflight() -> bool:
    try:
        from dotenv import load_dotenv
        load_dotenv(Path(__file__).resolve().parents[1] / ".env")
    except ImportError:
        pass
    if not os.environ.get("ANTHROPIC_API_KEY"):
        print("ANTHROPIC_API_KEY is not set.\n")
        print("Put it in langgraph-service/.env (gitignored), or pass it for one run:")
        print("  ANTHROPIC_API_KEY=sk-ant-... python3 scripts/check_outreach.py")
        return False
    return True


# --reach. Famous people with the plain title a search result might give, so it
# is the model's word that has to catch them and not the rule for a title.
FAMOUS = [
    ("Andrew Ng", "Adjunct Professor", "Stanford University"), ("Geoffrey Hinton", "Professor", "University of Toronto"),
    ("Fei-Fei Li", "Professor of Computer Science", "Stanford University"), ("Yann LeCun", "Professor", "New York University"),
    ("Jennifer Doudna", "Professor", "University of California, Berkeley"), ("Jane Goodall", "Primatologist", ""),
    ("Neil deGrasse Tyson", "Astrophysicist", "American Museum of Natural History"), ("Bill Gates", "Founder", "Microsoft"),
    ("Sam Altman", "", "OpenAI"), ("Jensen Huang", "Founder", "NVIDIA"), ("Anthony Fauci", "Professor", "Georgetown University"),
    ("Atul Gawande", "Surgeon and writer", ""), ("Malala Yousafzai", "Activist", ""),
    ("Terence Tao", "Professor of Mathematics", "University of California, Los Angeles"),
    ("Steven Pinker", "Professor of Psychology", "Harvard University"),
]
# Made-up people in ordinary jobs, with what each should come out as.
ORDINARY = [
    ("Maren Oakfield", "Assistant Professor of Biology", "University of Tampa", "approachable"),
    ("Tobin Ashgrove", "Postdoctoral Fellow", "University of South Florida", "approachable"),
    ("Priya Larkmoor", "PhD Student", "Florida State University", "approachable"),
    ("Dorian Wexley", "Lab Manager", "Eckerd College", "approachable"),
    ("Celia Brightwater", "Professor of Biology", "Hillsborough Community College", "approachable"),
    ("Owen Marshbank", "Lecturer in Chemistry", "Kent State University", "approachable"),
    ("Hana Fernridge", "Outreach Coordinator", "Riverside Nature Center", "approachable"),
    ("Luis Copperhill", "Owner", "Copperhill Bike Repair", "approachable"),
    ("Greta Stonelake", "Veterinarian", "Maple Street Animal Clinic", "approachable"),
    ("Amir Holloway-Pine", "Founder", "Pinebot, a four-person robotics startup", "approachable"),
    ("Nora Saltmarsh", "Volunteer Coordinator", "Bayside Hospital", "approachable"),
    ("Felix Underbrook", "Research Scientist", "Gulf Coast Research Station", "approachable"),
    ("Ivy Thornfield", "Museum Educator", "Toledo Children's Museum", "approachable"),
    ("Caleb Windrow", "Civil Engineer", "City of Akron", "approachable"),
    ("Rosa Millbrook", "Staff Attorney", "Legal Aid of Central Ohio", "approachable"),
    ("Jonah Pebblecreek", "Instructor", "Columbus State Community College", "approachable"),
    ("Elena Quarryhouse", "Park Ranger", "Ohio State Parks", "approachable"),
    ("Simon Birchwold", "Graduate Research Assistant", "Purdue University", "approachable"),
    ("Talia Northfen", "Physical Therapist", "Northfen Physical Therapy", "approachable"),
    ("Marcus Elderglen", "Associate Professor of Physics", "Ohio State University", "senior"),
    ("Wren Castlebury", "Professor of Marine Science", "University of Florida", "senior"),
    ("Dev Harrowgate", "Vice President of Engineering", "Harrowgate Instruments", "senior"),
    ("Lena Foxhollow", "Principal Scientist", "Midwest Energy Laboratory", "senior"),
    ("Paul Greywater", "Engineering Team Lead", "Greywater Controls", "senior"),
    ("Anya Ridgemont", "Professor and Director of Graduate Studies", "Indiana University", "senior"),
]


class Meter:
    """Counts tokens and searches for every model call the app makes, plus our
    own (Tavily) searches and the pages fetched."""

    def __init__(self, llm):
        self.llm = llm
        self.real = llm._anthropic.messages.create
        self.rows = []
        self.cache = []             # (cache read, cache write) per call, for --batch
        self.tavily = 0
        self.pages = 0

    async def create(self, **kw):
        msg = await self.real(**kw)
        u = msg.usage
        searches = getattr(getattr(u, "server_tool_use", None), "web_search_requests", 0) or 0
        self.rows.append((kw.get("model"), u.input_tokens, u.output_tokens, searches))
        self.cache.append((getattr(u, "cache_read_input_tokens", 0) or 0,
                           getattr(u, "cache_creation_input_tokens", 0) or 0))
        return msg

    def install(self):
        self.llm._anthropic.messages.create = self.create
        from app import search_pool
        from app.nodes.agents.outreach import pages
        real_search, real_fetch = search_pool.tavily.web_search, pages.fetch_page

        async def search(*a, **kw):
            self.tavily += 1
            return await real_search(*a, **kw)

        async def fetch(*a, **kw):
            self.pages += 1
            return await real_fetch(*a, **kw)

        search_pool.tavily.web_search = search
        pages.fetch_page = fetch

    def take(self) -> tuple[str, float]:
        rows, self.rows = self.rows, []
        cache, self.cache = self.cache, []
        tavily, self.tavily = self.tavily, 0
        fetched, self.pages = self.pages, 0
        # Cached tokens at their own rates (app/costs.py); input_tokens is the uncached rest.
        cost = sum((price(m, input_tokens=i, output_tokens=o, cache_read=r, cache_write=c) or 0.0) + s * 0.01
                   for (m, i, o, s), (r, c) in zip(rows, cache)) + tavily * 0.01
        tin = sum(r[1] for r in rows)
        tout = sum(r[2] for r in rows)
        srch = sum(r[3] for r in rows)
        read = sum(r for r, _ in cache)
        cached = f", {read} cache read" if read else ""
        return (f"{len(rows)} model call(s), {tin} in{cached}, {tout} out, {srch} Anthropic + {tavily} Tavily "
                f"search(es), {fetched} page fetch(es)"), cost


def header(title: str) -> None:
    print(f"\n{'=' * 68}\n{title}\n{'=' * 68}")


def show(obj, limit=30) -> None:
    lines = json.dumps(obj, indent=2, ensure_ascii=False).splitlines()
    for line in lines[:limit]:
        print("    " + line)
    if len(lines) > limit:
        print("    ...")


async def progress(event: dict) -> None:
    if event.get("type") == "progress":
        print(f"  [{event.get('status')}] {event.get('label')}")


async def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--goal", default=GOAL)
    parser.add_argument("--name", help="research this person instead of running a shortlist")
    parser.add_argument("--org", default="")
    parser.add_argument("--url", default="")
    parser.add_argument("--voice", default="warm", choices=["formal", "warm", "direct", "humble"])
    parser.add_argument("--purpose", default="research",
                        choices=["research", "informational", "internship", "mentorship"])
    parser.add_argument("--batch", metavar="GOAL", help="run the batch for this goal instead")
    parser.add_argument("--reach", action="store_true", help="check 40 people's reach with the real model instead")
    parser.add_argument("--ask", default="research", choices=["call", "shadow", "research"],
                        help="what the student would ask for (--batch; it sets the purpose)")
    parser.add_argument("--age", default="16_17", choices=["under_16", "16_17", "18_plus"])
    parser.add_argument("--thin", action="store_true", help="--batch on a record with nothing on it")
    parser.add_argument("--picks", type=int, default=10, help="how many candidates the batch drafts (default 10, at most 50)")
    parser.add_argument("--choice", default="suggested", choices=["suggested", "person", "inbox"],
                        help="person or inbox for organizations (default: Beaker's suggestion)")
    args = parser.parse_args()
    if args.reach:
        return await reach_check()
    if args.batch:
        return await batch(args)

    import app.llm as llm
    from app.nodes.agents.outreach import draft, graph, research, voices

    meter = Meter(llm)
    meter.install()
    problems, costs = [], {}

    target = {"name": args.name, "organization": args.org, "url": args.url} if args.name else None
    if not target:
        header(f"1. Shortlist for a goal\n   {args.goal}")
        people = await research.find_people(args.goal, record_text=RECORD, emit=progress)
        line, costs["shortlist"] = meter.take()
        print(f"  cost          : {line}  (${costs['shortlist']:.4f})")
        if people is None:
            problems.append("shortlist: the search failed (the student's try would be given back)")
            return report(problems, costs)
        if not people:
            problems.append("shortlist: searched, but nobody survived the filters")
            return report(problems, costs)
        show(people)
        pick = people[0]
        target = {"name": pick["name"], "organization": pick.get("organization") or "",
                  "url": pick.get("source_url") or ""}

    header(f"2. Researching {target['name']}")
    found = await research.research_person(target, emit=progress)
    line, costs["research"] = meter.take()
    print(f"  cost          : {line}  (${costs['research']:.4f})")
    if not found or found.get("status") != "found":
        problems.append(f"research: {found.get('status') if found else 'failed'}")
        show(found or {})
        return report(problems, costs)
    show({k: found.get(k) for k in ("person", "facts", "verified_email", "email_source_url")})
    if not found.get("verified_email"):
        print("  NOTE: no address was verified on a page; the student would paste one or open the source.")

    header(f"3. First email ({args.voice}, {args.purpose}, brief)")
    try:
        written = await graph.write_reviewed_draft(research=found, record_text=RECORD, student_name="Ada Chen",
                                          grade="They are in grade 11.", purpose=args.purpose, voice=args.voice,
                                          length="brief", student_note=NOTE, answer=None, allow_question=False,
                                          emit=progress)
    except draft.DraftFailed as exc:
        line, costs["draft"] = meter.take()
        problems.append(f"draft: failed ({exc.message})")
        return report(problems, costs)
    line, costs["draft"] = meter.take()
    print(f"  cost          : {line}  (${costs['draft']:.4f})")
    print(f"\n  Subject: {written['subject']}\n")
    for para in written["body"].split("\n"):
        print("    " + para)
    print(f"\n  {draft.word_count(written['body'])} words; claims:")
    show(written["claims"], limit=20)
    print("  Facts to verify:")
    show(written["facts_to_verify"], limit=12)
    for issue in draft.email_problems(written["subject"], written["body"], max_words=voices.MAX_WORDS):
        problems.append(f"draft: {issue}")
    if "—" in written["subject"] + written["body"]:
        problems.append("draft: an em dash reached the email")
    if not written["claims"]:
        problems.append("draft: no claim about the recipient is tied to a source")

    header("4. Rewrite: shorter (no search)")
    try:
        shorter = await draft.rewrite_draft(research=found, record_text=RECORD, student_name="Ada Chen",
                                            subject=written["subject"], body=written["body"], style="shorter",
                                            purpose=args.purpose, voice=args.voice)
        line, costs["rewrite"] = meter.take()
        print(f"  cost          : {line}  (${costs['rewrite']:.4f})")
        print(f"  {draft.word_count(written['body'])} words -> {draft.word_count(shorter['body'])} words")
    except draft.DraftFailed as exc:
        meter.take()
        problems.append(f"rewrite: failed ({exc.message})")

    header("5. Follow-up after 12 days (no search)")
    try:
        follow = await draft.write_followup(research=found, student_name="Ada Chen", subject=written["subject"],
                                            body_sent=written["body"], days_since=12)
        line, costs["followup"] = meter.take()
        print(f"  cost          : {line}  (${costs['followup']:.4f})")
        for para in follow.split("\n"):
            print("    " + para)
    except draft.DraftFailed as exc:
        meter.take()
        problems.append(f"follow-up: failed ({exc.message})")

    return report(problems, costs)


async def reach_check() -> int:
    """40 people through reach.judge_reach and the rules, and the misses."""
    import app.llm as llm
    from app.nodes.agents.outreach import match, reach

    meter = Meter(llm)
    meter.install()
    gate = asyncio.Semaphore(6)

    async def one(name, title, organization):
        async with gate:
            word = await reach.judge_reach({"name": name, "title": title, "organization": organization}, [])
        return word, match.settle_reach(word, title=title, organization=organization)

    header("Reach: 15 famous people, 25 ordinary (made-up) ones")
    people = [(*p, "out_of_reach") for p in FAMOUS] + ORDINARY
    got = await asyncio.gather(*[one(*p[:3]) for p in people])
    problems = []
    for (name, title, organization, wanted), (word, settled) in zip(people, got):
        miss = settled != wanted
        print(f"  {'MISS' if miss else 'ok  '} {name}, {title or '(no title)'}, {organization or '(none)'}: "
              f"model {word}, settled {settled}" + (f", expected {wanted}" if miss else ""))
        if word is None:
            problems.append(f"{name}: no answer from the model")
        elif miss:
            problems.append(f"{name}: {settled}, expected {wanted}")
    line, cost = meter.take()
    print(f"\n  cost          : {line}  (${cost:.4f})")
    return report(problems, {"reach": cost}, {})


async def batch(args) -> int:
    """One goal through the batch: discovery, each pick's pages, and the
    drafts, with the time and cost of each stage."""
    import time

    import app.llm as llm
    from app.nodes.agents.outreach import discover, draft, facts, match, voices

    meter = Meter(llm)
    meter.install()
    problems, costs, times = [], {}, {}
    parallel = 6                                # service.DRAFT_PARALLEL
    record_text, record = (THIN_RECORD, THIN_ROWS) if args.thin else (RECORD, RECORD_ROWS)
    purpose = voices.purpose_of(args.ask)

    header(f"1. Discovery\n   {args.batch}")
    started = time.monotonic()
    result = await discover.discover(args.batch, record_text=record_text, record=record, ask=args.ask,
                                     age_band=args.age, exclude={"names": set(), "emails": set()}, emit=progress)
    times["discovery"] = time.monotonic() - started
    line, costs["discovery"] = meter.take()
    print(f"  cost          : {line}  (${costs['discovery']:.4f}, {times['discovery']:.1f} s)")
    if times["discovery"] > discover.FIND_DEADLINE:
        problems.append(f"discovery: {times['discovery']:.0f} s, past the {discover.FIND_DEADLINE:.0f} s the app allows")
    if result is None:
        problems.append("discovery: the search failed (the find would be given back)")
        return report(problems, costs, times)
    found = result["candidates"]
    levels = {level: sum(1 for c in found if c["reach"] == level) for level in ("approachable", "senior")}
    print(f"  depth         : {result['depth']}" + (f" ({', '.join(result['depth_items'])})" if result["depth_items"] else ""))
    print(f"  people        : {len(found)} ({levels['approachable']} approachable, {levels['senior']} senior), "
          f"{result['left_out']} left out as out of reach, "
          f"{len({c['org_domain'] for c in found})} site(s), {len({c['unit_key'] for c in found})} department(s)")
    for p in result["programs"]:
        print(f"  program       : {p['name']}, {p['organization']} ({p['ages'] or 'no ages given'}; "
              f"{p['deadline'] or 'no deadline given'}) {p['url']}")
    if len(found) < discover.FIND_KEEP_MIN:
        problems.append(f"discovery: only {len(found)} candidate(s) (the find would be given back)")
        if not found:
            return report(problems, costs, times)
    elif len(found) < discover.FIND_MIN:
        print(f"  NOTE: fewer than the {discover.FIND_MIN} a find aims for. The list is never padded.")
    for c in found:
        who = c["name"] or c["organization"]
        extra = f"  [org, suggests {c['suggest']}: {c['suggest_reason']}]" if c["kind"] == "org" else ""
        where = ", ".join(x for x in (c["lab"], c["unit"], c["organization"]) if x)
        print(f"  {c['index']:>2}. [{c['reach']}, {c['role']}] {who}, {c['title'] or '(no title)'}, {where} "
              f"({c['org_domain']}){extra}")
        print(f"      {c['why']}")
    ticked = match.default_picks(found, max(1, min(args.picks, 50)))
    picks = [c for c in found if c["index"] in ticked]
    allowed = match.allowed_reach(result["depth"])

    header(f"2. Reading {len(picks)} pick(s)' pages ({parallel} at a time)")
    gate = asyncio.Semaphore(parallel)

    async def research_one(c):
        choice = c["suggest"] if args.choice == "suggested" else args.choice
        async with gate:
            async def line_of(label, status, n=c["index"]):
                print(f"  [{n}:{status}] {label}")
            return await facts.research_candidate(c, choice=choice, emit_line=line_of, allowed=allowed)

    started = time.monotonic()
    researched = await asyncio.gather(*[research_one(c) for c in picks])
    times["research"] = time.monotonic() - started
    line, costs["research"] = meter.take()
    print(f"  cost          : {line}  (${costs['research']:.4f}, {times['research']:.1f} s)")
    ready = [(c, r) for c, r in zip(picks, researched) if r.get("status") == "found"]
    addresses = [r for _, r in ready if r.get("verified_email")]
    print(f"  {len(ready)} of {len(picks)} found; {len(addresses)} with an address "
          f"({sum(1 for r in addresses if r.get('address_kind') == 'inbox')} team inbox)")
    for c, r in zip(picks, researched):
        if r.get("out_of_reach"):
            print(f"  {c['index']:>2}. out of reach on their own page")
        elif r.get("status") != "found":
            print(f"  {c['index']:>2}. not found: {r.get('message')}")
    if not ready:
        problems.append("research: no pick checked out")
        return report(problems, costs, times)

    header(f"3. Drafting {len(ready)} email(s): the first alone, then {parallel} at a time")

    async def draft_one(n, r):
        try:
            return await draft.write_batch_draft(research=r, record_text=record_text, student_name="Ada Chen",
                                                 grade="11", purpose=purpose, voice=args.voice, length="brief",
                                                 student_note="" if args.thin else NOTE, role=r["role"], variant=n)
        except draft.DraftFailed as exc:
            return exc

    started = time.monotonic()
    first = await draft_one(0, ready[0][1])
    times["first draft"] = time.monotonic() - started
    drafts = [first]
    rest = ready[1:]
    for i in range(0, len(rest), parallel):
        drafts += await asyncio.gather(*[draft_one(n, r) for n, (_, r) in
                                         enumerate(rest[i:i + parallel], start=i + 1)])
    times["drafts"] = time.monotonic() - started
    cache = list(meter.cache)
    line, costs["drafts"] = meter.take()
    print(f"  cost          : {line}  (${costs['drafts']:.4f}, {times['drafts']:.1f} s, first in "
          f"{times['first draft']:.1f} s)")
    if len(cache) > 1 and not any(read for read, _ in cache[1:]):
        problems.append("drafts: no draft after the first read the shared prefix from the cache")
    for (c, r), written in zip(ready, drafts):
        who = r["person"]["name"]
        if isinstance(written, Exception):
            problems.append(f"draft for {who}: failed ({written.message})")
            continue
        print(f"\n  To {who} <{r.get('verified_email') or 'no address found'}>"
              f"{' (team inbox)' if r.get('address_kind') == 'inbox' else ''}")
        print(f"  Subject: {written['subject']}")
        for para in written["body"].split("\n"):
            print("    " + para)
        for issue in draft.email_problems(written["subject"], written["body"], max_words=voices.MAX_WORDS):
            problems.append(f"draft for {who}: {issue}")
        if "\u2014" in written["subject"] + written["body"]:
            problems.append(f"draft for {who}: an em dash reached the email")
        if not written["claims"]:
            problems.append(f"draft for {who}: no claim about the recipient is tied to a source")
    alike = match.shared_flags({r["person"]["name"] + str(n): d["body"] for n, ((_, r), d) in
                                enumerate(zip(ready, drafts)) if not isinstance(d, Exception)},
                               ignore="" if args.thin else NOTE)
    print(f"\n  {len(alike)} draft(s) share a lot with another: " + (
        ", ".join(f"{share:.0%}" for share in alike.values()) or "none"))
    n = sum(1 for d in drafts if not isinstance(d, Exception))
    total = sum(costs.values())
    print(f"\n  {n} draft(s) for ${total:.4f} in {sum(times[k] for k in ('discovery', 'research', 'drafts')):.1f} s "
          f"(stages run one after another here)")
    if n:
        print(f"  per email: ${total / n:.4f}")
    return report(problems, costs, times)


def report(problems: list[str], costs: dict, times: Optional[dict] = None) -> int:
    header("COST")
    for k, v in costs.items():
        print(f"  {k:<10}: ${v:.4f}")
    if times is not None:
        for k, v in times.items():
            print(f"  {k:<12}: {v:.1f} s")
    else:
        one_try = sum(v for k, v in costs.items() if k in ("shortlist", "research", "draft"))
        print(f"  one try (shortlist + research + draft): ${one_try:.4f}")
    header("VERDICT")
    if problems:
        for p in problems:
            print(f"  PROBLEM: {p}")
        return 1
    print("  Every step returned a usable, checked result.")
    return 0


if __name__ == "__main__":
    if not preflight():
        sys.exit(1)
    sys.exit(asyncio.run(main()))
