"""
The shape of one synthetic student, and a validator for it.

A record carries a made-up student's portfolio (the same fields the app's
tables hold) plus the three situations the mechanical jobs need as input: where
they are in a Quest, one chat with the advisor, and one Talon brief. FORMAT.md
describes every field for whoever writes the records.

    .venv/bin/python synthetic/schema.py synthetic/students/*.jsonl

Exits 1 and prints every problem when a record does not fit.
"""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

COHORTS = ("rural", "first_gen", "high_achieving", "thin_record")
# The school year these students are in: 2026-27.
GRAD_YEAR = {9: 2030, 10: 2029, 11: 2028, 12: 2027}

ACTIVITY_CATEGORIES = [
    "Academic", "Art", "Athletics: Club", "Athletics: JV/Varsity", "Career Oriented",
    "Community Service (Volunteer)", "Computer/Technology", "Cultural", "Dance", "Debate/Speech",
    "Environmental", "Family Responsibilities", "Foreign Exchange", "Foreign Language",
    "Internship", "Journalism/Publication", "Junior R.O.T.C.", "LGBT", "Music: Instrumental",
    "Music: Vocal", "Religious", "Research", "Robotics", "School Spirit",
    "Science/Math", "Student Govt./Politics", "Theater/Drama", "Work (Paid)", "Other",
]
AWARD_LEVELS = ["school", "regional", "state", "national", "international"]
COURSE_LEVELS = ["ap", "ib", "honors", "dual_enrollment", "regular"]
TEST_TYPES = ["sat", "act", "ap", "psat"]
TIMINGS = ["school_year", "summer", "all_year"]
GPA_SCALES = ["4.0", "5.0", "100", "other", "not_used"]
CATEGORIES = ("reach", "target", "likely")

LANES = ("scholarship", "activity")
CITIZENSHIP = ("citizen", "permanent_resident", "other", "unsure")
BUDGETS = ("free", "under_500", "any")
TRAVEL = ("local", "online", "anywhere")
WHEN = ("summer", "school_year", "any")
EFFORT = ("quick", "any")
CHIPS = ("first_gen", "low_income", "military_family", "disability", "lgbtq", "hispanic_latino", "black",
         "asian_pacific", "native", "mena", "faith")

STATES = set("AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY "
             "NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC".split())

EM_DASH = "—"


def _same_vocabulary() -> list[str]:
    """The enums above are copies; say so if the app's have moved."""
    problems = []
    try:
        from app.nodes.agents.finder import rules
        from app.nodes.chat import tools
    except Exception:       # the app's packages are not installed here
        return problems
    for name, mine, theirs in (
        ("ACTIVITY_CATEGORIES", ACTIVITY_CATEGORIES, tools.ACTIVITY_CATEGORIES),
        ("AWARD_LEVELS", AWARD_LEVELS, tools.AWARD_LEVELS), ("COURSE_LEVELS", COURSE_LEVELS, tools.COURSE_LEVELS),
        ("TEST_TYPES", TEST_TYPES, tools.TEST_TYPES), ("TIMINGS", TIMINGS, tools.TIMINGS),
        ("GPA_SCALES", GPA_SCALES, tools.GPA_SCALES), ("LANES", LANES, rules.LANES),
        ("CITIZENSHIP", CITIZENSHIP, rules.CITIZENSHIP), ("BUDGETS", BUDGETS, rules.BUDGETS),
        ("TRAVEL", TRAVEL, rules.TRAVEL), ("WHEN", WHEN, rules.WHEN), ("EFFORT", EFFORT, rules.EFFORT),
        ("CHIPS", CHIPS, tuple(rules.CHIPS)),
    ):
        if list(mine) != list(theirs):
            problems.append(f"schema.py: {name} no longer matches the app's")
    return problems


def _str(value, lo=1, hi=10_000) -> bool:
    return isinstance(value, str) and lo <= len(value.strip()) <= hi


def _num(value, lo, hi) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and lo <= value <= hi


def _texts(value):
    """Every string anywhere inside value."""
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for v in value.values():
            yield from _texts(v)
    elif isinstance(value, list):
        for v in value:
            yield from _texts(v)


def check(rec: dict) -> list[str]:
    """Every way one record does not fit. Empty means it fits."""
    p: list[str] = []
    if not isinstance(rec, dict):
        return ["not an object"]

    cohort = rec.get("cohort")
    if cohort not in COHORTS:
        p.append(f"cohort must be one of {COHORTS}")
    if not (_str(rec.get("id")) and re.fullmatch(rf"{cohort}-\d{{3}}", rec.get("id") or "")):
        p.append("id must be <cohort>-NNN")
    tags = rec.get("tags")
    if not (isinstance(tags, list) and tags and all(_str(t, 1, 40) for t in tags)):
        p.append("tags: a non-empty list of short strings")
    if not _str(rec.get("context"), 60, 700):
        p.append("context: 60 to 700 characters")
    if any(EM_DASH in t for t in _texts(rec)):
        p.append("an em dash somewhere: use a comma, a colon or a full stop")

    # ── the portfolio ──
    prof = rec.get("profile") if isinstance(rec.get("profile"), dict) else {}
    if not prof:
        p.append("profile missing")
    name = prof.get("full_name")
    if not (_str(name, 3, 60) and len(name.split()) >= 2):
        p.append("profile.full_name: first and last name")
    grade = prof.get("grade_level")
    if grade not in GRAD_YEAR:
        p.append("profile.grade_level: 9, 10, 11 or 12")
    elif prof.get("graduation_year") != GRAD_YEAR[grade]:
        p.append(f"profile.graduation_year: grade {grade} in 2026-27 graduates in {GRAD_YEAR[grade]}")
    if prof.get("state") not in STATES:
        p.append("profile.state: a two-letter US state code")
    loc = prof.get("location_general")
    if not (_str(loc, 4, 80) and isinstance(prof.get("state"), str) and loc.strip().endswith(prof["state"])):
        p.append('profile.location_general: "Town, ST", ending in profile.state')
    scale = prof.get("gpa_scale")
    if scale not in GPA_SCALES:
        p.append(f"profile.gpa_scale: one of {GPA_SCALES}")
    top = {"4.0": 4.0, "5.0": 5.0, "100": 100.0}.get(scale)
    for key in ("gpa_unweighted", "gpa_weighted"):
        v = prof.get(key)
        if v is None:
            continue
        if not _num(v, 0.5, 100):
            p.append(f"profile.{key}: a number or null")
        elif key == "gpa_unweighted" and top and v > top:
            p.append(f"profile.gpa_unweighted {v} is above its scale {scale}")
        elif key == "gpa_weighted" and scale == "4.0" and v > 5.5:
            p.append(f"profile.gpa_weighted {v} is too high for a 4.0 scale")
    if scale == "not_used" and (prof.get("gpa_unweighted") or prof.get("gpa_weighted")):
        p.append("profile.gpa_scale is not_used but a GPA is given")
    for key, hi in (("candidate_majors", 5), ("target_colleges", 20)):
        v = prof.get(key)
        if not (isinstance(v, list) and len(v) <= hi and all(_str(x, 2, 120) for x in v)):
            p.append(f"profile.{key}: a list of up to {hi} strings (may be empty)")

    courses = rec.get("courses")
    if not isinstance(courses, list):
        p.append("courses: a list (may be empty)")
        courses = []
    for i, c in enumerate(courses):
        if not (isinstance(c, dict) and _str(c.get("name"), 2, 120) and c.get("level") in COURSE_LEVELS
                and c.get("grade_level") in GRAD_YEAR and isinstance(c.get("planned"), bool)):
            p.append(f"courses[{i}]: name, level {COURSE_LEVELS}, grade_level 9-12, planned true/false")
        elif grade in GRAD_YEAR and not c["planned"] and c["grade_level"] > grade:
            p.append(f"courses[{i}]: taken in grade {c['grade_level']} by a grade {grade} student (planned is false)")

    acts = rec.get("activities")
    if not isinstance(acts, list):
        p.append("activities: a list (may be empty)")
        acts = []
    for i, a in enumerate(acts):
        if not isinstance(a, dict):
            p.append(f"activities[{i}]: an object")
            continue
        if a.get("category") not in ACTIVITY_CATEGORIES:
            p.append(f"activities[{i}].category: not one of the app's categories")
        if not _str(a.get("title"), 2, 120):
            p.append(f"activities[{i}].title")
        for key in ("position", "organization", "description"):
            if not isinstance(a.get(key), str):
                p.append(f"activities[{i}].{key}: a string (may be empty)")
        if isinstance(a.get("description"), str) and len(a["description"]) > 400:
            p.append(f"activities[{i}].description: 400 characters at most")
        gl = a.get("grade_levels")
        if not (isinstance(gl, list) and gl and all(g in GRAD_YEAR for g in gl)):
            p.append(f"activities[{i}].grade_levels: a non-empty list of 9-12")
        elif grade in GRAD_YEAR and max(gl) > grade:
            p.append(f"activities[{i}].grade_levels goes past the student's grade {grade}")
        if a.get("timing") not in TIMINGS:
            p.append(f"activities[{i}].timing: one of {TIMINGS}")
        if not _num(a.get("hours_per_week"), 0.5, 60):
            p.append(f"activities[{i}].hours_per_week: 0.5 to 60")
        if not _num(a.get("weeks_per_year"), 1, 52):
            p.append(f"activities[{i}].weeks_per_year: 1 to 52")
    if sum(a.get("hours_per_week") or 0 for a in acts if isinstance(a, dict)
           and a.get("timing") in ("school_year", "all_year") and grade in (a.get("grade_levels") or [])) > 70:
        p.append("activities: over 70 hours a week this school year")

    awards = rec.get("awards")
    if not isinstance(awards, list):
        p.append("awards: a list (may be empty)")
        awards = []
    for i, a in enumerate(awards):
        if not (isinstance(a, dict) and _str(a.get("title"), 2, 160) and a.get("level") in AWARD_LEVELS
                and a.get("grade_level") in GRAD_YEAR):
            p.append(f"awards[{i}]: title, level {AWARD_LEVELS}, grade_level 9-12")
        elif grade in GRAD_YEAR and a["grade_level"] > grade:
            p.append(f"awards[{i}]: won in grade {a['grade_level']} by a grade {grade} student")

    scores = rec.get("test_scores")
    if not isinstance(scores, list):
        p.append("test_scores: a list (may be empty)")
        scores = []
    for i, s in enumerate(scores):
        t = s.get("test_type") if isinstance(s, dict) else None
        v = s.get("score") if isinstance(s, dict) else None
        if t not in TEST_TYPES:
            p.append(f"test_scores[{i}].test_type: one of {TEST_TYPES}")
        elif t == "sat" and not (_num(v, 400, 1600) and v % 10 == 0):
            p.append(f"test_scores[{i}]: an SAT total is 400 to 1600 in tens")
        elif t == "psat" and not (_num(v, 320, 1520) and v % 10 == 0):
            p.append(f"test_scores[{i}]: a PSAT total is 320 to 1520 in tens")
        elif t == "act" and not (_num(v, 1, 36) and v == int(v)):
            p.append(f"test_scores[{i}]: an ACT composite is 1 to 36")
        elif t == "ap" and not (v in (1, 2, 3, 4, 5) and _str(s.get("subject"), 2, 80)):
            p.append(f"test_scores[{i}]: an AP score is 1 to 5 and needs a subject")

    colleges = rec.get("college_list")
    if not isinstance(colleges, list):
        p.append("college_list: a list (may be empty)")
        colleges = []
    for i, c in enumerate(colleges):
        if not (isinstance(c, dict) and _str(c.get("name"), 3, 120) and c.get("category") in CATEGORIES):
            p.append(f"college_list[{i}]: name and category {CATEGORIES}")

    # ── the Quest situation ──
    quest = rec.get("quest") if isinstance(rec.get("quest"), dict) else {}
    if not quest:
        p.append("quest missing")
    if not _str(quest.get("title"), 5, 120):
        p.append("quest.title: 5 to 120 characters")
    if not _str(quest.get("summary"), 20, 400):
        p.append("quest.summary: 20 to 400 characters")
    if not (quest.get("direction") is None or _str(quest.get("direction"), 40, 500)):
        p.append("quest.direction: 2 to 3 sentences, or null when they skipped the questions")
    if quest.get("daily_minutes") not in (10, 15, 20, 30, 45, 60):
        p.append("quest.daily_minutes: 10, 15, 20, 30, 45 or 60")
    ms = quest.get("milestones")
    if not (isinstance(ms, list) and 3 <= len(ms) <= 8):
        p.append("quest.milestones: 3 to 8 of them")
        ms = []
    for i, m in enumerate(ms):
        if not (isinstance(m, dict) and m.get("position") == i + 1 and _str(m.get("title"), 4, 120)
                and _str(m.get("description"), 15, 400) and _num(m.get("expected_days"), 2, 14)
                and isinstance(m.get("expected_days"), int)):
            p.append(f"quest.milestones[{i}]: position {i + 1}, title, description, expected_days 2 to 14")
    cur = quest.get("current") if isinstance(quest.get("current"), dict) else {}
    if not cur:
        p.append("quest.current missing")
    pos = cur.get("milestone_position")
    here = ms[pos - 1] if isinstance(pos, int) and not isinstance(pos, bool) and 1 <= pos <= len(ms) else None
    if ms and here is None:
        p.append("quest.current.milestone_position: one of the milestones")
    day = cur.get("day_in_ms")
    if here and isinstance(here.get("expected_days"), int):
        if not (isinstance(day, int) and 1 <= day <= here["expected_days"]):
            p.append("quest.current.day_in_ms: 1 to that milestone's expected_days")
    prior = cur.get("prior_titles")
    if not (isinstance(prior, list) and all(_str(t, 4, 90) for t in prior)):
        p.append("quest.current.prior_titles: a list of task titles, each at most 90 characters")
    elif isinstance(day, int) and len(prior) != day - 1:
        p.append(f"quest.current.prior_titles: day {day} of a milestone has {day - 1} earlier tasks in it")
    recent = cur.get("recent")
    if not (isinstance(recent, list) and len(recent) <= 3):
        p.append("quest.current.recent: a list of at most 3 check-ins")
        recent = []
    for i, r in enumerate(recent):
        if not (isinstance(r, dict) and _str(r.get("task_title"), 4, 90) and _str(r.get("body"), 2, 300)
                and (r.get("followup_answer") is None or _str(r.get("followup_answer"), 2, 200))):
            p.append(f"quest.current.recent[{i}]: task_title, body (their words), followup_answer or null")
    if isinstance(pos, int) and isinstance(day, int) and pos == 1 and day == 1 and recent:
        p.append("quest.current.recent: the first day of a quest has no check-ins yet")
    if not isinstance(cur.get("catch_up"), bool):
        p.append("quest.current.catch_up: true or false")
    if not (cur.get("swap_hint") is None or _str(cur.get("swap_hint"), 4, 300)):
        p.append("quest.current.swap_hint: their request for a different task, or null")

    # ── the chat ──
    chat = rec.get("chat")
    if not (isinstance(chat, list) and 4 <= len(chat) <= 12):
        p.append("chat: 4 to 12 messages")
        chat = []
    for i, m in enumerate(chat):
        want = "user" if i % 2 == 0 else "assistant"
        if not (isinstance(m, dict) and m.get("role") == want and _str(m.get("content"), 2, 500)):
            p.append(f"chat[{i}]: role {want}, content up to 500 characters")
    if chat and len(chat) % 2:
        p.append("chat: ends on the advisor's reply (an even number of messages)")
    if not isinstance(rec.get("chat_sensitive"), bool):
        p.append("chat_sensitive: true or false")

    # ── the Talon brief ──
    brief = rec.get("talon_brief") if isinstance(rec.get("talon_brief"), dict) else {}
    if not brief:
        p.append("talon_brief missing")
    lane = brief.get("lane")
    if lane not in LANES:
        p.append(f"talon_brief.lane: one of {LANES}")
    if not _str(brief.get("want"), 8, 300):
        p.append("talon_brief.want: 8 to 300 characters, in the student's words")
    ints = brief.get("interests")
    if not (isinstance(ints, list) and len(ints) <= 5 and all(_str(x, 2, 60) for x in ints)):
        p.append("talon_brief.interests: up to 5 short phrases")
    for key, allowed in (("citizenship", CITIZENSHIP), ("budget", BUDGETS), ("travel", TRAVEL), ("when", WHEN),
                         ("effort", EFFORT)):
        if brief.get(key) not in allowed:
            p.append(f"talon_brief.{key}: one of {allowed}")
    if lane == "scholarship" and (brief.get("budget"), brief.get("travel"), brief.get("when")) != ("any", "anywhere", "any"):
        p.append("talon_brief: a scholarship brief keeps budget any, travel anywhere, when any")
    if lane == "activity" and brief.get("effort") != "any":
        p.append("talon_brief: an activity brief keeps effort any")
    chips = brief.get("chips")
    if not (isinstance(chips, list) and all(c in CHIPS for c in chips) and len(set(chips)) == len(chips)):
        p.append(f"talon_brief.chips: a list from {CHIPS} (may be empty)")
    return p


def load(paths) -> tuple[list[dict], list[str]]:
    """(records, problems) over every file, with the checks that span files."""
    records, problems = [], _same_vocabulary()
    seen_ids, seen_names = {}, {}
    for path in paths:
        for n, line in enumerate(Path(path).read_text().splitlines(), start=1):
            if not line.strip():
                continue
            where = f"{Path(path).name}:{n}"
            try:
                rec = json.loads(line)
            except json.JSONDecodeError as exc:
                problems.append(f"{where}: not JSON ({exc.msg})")
                continue
            found = check(rec)
            label = rec.get("id") if isinstance(rec, dict) else None
            problems += [f"{where} {label or ''}: {x}" for x in found]
            if not isinstance(rec, dict):
                continue
            name = ((rec.get("profile") or {}).get("full_name") or "").casefold() if isinstance(rec.get("profile"), dict) else ""
            if label in seen_ids:
                problems.append(f"{where}: id {label} is also at {seen_ids[label]}")
            if name and name in seen_names:
                problems.append(f"{where}: the name {name!r} is also at {seen_names[name]}")
            seen_ids[label], seen_names[name] = where, where
            if not found:
                records.append(rec)
    return records, problems


def main(argv) -> int:
    if not argv:
        print(__doc__)
        return 2
    records, problems = load(argv)
    for line in problems:
        print(line)
    by = {}
    for r in records:
        by[r["cohort"]] = by.get(r["cohort"], 0) + 1
    print(f"\n{len(records)} records fit ({', '.join(f'{k} {v}' for k, v in sorted(by.items())) or 'none'}); "
          f"{len(problems)} problems")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
