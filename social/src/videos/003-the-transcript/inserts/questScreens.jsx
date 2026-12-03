import "./reactGlobal.js";
import { useInk } from "../../../brand/brand.js";
import { Caret } from "../../../kit/typing.jsx";
import {
  Button, Card, Glyph, Heading, PageHeader, RADIUS, SANS, Spinner, StampTile, TEXT, TEXT_MID, TEXT_MUTED, Tip, WHITE,
  focusRing, inputStyle, BORDER,
} from "./appKit.jsx";
import { Chunky, MilestoneCard } from "./questParts.jsx";

// Quest's setup screens (src/components/quest/QuestSetup.jsx) as a phone
// shows them: Pick your quest, the few questions before the plan (Talk), and
// the drafted plan (DraftReview). Props in, picture out; the scenes drive
// them from the frame. Marks (data-mark) let a scene scroll to a part.

const LINE = BORDER;
const KIND_STAMP = { passion_project: "rocket", competition_prep: "trophy", research: "notebook" };
const STARTERS = ["Start a passion project", "Prep for a competition", "Start a research project"];

/** A pickable card (QuestSetup Choice): a mark, the content, a check once
 *  chosen. `bare`: the frame is drawn by a wrapper (Write your own). */
function Choice({ selected, stamp, bare, children, mark }) {
  const ink = useInk();
  return (
    <div data-mark={mark} style={{ display: "flex", alignItems: "flex-start", gap: 14, width: "100%", textAlign: "left",
      boxSizing: "border-box", borderRadius: RADIUS.card, padding: "16px 18px",
      ...(bare ? null : { background: selected ? ink.softer : WHITE, border: `1px solid ${selected ? ink.text : LINE}` }) }}>
      <StampTile kind={stamp} />
      <span style={{ flex: 1, minWidth: 0 }}>{children}</span>
      <span style={{ flexShrink: 0, width: 24, height: 24, marginTop: 8, color: ink.text, visibility: selected ? "visible" : "hidden" }}>
        <Glyph kind="check" size={24} />
      </span>
    </div>
  );
}

/** A textarea as the kit draws it, with what's typed and the caret.
 *  `rows`: its height in lines; `focused`: the ring and the caret. */
export function TextBox({ value, placeholder, rows = 3, focused = false, typing = false, mark }) {
  const ink = useInk();
  return (
    <div data-mark={mark} style={{ ...inputStyle, minHeight: rows * 24 + 25, whiteSpace: "pre-wrap", overflowWrap: "anywhere",
      ...(focused ? focusRing(ink) : null) }}>
      {value ? value : null}
      {focused && <Caret typing={typing} color={ink.accent} height="1.2em" style={{ marginLeft: value ? 1 : 0, marginRight: -3 }} />}
      {!value && <span style={{ color: TEXT_MUTED }}>{placeholder}</span>}
    </div>
  );
}

/**
 * Pick your quest. ideas: the suggestions, or null while they load.
 * own: null (Write your own closed) or { text, focused, typing }.
 * appear: 0..1, the cards fading in as the ideas land.
 */
export function PickScreen({ ideas, own = null, appear = 1, refreshesLeft = 3 }) {
  const ink = useInk();
  const open = !!own;
  const canContinue = open && own.text.trim().length >= 3;
  return (
    <div>
      <PageHeader title="Pick your quest" data-mark="header">One project, moved forward a little every day.</PageHeader>
      {ideas === null ? (
        <Tip stamp="sparkle" tone="default">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
            <Spinner size={18} color={ink.text} /> Finding ideas that fit you...
          </span>
        </Tip>
      ) : (
        <div style={{ opacity: appear }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {ideas.map((s, i) => (
              <Choice key={s.title} mark={`idea${i + 1}`} selected={false} stamp={KIND_STAMP[s.goal_kind] || "star"}>
                <span style={{ display: "block", fontFamily: SANS, fontWeight: 800, fontSize: "1.1rem", color: TEXT, lineHeight: 1.35 }}>
                  {s.title}
                </span>
                <span style={{ display: "block", fontFamily: SANS, fontSize: "1rem", fontWeight: 500, color: TEXT_MID, lineHeight: 1.5, marginTop: 4 }}>
                  {s.why}
                </span>
                <span style={{ display: "block", fontFamily: SANS, fontSize: "0.9rem", fontWeight: 700, color: TEXT_MUTED, marginTop: 8 }}>
                  About {s.weeks} weeks
                </span>
              </Choice>
            ))}
            <div data-mark="own" style={{ background: open ? ink.softer : WHITE, borderRadius: RADIUS.card,
              border: `1px solid ${open ? ink.text : LINE}` }}>
              <Choice bare selected={open} stamp="scroll" mark="ownTitle">
                <span style={{ display: "block", fontFamily: SANS, fontWeight: 800, fontSize: "1.1rem", color: TEXT, lineHeight: 1.35, marginTop: 9 }}>
                  Write your own
                </span>
              </Choice>
              {open && (
                <div style={{ padding: "0 18px 16px" }}>
                  <TextBox mark="ownBox" value={own.text} focused={own.focused} typing={own.typing}
                    placeholder="What do you want to build, prepare for or investigate?" />
                  {!own.text.trim() && (
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
                      {STARTERS.map((s) => (
                        <span key={s} style={{ fontFamily: SANS, fontSize: "0.95rem", fontWeight: 700, color: TEXT_MID,
                          background: WHITE, border: `1.5px solid ${BORDER}`, borderRadius: RADIUS.pill, padding: "0 14px",
                          minHeight: 44, lineHeight: 1.2, boxSizing: "border-box", display: "inline-flex", alignItems: "center" }}>
                          {s}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
          <div style={{ marginTop: 10 }}>
            <Button kind="quiet" style={{ marginLeft: -18, justifyContent: "flex-start" }}>
              New ideas<span style={{ fontWeight: 600, color: TEXT_MUTED }}>{refreshesLeft} left</span>
            </Button>
          </div>
        </div>
      )}
      <div data-mark="continue" style={{ display: "flex", gap: 12, marginTop: 22, alignItems: "center" }}>
        <Chunky disabled={!canContinue}>Continue</Chunky>
      </div>
    </div>
  );
}

/** One of Theo's answers (Talk's student card), right-aligned. */
function TheirLine({ children, mark, style }) {
  return (
    <div data-mark={mark} style={{ display: "flex", justifyContent: "flex-end", ...style }}>
      <Card style={{ maxWidth: "85%", padding: "11px 14px", fontFamily: SANS, fontSize: "1rem", fontWeight: 500,
        lineHeight: 1.55, color: TEXT, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
        {children}
      </Card>
    </div>
  );
}

/**
 * A few quick questions. messages: [{ role, content, style }] in order
 * (`style` lets a scene pop the newest one in). thinking: the advisor's reply
 * is on its way. answer: what's in the box while a question waits (null: no box).
 */
export function TalkScreen({ title, messages, thinking = false, thinkingStyle, answer = null, sendPressed = false }) {
  const ink = useInk();
  return (
    <div>
      <PageHeader title="A few quick questions" data-mark="header">
        {title.replace(/[.!?\s]+$/, "")}. Your answers shape the plan and every day's task.
      </PageHeader>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {messages.map((m, i) => (m.role === "advisor" ? (
          <div key={i} data-mark={`m${i + 1}`} style={m.style}>
            <Tip stamp="chat" style={{ whiteSpace: "pre-wrap" }}>{m.content}</Tip>
          </div>
        ) : (
          <TheirLine key={i} mark={`m${i + 1}`} style={m.style}>{m.content}</TheirLine>
        )))}
        {thinking && (
          <div data-mark="thinking" style={thinkingStyle}>
            <Tip stamp="chat" tone="default">
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <Spinner size={16} color={ink.text} /> Thinking...
              </span>
            </Tip>
          </div>
        )}
      </div>
      {answer !== null && (
        <div data-mark="box" style={{ marginTop: 14 }}>
          <TextBox value={answer} rows={2} placeholder="A sentence is plenty." />
        </div>
      )}
      <div data-mark="send" style={{ display: "flex", gap: 12, marginTop: 18, alignItems: "center", flexWrap: "wrap" }}>
        <Chunky disabled={answer === null || !answer.trim()} pressed={sendPressed}>Send</Chunky>
        <Button kind="quiet">Skip, just plan it</Button>
        <Button kind="quiet">Back</Button>
      </div>
    </div>
  );
}

/** The drafted plan (DraftReview): the quest's name and summary, its
 *  milestones with how long each takes, and Start quest. */
export function PlanScreen({ plan }) {
  return (
    <div>
      <PageHeader title={plan.title} style={{ overflowWrap: "anywhere" }} data-mark="header">{plan.summary}</PageHeader>
      <section>
        <div data-mark="milestones" style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 8 }}>
          <StampTile kind="flag" />
          <Heading>
            Milestones
            <span style={{ fontWeight: 700, fontSize: "1rem", color: TEXT_MUTED, marginLeft: 8, fontVariantNumeric: "tabular-nums" }}>
              {plan.milestones.length}
            </span>
          </Heading>
        </div>
        <p style={{ margin: "0 0 16px", fontFamily: SANS, fontSize: "1rem", fontWeight: 500, color: TEXT_MUTED, lineHeight: 1.55 }}>
          {plan.totalDays} days at {plan.dailyMinutes} minutes a day. Start today and you finish around{" "}
          <strong style={{ fontWeight: 700, color: TEXT }}>{plan.finish}</strong>. Your advisor can reshape milestones later
          if the plan stops fitting.
        </p>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {plan.milestones.map((m) => <MilestoneCard key={m.position} m={m} mark={`m${m.position}`} />)}
        </div>
      </section>
      <div data-mark="start" style={{ display: "flex", gap: 12, marginTop: 24, alignItems: "center", flexWrap: "wrap" }}>
        <Chunky>Start quest</Chunky>
        <Button kind="quiet" style={{ paddingLeft: 12, paddingRight: 12 }}>Discard and pick again</Button>
      </div>
      <p style={{ margin: "8px 0 0", fontFamily: SANS, fontSize: "0.9rem", fontWeight: 600, color: TEXT_MUTED, lineHeight: 1.5 }}>
        Picking again maps a new plan, which uses another of this month's plans.
      </p>
    </div>
  );
}
