import { useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { ArrowGlyph, Glyph } from "../Icons.jsx";
import {
  AMBER_BG, AMBER_LINE, AMBER_TEXT, BORDER, DANGER, FOCUS_CLASS, RADIUS, SANS, TEXT, TEXT_MUTED, WHITE, useAgentInk,
} from "../agentUi.js";
import {
  Button, CHOICE_CLASS, Counter, FieldLabel, INPUT_CLASS, LINK_CLASS, Notice, SR_ONLY, inputStyle, textOnPage,
} from "./flowUi.jsx";
import GoalQuiz, { EMPTY_ANSWERS } from "./GoalQuiz.jsx";
import {
  BLOCK_COPY, GOAL_MAX, GOAL_MIN, NAME_MAX, ORG_MAX, URL_MAX, blockFor,
} from "./options.js";

// Step 1: who the letter is for. A person the student has in mind (name,
// school or company, an optional link), or a goal Beaker turns into a list
// of 10 to 15 real people to pick from. Says what it costs before anything
// is spent, and stops here when nothing is left to start with.
//
// Under the goal box, "Help me figure it out" opens the question card
// (GoalQuiz): a few taps become a goal sentence for the box. The box stays
// the main way in, and nothing is searched until the student presses Find.

const MODES = [
  { key: "person", label: "Someone I have in mind", hint: "A professor, scientist or professional you already know of." },
  { key: "goal", label: "A goal", hint: "Tell Beaker what you're after, and it finds 10 to 15 real people. You pick who to write to." },
];

function ModeChoice({ mode, onMode }) {
  const ink = useAgentInk();
  return (
    <fieldset style={{ border: "none", margin: 0, padding: 0, minWidth: 0 }}>
      <legend style={SR_ONLY}>Who is this for?</legend>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
        {MODES.map((m) => {
          const on = mode === m.key;
          return (
            <label key={m.key} className={CHOICE_CLASS}
              style={{ display: "flex", gap: 12, alignItems: "flex-start", cursor: "pointer", borderRadius: RADIUS.card,
                padding: "14px 16px", background: on ? ink.softer : WHITE, boxSizing: "border-box", minHeight: 44,
                border: `2px solid ${on ? ink.ring : BORDER}` }}>
              <input type="radio" name="oa-mode" value={m.key} checked={on} onChange={() => onMode(m.key)}
                style={{ ...SR_ONLY }} />
              <span aria-hidden="true" style={{ flexShrink: 0, width: 20, height: 20, marginTop: 3, borderRadius: 99,
                border: `2px solid ${on ? ink.ring : "#8a857c"}`, background: WHITE, display: "flex", alignItems: "center",
                justifyContent: "center", boxSizing: "border-box" }}>
                {on && <span style={{ width: 10, height: 10, borderRadius: 99, background: ink.button.bg }} />}
              </span>
              <span style={{ minWidth: 0 }}>
                <span style={{ display: "block", fontFamily: SANS, fontWeight: 800, fontSize: "1.05rem", color: TEXT }}>{m.label}</span>
                <span style={{ display: "block", marginTop: 3, fontFamily: SANS, fontSize: "0.95rem", color: TEXT_MUTED, lineHeight: 1.5 }}>
                  {m.hint}
                </span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** "1 of your 2 searches (1 left)", or "1 of your searches (1 left)" when
 *  status gave only what is left. */
function uses(units, one, many) {
  if (!units) return null;
  const of = units.limit !== null ? `1 of your ${plural(units.limit, one, many)}` : `1 of your ${many}`;
  return `${of} (${units.left} left)`;
}

/** The cost line, or the stop when nothing is left to start with. `block`:
 *  blockFor's reason ("finds" or "drafts"), or null. */
function Cost({ mode, finds, drafts, block, onBoard }) {
  if (block) {
    return (
      <div role="status" style={{ background: AMBER_BG, border: `1px solid ${AMBER_LINE}`, borderRadius: RADIUS.control,
        padding: "12px 14px", fontFamily: SANS, color: AMBER_TEXT, lineHeight: 1.55 }}>
        <p style={{ margin: 0, fontWeight: 800, fontSize: "1rem" }}>{BLOCK_COPY[block].title}</p>
        <p style={{ margin: "4px 0 10px", fontWeight: 600, fontSize: "0.98rem" }}>{BLOCK_COPY[block].line}</p>
        {onBoard && <Button kind="secondary" onClick={onBoard}>Back to your board</Button>}
      </div>
    );
  }
  const line = mode === "goal"
    ? (uses(finds, "search", "searches") ? `Uses ${uses(finds, "search", "searches")}. Each email you pick uses a draft.` : null)
    : (uses(drafts, "draft", "drafts") ? `Uses ${uses(drafts, "draft", "drafts")}.` : null);
  if (!line) return null;
  return (
    <p style={{ margin: 0, display: "flex", alignItems: "flex-start", gap: 8, fontFamily: SANS, fontSize: "0.98rem",
      fontWeight: 600, color: TEXT_MUTED, fontVariantNumeric: "tabular-nums", lineHeight: 1.5 }}>
      <span style={{ display: "flex", marginTop: 3, flexShrink: 0 }}><Glyph kind="letter" size={16} /></span>
      {line}
    </p>
  );
}

/** The text link that opens the question card. */
function QuizLink({ linkRef, onOpen }) {
  const ink = useAgentInk();
  return (
    <button ref={linkRef} type="button" className={`${FOCUS_CLASS} ${LINK_CLASS}`} aria-haspopup="dialog" onClick={onOpen}
      style={{ display: "inline-flex", alignItems: "center", gap: 7, minHeight: 44, padding: "0 6px", marginLeft: -6,
        border: "none", background: "none", cursor: "pointer", fontFamily: SANS, fontSize: "0.98rem", fontWeight: 700,
        color: textOnPage(ink), borderRadius: 8, textAlign: "left" }}>
      <span aria-hidden="true" style={{ display: "flex", flexShrink: 0 }}><Glyph kind="question" size={16} /></span>
      Help me figure it out
    </button>
  );
}

/** finds, drafts: { left, limit } from unitsOf, or null when unknown.
 *  onQuiz({ purpose, reach }): the question card's answers that preselect
 *  the Details and Pick steps, sent when the student uses its goal. */
export default function WhoStep({
  mode, onMode, person, onPerson, goal, onGoal, finds, drafts, busy, error, onContinue, onBoard, onQuiz,
}) {
  const [tried, setTried] = useState(false);   // show field errors only after a first attempt
  const [quiz, setQuiz] = useState(false);
  const [answers, setAnswers] = useState(EMPTY_ANSWERS);
  const goalRef = useRef(null);
  const linkRef = useRef(null);
  const block = blockFor({ finds, drafts }, { goal: mode === "goal" });
  const blocked = !!block;

  const name = person.name.trim();
  const goalLen = goal.trim().length;
  const problem = mode === "person"
    ? (name.length < 2 ? "Add their name." : null)
    : (goalLen < GOAL_MIN ? `Describe your goal in at least ${GOAL_MIN} characters.`
      : goalLen > GOAL_MAX ? `Keep your goal under ${GOAL_MAX} characters.` : null);

  const submit = (e) => {
    e.preventDefault();
    setTried(true);
    if (problem || blocked || busy) return;
    onContinue();
  };

  return (
    <>
      <form onSubmit={submit} noValidate style={{ display: "flex", flexDirection: "column", gap: 18 }}>
        <ModeChoice mode={mode} onMode={onMode} />

        {mode === "person" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div>
              <FieldLabel htmlFor="oa-name">Their name</FieldLabel>
              <input id="oa-name" className={INPUT_CLASS} value={person.name} maxLength={NAME_MAX} autoComplete="off"
                aria-invalid={tried && !!problem} aria-describedby={tried && problem ? "oa-who-error" : undefined}
                onChange={(e) => onPerson({ name: e.target.value })} placeholder="Dr. Maria Lee" style={inputStyle} />
            </div>
            <div>
              <FieldLabel htmlFor="oa-org" optional>School or company</FieldLabel>
              <input id="oa-org" className={INPUT_CLASS} value={person.organization} maxLength={ORG_MAX} autoComplete="off"
                onChange={(e) => onPerson({ organization: e.target.value })} placeholder="University of South Florida"
                style={inputStyle} />
            </div>
            <div>
              <FieldLabel htmlFor="oa-url" optional hint="Their faculty or company page helps Beaker find the right person.">
                A page about them
              </FieldLabel>
              <input id="oa-url" className={INPUT_CLASS} type="url" inputMode="url" value={person.url} maxLength={URL_MAX}
                autoComplete="off" onChange={(e) => onPerson({ url: e.target.value })} placeholder="https://"
                style={inputStyle} />
            </div>
          </div>
        ) : (
          <div>
            <FieldLabel htmlFor="oa-goal" hint="Who would you like to hear from, and about what? Mention where, if it matters.">
              Your goal
            </FieldLabel>
            <textarea ref={goalRef} id="oa-goal" className={INPUT_CLASS} value={goal} maxLength={GOAL_MAX} rows={3}
              aria-invalid={tried && !!problem} aria-describedby={`oa-goal-count${tried && problem ? " oa-who-error" : ""}`}
              onChange={(e) => onGoal(e.target.value)}
              style={{ ...inputStyle, resize: "vertical", minHeight: 96 }} />
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, marginTop: 2 }}>
              {!blocked && !busy ? <QuizLink linkRef={linkRef} onOpen={() => setQuiz(true)} /> : <span />}
              <span style={{ display: "flex", minHeight: 44, alignItems: "center" }}>
                <Counter id="oa-goal-count" n={goal.length} max={GOAL_MAX} />
              </span>
            </div>
          </div>
        )}


        <Cost mode={mode} finds={finds} drafts={drafts} block={block}
          onBoard={block === "finds" ? null : onBoard} />

        {tried && problem && <p id="oa-who-error" role="alert" style={{ margin: 0, fontFamily: SANS, fontWeight: 700,
          fontSize: "0.98rem", color: DANGER }}>{problem}</p>}
        {error && <Notice tone="error">{error}</Notice>}

        {!blocked && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
            <Button kind="primary" type="submit" busy={busy} style={{ minWidth: 180 }}>
              {mode === "goal" ? "Find people" : "Continue"}
              {!busy && <ArrowGlyph size={16} />}
            </Button>
            {mode === "goal" && (
              <span style={{ fontFamily: SANS, fontSize: "0.95rem", color: TEXT_MUTED, fontWeight: 600 }}>
                Nothing is written until you pick.
              </span>
            )}
          </div>
        )}
      </form>

      {/* Outside the form: the card has its own, and a form inside a form
          would also submit this one (React events bubble through the tree). */}
      <AnimatePresence>
        {quiz && (
          <GoalQuiz key="quiz" answers={answers} goalField={goalRef}
            onAnswers={(patch) => setAnswers((a) => ({ ...a, ...patch }))}
            onClose={() => setQuiz(false)}
            onUse={({ goal: text, purpose, reach }) => {
              onGoal(text);
              onQuiz?.({ purpose, reach });
              setQuiz(false);
            }} />
        )}
      </AnimatePresence>
    </>
  );
}
