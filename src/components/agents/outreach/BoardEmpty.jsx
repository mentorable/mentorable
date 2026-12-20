import { Glyph } from "../Icons.jsx";
import { FOCUS_CLASS, PRESS_CLASS, RADIUS, SANS, TEXT, TEXT_MID, useAgentInk } from "../agentUi.js";
import { LINK_CLASS, SR_ONLY } from "../../ui/kit.jsx";
import { readableOn } from "../../../lib/theme.js";
import { BeakerStamp, GRAIN, OpenEnvelope, PAPER } from "./EmptyLetter.jsx";
import { BLOCK_COPY } from "./options.js";

// The board before its first card: a letter from Beaker, pulled out of an
// opened airmail envelope, saying what Beaker does, with a red stamp in its
// bottom-right quarter that Beaker stands in (the only Beaker on screen
// besides the one at the desk, and this one never speaks). Under the
// letter's text: "Give Beaker a goal" (New outreach) and "Add someone you
// already know" (the board's Add a contact form).
//
// When nothing new can start (no drafts left) the button would lead nowhere,
// so a P.S. says why instead; with no searches left the button still opens
// New outreach, where Beaker can write to someone the student names.

const RULE = 32;                     // the ruled line height; every text line sits on one
const RULE_INK = "#dde4ee";
const SIGNATURE = "#243f8f";         // Beaker's cap band: the letter is signed in postal blue
const CLS = "bl";

// Layout that follows the board's own width (a container query), so it is
// right in a narrow column as well as on a phone.
const CSS = `
.${CLS}-wrap { container-type: inline-size; }
.${CLS}-stage { position: relative; max-width: 980px; margin: 0 auto; padding: 30px 0 40px; --bl-fs: 1.05rem; --bl-stamp-h: ${RULE * 5}px; }
.${CLS}-env { position: absolute; left: 0; right: 0; top: 170px; bottom: 0; transform: rotate(-1.4deg); }
.${CLS}-sheet { position: relative; width: min(700px, 100% - 64px); margin: 0 auto; box-sizing: border-box;
  padding: 32px 48px 34px; }
.${CLS}-bottom { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "sign stamp" "ps ps" "acts acts";
  align-items: end; gap: 0 20px; }
.${CLS}-sign { grid-area: sign; }
.${CLS}-ps { grid-area: ps; }
.${CLS}-stampcell { grid-area: stamp; height: var(--bl-stamp-h); box-sizing: border-box; display: flex; align-items: flex-end;
  padding-left: 96px; padding-bottom: 5px; }
.${CLS}-stamp-s { display: none; }
.${CLS}-actions { grid-area: acts; display: flex; flex-wrap: wrap; align-items: center; gap: 10px 18px; margin-top: ${RULE / 2}px; }
@media (prefers-reduced-motion: no-preference) {
  .${CLS}-sheet { animation: ${CLS}-rise 0.7s cubic-bezier(.2,.7,.25,1) both; }
  @keyframes ${CLS}-rise { from { transform: translateY(26px); opacity: 0; } to { transform: none; opacity: 1; } }
}
@container (max-width: 620px) {
  .${CLS}-stage { padding: 34px 0 34px; --bl-fs: 1rem; --bl-stamp-h: ${RULE * 4}px; }
  .${CLS}-env { top: 150px; left: 0; right: 0; transform: rotate(-1deg); }
  .${CLS}-sheet { width: calc(100% - 14px); padding: 24px 20px 24px; }
  .${CLS}-stampcell { padding-left: 30px; padding-bottom: 5px; }
  .${CLS}-stamp-l { display: none; }
  .${CLS}-stamp-s { display: block; }
  .${CLS}-actions { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; margin-top: ${RULE / 2}px; }
  .${CLS}-actions > * { width: 100%; justify-content: center; }
}
`;
if (typeof document !== "undefined" && !document.querySelector("style[data-beaker-letter]")) {
  const el = document.createElement("style");
  el.dataset.beakerLetter = "";
  el.textContent = CSS;
  document.head.appendChild(el);
}

// The sheet: grain, two soft fold creases (folded in thirds), cream paper.
const SHEET_BG = [
  GRAIN,
  "linear-gradient(to bottom, transparent 0 calc(33.3% - 14px), rgba(120,92,48,0.045) calc(33.3% - 1px), rgba(255,255,255,0.9) 33.3%, rgba(120,92,48,0.03) calc(33.3% + 2px), transparent calc(33.3% + 12px))",
  "linear-gradient(to bottom, transparent 0 calc(66.6% - 14px), rgba(120,92,48,0.045) calc(66.6% - 1px), rgba(255,255,255,0.9) 66.6%, rgba(120,92,48,0.03) calc(66.6% + 2px), transparent calc(66.6% + 12px))",
].join(", ");

// Faint ruled lines, one under every text line of the block they sit behind.
const RULED = {
  backgroundImage: `repeating-linear-gradient(to bottom, transparent 0 ${RULE - 9}px, ${RULE_INK} ${RULE - 9}px ${RULE - 8}px, transparent ${RULE - 8}px ${RULE}px)`,
  lineHeight: `${RULE}px`,
};

const line = { margin: 0, fontFamily: SANS, fontSize: "var(--bl-fs, 1.05rem)", textWrap: "pretty", fontWeight: 600, color: TEXT, lineHeight: `${RULE}px` };

/** `stopped`: nothing new can start. `canFind`: a search is still left (with
 *  none, Beaker can still write to someone the student names). `onNew` opens
 *  New outreach; `onAdd` opens the board's Add a contact form (the link is
 *  left out when it is not given). */
export default function BoardEmpty({ stopped = false, canFind = true, onNew, onAdd }) {
  const ink = useAgentInk();
  const onPaper = readableOn(ink.accent, PAPER, 4.5);
  // Out of searches but not drafts: only the named-person path is left.
  const named = !stopped && !canFind;

  const lines = [
    named
      ? "Name someone you have in mind, and I'll read up on them."
      : "Give me one goal and I'll find up to 60 real people who are within reach for you.",
    named ? null : "I draft an email to each one you keep, up to 50 at a time.",
    "Every fact has a source, and every address is one I found on a real page.",
    named ? "You read the email and send it yourself." : "You skim one list, change what you like, and press Send all.",
  ].filter(Boolean);
  const ps = stopped
    ? "You can still add people by hand with Add a contact, and keep track of who you write to here."
    : named ? BLOCK_COPY.finds.short : null;

  return (
    <section aria-labelledby="ob-empty-title" className={`${CLS}-wrap`}>
      <div className={`${CLS}-stage`}>
        <div className={`${CLS}-env`}><OpenEnvelope flapH={168} /></div>

        <div className={`${CLS}-sheet`} style={{ background: PAPER, backgroundImage: SHEET_BG, borderRadius: 3,
          boxShadow: "0 1px 1px rgba(70,48,20,0.10), 0 2px 6px rgba(70,48,20,0.08), 0 22px 40px -18px rgba(70,48,20,0.38)" }}>
          {/* The letterhead: who it is for, over a double rule in the accent. */}
          <h2 id="ob-empty-title" style={{ margin: 0, paddingBottom: 10, fontFamily: SANS, fontSize: "0.95rem", fontWeight: 800,
            letterSpacing: "0.12em", textTransform: "uppercase", color: onPaper,
            borderBottom: `3px double ${onPaper}` }}>
            A letter for you
            <span style={SR_ONLY}>. Your board is empty.</span>
          </h2>

          <div style={{ ...RULED, paddingTop: RULE / 2, backgroundPosition: `0 ${RULE / 2}px`, backgroundRepeat: "repeat-x" }}>
            <p style={{ ...line, fontWeight: 700, fontSize: "1.15rem" }}>Hi there,</p>
            {lines.map((t) => <p key={t} style={line}>{t}</p>)}

          </div>

          <div className={`${CLS}-bottom`} style={{ ...RULED, backgroundSize: "100% var(--bl-stamp-h)", backgroundRepeat: "no-repeat" }}>
            <div className={`${CLS}-sign`}>
              <p style={{ ...line, fontWeight: 600 }}>Yours,</p>
              <p style={{ ...line, display: "inline-block", position: "relative", fontSize: "1.55rem", fontWeight: 800,
                letterSpacing: "0.01em", color: SIGNATURE }}>
                Beaker
                {/* A pen stroke under the name. */}
                <svg aria-hidden="true" width="92" height="12" viewBox="0 0 92 12"
                  style={{ position: "absolute", left: -2, bottom: -2, overflow: "visible" }}>
                  <path d="M2 8 C 22 3, 48 2, 70 5 S 88 9, 90 4" fill="none" stroke={SIGNATURE} strokeWidth="1.8"
                    strokeLinecap="round" opacity="0.7" />
                </svg>
              </p>
            </div>
            <div className={`${CLS}-stampcell`}>
              <div className={`${CLS}-stamp-l`}><BeakerStamp /></div>
              <div className={`${CLS}-stamp-s`}><BeakerStamp small /></div>
            </div>

            {ps && (
              <p className={`${CLS}-ps`} style={{ ...line, ...RULED, marginTop: RULE / 2, fontSize: "1rem", color: TEXT_MID }}>
                <span style={{ fontWeight: 800, color: TEXT }}>P.S. </span>{ps}
              </p>
            )}

            {(!stopped || onAdd) && (
              <div className={`${CLS}-actions`}>
                {!stopped && (
                  <button type="button" className={`${FOCUS_CLASS} ${PRESS_CLASS}`} onClick={onNew}
                    style={{ minHeight: 48, padding: "0 22px", display: "inline-flex", alignItems: "center", gap: 9,
                      borderRadius: RADIUS.control, border: "none", background: ink.button.bg, color: ink.button.fg,
                      fontFamily: SANS, fontSize: "1.05rem", fontWeight: 800, cursor: "pointer",
                      boxShadow: "0 1px 0 rgba(0,0,0,0.12)" }}>
                    <Glyph kind="letter" size={16} />
                    {named ? "New outreach" : "Give Beaker a goal"}
                  </button>
                )}
                {onAdd && (
                  <button type="button" className={`${FOCUS_CLASS} ${LINK_CLASS}`} onClick={onAdd}
                    style={{ minHeight: 44, padding: "0 6px", display: "inline-flex", alignItems: "center",
                      border: "none", background: "none", borderRadius: 8, color: onPaper, fontFamily: SANS,
                      fontSize: "1rem", fontWeight: 700, cursor: "pointer" }}>
                    Add someone you already know
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
