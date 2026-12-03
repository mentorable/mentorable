// Theo, and everything the app shows about him in story 003's inserts (the
// story itself is town/stories/003-the-transcript). All of it is invented.
// The town is Brickvale, a made-up name (the first draft used Riverside, a
// real California district; a search on 2026-12-02 found no school or
// district called Brickvale). Its domains (brickvaleusd.org,
// brickvalewaterlab.org) are invented too: check they are still unregistered
// before reusing them. A Gmail address is never invented, since it may be a
// real inbox, so Theo writes from a (fictional) school account.
//
// The story's dates: Theo maps his quest on Mon, Mar 1, 2027, and every
// "today" an insert shows is counted from there.

/** Theo's profile color: Sky, one of the app's own swatches (ProfilePage
 *  PROFILE_COLORS). Change it here and every insert follows. */
export const ACCENT = "#0ea5e9";

export const THEO = {
  firstName: "Theo",
  email: "theo.lin@students.brickvaleusd.org",
};

// ─── The record (Portfolio) ─────────────────────────────────────────────────
// Straight A's and nothing else: a 4.0, four hard classes, no scores yet, and
// no activities or awards.

export const RECORD = {
  gpa: { unweighted: "4.0", weighted: "", scale: "4.0" },
  courses: [
    { name: "AP Chemistry", level: "ap", grade: 11 },
    { name: "AP Calculus BC", level: "ap", grade: 11 },
    { name: "AP US History", level: "ap", grade: 11 },
    { name: "Honors English 11", level: "honors", grade: 11 },
  ],
  scores: [],
  activities: [],
  awards: [],
};

// ─── Quest ──────────────────────────────────────────────────────────────────

/** What Quest suggests from his record (questApi.suggestions: title, why,
 *  weeks, goal_kind), before he writes his own. */
export const SUGGESTIONS = [
  { title: "Run a chemistry experiment of your own", goal_kind: "research", weeks: 6,
    why: "You're taking AP Chemistry. A small study you design turns class skills into real research." },
  { title: "Start a study group for AP Calculus BC", goal_kind: "passion_project", weeks: 5,
    why: "Explaining calculus to classmates is something to show for it, and it sharpens yours." },
  { title: "Prep for a chemistry competition", goal_kind: "competition_prep", weeks: 8,
    why: "Your AP Chemistry work is a head start, and a contest date gives practice a finish line." },
];

/** What he types into "Write your own". */
export const GOAL = "Find out why the fountain water at school tastes like metal";

/** The talk before the plan (POST /quest/talk): one question at a time. */
export const TALK = [
  { role: "advisor", content: "What do you want to have at the end of this?" },
  { role: "student", content: "A real answer about what's in the water, with numbers I can show the school." },
  { role: "advisor", content: "And what are you starting from? Have you tested water before?" },
  { role: "student", content: "I'm good at chemistry, but I've never tested water." },
];

/** The plan as DraftReview shows it (plan.py: title, summary, milestones
 *  with title, description and days). 60 days, 30 minutes a day, no rest
 *  days, started Mon, Mar 1, 2027. */
export const PLAN = {
  title: "Test every fountain in the district",
  summary: "Learn to test water, test every school fountain in the district, and take what you find to the school board.",
  dailyMinutes: 30,
  totalDays: 60,
  finish: "Thu, Apr 29",            // formatDay of Mar 1 + 59 days
  milestones: [
    { position: 1, title: "Learn to test water", days: 7, description: "You can run a lead test on your own." },
    { position: 2, title: "Get permission", days: 5, description: "The district says yes to the tests." },
    { position: 3, title: "Test every fountain", days: 36, description: "Every fountain sampled and logged." },
    { position: 4, title: "Map the results", days: 6, description: "Every result on one district map." },
    { position: 5, title: "Show the school board", days: 6, description: "Your findings in front of the board." },
  ],
};

/** Day 46 of 60 (Fri, Apr 16), right after the check-in: milestone 3, the
 *  46th day in a row. XP and level are what xp.py would have paid by then. */
export const STREAK_DAY = {
  slot: 46,
  streak: 46,
  xpGained: 15,
  level: 7,
  milestone: 3,
  taskTitle: "Test the fountains at Cedar Hill Middle",
  checkin: "Tested all 6 fountains at Cedar Hill Middle. Two read over the lead limit, so I logged them for a retest.",
};

// ─── Talon ──────────────────────────────────────────────────────────────────
// The find, as a finder_items row in the activity lane. Seen on Wed, Mar 3,
// 2027, so the Mar 26 deadline is 23 days out. Talon read every line below
// on the lab's own page (verified). The "why it fits you" line names a course
// on his record; the record holds no grade per class, so it leans on his
// 4.0 rather than claiming an A it was never told.

export const LISTING = {
  kind: "internship",
  lane: "activity",
  title: "Summer Water Research Internship",
  provider: "Brickvale Water Lab",
  url: "https://brickvalewaterlab.org/internships",
  verified: true,
  checked: "Checked today",
  deadline: "Due Mar 26, 23 days left",
  cost: "Free, with a $1,500 stipend",
  when: "June 21 to August 6",
  summary: "Six weeks helping the lab's chemists test local drinking water for lead and other metals.",
  fit: "You're taking AP Chemistry with a 4.0 GPA, and this internship asks for a year of chemistry.",
  eligibility: ["High school juniors and seniors", "At least one year of high school chemistry"],
};

// ─── Poise ──────────────────────────────────────────────────────────────────
// A mock for the internship, read the day after. Every quote is something
// Theo said in the call; nothing here is an answer written for him.

export const MOCK = {
  title: "Summer research intern at Brickvale Water Lab",   // targetLine: role at target
  meta: "Internship interview, yesterday, 9 min",
  question: "Why do you want to work in a water lab?",
  worked: {
    text: "You started from something you noticed yourself and said what you want to find out.",
    quote: "the fountain water at my school tastes like metal, and I want to know why",
  },
  next: {
    text: "You moved past your chemistry fast. Give one example from class so they can picture it.",
    quote: "I'm pretty good at chemistry, I guess",
  },
};

// ─── Beaker ─────────────────────────────────────────────────────────────────
// The review screen for Dana Reyes: the address Beaker found on the
// district's own page, and a short draft whose one fact about her is tied to
// a source. Facts about Theo come from what he typed into Beaker's details.

const DISTRICT = "https://brickvaleusd.org";

export const CONTACT = {
  name: "Dana Reyes",
  title: "Director of Facilities",
  organization: "Brickvale Unified School District",
  email: "dreyes@brickvaleusd.org",
  emailSourceUrl: `${DISTRICT}/facilities/staff`,
  subject: "A student project on our school fountains",
  rewritesLeft: 3,
  sources: [
    { url: `${DISTRICT}/facilities/water-quality`, title: "Drinking water quality" },
    { url: `${DISTRICT}/facilities/staff`, title: "Facilities staff" },
  ],
};

/** The body as paragraphs of runs; a run with `source` is a claim about Dana,
 *  highlighted in the editor. */
export const DRAFT = [
  [{ t: "Dear Ms. Reyes," }],
  [
    { t: "I'm Theo, a junior in the district. I read that " },
    { t: "your team tests the drinking water at our schools each year", source: `${DISTRICT}/facilities/water-quality` },
    { t: ". The fountain water at my school tastes like metal, and I'd like to find out why." },
  ],
  [{ t: "I've been accepted to the summer internship at Brickvale Water Lab, and I've learned to run a lead test. Would you be open to me testing the fountains in our schools, at no cost to the district?" }],
  [{ t: "Thank you for your time," }, { t: "\nTheo" }],
];
