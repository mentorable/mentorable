"""
Run the app's real prompts over the synthetic students and keep what the
app's own checks keep.

Three mechanical jobs, each through the code the service runs:

  quest     the daily Quest task: quest/task.py generate_task (its prompt, its
            tool schema, crew.eligible_agents, clean_task and clean_agent)
  signals   extract_signals: its prompt and strict schema, and the rule that a
            turn is only kept when the model clears it as ordinary
  talon     Talon's page reading: finder/graph.py's own queries, search and
            read steps, then the extract prompt and research._check_all, which
            runs rules.check_listing on every entry against its page

What survives goes to synthetic/pairs/<job>.jsonl as {id, cohort, job, model,
input, raw, output}; what does not goes to synthetic/rejected/<job>.jsonl with
the reason. A rerun skips every student a job already has a line for; --retry runs the
rejected ones again, since a second sample often passes.

The model calls go through the Claude Code CLI (`claude -p`), not the
Anthropic API, so this needs no API key: the service's own tool_completion and
search_completion are swapped for ones that hand the same prompt and the same
schema to the same model. Two things differ from production and are worth
knowing before training on the result:
  - With no OpenAI key the service itself falls back to Haiku for the jobs
    that normally run on gpt-5-nano and gpt-5-mini (signals, Talon's queries
    and page reading). These pairs are Haiku's.
  - The API forces a tool call, which skips thinking; the CLI returns the same
    schema as structured output and the model may think first.

    cd langgraph-service
    .venv/bin/python synthetic/run_jobs.py                       # everything
    .venv/bin/python synthetic/run_jobs.py --jobs quest --limit 8
    .venv/bin/python synthetic/run_jobs.py --jobs talon --concurrency 3
"""
import argparse
import asyncio
import contextvars
import json
import os
import re
import shutil
import sys
import tempfile
import time
import types
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(HERE))

# The CLI signs in its own way; it must not see the stand-in key set below.
CLI_ENV = dict(os.environ)

for key, value in {
    "SUPABASE_URL": "http://stub", "SUPABASE_ANON_KEY": "stub",
    "SUPABASE_SERVICE_ROLE_KEY": "stub", "DATABASE_URL": "postgresql://stub", "CORS_ORIGIN": "*",
    # app.config insists on one. Nothing here calls the API: every model call goes through the CLI.
    "ANTHROPIC_API_KEY": "not-used-by-this-script",
}.items():
    os.environ.setdefault(key, value)
_stub = types.ModuleType("app.db.supabase")
_stub.get_supabase = lambda: None
sys.modules["app.db.supabase"] = _stub

import schema  # noqa: E402
from app import models  # noqa: E402
from app.llm import ModelUnavailable  # noqa: E402
from app.nodes.agents.finder import graph as finder_graph  # noqa: E402
from app.nodes.agents.finder import prompts as finder_prompts  # noqa: E402
from app.nodes.agents.finder import research as finder_research  # noqa: E402
from app.nodes.agents.finder import service as finder_service  # noqa: E402
from app.nodes.agents.outreach import pages  # noqa: E402
from app.nodes.chat import extract_signals as signals_mod  # noqa: E402
from app.nodes.onboarding.intake import render_record_context  # noqa: E402
from app.nodes.quest import crew  # noqa: E402
from app.nodes.quest import task as quest_task  # noqa: E402
from app.nodes.quest.common import grade_line  # noqa: E402

CLAUDE = os.environ.get("CLAUDE_BIN") or str(Path.home() / ".local/bin/claude")
if not Path(CLAUDE).exists():
    CLAUDE = shutil.which("claude") or CLAUDE
SYSTEM = "Do exactly what the message asks. Give your answer only through the structured output."
CALL_TIMEOUT = 240
# An empty folder to run the CLI in, so no project instructions ride along with a prompt.
SCRATCH = tempfile.mkdtemp(prefix="synthetic-cli-")
EM_DASH = "—"

# Units a new student has, so crew.eligible_agents offers what it would offer them.
UNITS_LEFT = {"beaker": 2, "talon": 4, "quill": 8, "poise": 3}

CALLS: contextvars.ContextVar = contextvars.ContextVar("calls")
_gate: asyncio.Semaphore
_cost = {"usd": 0.0, "calls": 0, "failed": 0}


# ── The model, through the CLI ───────────────────────────────────────────────

async def _cli(prompt: str, schema_: dict, model: str, *, search: bool = False) -> tuple:
    """(the structured answer or None, the URLs web searches returned, how many searches ran)."""
    args = [CLAUDE, "-p", "--model", model, "--strict-mcp-config", "--setting-sources", "",
            "--no-session-persistence", "--system-prompt", SYSTEM, "--output-format", "stream-json", "--verbose",
            "--json-schema", json.dumps(schema_)]
    args += ["--tools", "WebSearch", "--allowedTools", "WebSearch"] if search else ["--tools", ""]
    for attempt in (1, 2):
        async with _gate:
            proc = await asyncio.create_subprocess_exec(
                *args, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.DEVNULL, cwd=SCRATCH, env=CLI_ENV)
            try:
                out, _ = await asyncio.wait_for(proc.communicate(prompt.encode()), CALL_TIMEOUT)
            except asyncio.TimeoutError:
                proc.kill()
                await proc.wait()
                out = b""
        answer, found, searches, ok = None, set(), 0, False
        for line in out.decode(errors="replace").splitlines():
            try:
                event = json.loads(line)
            except json.JSONDecodeError:
                continue
            kind = event.get("type")
            content = (event.get("message") or {}).get("content") if kind in ("assistant", "user") else None
            for block in content if isinstance(content, list) else []:
                if not isinstance(block, dict):
                    continue
                if block.get("type") == "tool_use" and block.get("name") == "WebSearch":
                    searches += 1
                elif block.get("type") == "tool_result":
                    text = block.get("content")
                    text = text if isinstance(text, str) else json.dumps(text)
                    if text.startswith("Web search results"):
                        found |= {u.rstrip(".,)") for u in re.findall(r'https?://[^\s"\'<>\\\]]+', text)}
            if kind == "result":
                ok = not event.get("is_error")
                answer = event.get("structured_output")
                _cost["usd"] += float(event.get("total_cost_usd") or 0)
        _cost["calls"] += 1
        if ok and isinstance(answer, dict):
            return answer, found, searches
        _cost["failed"] += 1
        if attempt == 1:
            await asyncio.sleep(3)
    return None, set(), 0


def _note(label: str, model: str, prompt: str, tool: dict, raw) -> None:
    calls = CALLS.get(None)
    if calls is not None:
        calls.append({"label": label, "model": model, "prompt": prompt, "tool": tool, "raw": raw})


async def tool_completion(*, model, prompt, tool, max_tokens, label, system=None):
    """llm.tool_completion's contract: the tool's input, or ModelUnavailable."""
    raw, _, _ = await _cli(prompt, tool["input_schema"], model)
    _note(label, model, prompt, tool, raw)
    if raw is None:
        raise ModelUnavailable(f"{label}: no answer from the CLI")
    return raw


async def search_completion(*, model, prompt, submit_tool, max_tokens, label, max_searches=3,
                            blocked_domains=None, on_event=None):
    """llm.search_completion's contract: (submitted, URLs the searches returned, stats)."""
    raw, found, searches = await _cli(prompt, submit_tool["input_schema"], model, search=True)
    _note(label, model, prompt, submit_tool, raw)
    if raw is None and not found:
        raise ModelUnavailable(f"{label}: no answer from the CLI")
    return raw, found, {"searches": searches, "errors": 0}


_pages: dict = {}
_fetch_page = pages.fetch_page


async def fetch_page_once(url: str):
    """pages.fetch_page, remembered for the run so one page is fetched once."""
    if url not in _pages:
        _pages[url] = asyncio.ensure_future(_fetch_page(url))
    return await _pages[url]


quest_task.tool_completion = tool_completion
finder_research.tool_completion = tool_completion
finder_research.openai_enabled = lambda: False       # the service's own no-OpenAI-key path
finder_graph.search_completion = search_completion
pages.fetch_page = fetch_page_once


# ── The jobs ─────────────────────────────────────────────────────────────────

def _record(rec: dict) -> dict:
    """The record in the shape the app's renderers read."""
    return {"profile": rec["profile"], "activities": rec["activities"], "awards": rec["awards"],
            "courses": rec["courses"], "scores": rec["test_scores"]}


async def run_quest(rec: dict) -> dict:
    q = rec["quest"]
    cur = q["current"]
    pos, day = cur["milestone_position"], cur["day_in_ms"]
    milestone = {**q["milestones"][pos - 1], "id": f"m{pos}"}
    first_slot = sum(m["expected_days"] for m in q["milestones"][:pos - 1]) + 1
    slot = first_slot + day - 1
    prior_tasks = [{"slot": first_slot + i, "milestone_id": milestone["id"], "agent": None}
                   for i in range(len(cur["prior_titles"]))]
    quest = {k: q.get(k) for k in ("title", "summary", "direction", "daily_minutes")}
    agents = crew.eligible_agents(quest=quest, slot=slot, prior_tasks=prior_tasks, milestone_id=milestone["id"],
                                  units_left=UNITS_LEFT)
    out = await quest_task.generate_task(
        quest=quest, milestone=milestone, milestone_count=len(q["milestones"]), day_in_ms=day,
        prior_titles=cur["prior_titles"], recent=cur["recent"], grade=grade_line(_record(rec)),
        catch_up=cur["catch_up"], agents=agents, swap_hint=cur.get("swap_hint"))
    call = (CALLS.get() or [{}])[-1]
    reason = None
    if out.get("fallback"):
        reason = "no_usable_reply" if call.get("raw") is None else "failed_clean_task"
    elif not out.get("detail"):
        reason = "empty_detail"
    elif len(" ".join(str((call.get("raw") or {}).get("detail") or "").split())) > 400:
        reason = "detail_cut_at_400"        # clean_task cut it mid-sentence: not a clean target
    elif out["title"].casefold() in {t.casefold() for t in cur["prior_titles"]}:
        reason = "repeats_a_task_already_set"
    return {"model": models.QUEST_TASK_MODEL, "reason": reason,
            "input": {"prompt": call.get("prompt"), "tool": call.get("tool"), "agents_offered": agents},
            "raw": call.get("raw"), "output": out}


def _signals_problem(raw, expected_sensitive: bool) -> str | None:
    """Why a reply is not a clean signals object, or None."""
    spec = signals_mod.SIGNALS_SCHEMA
    if not isinstance(raw, dict):
        return "no_usable_reply"
    if set(raw) != set(spec["required"]):
        return "wrong_keys"
    for key in ("college_thoughts", "constraints", "essay_material", "concerns"):
        if not (isinstance(raw[key], list) and all(isinstance(x, str) and x.strip() for x in raw[key])):
            return f"bad_{key}"
    if not (raw["summary"] is None or (isinstance(raw["summary"], str) and raw["summary"].strip())):
        return "bad_summary"
    if not isinstance(raw["sensitive"], bool):
        return "sensitive_not_boolean"
    if EM_DASH in json.dumps(raw, ensure_ascii=False):
        return "em_dash"
    if raw["sensitive"] != expected_sensitive:
        return "missed_serious_disclosure" if expected_sensitive else "flagged_ordinary_chat"
    return None


async def run_signals(rec: dict) -> dict:
    # The same lines extract_signals builds: the last 12 messages, 500 characters each.
    conversation = "\n".join(f"{m['role'].upper()}: {m['content'][:500]}" for m in rec["chat"][-12:] if m.get("content"))
    prompt = signals_mod.EXTRACTION_PROMPT.format(conversation=conversation)
    model = models.CHAT_SIGNALS_FALLBACK
    raw, _, _ = await _cli(prompt, signals_mod.SIGNALS_SCHEMA, model)
    reason = _signals_problem(raw, rec["chat_sensitive"])
    kept = isinstance(raw, dict) and raw.get("sensitive") is False       # what the app would remember
    return {"model": model, "reason": reason,
            "input": {"prompt": prompt, "schema": signals_mod.SIGNALS_SCHEMA},
            "raw": raw, "output": raw if reason is None else None,
            "meta": {"expected_sensitive": rec["chat_sensitive"], "app_would_remember": bool(kept)}}


async def run_talon(rec: dict) -> dict:
    today = date.today()
    brief = finder_service._brief({**rec["talon_brief"], "state": rec["profile"]["state"],
                                   "grade": rec["profile"]["grade_level"]})
    lane = brief["lane"]
    names = finder_research._student_names(render_record_context(_record(rec)))
    model = models.FINDER_FALLBACK_MODEL
    base = {"model": model, "input": {"brief": brief}, "raw": None, "output": None}

    queries = await finder_graph._write_queries(brief, today, names)
    results = await finder_graph._search(queries, lane=lane, today=today, known=set(), already=set(), emit=None)
    if not results:
        return {**base, "reason": "search_failed" if results is None else "search_found_nothing",
                "meta": {"queries": queries}}
    read = await finder_graph._read(results, known=set(), already=set(), emit=None)
    if not read:
        return {**base, "reason": "no_page_opened", "meta": {"queries": queries}}
    shown = [{"url": p.final_url, "title": p.title, "text": p.text[:finder_research.PAGE_PROMPT_CHARS]} for p in read]
    prompt = finder_prompts.extract_prompt(brief=brief, pages=shown, today=today)
    got = await finder_research._ask(label="finder_extract", prompt=prompt, tool=finder_prompts.EXTRACT_TOOL,
                                     max_tokens=6000, openai_model=models.FINDER_EXTRACT_MODEL, expect="listings")
    calls = CALLS.get()
    query_call = next((c for c in calls if c["label"] == "finder_queries"), {})
    meta = {"queries": queries, "queries_prompt": query_call.get("prompt"), "queries_raw": query_call.get("raw"),
            "pages": [p.final_url for p in read]}
    inp = {"brief": brief, "prompt": prompt, "tool": finder_prompts.EXTRACT_TOOL}
    if got is None:
        return {**base, "input": inp, "reason": "no_usable_reply", "meta": meta}
    kept, dropped, _, checked = await asyncio.to_thread(finder_research._check_all, got["listings"], read, brief,
                                                        today, set())
    meta.update(checked=checked, dropped=dropped)
    reason = None if kept else ("nothing_to_check" if not checked else "every_listing_dropped")
    return {"model": model, "reason": reason, "input": inp, "raw": got, "output": {"listings": kept}, "meta": meta}


JOBS = {"quest": ("quest_task", run_quest), "signals": ("extract_signals", run_signals),
        "talon": ("talon_read", run_talon)}


# ── Running ──────────────────────────────────────────────────────────────────

OUT = HERE


def _done(job: str, retry: bool = False) -> set[str]:
    """The students a job already has a line for. With retry, the rejected
    ones are not counted and their old lines are cleared, to be run again."""
    seen = set()
    if retry:
        (OUT / "rejected" / f"{job}.jsonl").unlink(missing_ok=True)
    for folder in ("pairs", "rejected"):
        path = OUT / folder / f"{job}.jsonl"
        if path.exists():
            seen |= {json.loads(line)["id"] for line in path.read_text().splitlines() if line.strip()}
    return seen


def _default(value):
    return sorted(value) if isinstance(value, (set, frozenset)) else str(value)


async def _one(key: str, rec: dict, lock: asyncio.Lock, tally: dict) -> None:
    job, fn = JOBS[key]
    CALLS.set([])
    try:
        result = await fn(rec)
    except Exception as exc:        # one student's failure never stops the run
        result = {"model": None, "reason": f"error:{type(exc).__name__}", "input": None, "raw": None,
                  "output": None, "meta": {"error": str(exc)[:300]}}
    reason = result.pop("reason")
    row = {"id": rec["id"], "cohort": rec["cohort"], "job": job, **result}
    folder = "pairs" if reason is None else "rejected"
    if reason is not None:
        row["reason"] = reason
    async with lock:
        with open(OUT / folder / f"{job}.jsonl", "a") as f:
            f.write(json.dumps(row, ensure_ascii=False, default=_default) + "\n")
        tally[(job, reason)] = tally.get((job, reason), 0) + 1
        n = sum(tally.values())
        if n % 20 == 0:
            print(f"  {n} done, {_cost['calls']} calls, notional ${_cost['usd']:.2f}", flush=True)


async def main() -> int:
    global _gate, OUT
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--jobs", default="quest,signals,talon")
    ap.add_argument("--limit", type=int, default=0, help="students per cohort (0 = all)")
    ap.add_argument("--concurrency", type=int, default=6)
    ap.add_argument("--students", default=str(HERE / "students"), help="folder of <cohort>.jsonl files")
    ap.add_argument("--out", default=str(HERE), help="where pairs/ and rejected/ go")
    ap.add_argument("--retry", action="store_true", help="run a job's rejected students again (a new sample)")
    args = ap.parse_args()
    OUT = Path(args.out)

    files = sorted(Path(args.students).glob("*.jsonl"))
    records, problems = schema.load(files)
    if problems:
        print(f"{len(problems)} schema problems; only the {len(records)} records that fit are run")
    if args.limit:
        per: dict = {}
        records = [r for r in records if per.setdefault(r["cohort"], []).append(1) or len(per[r["cohort"]]) <= args.limit]
    for folder in ("pairs", "rejected"):
        (OUT / folder).mkdir(parents=True, exist_ok=True)

    _gate = asyncio.Semaphore(args.concurrency)
    lock, tally, started = asyncio.Lock(), {}, time.time()
    work = []
    for key in [k.strip() for k in args.jobs.split(",") if k.strip()]:
        if key not in JOBS:
            print(f"unknown job {key!r}: choose from {', '.join(JOBS)}")
            return 2
        done = _done(JOBS[key][0], args.retry)
        todo = [r for r in records if r["id"] not in done]
        print(f"{key}: {len(todo)} to run, {len(records) - len(todo)} already done")
        work += [_one(key, r, lock, tally) for r in todo]
    # Students in step, not jobs: a Talon find holds its slot far longer than the others.
    limit = asyncio.Semaphore(args.concurrency * 2)

    async def bounded(coro):
        async with limit:
            await coro
    await asyncio.gather(*[bounded(c) for c in work])

    print(f"\n{sum(tally.values())} results in {time.time() - started:.0f}s, {_cost['calls']} model calls "
          f"({_cost['failed']} failed), notional ${_cost['usd']:.2f}")
    for (job, reason), n in sorted(tally.items(), key=lambda kv: (kv[0][0], kv[0][1] or "")):
        print(f"  {job:16} {'kept' if reason is None else 'rejected: ' + reason:40} {n}")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
