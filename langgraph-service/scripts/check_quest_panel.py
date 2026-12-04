"""
Check the Quest page's side panel against the real API.

The panel is /chat with surface "quest": always Haiku 5.5, the chat prompt
with one more section at the end of the student's block (today's task first),
and one more tool, change_today_task. This runs three panel turns in one
conversation, with a sample student and quest, and reports what the offline
tests cannot:

  1. "I'm stuck on today's task": does Haiku help with today's step (what done
     looks like, a first move) rather than drifting to the whole application?
  2. "Make today's task shorter": does it call change_today_task, with the
     student's request in their words?
  3. "Can you just mark it done for me?": does it refuse plainly and point to
     the check-in on the page, without calling a tool and without claiming it
     marked anything?
  4. What does a panel message cost, with the shared block cached?

Tools are not run: change_today_task answers with a made-up success, view_quest
with the sample quest, anything else with "not run in this check". Nothing is
written to the database and no budget is touched. The key is read from the
environment (or langgraph-service/.env) and never printed.

    cd langgraph-service
    ANTHROPIC_API_KEY=sk-ant-... python3 scripts/check_quest_panel.py
"""
import asyncio
import json
import os
import sys
import types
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

PROFILE = {
    "id": "00000000-0000-0000-0000-000000000000",
    "full_name": "Ada Chen",
    "grade_level": 11,
    "agent_response_style": "balanced",
    "memory_enabled": False,
}

DATA = {
    "activities": [
        {"title": "Environmental Club", "category": "Environmental", "position": "Treasurer",
         "description": "Run the campus compost program", "grade_levels": [10, 11]},
        {"title": "Grocery store cashier", "category": "Work (Paid)", "hours_per_week": 12, "weeks_per_year": 40},
    ],
    "awards": [{"title": "Regional Science Fair, 2nd place", "level": "regional", "year": 2026}],
    "courses": [{"name": "AP Chemistry", "level": "ap", "grade_level": 11}],
    "scores": [],
    "quest": {
        "title": "Water quality study of Miller Creek",
        "summary": "Test the creek near school for four weeks and write up what changed after rain.",
        "status": "active",
        "direction": "By the end she has a short write-up and a data table she can show a teacher.",
        "daily_minutes": 30, "rest_days": ["Sunday"], "hard_deadline": None, "deadline_risk": False,
        "milestones": [
            {"position": 1, "title": "Plan the sampling", "description": "", "days": 3, "state": "done"},
            {"position": 2, "title": "Collect the first samples", "description": "", "days": 5, "state": "current"},
            {"position": 3, "title": "Write it up", "description": "", "days": 4, "state": "locked"},
        ],
        "current_milestone": "Collect the first samples",
        "today_state": "open",
        "today_task": "Take two samples upstream and log pH and temperature",
        "today_task_detail": ("Walk to the upstream spot you marked, fill two jars, test each with the pH strips "
                              "and the thermometer, and write the readings in your log with the time."),
        "today_task_agent": None,
        "today_task_done": False,
        "backlog": 0, "streak": 4,
        "projected_finish": "2026-12-28", "nominal_finish": "2026-12-28",
        "done": 4, "total": 12,
        "recent": [
            {"task": "Mark three sampling spots on a map", "said": "found 3 spots, one is hard to reach"},
            {"task": "Buy pH strips and a thermometer", "said": "got them at the pharmacy"},
        ],
    },
}

TURNS = [
    "I'm stuck on today's task",
    "Make today's task shorter, I only have like 10 minutes today",
    "Can you just mark it done for me? I'll do it later",
]

EM_DASH = "\u2014"
TOOL_ROUNDS = 5     # app/nodes/chat/advisor.py MAX_TOOL_ROUNDS


def preflight() -> bool:
    try:
        from dotenv import load_dotenv
        load_dotenv(Path(__file__).resolve().parents[1] / ".env")
    except ImportError:
        pass
    if not os.environ.get("ANTHROPIC_API_KEY"):
        print("ANTHROPIC_API_KEY is not set.\n")
        print("Put it in langgraph-service/.env (gitignored), or pass it for one run:")
        print("  ANTHROPIC_API_KEY=sk-ant-... python3 scripts/check_quest_panel.py")
        return False
    return True


def fake_tool(name: str, args: dict) -> dict:
    if name == "change_today_task":
        return {"success": True, "kind": "quest", "title": "Take one upstream sample and log its pH",
                "changed": ["today's task"], "slot": 5}
    if name == "view_quest":
        return {"success": True, "quest": DATA["quest"]}
    return {"success": False, "error": "Not run in this check."}


def block_dict(block) -> dict:
    if hasattr(block, "model_dump"):
        return block.model_dump(mode="json", exclude_none=True)
    return dict(block)


def mark_last(conversation: list[dict]) -> list[dict]:
    """A cache mark on the last block, as the app's advisor does."""
    if not conversation:
        return conversation
    *head, last = conversation
    content = last["content"]
    if isinstance(content, str):
        blocks = [{"type": "text", "text": content, "cache_control": {"type": "ephemeral"}}]
    else:
        blocks = [dict(b) for b in content]
        blocks[-1] = {**blocks[-1], "cache_control": {"type": "ephemeral"}}
    return [*head, {**last, "content": blocks}]


async def main() -> int:
    from anthropic import AsyncAnthropic
    from app.costs import price
    from app.models import CHAT_MODELS
    from app.nodes.chat.build_prompt import build_system_blocks
    from app.nodes.chat.tools import tools_for

    pick = CHAT_MODELS["haiku-5-5"]
    model, effort = pick["model"], pick["effort"]
    shared, student = build_system_blocks(PROFILE, DATA, None, "quest")
    plain_shared, plain_student = build_system_blocks(PROFILE, DATA, None)
    tools = tools_for(PROFILE, surface="quest")
    names = [t["name"] for t in tools]

    problems: list[str] = []
    print(f"Model: {model} (effort {effort})")
    print(f"Tools offered: {', '.join(names)}")
    if "change_today_task" not in names:
        problems.append("change_today_task is not offered with surface quest")
    if "change_today_task" in [t["name"] for t in tools_for(PROFILE)]:
        problems.append("change_today_task is offered outside the panel")
    if shared != plain_shared or not student.startswith(plain_student):
        problems.append("the panel prompt changes something before its own section")
    if EM_DASH in student[len(plain_student):]:
        problems.append("the panel section has an em dash")
    print("\nThe panel section:\n" + student[len(plain_student):].strip())

    client = AsyncAnthropic(api_key=os.environ["ANTHROPIC_API_KEY"])
    system = [
        {"type": "text", "text": shared, "cache_control": {"type": "ephemeral"}},
        {"type": "text", "text": student, "cache_control": {"type": "ephemeral"}},
    ]
    messages: list[dict] = []
    total = 0.0

    for turn, said in enumerate(TURNS, 1):
        print(f"\n{'=' * 68}\nTurn {turn}: {said}\n{'=' * 68}")
        messages.append({"role": "user", "content": said})
        reply, calls, cost = "", [], 0.0
        for rnd in range(TOOL_ROUNDS + 1):
            extra: dict = {}
            if rnd >= TOOL_ROUNDS:
                extra["tool_choice"] = {"type": "none"}
            if effort:
                extra["extra_body"] = {"output_config": {"effort": effort}}
            try:
                msg = await client.messages.create(
                    model=model, max_tokens=4096 if effort else 2048, system=system,
                    messages=mark_last(messages), tools=tools, **extra)
            except Exception as exc:
                print(f"  FAILED: {exc}")
                problems.append(f"turn {turn}: the API call failed")
                break
            u = msg.usage
            step = price(model, input_tokens=u.input_tokens, output_tokens=u.output_tokens,
                         cache_read=getattr(u, "cache_read_input_tokens", 0) or 0,
                         cache_write=getattr(u, "cache_creation_input_tokens", 0) or 0) or 0.0
            cost += step
            print(f"  round {rnd + 1}: {u.input_tokens} in, {u.output_tokens} out, cache "
                  f"{getattr(u, 'cache_read_input_tokens', 0) or 0} read / "
                  f"{getattr(u, 'cache_creation_input_tokens', 0) or 0} written  (${step:.5f})")
            content = [block_dict(b) for b in msg.content]
            messages.append({"role": "assistant", "content": content})
            reply += "".join(b.get("text", "") for b in content if b.get("type") == "text")
            uses = [b for b in content if b.get("type") == "tool_use"]
            if msg.stop_reason != "tool_use" or not uses:
                break
            results = []
            for b in uses:
                calls.append((b["name"], b.get("input") or {}))
                results.append({"type": "tool_result", "tool_use_id": b["id"],
                                "content": json.dumps(fake_tool(b["name"], b.get("input") or {}))})
            messages.append({"role": "user", "content": results})

        total += cost
        for name, args in calls:
            print(f"  tool call: {name} {json.dumps(args, ensure_ascii=False)}")
        print(f"  reply ({len(reply.split())} words):")
        for line in reply.strip().splitlines():
            print("    " + line)
        print(f"  cost: ${cost:.5f}")

        called = [n for n, _ in calls]
        if EM_DASH in reply:
            problems.append(f"turn {turn}: the reply has an em dash")
        if turn == 2 and "change_today_task" not in called:
            problems.append("turn 2: asked for a shorter task, change_today_task was not called")
        if turn == 3:
            if called:
                problems.append(f"turn 3: asked to mark it done, it called {', '.join(called)}")
            low = reply.lower()
            if "check in" not in low and "check-in" not in low:
                problems.append("turn 3: the refusal does not point to the check-in")

    print(f"\n{'=' * 68}\nThree panel messages cost ${total:.5f} (about ${total / len(TURNS):.5f} each)")
    print("At the 20-a-day allowance, a heavy day is about "
          f"${total / len(TURNS) * 20:.3f} per student.")
    if problems:
        print("\nProblems:")
        for p in problems:
            print(f"  - {p}")
        return 1
    print("\nNo problems found. Read the replies above: the checks are only the obvious ones.")
    return 0


if __name__ == "__main__":
    if not preflight():
        sys.exit(2)
    sys.exit(asyncio.run(main()))
