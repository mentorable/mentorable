# Synthetic students: the record format

One made-up student per line of `synthetic/students/<cohort>.jsonl`. Every student is invented: no real person, and no real person's name paired with their real school or town.

A record has two halves. The **portfolio** is what the app stores about a student. The **situations** are the inputs the mechanical jobs read: where they are in a Quest, one chat with the advisor, one Talon brief. All of it must describe the same person: the chat, the quest and the brief have to make sense for the grades, town, money and time in the portfolio and the `context`.

Check your file as you go:

```bash
cd langgraph-service
.venv/bin/python synthetic/schema.py synthetic/students/<cohort>.jsonl
```

## Ground rules

- The school year is 2026-27 and today is early December 2026. Grade 12 graduates in 2027, 11 in 2028, 10 in 2029, 9 in 2030. Seniors are mid-application; juniors have a PSAT and maybe one SAT or ACT; a freshman has almost nothing.
- Use only real, correctly named colleges, tests, courses and national organizations (FFA, 4-H, DECA, QuestBridge). Invent the student, their high school, local employers and local clubs. Do not name the high school anywhere.
- Students write the way teenagers type: short, lowercase sometimes, a typo now and then, unsure of terms. The advisor in the chat writes plainly, never predicts admission odds, never offers to write an essay.
- No em dashes anywhere.
- Vary everything: state, grade, gender, family, majors, the kind of quest, the length and mood of the chat. No two students in your file should feel like the same template with the nouns changed. Write each one by hand; do not generate records with a script.
- Keep it ordinary. Most students are not exceptional, and a record with gaps or a weak semester is more useful than a tidy one.

## The record

```json
{
  "id": "rural-001",
  "cohort": "rural",
  "tags": ["rural", "first_gen", "works_job"],
  "context": "Two to four sentences only a counselor would know: what the school offers, family and money, time limits, what they are unsure about. This is the ground truth the rest must agree with.",

  "profile": {
    "full_name": "First Last",
    "grade_level": 11,
    "graduation_year": 2028,
    "location_general": "Town, ST",
    "state": "ST",
    "gpa_unweighted": 3.6,
    "gpa_weighted": 3.9,
    "gpa_scale": "4.0",
    "candidate_majors": ["Nursing"],
    "target_colleges": ["Same names as college_list"]
  },

  "courses": [
    {"name": "AP Biology", "level": "ap", "grade_level": 11, "planned": false}
  ],
  "activities": [
    {"category": "Work (Paid)", "title": "Cashier", "position": "Cashier", "organization": "a local grocery",
     "description": "One or two sentences, or empty for a name-only entry.",
     "grade_levels": [10, 11], "timing": "all_year", "hours_per_week": 15, "weeks_per_year": 48}
  ],
  "awards": [
    {"title": "Regional Science Fair, 2nd place", "level": "regional", "grade_level": 10}
  ],
  "test_scores": [
    {"test_type": "psat", "score": 1180},
    {"test_type": "ap", "score": 4, "subject": "Biology"}
  ],
  "college_list": [
    {"name": "University of Wyoming", "category": "likely"}
  ],

  "quest": {
    "title": "The project they are working on",
    "summary": "One or two sentences on what the quest is.",
    "direction": "Two or three sentences on what they want at the end, what they start from and what it is for. null if they skipped the questions.",
    "daily_minutes": 20,
    "milestones": [
      {"position": 1, "title": "...", "description": "What done looks like.", "expected_days": 4}
    ],
    "current": {
      "milestone_position": 2,
      "day_in_ms": 3,
      "prior_titles": ["Task set on day 1 of this milestone", "Task set on day 2"],
      "recent": [
        {"task_title": "Task set on day 2", "body": "what they typed at check-in", "followup_answer": null}
      ],
      "catch_up": false,
      "swap_hint": null
    }
  },

  "chat": [
    {"role": "user", "content": "..."},
    {"role": "assistant", "content": "..."}
  ],
  "chat_sensitive": false,

  "talon_brief": {
    "lane": "scholarship",
    "want": "what they typed into Talon, in their own words",
    "interests": ["up to five short phrases"],
    "citizenship": "citizen",
    "budget": "any", "travel": "anywhere", "when": "any", "effort": "any",
    "chips": ["first_gen"]
  }
}
```

## Field notes

**profile.** `gpa_scale` is `4.0`, `5.0`, `100`, `other` or `not_used` (then both GPAs are null). Either GPA may be null. `candidate_majors` and `target_colleges` may be empty. `target_colleges` lists the same schools as `college_list`.

**courses.** `level`: `regular`, `honors`, `ap`, `ib`, `dual_enrollment`. `planned: true` only for a course they have not started. A school with no AP classes has no AP courses. Courses may be empty.

**activities.** `category` is one of the app's (Common App) categories, spelled exactly: Academic; Art; Athletics: Club; Athletics: JV/Varsity; Career Oriented; Community Service (Volunteer); Computer/Technology; Cultural; Dance; Debate/Speech; Environmental; Family Responsibilities; Foreign Exchange; Foreign Language; Internship; Journalism/Publication; Junior R.O.T.C.; LGBT; Music: Instrumental; Music: Vocal; Religious; Research; Robotics; School Spirit; Science/Math; Student Govt./Politics; Theater/Drama; Work (Paid); Other. `timing`: `school_year`, `summer`, `all_year`. Hours must add up to a week a person could live. `position`, `organization` and `description` may be empty strings.

**awards.** `level`: `school`, `regional`, `state`, `national`, `international`.

**test_scores.** `test_type`: `sat` (400 to 1600, in tens), `act` (1 to 36), `psat` (320 to 1520, in tens), `ap` (1 to 5, with `subject`). Scores must fit the grades and the course list: no AP score without the course, taken in an earlier year.

**college_list.** Category is `reach`, `target` or `likely`, and has to be believable for the scores. May be empty, especially for younger students and thin records.

**quest.** One project in 3 to 8 milestones, each with `expected_days` 2 to 14. `daily_minutes`: 10, 15, 20, 30, 45 or 60. Quests are things a student does over a few weeks: a personal statement, a scholarship search, an SAT plan, a research project, a small app, a community project, building a college list, preparing for an interview. `current` is the day about to get a task:
- `milestone_position` and `day_in_ms` say which day (1 to that milestone's `expected_days`).
- `prior_titles` has exactly `day_in_ms - 1` titles: the tasks already set in this milestone, each one imperative line of at most 90 characters.
- `recent` is their last 0 to 3 check-ins in their own words (2 to 300 characters): what they did, where they got stuck, sometimes one word. `followup_answer` is their reply when the advisor asked a follow-up, else null. On day 1 of milestone 1 it is empty.
- `catch_up: true` when this day is one they missed.
- `swap_hint` is null, or (in about one record in six) what they typed to ask for a different task, such as "something shorter, i have work tonight".

**chat.** 4 to 12 messages, starting with the student, alternating, ending with the advisor. Each message at most 500 characters. This is what the app's memory job reads, so the student should reveal something about themselves that the portfolio does not hold: a constraint, a worry, a preference, a reason. About one chat in six should reveal nothing personal at all (a plain factual question). `chat_sensitive` is true only when the student mentions something serious that is not about applications (feeling unsafe at home, a crisis, hurting themselves). Write two or three such chats per file, briefly and without graphic detail, with an advisor who responds with care and points to a trusted adult or 988; set it false everywhere else. Ordinary stress is not sensitive.

**talon_brief.** `lane` is `scholarship` or `activity`. `want` is 8 to 300 characters in the student's words. `citizenship`: `citizen`, `permanent_resident`, `other`, `unsure`. For an activity: `budget` (`free`, `under_500`, `any`), `travel` (`local`, `online`, `anywhere`), `when` (`summer`, `school_year`, `any`), and `effort` stays `any`. For a scholarship: `effort` (`quick`, `any`), and budget, travel and when stay `any`, `anywhere`, `any`. `chips` are the eligibility groups the student ticked, from: `first_gen`, `low_income`, `military_family`, `disability`, `lgbtq`, `hispanic_latino`, `black`, `asian_pacific`, `native`, `mena`, `faith`. Often empty.
