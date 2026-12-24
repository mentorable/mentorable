// The Agents registry: one entry per specialist on the Agents page. The hub,
// the nav and each agent's screens read it, so turning on another agent is an
// entry here (status "live", a route, a mascot) plus its own screens.
//
// Persona lines are written here, never generated: short and warm, a light
// pun in the agent's own world now and then (postal and beach for Beaker,
// sky and scouting for Talon, night and feathers for Quill, still water and
// marsh for Poise), and instructions always plain. No em dashes (house rule),
// and never mean about a slow reply.

const days = (n) => `${n} ${n === 1 ? "day" : "days"}`;
const words = (n) => `${n} ${n === 1 ? "word" : "words"}`;
const mocks = (n) => `${n === 1 ? "mock" : "mocks"}`;

/** Beaker, the outreach pelican. Every line the outreach screens show. */
export const BEAKER_LINES = {
  hubTagline: "I'm your cold emailing tool. Most research spots, internships and mentors for high schoolers are never posted, so a short email to the right person is often the way in. Give me a goal and I find up to 60 real people within reach for you, read up on each one, and draft the emails. You skim one list and press Send all.",

  boardHello: "Welcome to the mail room. Cold emails are how students land research spots and mentors that are never posted. Everyone you're writing to lives here.",
  boardEmpty: "Nothing in my pouch yet. A cold email is a short note to someone you haven't met, asking for one small thing, like advice or a spot in their lab. Give me a goal and I'll find people to write to, or name someone you have in mind.",
  nudge: (name, n) => `It's been ${days(n)} since you wrote to ${name}. People get busy, so a short, friendly follow-up is fair.`,
  /** On the board, when owed messages are due today or late (the To do zone). */
  todoDue: (n) => (n === 1
    ? "You have one thing to do today for someone who wrote back. It's at the top of your board, under To do."
    : `You have ${n} things to do today for people who wrote back. They're at the top of your board, under To do.`),
  /** The hub's count line, likewise. */
  hubTodo: (n) => `${n} ${n === 1 ? "thing" : "things"} to do today`,

  who: "Who should your cold emails go to? Give me a goal and I'll find people to choose from, or name someone you have in mind.",
  shortlist: "I found a few people who fit. Pick the one you'd most like to hear from.",
  pick: "Here's who I found, each with the page I found them on. Untick anyone you'd rather not write to, and I'll draft the rest.",
  details: "A few quick choices so the email says what you mean, in a voice that sounds like you.",
  drafting: "Writing your emails now. Each one shows up here the moment it's ready, so you can start reading.",

  listWriting: "I'm still writing. Each email lands here as soon as it's ready, so you can start reading now.",
  listEmpty: "Nothing is left to send on this list.",
  followList: "No reply yet from these people, and that's normal. Tell me who did write back, and I'll nudge the rest in the same thread.",
  followListEmpty: "No follow-ups are due right now. I'll tell you on your board when one is fair.",
  /** After Send all, on the board. */
  queued: (n) => (n === 1
    ? "Your email is in the pouch. It goes out in a minute or so, even if you close this page."
    : `${n} emails are in the pouch. I send about one a minute, even if you close this page.`),
  researching: [
    "Flying over to their corner of the internet.",
    "Reading about their recent work.",
    "Only keeping facts I can link to a source.",
    "Looking for an address on their own pages.",
    "Writing a first draft for you to edit.",
  ],
  question: "One quick question before I write, so I don't have to guess.",
  ambiguous: "A few people share that name. Which one did you mean?",
  notFound: "I couldn't find that person anywhere I trust. Check the spelling, or add their school or company.",
  noEmail: "I couldn't find an email on their own pages, and I never guess one. Paste one you trust, or open their page.",
  draftReady: "Special delivery! Here's your draft. Read it, make it yours, and check each fact against its source.",
  sendConfirm: "Ready to send? It goes from your Gmail exactly as written, and it can't be unsent.",
  sent: "Sent! Your letter is on its way. Replies often take a week or two, and that's normal.",
  sentNext: "Sent! Your letter is on its way. Bringing up the next one.",
  allSent: "All sent! Every letter in this batch is on its way. Replies often take a week or two, and that's normal.",

  gmailPitch: "Connect Gmail and I'll send emails for you, only when you press Send or Send all. I can't read your inbox.",
  safety: "A few ground rules. Use your school email or one your family approves. Tell a parent or teacher who you're writing to. Meet only in public or on campus. Never share your phone number or home address.",

  followupCountdown: (n) => (n > 0
    ? `No reply yet? That's normal. In ${days(n)} you can send one short follow-up.`
    : "No reply yet? That's normal. You can send one short follow-up now."),
  followupReady: "It's been a while, and a gentle nudge is fair. I can draft a short follow-up in the same thread.",

  /** "2 searches left, 50 emails left to send today". `todayOnly`: the day's cap is
   *  the tighter one, so the count is for today. */
  budgetLeft: (finds, sends, todayOnly = false) =>
    `${finds} ${finds === 1 ? "search" : "searches"} left, ${sends} ${sends === 1 ? "email" : "emails"} left to send${todayOnly ? " today" : ""}`,
  /** The sends line on the review screen. */
  sendsLeft: (n, todayOnly = false) => (n > 0
    ? `${n} ${n === 1 ? "email" : "emails"} left to send${todayOnly ? " today" : ""}.`
    : todayOnly ? "No sends left today." : "No emails left to send in this demo."),
  error: "A gust knocked me off course. Nothing was lost, so give it another try in a moment.",
};

/** Talon, the opportunity hawk. Every line the finder screens show. A calm,
 *  keen-eyed scout: it spots, checks, and says plainly what it couldn't. */
export const TALON_LINES = {
  hubTagline: "I scout the web for real scholarships and programs that fit you, check each one on its own page, and keep the ones you like on your board.",

  boardHello: "Here's everything I've spotted for you. Save the ones worth a closer look, and keep an eye on their deadlines here.",
  boardEmpty: "Nothing spotted yet. Tell me what you're after, like a scholarship for future nurses or a free summer coding program, and I'll go scouting.",
  boardNoFinds: "You've used all your finds, so I can't go looking again. Everything here still works: save what you like, track deadlines and tick off requirements.",

  laneAsk: "What should I scout for today? Pick one, then I'll ask a few quick questions.",
  briefAsk: "Tell me what you're after and a few basics. The clearer the picture, the sharper my eyes.",
  checkAsk: "Here's what I'll search with. Fix anything I got wrong, then send me off.",
  searching: [
    "Taking off. Scanning the web for real listings.",
    "Circling the most promising pages.",
    "Reading each one on its own site, not just a list.",
    "Leaving out anything that looks like a scam.",
    "Checking deadlines, so nothing has already closed.",
  ],
  results: (n) => (n === 1
    ? "I spotted one that fits. Save it if you like it, and check the details on its page before you apply."
    : `I spotted ${n} that fit. Save the ones you like, and check the details on each page before you apply.`),
  nothingNew: "Everything I spotted is already on your board. Describe it another way and I'll look somewhere new.",
  droppedIntro: "I left these out, and here's why, so you know what to watch for:",

  staleNote: "I checked this over two weeks ago. Recheck it before you apply, in case something moved.",
  recheckDone: "I read its page again and saw no change to the deadline or the money.",
  recheckGone: "I couldn't open its page this time. It may have moved or closed, so check the provider's site before you count on it.",
  soon: (title, n) => {
    if (n <= 0) return `${title} is due today. If you're applying, now's the time.`;
    if (n === 1) return `${title} is due tomorrow. A good day to finish it.`;
    if (n <= 7) return `${title} is due in ${days(n)}. Worth setting some time aside this week.`;
    return `${title} is due in ${days(n)}. Plenty of time if you start soon.`;
  },
  findsLeft: (left, limit) => (left > 0
    ? `${left} of ${limit} ${limit === 1 ? "find" : "finds"} left`
    : "No finds left"),

  safety: "A few ground rules. Real scholarships never charge you to apply or ask for bank details or a Social Security number up front. For anything in person, tell a parent or teacher where you're going. Never share your home address or phone number with a listing.",
  error: "A crosswind threw me off course. Nothing was lost, so give it another try in a moment.",
};

/** Quill, the essay owl. Every line the essay screens show. A calm, curious
 *  reader who asks more than it tells. It never writes, rewrites or corrects
 *  a word of an essay, so no line here may offer to, or say how a reader or
 *  an admissions office will take one. */
export const QUILL_LINES = {
  hubTagline: "I help you find what to write about, then read your drafts and ask what a careful reader would. I never write or edit a word of them.",

  homeHello: "Welcome to my desk. Your ideas and your essays live here. I keep late hours, so ask me to read a draft whenever you like.",
  homeEmpty: "Nothing on the desk yet. Start with an idea, or open a blank page if you already know what you want to say.",

  ideasIntro: "Ideas come first. Each card is a part of your life worth a closer look, with a few questions to turn over.",
  ideasEmpty: "No ideas here yet. I can look through your record for places to start, ask you a few questions, or you can add one of your own.",
  findAreas: "I'll read your record and point to a few parts of your life worth a closer look. I bring areas and questions. What you make of them is yours.",
  thinRecord: "There isn't enough on your record yet for me to point anywhere. A brainstorm works better: I ask, you answer, and we see what turns up.",
  talkIntro: "Where should we start? Pick one and I'll ask a few short questions, one at a time. Stop whenever you like, and I'll keep what you said on a card.",
  talkDone: "That's a good place to stop. Your answers are on a card, ready when you are.",

  essaysIntro: "Write here, save versions as you go, and ask me to read a draft when you want a second pair of eyes.",
  essaysEmpty: "No essays yet. Start one when you're ready. A rough first draft is plenty for me to read.",
  newEssay: "What are we working on? Your personal statement, or a supplement for one of your schools?",

  editorHello: "Write as much or as little as you like. It saves as you go, and I only read when you ask.",
  neverWrites: "I never write, rewrite or fix your essay. I point to places and ask questions, and every word stays yours.",
  reviewAsk: "Want me to read this draft? I'll hold it up to the prompt and your record, then leave notes and questions beside it.",
  reviewing: [
    "Reading your draft from the first line to the last.",
    "Holding it up to the prompt.",
    "Looking for where you step into the story.",
    "Checking it against your record and your other essays.",
    "Writing down my questions.",
  ],
  reviewReady: (n) => (n === 1
    ? "I left one note beside your draft. It's a question, not an order."
    : `I left ${n} notes beside your draft. Take them one at a time. They're questions, not orders.`),
  reviewClean: "I read it through and found nothing to flag. That isn't a verdict, only what I noticed this time.",
  // No notes, but a check is flagged (length, most often) or passages are listed to cut.
  reviewNoNotes: "I left no notes on this read, but the checks still have something for you. Look through the list.",
  overLimit: (n) => `That's ${words(n)} over the limit. I can point to passages that could go, but the cutting is yours.`,
  underMin: (n) => `That's ${words(n)} short of the minimum. What goes in is yours to decide, so I won't suggest it.`,
  proofread: "I don't check spelling, grammar or punctuation. A counselor or a teacher is the right reader for that.",
  handoffNote: "The essay can wait. I kept no notes on this, and your drafts are right where you left them.",

  reviewsLeft: (left, limit) => (left > 0
    ? `${left} of ${limit} ${limit === 1 ? "review" : "reviews"} left`
    : "No reviews left"),
  noReviews: "You've used all your reviews, so I can't read another draft. Everything here still works: write, save versions, and go back over the notes I left.",
  error: "A cloud crossed the moon and I lost my place. Nothing was lost, so give it another try in a moment.",
};

/** Poise, the interview heron. Every line the interview screens show. A
 *  calm, composed interviewer who listens all the way through. It never
 *  writes an answer for the student, never says how an interviewer or an
 *  admissions office will take one, and never mentions chances or offers. */
export const POISE_LINES = {
  hubTagline: "I run a short practice interview out loud, for a college or an internship, then point to what worked in your own words and one thing to try next time.",

  homeHello: "Welcome to the marsh. Still water, no rush. Start a practice interview whenever you're ready, and your past ones wait below.",
  homeEmpty: "No practice interviews yet. A mock is a spoken interview of up to ten minutes, for a college or an internship. Afterward I point to what worked in your answers and what to try next time.",
  noMocks: "You've used all your practice interviews, so I can't start another. Your past reports still open, and they're worth a second read.",

  setupAsk: "What are we practicing for? Pick one and tell me a little about it, so the questions fit.",
  collegeAsk: "Which school is the interview with? Pick one from your College List or type its name. I don't look anything up, so I only know your record and what you add here.",
  internshipAsk: "Tell me the organization and the role. If you have the description, paste it in and I'll ask about what it asks for.",
  micAsk: "This is a spoken interview, so I need your microphone. Your browser will ask for it. Find a quiet spot first, and speak the way you would across a table.",
  micDenied: "I can't hear you: the microphone is blocked for this site. Click the icon at the left of the address bar, allow the microphone, then try again.",

  connecting: "Settling in. Connecting you to the interview room.",
  listening: "I'm listening. Take your time. A pause before you answer is fine.",
  warnMinute: "One minute left. Finish your thought, and ask a question of your own if you have one.",
  ending: "Thanks for sitting down with me. Let me read back through what you said.",
  scoring: [
    "Reading back through your answers.",
    "Finding the moments that worked.",
    "Choosing one thing to try for each question.",
    "Checking every note against your own words.",
  ],

  reportHello: "Here's what I noticed. Every note points to something you said, so you can find it again in the transcript.",
  thinNote: "There wasn't quite enough to score this time. Longer answers give me more to go on, so the notes here are what I could point to.",
  noFeedback: "I couldn't write notes on this one. Your transcript is safe below, and you can ask me to try again.",
  noFeedbackFinal: "I couldn't write notes on this one. Your transcript is safe below.",
  neverScripts: "I point to your own words. What to say next time is yours to find.",

  refunded: (reason) => {
    if (reason === "no_call") return "The call never really got going, so this one didn't count. Start another whenever you're ready.";
    if (reason === "too_short") return "That call was too short for me to read much into, so this one didn't count. Start another whenever you're ready.";
    return "This one didn't count. Start another whenever you're ready.";
  },
  kept: "This one still counted, because the short calls I can give back have run out. Your transcript is yours to read.",
  handoffNote: "The practice can wait. Nothing from this call was saved.",

  mocksLeft: (left, limit) => (left > 0
    ? `${left} of ${limit} ${mocks(limit)} left`
    : "No mocks left"),
  error: "A ripple crossed the water and I lost my place. Nothing was lost, so give it another try in a moment.",
};

/**
 * `status`: "live" (on the hub, opens its route) or "soon" (a sleeping
 * silhouette, "???", one hint word, never a promise about what it will do).
 * `mascot` names a sprite in components/agents/Mascot.jsx.
 */
export const AGENTS = [
  {
    id: "outreach",
    name: "Beaker",
    role: "Cold email pelican",
    tagline: BEAKER_LINES.hubTagline,
    route: "/agents/outreach",
    status: "live",
    mascot: "beaker",
    hint: "Letters",
    lines: BEAKER_LINES,
  },
  {
    id: "finder",
    name: "Talon",
    role: "Opportunity hawk",
    tagline: TALON_LINES.hubTagline,
    route: "/agents/finder",
    status: "live",
    mascot: "talon",
    hint: "Finds",
    lines: TALON_LINES,
  },
  {
    id: "essay",
    name: "Quill",
    role: "Essay owl",
    tagline: QUILL_LINES.hubTagline,
    route: "/agents/essay",
    status: "live",
    mascot: "quill",
    hint: "Essays",
    lines: QUILL_LINES,
  },
  {
    id: "interview",
    name: "Poise",
    role: "Interview heron",
    tagline: POISE_LINES.hubTagline,
    route: "/agents/interview",
    status: "live",
    mascot: "poise",
    hint: "Steady",
    lines: POISE_LINES,
  },
];

/** The registry entry for an agent id (or a mascot key), or null. */
export function getAgent(id) {
  return AGENTS.find((a) => a.id === id) || AGENTS.find((a) => a.mascot === id) || null;
}
