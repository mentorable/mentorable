import { useEffect, useId, useMemo, useRef, useState } from "react";
import Mascot from "../Mascot.jsx";
import { PixelArrow, PixelStamp } from "../../ui/PixelIcons.jsx";
import { Button, SR_ONLY } from "../../ui/kit.jsx";
import {
  BORDER, FOCUS_CLASS, RADIUS, SANS, SURFACE, TEXT, TEXT_FAINT, TEXT_MID, TEXT_MUTED, WHITE, useAgentInk,
} from "../../ui/tokens.js";
import { addressOf, tabBusy, tabLabel, tabSentence, tabShort } from "./screenModel.js";

// The agent's screen: a browser window that shows what the agent is really
// looking at while it works on its own. Each tab is one thing that happened
// on the server (screen.py): a search with the results it got back, a page it
// opened with the start of what it read, the facts it kept, the draft it
// wrote, or the doc a student opened in Quill. Quill and Poise read the
// student's own words instead of the web: their draft or interview, the notes
// pinned to quotes from it (and how many notes the checks threw out), and
// Poise's rubric. Nothing here is staged: no tab exists until its event
// arrives, and a page only shows text that was read.
//
// Following and pausing. While the agent works, the screen follows it to each
// new tab. It pauses only when the student clearly means to look at something:
// picking a tab (even the newest), moving along the tabs with the keys,
// or focusing something inside the page (a link, a button: tabbing onto one
// counts). Scrolling never pauses it: while the page is being scrolled, the
// screen just waits a moment before following to the next tab, so a page is
// never swapped out mid-scroll. A pointer passing over it never pauses it. Pausing
// moves nothing on screen (the status line at the bottom always has its
// place), so a click always lands where it was aimed. "Show the latest" resumes,
// with a count of what opened meanwhile; once the run has finished the same
// button reads the same. The tabs are a real tablist (arrow keys from
// whichever tab has focus, Home, End). A search result the agent went on to
// read has a button that jumps to the tab where it read it.
//
// The checklist beside the screen is the page's running commentary, so the
// screen only speaks (one polite status) when the student pauses or resumes it
// themself. Where there is no checklist (Quill's doc sheet) the host page
// announces instead.
//
// mode="doc" is the one-document view (Quill opening the student's own doc):
// no tab strip, no live pill, just the window and the page.
//
// Motion: a search's query types itself into the box and a draft writes
// itself out, once, the first time they are shown live; looking back at them
// later shows them whole. A page settles in as it loads, and the loading bar
// runs under the address. Every frame of every animation shows the content,
// and all of it is off under reduced motion.

const CSS = `
@keyframes as-load { from { opacity: .55; transform: translateY(6px); } to { opacity: 1; transform: none; } }
@keyframes as-bar { 0% { transform: translateX(-100%); } 100% { transform: translateX(250%); } }
@keyframes as-caret { 50% { opacity: 0; } }
@keyframes as-breathe { 0%, 100% { opacity: 1; } 50% { opacity: .45; } }
.as-load { animation: as-load .38s cubic-bezier(.16,1,.3,1); }
.as-bar { animation: as-bar 1.3s cubic-bezier(.65,0,.35,1) infinite; }
.as-caret { animation: as-caret 1s steps(1) infinite; }
.as-breathe { animation: as-breathe 2.4s ease-in-out infinite; }
.as-view { scrollbar-width: thin; scrollbar-color: ${TEXT_FAINT} transparent; }
.as-view::-webkit-scrollbar { width: 10px; }
.as-view::-webkit-scrollbar-thumb { background: ${TEXT_FAINT}; border-radius: ${RADIUS.pill}px; border: 3px solid ${WHITE}; }
.as-tabs { scrollbar-width: none; scroll-snap-type: x proximity; scroll-padding: 0 44px; }
.as-tab { scroll-snap-align: start; }
.as-tabs::-webkit-scrollbar { display: none; }
.as-tab.${FOCUS_CLASS}:focus-visible, .as-view.${FOCUS_CLASS}:focus-visible, .as-arrow.${FOCUS_CLASS}:focus-visible { outline-offset: -3px; }
.as-tab:hover { background: ${WHITE}; color: ${TEXT}; }
.as-link { text-decoration: none; }
.as-link:hover, .as-link:focus-visible { text-decoration: underline; text-underline-offset: 3px; }
.as-view ::selection { background: var(--as-select); }
@media (prefers-reduced-motion: reduce) {
  .as-load, .as-bar, .as-caret, .as-breathe { animation: none; }
  .as-bar { transform: none; width: 100% !important; opacity: .35; }
}
`;
if (typeof document !== "undefined" && !document.querySelector("style[data-agent-screen]")) {
  const el = document.createElement("style");
  el.dataset.agentScreen = "";
  el.textContent = CSS;
  document.head.appendChild(el);
}

const REDUCED = typeof window !== "undefined" && window.matchMedia
  ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
const reduced = () => !!REDUCED?.matches;
// After the next render. A timer, not requestAnimationFrame: animation frames
// don't run in a background or throttled tab, and focus or a reveal must still happen.
const later = (fn) => setTimeout(fn, 16);

const WAIT_MS = 2500;           // after a scroll of the page, how long following waits
const TOUCH_MS = 1500;          // after a touch on the tab strip, how long it holds still
const STAMP = { search: "search", page: "page", notes: "check", compose: "letter", doc: "scroll", review: "notebook",
  transcript: "chat", scores: "target" };
const MEASURE = "36rem";        // about 70 characters of body text
const WIDE = "44rem";           // notes, a transcript, scores: short blocks that can run wider
const AGENT_NAMES = { beaker: "Beaker", talon: "Talon", quill: "Quill", poise: "Poise" };
// What each agent's tabs can be, for its help line.
const TAB_KINDS = {
  beaker: "the searches it ran, the pages it read, the facts it kept and the draft it wrote",
  talon: "the searches it ran and the pages it read",
  quill: "your draft as Quill read it and the notes it kept",
  poise: "your interview as Poise read it, the notes it kept and the scores it gave",
};
// What the empty screen says, for an agent that reads the student's words rather than the web.
const IDLE = {
  quill: "Your draft opens here as Quill reads it, then the notes it keeps.",
  poise: "Your interview opens here as Poise reads it back, then its notes and scores.",
};
const own = (agent) => (agent === "poise" ? "interview" : "draft");
// Agents that read the student's own words, not the web: their screen has no address bar.
const READERS = ["quill", "poise"];
// The stamp beside the waiting line, before anything has opened.
const AGENT_STAMP = { beaker: "letter", talon: "search", quill: "scroll", poise: "chat" };
const EMPTY_HEIGHT = 180;
const GROW_MAX = "min(1400px, 200vh)";       // the panel before the first tab: a calm line, not a big empty box

/** Reveals `text` a few characters at a time when `animate`, else all at once. */
function useTyped(text, { animate, maxMs = 2600 }) {
  const live = animate && !reduced() && !!text;
  const [n, setN] = useState(() => (live ? 0 : text.length));
  useEffect(() => {
    if (!live) { setN(text.length); return undefined; }
    const step = Math.max(1, Math.ceil(text.length / Math.max(1, (maxMs / 1000) * 30)));
    const t = setInterval(() => setN((v) => {
      if (v + step >= text.length) { clearInterval(t); return text.length; }
      return v + step;
    }), 33);
    return () => clearInterval(t);
  }, [text, live, maxMs]);
  return text.slice(0, n);
}

function ExternalLink({ href, children, style, className = "", mark = false }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={`as-link ${FOCUS_CLASS} ${className}`.trim()}
      style={{ borderRadius: RADIUS.control, ...style }}>
      {children}
      {mark && <span aria-hidden="true" style={{ display: "inline-flex", marginLeft: 6, verticalAlign: "-2px" }}><PixelStamp kind="out" size={16} /></span>}
      <span style={SR_ONLY}> (opens in a new tab)</span>
    </a>
  );
}

/** A move inside the screen (to another tab): one look everywhere, a soft pill.
 *  Links that leave the app are underlined and carry the out mark instead. */
function Jump({ onClick, children, ink, style, ...rest }) {
  return (
    <button type="button" onClick={onClick} className={FOCUS_CLASS} {...rest}
      style={{ display: "inline-flex", alignItems: "center", gap: 6, minHeight: 44, padding: "0 14px", flexShrink: 0,
        borderRadius: RADIUS.pill, background: ink.softer, border: `1px solid ${ink.soft}`, color: ink.onSoft, fontFamily: SANS,
        fontSize: "0.9rem", fontWeight: 800, cursor: "pointer", whiteSpace: "nowrap", ...style }}>
      {children}
    </button>
  );
}

function Caret({ ink }) {
  return (
    <span aria-hidden="true" className="as-caret" style={{ display: "inline-block", width: 2, height: "1.05em",
      marginLeft: 1, verticalAlign: "-0.15em", background: ink.text }} />
  );
}

// ── The views ────────────────────────────────────────────────────────────────

function Waiting({ stamp, children }) {
  return (
    <div style={{ display: "flex", gap: 12, alignItems: "flex-start", maxWidth: MEASURE }}>
      {stamp && <span aria-hidden="true" style={{ color: TEXT_FAINT, display: "flex", paddingTop: 3 }}><PixelStamp kind={stamp} size={16} /></span>}
      <p style={{ margin: 0, fontSize: "1rem", fontWeight: 600, color: TEXT_MUTED, lineHeight: 1.55 }}>{children}</p>
    </div>
  );
}

function SearchView({ shot, readTab, onJump, ink, name, animate, next, isMobile }) {
  const typed = useTyped(shot.query, { animate, maxMs: 900 });
  const typing = typed.length < shot.query.length;
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, minHeight: 46, padding: "0 14px", boxSizing: "border-box",
        border: `1px solid ${BORDER}`, borderRadius: RADIUS.pill, background: WHITE, color: TEXT_FAINT, maxWidth: 620 }}>
        <PixelStamp kind="search" size={16} />
        <span style={{ fontSize: "1rem", fontWeight: 600, color: TEXT, minWidth: 0, overflowWrap: "anywhere", padding: "10px 0",
          lineHeight: 1.35 }}>
          <span style={SR_ONLY}>{name} searched for: </span>{typed}
          {(typing || shot.status === "active") && <Caret ink={ink} />}
        </span>
      </div>

      <div style={{ marginTop: 18 }}>
        {shot.status === "active" ? (
          <>
            <p style={SR_ONLY}>Waiting for results.</p>
            <div aria-hidden="true" style={{ display: "grid", gap: 18 }}>
              {[0.92, 0.74, 0.84].map((w, i) => (
                <div key={i} style={{ display: "grid", gap: 7 }}>
                  <span style={{ width: 120, height: 10, borderRadius: RADIUS.pill, background: SURFACE, border: `1px solid ${BORDER}` }} />
                  <span style={{ width: `${w * 100}%`, maxWidth: 520, height: 14, borderRadius: RADIUS.pill, background: ink.softer }} />
                  <span style={{ width: `${w * 88}%`, maxWidth: 480, height: 10, borderRadius: RADIUS.pill, background: SURFACE, border: `1px solid ${BORDER}` }} />
                </div>
              ))}
            </div>
          </>
        ) : shot.status === "failed" ? (
          <div style={{ display: "grid", gap: 8 }}>
            <Waiting stamp="cross">That search didn't go through. {name} carried on with its other searches.</Waiting>
            {next && <Jump ink={ink} onClick={() => onJump(next)} style={{ justifySelf: "start", marginLeft: 28 }}>Go to its next search</Jump>}
          </div>
        ) : shot.results.length === 0 ? (
          <Waiting stamp="search">Nothing came back for this one.</Waiting>
        ) : (
          <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 18 }}>
            {shot.results.map((r) => {
              const read = readTab.get(r.url);
              const tab = read?.status === "done" ? read.id : null;
              return (
                <li key={r.url} style={{ minWidth: 0, maxWidth: MEASURE }}>
                  {/* One fixed-height row: the jump to what was read lands here, so it never pushes results down. */}
                  <div style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 44, minWidth: 0 }}>
                    <span aria-hidden="true" style={{ width: 20, height: 20, borderRadius: RADIUS.control / 2, background: ink.softer,
                      color: ink.onSoft, display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: "0.9rem",
                      fontWeight: 800, lineHeight: 1, flexShrink: 0 }}>{(r.domain || "?")[0].toUpperCase()}</span>
                    <span aria-hidden="true" style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                      fontSize: "0.9rem", fontWeight: 700, color: TEXT_MUTED }}>{r.domain}</span>
                    {tab ? (
                      <Jump ink={ink} onClick={() => onJump(tab)} data-read={r.url}>
                        <PixelStamp kind="check" size={16} />{isMobile ? "What it read" : `See what ${name} read`}
                        <span style={SR_ONLY}> on {r.domain}</span>
                      </Jump>
                    ) : read?.status === "active" ? (
                      <span style={{ fontSize: "0.9rem", fontWeight: 700, color: TEXT_MUTED, whiteSpace: "nowrap" }}>Reading it now</span>
                    ) : read?.status === "failed" ? (
                      <span style={{ fontSize: "0.9rem", fontWeight: 700, color: TEXT_MUTED, whiteSpace: "nowrap" }}>Wouldn't open</span>
                    ) : null}
                  </div>
                  <ExternalLink href={r.url} mark style={{ display: "block", padding: "2px 0 8px", minHeight: 44, boxSizing: "border-box", fontSize: "1.1rem",
                    fontWeight: 800, color: ink.text, lineHeight: 1.35, overflowWrap: "anywhere", letterSpacing: "-0.01em" }}>
                    {r.title}
                    {tab && <span style={SR_ONLY}>. {name} read this page.</span>}
                  </ExternalLink>
                  {r.snippet && (
                    <p style={{ margin: 0, fontSize: "0.95rem", fontWeight: 500, color: TEXT_MID, lineHeight: 1.5 }}>{r.snippet}</p>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
}

function PageView({ shot, name, ink, from, onJump }) {
  if (shot.status === "active") {
    return (
      <div style={{ display: "grid", gap: 18 }}>
        <Waiting stamp="page">{name} reads the page itself, not just the search result.</Waiting>
        <div aria-hidden="true" style={{ display: "grid", gap: 10, maxWidth: MEASURE }}>
          <span style={{ width: "60%", height: 18, borderRadius: RADIUS.pill, background: ink.softer }} />
          {[1, 0.94, 0.97, 0.7].map((w, i) => (
            <span key={i} style={{ width: `${w * 100}%`, height: 11, borderRadius: RADIUS.pill, background: SURFACE,
              border: `1px solid ${BORDER}` }} />
          ))}
        </div>
      </div>
    );
  }
  if (shot.status === "failed") {
    return (
      <div style={{ display: "grid", gap: 12 }}>
        <Waiting stamp="cross">{shot.domain} wouldn't open, or had nothing to read. That happens, and {name} moved on to the next page.</Waiting>
        <p style={{ margin: "0 0 0 28px", fontSize: "0.95rem", fontWeight: 600, color: TEXT_MUTED, lineHeight: 1.5 }}>
          <ExternalLink href={shot.url} style={{ color: ink.text, fontWeight: 800, textDecoration: "underline", textUnderlineOffset: 3,
            display: "inline-flex", alignItems: "center", minHeight: 44 }} mark>Try opening it yourself</ExternalLink>
        </p>
      </div>
    );
  }
  const cut = shot.excerpt && shot.excerpt.length >= 880;
  const link = { color: ink.text, fontWeight: 800, textDecoration: "underline", textUnderlineOffset: 3, display: "inline-flex",
    alignItems: "center", minHeight: 44 };
  return (
    <article style={{ maxWidth: MEASURE }}>
      <h3 style={{ margin: 0, fontSize: "1.3rem", fontWeight: 800, color: TEXT, lineHeight: 1.3, letterSpacing: "-0.01em",
        overflowWrap: "anywhere" }}>{shot.title || shot.domain}</h3>
      <p style={{ margin: "4px 0 0", fontSize: "0.9rem", fontWeight: 700, color: TEXT_MUTED }}>{shot.domain}</p>
      <p style={{ margin: "14px 0 0", fontSize: "1rem", fontWeight: 500, color: TEXT_MID, lineHeight: 1.7, overflowWrap: "anywhere" }}>
        {shot.excerpt || "This page had no text to show here."}{cut && "…"}
      </p>
      <div style={{ margin: "16px 0 0", paddingTop: 6, borderTop: `1px solid ${BORDER}`, display: "flex", flexWrap: "wrap",
        alignItems: "center", gap: "0 18px", fontSize: "0.95rem" }}>
        <span style={{ fontWeight: 600, color: TEXT_MUTED, lineHeight: 1.5 }}>
          {cut ? `That's the start of what ${name} read.` : `That's what ${name} read.`}
        </span>
        <ExternalLink href={shot.url} style={link} mark>Open the page</ExternalLink>
        {from && <Jump ink={ink} onClick={() => onJump(from, shot.url)}>Back to the search</Jump>}
      </div>
    </article>
  );
}

function NotesView({ shot, ink, name }) {
  return (
    <div style={{ maxWidth: MEASURE }}>
      <h3 style={{ margin: 0, fontSize: "1.1rem", fontWeight: 800, color: TEXT, lineHeight: 1.3 }}>{shot.title || "What checked out"}</h3>
      <p style={{ margin: "4px 0 14px", fontSize: "0.95rem", fontWeight: 500, color: TEXT_MUTED, lineHeight: 1.5 }}>
        Each fact links to the page {name} found it on. Anything it couldn't find on a page was left out.
      </p>
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6 }}>
        {shot.notes.map((n, i) => (
          <li key={i} style={{ display: "grid", gridTemplateColumns: "24px minmax(0,1fr)", gap: 10, alignItems: "start" }}>
            <span aria-hidden="true" style={{ width: 24, height: 24, borderRadius: RADIUS.control / 2, background: ink.softer,
              color: ink.onSoft, display: "flex", alignItems: "center", justifyContent: "center" }}><PixelStamp kind="check" size={16} /></span>
            <span style={{ display: "grid", fontSize: "1rem", fontWeight: 600, color: TEXT, lineHeight: 1.5, minWidth: 0 }}>
              <span>{n.text}</span>
              {n.url && (
                <ExternalLink href={n.url} mark style={{ justifySelf: "start", display: "inline-flex", alignItems: "center",
                  minHeight: 44, color: ink.text, fontSize: "0.9rem", fontWeight: 800, textDecoration: "underline",
                  textUnderlineOffset: 3, overflowWrap: "anywhere" }}>
                  <span style={SR_ONLY}>Source: </span>{n.domain}
                </ExternalLink>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ComposeView({ shot, ink, animate }) {
  const body = useTyped(shot.body, { animate, maxMs: 2600 });
  const writing = body.length < shot.body.length;
  const row = { display: "grid", gridTemplateColumns: "72px minmax(0,1fr)", gap: 8, padding: "9px 0",
    borderBottom: `1px solid ${BORDER}`, fontSize: "1rem", lineHeight: 1.4 };
  return (
    <div style={{ maxWidth: MEASURE }}>
      <div style={row}><span style={{ fontWeight: 700, color: TEXT_MUTED }}>To</span>
        <span style={{ fontWeight: 600, color: TEXT, overflowWrap: "anywhere" }}>{shot.to || "You'll add an address"}</span></div>
      <div style={row}><span style={{ fontWeight: 700, color: TEXT_MUTED }}>Subject</span>
        <span style={{ fontWeight: 700, color: TEXT, overflowWrap: "anywhere" }}>{shot.subject}</span></div>
      <p style={{ margin: "14px 0 0", whiteSpace: "pre-wrap", fontSize: "1rem", fontWeight: 500, color: TEXT, lineHeight: 1.65,
        overflowWrap: "anywhere" }}>
        {writing && <span style={SR_ONLY}>{shot.body}</span>}
        <span aria-hidden={writing || undefined}>{body}</span>
        {writing && <Caret ink={ink} />}
      </p>
      <p style={{ margin: "16px 0 0", display: "flex", gap: 8, alignItems: "flex-start", fontSize: "0.95rem", fontWeight: 700,
        color: TEXT_MUTED, lineHeight: 1.5 }}>
        <span aria-hidden="true" style={{ display: "flex", paddingTop: 2, flexShrink: 0 }}><PixelStamp kind="lock" size={16} /></span>
        Not sent. It waits on your board for you to read, change and send yourself.
      </p>
    </div>
  );
}

function DocView({ shot, name, isMobile, agent, quotes, active, ink, note, onBack }) {
  const fromAgent = shot.source === "text" && !shot.url && !shot.fileName;     // the agent reading, not an import
  const what = fromAgent ? `your ${own(agent)}` : "your doc";
  if (shot.status === "active") {
    return <Waiting stamp="scroll">{fromAgent ? `Word for word, exactly as you ${agent === "poise" ? "said" : "wrote"} it.` : `Opening ${what}.`}</Waiting>;
  }
  if (shot.status === "failed") {
    return <Waiting stamp="cross">{fromAgent ? `${name} couldn't read ${what}. ${RETRY[agent] || ""}`.trim() : `${name} couldn't open that doc. What went wrong is just above.`}</Waiting>;
  }
  const paras = shot.text.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  return (
    <div style={{ maxWidth: 640, margin: "0 auto", padding: isMobile ? "2px 0" : "8px clamp(0px, 3vw, 24px)", boxSizing: "border-box" }}>
      {note && onBack && <NoteCallout note={note} agent={agent} ink={ink} onBack={onBack} />}
      {shot.title && (
        <h3 style={{ margin: "0 0 14px", fontSize: "1.3rem", fontWeight: 800, color: TEXT, lineHeight: 1.3, overflowWrap: "anywhere" }}>
          {shot.title}
        </h3>
      )}
      {paras.slice(0, 80).map((p, i) => (
        <p key={i} style={{ margin: i ? "12px 0 0" : 0, fontSize: "1rem", fontWeight: 500, color: TEXT, lineHeight: 1.7,
          overflowWrap: "anywhere", maxWidth: MEASURE }}>{quotes?.length ? <Marked text={p} quotes={quotes} active={active} ink={ink} /> : p}</p>
      ))}
    </div>
  );
}

const norm = (t) => (t || "").replace(/\s+/g, " ").trim();

/** Where each quote sits in `text` (already normalised): first match, case aside, no overlaps. */
function quoteRanges(text, quotes) {
  const low = text.toLowerCase();
  const found = [];
  (quotes || []).forEach((q, i) => {
    const want = norm(q).toLowerCase();
    const at = want ? low.indexOf(want) : -1;
    if (at >= 0) found.push({ start: at, end: at + want.length, i });
  });
  found.sort((a, b) => a.start - b.start);
  const out = [];
  for (const r of found) if (!out.length || r.start >= out[out.length - 1].end) out.push(r);
  return out;
}

/** The student's text with every quoted passage lightly marked, and the one asked for marked more. */
function Marked({ text, quotes, active, ink }) {
  const t = norm(text);
  const ranges = quoteRanges(t, quotes);
  if (!ranges.length) return t;
  const parts = [];
  let at = 0;
  for (const r of ranges) {
    if (r.start > at) parts.push(t.slice(at, r.start));
    const on = r.i === active;
    // Every quoted passage is underlined; the one a note opened is filled and carries a "Note" tag,
    // which is where focus lands (so the focus ring never looks like the highlight).
    if (on) {
      parts.push(
        <span key={`tag-${r.start}`} data-tag={r.i} tabIndex={-1} className={FOCUS_CLASS}
          style={{ display: "inline-block", margin: "0 4px 0 2px", padding: "0 7px", borderRadius: RADIUS.pill,
            background: ink.button.bg, color: ink.button.fg, fontSize: "0.9rem", fontWeight: 800, lineHeight: 1.5,
            verticalAlign: "1px" }}>
          Note<span style={SR_ONLY}>: the passage it points at,</span>
        </span>,
      );
    }
    parts.push(
      <mark key={r.start} data-quote={r.i}
        style={{ background: on ? ink.soft : "transparent", color: TEXT, borderRadius: on ? 4 : 0, padding: on ? "1px 2px" : 0,
          borderBottom: `2px solid ${ink.ring}` }}>
        {t.slice(r.start, r.end)}
      </mark>,
    );
    at = r.end;
  }
  if (at < t.length) parts.push(t.slice(at));
  return parts;
}

/** An honest next step after a reading agent's step failed. */
const RETRY = {
  quill: "You can ask Quill again from the editor when you're ready.",
  poise: "You can try again from this interview's page.",
};

/** Above the draft or transcript after a note's quote opened it: the note, and the way back to it. */
function NoteCallout({ note, agent, ink, onBack }) {
  return (
    // Sticky at the top of the screen's scroll, so the note and "Back to the note" stay in view beside the passage.
    <div data-callout="" style={{ position: "sticky", top: -18, zIndex: 2, display: "grid", gap: 6, margin: "0 0 16px",
      padding: "10px 12px", border: `1px solid ${ink.soft}`, borderRadius: RADIUS.control, background: WHITE, maxWidth: WIDE,
      boxSizing: "border-box", outline: `8px solid ${WHITE}`, boxShadow: `0 14px 12px 4px ${WHITE}` }}>
      <p style={{ margin: 0, fontSize: "0.9rem", fontWeight: 800, color: ink.onSoft }}>The note on the marked passage</p>
      {agent === "poise" && note.question && (
        <p style={{ margin: 0, fontSize: "0.9rem", fontWeight: 600, color: TEXT_MUTED, lineHeight: 1.5, overflowWrap: "anywhere" }}>
          <span style={SR_ONLY}>The interviewer asked: </span><span aria-hidden="true">Asked: </span>“{note.question}”
        </p>
      )}
      <p style={{ margin: 0, fontSize: "1rem", fontWeight: 500, color: TEXT_MID, lineHeight: 1.6, overflowWrap: "anywhere" }}>{note.observation}</p>
      <Jump ink={ink} onClick={onBack} style={{ justifySelf: "start" }}>Back to the note</Jump>
    </div>
  );
}

/** Grey placeholder lines while the agent reads: they show the shape, never made-up text. */
function Lines({ ink, widths = [0.6, 1, 0.94, 0.7] }) {
  return (
    <div aria-hidden="true" style={{ display: "grid", gap: 10, maxWidth: MEASURE }}>
      {widths.map((w, i) => (
        <span key={i} style={{ width: `${w * 100}%`, height: i ? 11 : 16, borderRadius: RADIUS.pill,
          background: i ? SURFACE : ink.softer, border: i ? `1px solid ${BORDER}` : "none" }} />
      ))}
    </div>
  );
}

function ReviewView({ shot, ink, name, agent, onShow, found }) {
  const words = own(agent);
  if (shot.status === "active") {
    return (
      <div style={{ display: "grid", gap: 18 }}>
        <Waiting stamp="notebook">Every note has to point at words you {agent === "poise" ? "said" : "wrote"}.</Waiting>
        <Lines ink={ink} />
      </div>
    );
  }
  if (shot.status === "failed") return <Waiting stamp="cross">{name} couldn't finish its notes on your {words}. {RETRY[agent]}</Waiting>;
  const quoteMark = { color: ink.text, fontWeight: 800 };
  return (
    <div style={{ maxWidth: WIDE }}>
      <h3 style={{ margin: 0, fontSize: "1.1rem", fontWeight: 800, color: TEXT, lineHeight: 1.3 }}>{name}'s notes</h3>
      <p style={{ margin: "4px 0 14px", fontSize: "0.95rem", fontWeight: 500, color: TEXT_MUTED, lineHeight: 1.5 }}>
        {agent === "poise" ? "Each note points at something you said." : `Each note points at your own words. ${name} never rewrites them.`}
      </p>
      {shot.notes.length === 0 ? (
        <Waiting stamp="notebook">{name} kept no notes this time.</Waiting>
      ) : (
        <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 18 }}>
          {shot.notes.map((n, i) => (
            <li key={i} style={{ display: "grid", gap: 8, minWidth: 0 }}>
              {/* Poise: the interviewer's question the quote answers, copied by code from the
                  transcript. Shown once for a run of notes on the same question. */}
              {agent === "poise" && n.question && n.question !== shot.notes[i - 1]?.question && (
                <p style={{ margin: 0, display: "flex", gap: 8, alignItems: "flex-start", fontSize: "0.9rem", fontWeight: 600,
                  color: TEXT_MUTED, lineHeight: 1.5, overflowWrap: "anywhere" }}>
                  <span aria-hidden="true" style={{ display: "flex", paddingTop: 2, flexShrink: 0 }}><PixelStamp kind="chat" size={16} /></span>
                  <span><span style={SR_ONLY}>The interviewer asked: </span><span aria-hidden="true">Asked: </span>“{n.question}”</span>
                </p>
              )}
              {onShow && found?.[i] ? (
                // The quote is the way to its passage: it opens the draft or transcript there.
                <button type="button" onClick={() => onShow(i)} className={FOCUS_CLASS} data-note={i}
                  style={{ display: "grid", gap: 4, width: "100%", minHeight: 44, margin: 0, padding: "8px 12px", textAlign: "left",
                    border: `1px solid ${ink.soft}`, background: ink.softer, borderRadius: RADIUS.control, fontFamily: SANS,
                    fontSize: "1rem", fontWeight: 600, color: TEXT, lineHeight: 1.55, overflowWrap: "anywhere", cursor: "pointer" }}>
                  {/* The name ends with the visible words (WCAG 2.5.3): "You wrote: “…”. Show in your draft". */}
                  <span>
                    <span style={SR_ONLY}>You {agent === "poise" ? "said" : "wrote"}: </span>
                    <span aria-hidden="true" style={quoteMark}>“</span>{n.quote}<span aria-hidden="true" style={quoteMark}>”</span>
                    <span style={SR_ONLY}>. </span>
                  </span>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "0.9rem", fontWeight: 800,
                    color: ink.onSoft }}>
                    {agent === "poise" ? "Show in the transcript" : "Show in your draft"}
                    <span aria-hidden="true" style={{ display: "inline-flex" }}><PixelArrow size={12} /></span>
                  </span>
                </button>
              ) : (
                <blockquote style={{ margin: 0, padding: "8px 12px", border: `1px solid ${ink.soft}`, background: ink.softer,
                  borderRadius: RADIUS.control, fontSize: "1rem", fontWeight: 600, color: TEXT,
                  lineHeight: 1.55, overflowWrap: "anywhere" }}>
                  <span style={SR_ONLY}>You {agent === "poise" ? "said" : "wrote"}: </span>
                  <span aria-hidden="true" style={quoteMark}>“</span>{n.quote}<span aria-hidden="true" style={quoteMark}>”</span>
                </blockquote>
              )}
              <p style={{ margin: 0, fontSize: "1rem", fontWeight: 500, color: TEXT_MID, lineHeight: 1.6, overflowWrap: "anywhere" }}>
                {n.observation}
              </p>
              {agent !== "poise" && n.question && (
                <p style={{ margin: 0, display: "flex", gap: 8, alignItems: "flex-start", fontSize: "1rem", fontWeight: 500,
                  color: TEXT, lineHeight: 1.6, overflowWrap: "anywhere" }}>
                  <span aria-hidden="true" style={{ display: "flex", paddingTop: 4, flexShrink: 0, color: ink.text }}><PixelStamp kind="question" size={16} /></span>
                  <span><span style={SR_ONLY}>A question to think about: </span>{n.question}</span>
                </p>
              )}
            </li>
          ))}
        </ol>
      )}
      {shot.dropped > 0 && (
        <p style={{ margin: "16px 0 0", paddingTop: 10, borderTop: `1px solid ${BORDER}`, fontSize: "0.95rem", fontWeight: 600,
          color: TEXT_MUTED, lineHeight: 1.5 }}>
          {name} set aside {shot.dropped} {shot.dropped === 1 ? "note" : "notes"} it couldn't pin to {agent === "poise" ? "what you said" : "your words"}.
        </p>
      )}
    </div>
  );
}

function TranscriptView({ shot, ink, name, isMobile, quotes, active, note, onBack }) {
  if (shot.status === "active") {
    return (
      <div style={{ display: "grid", gap: 18 }}>
        <Waiting stamp="chat">Line by line, exactly as it was said.</Waiting>
        <Lines ink={ink} widths={[0.5, 0.9, 0.5, 0.8]} />
      </div>
    );
  }
  if (shot.status === "failed") return <Waiting stamp="cross">{name} couldn't read back your interview. {RETRY.poise}</Waiting>;
  if (!shot.lines.length) return <Waiting stamp="chat">There was nothing said to read back.</Waiting>;
  return (
    <div style={{ maxWidth: WIDE }}>
      {note && onBack && <NoteCallout note={note} agent="poise" ink={ink} onBack={onBack} />}
      <h3 style={{ margin: "0 0 10px", fontSize: "1.1rem", fontWeight: 800, color: TEXT, lineHeight: 1.3 }}>
        Your interview, as {name} read it
      </h3>
      <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 4 }}>
        {shot.lines.map((l, i) => {
          const you = l.speaker === "student";
          return (
            <li key={i} style={{ display: "grid", gridTemplateColumns: isMobile ? "minmax(0,1fr)" : "minmax(0, 6.5rem) minmax(0,1fr)",
              gap: isMobile ? 2 : 10, padding: "8px 10px",
              borderRadius: RADIUS.control, background: you ? ink.softer : "transparent", alignItems: "baseline" }}>
              <span style={{ fontSize: "0.9rem", fontWeight: 800, color: you ? ink.onSoft : TEXT_MUTED }}>
                {you ? "You" : "Interviewer"}<span style={SR_ONLY}>:</span>
              </span>
              <span style={{ fontSize: "1rem", fontWeight: you ? 600 : 500, color: you ? TEXT : TEXT_MID, lineHeight: 1.55,
                overflowWrap: "anywhere" }}>{you && quotes?.length ? <Marked text={l.text} quotes={quotes} active={active} ink={ink} /> : l.text}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function ScoresView({ shot, ink, name, isMobile }) {
  if (shot.status === "active") {
    return (
      <div style={{ display: "grid", gap: 18 }}>
        <Waiting stamp="target">Each part from 1 to 5, from what you said.</Waiting>
        <Lines ink={ink} />
      </div>
    );
  }
  if (shot.status === "failed") return <Waiting stamp="cross">{name} couldn't score this one. {RETRY.poise}</Waiting>;
  if (!shot.rows.length) return <Waiting stamp="target">There was too little to score this time.</Waiting>;
  return (
    <div style={{ maxWidth: WIDE }}>
      <h3 style={{ margin: 0, fontSize: "1.1rem", fontWeight: 800, color: TEXT, lineHeight: 1.3 }}>{shot.title || "Practice scores"}</h3>
      <p style={{ margin: "4px 0 14px", fontSize: "0.95rem", fontWeight: 500, color: TEXT_MUTED, lineHeight: 1.5 }}>
        1 is just starting out, 5 is strong. A mark for this practice, not a prediction.
      </p>
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 14 }}>
        {shot.rows.map((r, i) => (
          <li key={i} style={{ display: "grid", gap: 4, minWidth: 0 }}>
            {/* A fixed label column on wider screens, so every score sits right beside its label. */}
            <div style={isMobile ? { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }
              : { display: "grid", gridTemplateColumns: "minmax(0, 14rem) auto auto", justifyContent: "start", alignItems: "center", columnGap: 12 }}>
              <span style={{ flex: "1 1 10rem", minWidth: 0, fontSize: "1rem", fontWeight: 800, color: TEXT, overflowWrap: "anywhere" }}>{r.label}</span>
              <span aria-hidden="true" style={{ display: "inline-flex", gap: 4 }}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <span key={n} style={{ width: 12, height: 12, background: n <= r.score ? ink.text : SURFACE,
                    border: `1px solid ${n <= r.score ? ink.text : TEXT_FAINT}` }} />
                ))}
              </span>
              <span style={{ fontSize: "0.95rem", fontWeight: 800, color: TEXT, whiteSpace: "nowrap" }}>{r.score} of 5</span>
            </div>
            {r.note && <p style={{ margin: 0, fontSize: "0.95rem", fontWeight: 500, color: TEXT_MID, lineHeight: 1.55, overflowWrap: "anywhere" }}>{r.note}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ── The window ───────────────────────────────────────────────────────────────

function TabIcon({ shot, ink }) {
  // Working: the tab's own glyph, breathing, so a tab never swaps its icon as it finishes.
  if (shot.status === "active") return <span aria-hidden="true" className="as-breathe" style={{ display: "flex", color: ink.text }}><PixelStamp kind={STAMP[shot.kind]} size={16} /></span>;
  if (shot.status === "failed") return <span aria-hidden="true" style={{ display: "flex", color: TEXT_FAINT }}><PixelStamp kind="cross" size={16} /></span>;
  return <span aria-hidden="true" style={{ display: "flex" }}><PixelStamp kind={STAMP[shot.kind]} size={16} /></span>;
}

function StatePill({ state, ink, short }) {
  const on = state === "live";
  const text = { live: short ? "Latest" : "Showing the latest", waiting: short ? "Waiting" : "Waiting for you",
    paused: short ? "Looking back" : "You're looking back",
    done: short ? "Done" : "Finished" }[state];
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 7, padding: "3px 10px", borderRadius: RADIUS.pill,
      background: on ? ink.softer : WHITE, border: `1px solid ${on ? ink.soft : BORDER}`,
      color: on ? ink.onSoft : TEXT_MID, fontSize: "0.9rem", fontWeight: 800, whiteSpace: "nowrap" }}>
      <span aria-hidden="true" className={on ? "as-breathe" : undefined}
        style={{ width: 8, height: 8, background: on ? ink.text : TEXT_FAINT }} />
      {text}
    </span>
  );
}

/** Whether the tab strip has more tabs off either edge. */
function useOverflow(ref, deps) {
  const [edges, setEdges] = useState({ left: false, right: false });
  const recheck = () => {
    const el = ref.current;
    if (el) setEdges({ left: el.scrollLeft > 2, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 });
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const check = recheck;
    check();
    el.addEventListener("scroll", check, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(check) : null;
    ro?.observe(el);
    return () => { el.removeEventListener("scroll", check); ro?.disconnect(); };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return [edges, recheck];
}

/**
 * shots:   the tabs, from mergeScreen
 * agent:   "beaker" | "talon" | "quill" | "poise", for the name and the mascot
 * running: whether the agent is still working
 * idle:    what the empty screen says before the first tab opens
 * mode:    "tabs" (default), or "doc" for one document and no tab strip
 * mascot:  show the agent in the title bar (where no mascot is on the page already)
 * sceneMascot: the page already shows the agent at work, so the empty screen shows no mascot of its own
 * narrated: the page beside it already says what the agent is doing (AtWork's strip), so the
 *          status line never repeats it; it speaks only when the student looks back
 * endOn:   a tab kind ("review") to land on when the run finishes, unless the student picked a tab
 */
export default function AgentScreen({ shots, agent = "beaker", running = false, isMobile = false, height, idle, mode = "tabs",
  mascot = false, sceneMascot = false, narrated = sceneMascot, endOn = null, style }) {
  const ink = useAgentInk();
  const name = AGENT_NAMES[agent] || "The agent";
  const [pick, setPick] = useState(null);
  const [seenAt, setSeenAt] = useState(0);
  const [help, setHelp] = useState(false);
  const [said, setSaid] = useState("");       // spoken only on the student's own pause and resume
  const tabRefs = useRef(new Map());
  const stripRef = useRef(null);
  const panelRef = useRef(null);
  const animated = useRef(new Set());       // tabs already typed out once, live
  const baseId = useId();
  const tabsMode = mode !== "doc";

  const latest = shots.length ? shots[shots.length - 1] : null;
  // Following waits while the page is being scrolled (WAIT_MS after the last scroll).
  // Every scroll pushes the wait back, so a long read is never swapped out mid-scroll.
  const lastScroll = useRef(0);
  const holdTimer = useRef(null);
  const latestRef = useRef(null);
  latestRef.current = latest?.id || null;
  const [liveId, setLiveId] = useState(null);
  const catchUp = () => {
    clearTimeout(holdTimer.current);
    const wait = lastScroll.current + WAIT_MS - Date.now();
    if (wait <= 0) { setLiveId(latestRef.current); return; }
    holdTimer.current = setTimeout(catchUp, wait);
  };
  useEffect(() => {
    if (!latest) setLiveId(null);
    else if (!liveId) setLiveId(latest.id);
    else catchUp();
  }, [latest?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => clearTimeout(holdTimer.current), []);
  const newest = (liveId && shots.find((s) => s.id === liveId)) || latest;
  const firstSeq = shots[0]?.seq;
  useEffect(() => { if (!shots.length || firstSeq === 1) { setPick(null); setSeenAt(0); } }, [shots.length === 0, firstSeq]); // eslint-disable-line react-hooks/exhaustive-deps
  const picked = pick && shots.find((s) => s.id === pick);
  // Finished, and the student never picked a tab: land on the tab the run is for (Poise's notes, not its last score).
  const ending = !running && !picked && endOn ? [...shots].reverse().find((s) => s.kind === endOn && s.status === "done") : null;
  const shown = picked || ending || newest;
  const following = !picked;
  const missed = following ? 0 : shots.filter((s) => s.seq > seenAt).length;
  const state = !running ? "done" : following ? "live" : "paused";
  const pillState = state === "live" && liveId && latest && liveId !== latest.id ? "waiting" : state;
  const readTab = useMemo(() => {
    const map = new Map();
    for (const s of shots) if (s.kind === "page") map.set(s.url, { id: s.id, status: s.status });
    return map;
  }, [shots]);
  // The search that led to a page: the latest search before it that returned it.
  const fromSearch = useMemo(() => {
    if (!shown || shown.kind !== "page") return null;
    const before = shots.filter((s) => s.seq < shown.seq && s.kind === "search" && s.results?.some((r) => r.url === shown.url));
    return before.length ? before[before.length - 1].id : null;
  }, [shots, shown]);
  const nextSearch = useMemo(() => {
    if (!shown || shown.kind !== "search" || shown.status !== "failed") return null;
    return shots.find((s) => s.seq > shown.seq && s.kind === "search")?.id || null;
  }, [shots, shown]);
  // Notes point at passages: the review's quotes, and the draft or transcript they come from.
  const reviewShot = READERS.includes(agent) ? [...shots].reverse().find((s) => s.kind === "review" && s.status === "done") : null;
  const sourceKind = agent === "poise" ? "transcript" : "doc";
  const sourceShot = reviewShot ? [...shots].reverse().find((s) => s.kind === sourceKind && s.status === "done"
    && (s.kind !== "doc" || (s.source === "text" && !s.url && !s.fileName))) : null;
  const quotes = useMemo(() => (reviewShot && sourceShot ? reviewShot.notes.map((n) => n.quote) : []), [reviewShot, sourceShot]);
  const found = useMemo(() => {
    if (!sourceShot) return [];
    const texts = sourceShot.kind === "doc" ? sourceShot.text.split(/\n+/)
      : sourceShot.lines.filter((l) => l.speaker === "student").map((l) => l.text);
    const hit = new Set();
    for (const t of texts) for (const r of quoteRanges(norm(t), quotes)) hit.add(r.i);
    return quotes.map((_, i) => hit.has(i));
  }, [sourceShot, quotes]);
  const [target, setTarget] = useState(null);       // { i, at }: the passage a note asked to show
  const [edges, recheckEdges] = useOverflow(stripRef, [shots.length, shown?.status, tabsMode]);
  const viewHeight = height || (isMobile ? "min(460px, 62vh)" : 380);
  const reader = tabsMode && READERS.includes(agent);
  // On a phone (and for a reading agent everywhere), a finished screen grows to its content (up to GROW_MAX) instead of a scroll inside the page's scroll.
  // A reading agent's finished screen grows on every width: its notes are the thing to read.
  // Not while a note's passage is open: then the screen scrolls on its own, under the sticky note.
  const grow = !height && (isMobile || reader) && !running && shots.length > 0 && !target;
  const dropped = shots.length && shots[0].seq > 1 ? shots[0].seq - 1 : 0;

  // The run finished while "Show the latest" had focus: the button goes, so focus
  // moves to the selected tab instead of dropping to the page.
  useEffect(() => {
    if (!running && backRef.current === document.activeElement) {
      later(() => { if (shown) tabRefs.current.get(shown.id)?.focus({ preventScroll: true }); });
    }
  }, [running]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (!running) setSaid(""); }, [running]);

  // Typing plays once, the first time a tab is shown while the agent is live.
  const animate = !!shown && running && following && !animated.current.has(shown.id);
  useEffect(() => {
    if (shown && shown.status === "done") animated.current.add(shown.id);
  }, [shown?.id, shown?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  // Every tab starts at its top (a reset the screen makes is not the student
  // scrolling, so it never pauses), and the shown tab stays in view on the strip.
  const resetting = useRef(false);
  const shownRef = useRef(null);
  shownRef.current = shown?.id || null;     // read by deferred calls, so they never act on an old selection
  const hovering = useRef(false);           // the pointer is over the strip: following doesn't slide it
  const backRef = useRef(null);
  const lastFocus = useRef(null);          // the last thing focused inside the page
  // The page under a focused link or button changed (a tab finished loading):
  // the element is gone, so focus stays in the page instead of dropping out.
  useEffect(() => {
    const el = lastFocus.current;
    if (el && !el.isConnected && (document.activeElement === document.body || !document.activeElement)) {
      panelRef.current?.focus({ preventScroll: true });
    }
  }, [shown?.id, shown?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const touching = useRef(false);          // a pointer is down on the strip: don't slide it
  useEffect(() => {
    const panel = panelRef.current;
    if (panel && panel.scrollTop !== 0) { resetting.current = true; panel.scrollTop = 0; }
    // Back from a passage to its note: land on that note's quote.
    if (returnNote.current !== null && shown?.kind === "review") {
      const i = returnNote.current;
      returnNote.current = null;
      later(() => {
        const btn = panelRef.current?.querySelector(`[data-note="${i}"]`);
        if (btn) { btn.scrollIntoView({ block: "nearest" }); btn.focus({ preventScroll: true }); }
      });
    }
    // Back from a page to its search: land on the result the student came from.
    if (returnTo.current && shown?.kind === "search") {
      const url = returnTo.current;
      returnTo.current = null;
      later(() => {
        const btn = [...(panelRef.current?.querySelectorAll("[data-read]") || [])].find((b) => b.dataset.read === url);
        if (btn) { btn.scrollIntoView({ block: "nearest" }); btn.focus({ preventScroll: true }); }
      });
    }
    // Following, with focus on the tab strip: focus moves with the selection, so
    // the focused tab is always the one the arrow keys start from.
    if (following && shown && stripRef.current?.contains(document.activeElement)) {
      tabRefs.current.get(shown.id)?.focus({ preventScroll: true });
    }
  }, [shown?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const lastTouch = useRef(0);
  const revealTab = (force = false) => {
    if (!force && Date.now() - lastTouch.current < TOUCH_MS) {
      setTimeout(() => revealTab(), TOUCH_MS);      // try again once the finger is gone
      return;
    }
    const id = shownRef.current;
    const el = id && tabRefs.current.get(id);
    const strip = stripRef.current;
    if (!el || !strip || touching.current) return;
    const left = el.offsetLeft - 48;
    const right = el.offsetLeft + el.offsetWidth + 48;      // clear of the 40px "more tabs" arrow
    // Instant, not smooth: a smooth scroll can stall (a throttled or background
    // tab never runs it), and a strip that never catches up hides the live tab.
    const behavior = "auto";
    if (left < strip.scrollLeft) strip.scrollTo({ left: Math.max(0, left), behavior });
    else if (right > strip.scrollLeft + strip.clientWidth) strip.scrollTo({ left: right - strip.clientWidth, behavior });
    recheckEdges();          // the arrows follow at once, not on the next scroll event
  };
  // A tab's label grows when its page loads (the domain becomes the title), so this also runs on status.
  useEffect(() => { if (!(following && hovering.current)) revealTab(); }, [shown?.id, shown?.status, isMobile]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Stop following and stay on `id` (the tab in view, when none is given). */
  const pause = (id = shown?.id) => {
    if (!id) return;
    if (following && running) setSaid(`You're looking back. Show the latest to catch up with ${name}.`);
    const seq = shots.find((s) => s.id === id)?.seq || 0;
    setSeenAt((was) => Math.max(following ? (newest?.seq || 0) : was, seq));
    setPick(id);
  };
  // Anything the student does on a live screen pauses it where they are.
  const holdHere = () => { if (running && following && shown) pause(shown.id); };
  const sectionRef = useRef(null);
  const returnTo = useRef(null);
  const returnNote = useRef(null);          // the note to land on after "Back to the note"           // the result to land on after "Back to the search"
  const jump = (id, fromUrl) => {
    pause(id);
    returnTo.current = fromUrl || null;
    panelRef.current?.focus({ preventScroll: true });
    sectionRef.current?.scrollIntoView({ block: "nearest" });
  };
  // Only a real scroll of the page pauses it: one the screen made itself doesn't.
  const onPanelScroll = () => {
    checkMore();
    if (resetting.current) { resetting.current = false; return; }
    lastScroll.current = Date.now();         // following waits a moment; it never pauses for a scroll
    if (liveId && liveId !== latestRef.current) catchUp();
  };
  // The arrows at the strip's ends: real buttons, for a pointer, the keyboard and a
  // screen reader alike. One that runs out of tabs to show goes away, so focus
  // moves to the selected tab instead of dropping to the page.
  const leftArrow = useRef(null);
  const rightArrow = useRef(null);
  const scrollStrip = (dir) => {
    const el = stripRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * el.clientWidth * 0.7, behavior: "auto" });
    const end = dir < 0 ? el.scrollLeft <= 2 : el.scrollLeft + el.clientWidth >= el.scrollWidth - 2;
    recheckEdges();
    if (!end) return;
    later(() => {
      const other = (dir < 0 ? rightArrow : leftArrow).current;
      if (other) other.focus();
      else { const id = shownRef.current; if (id) tabRefs.current.get(id)?.focus({ preventScroll: true }); }
    });
  };
  // A note's quote: open its draft or transcript (a pick, like choosing the tab), there.
  const showPassage = (i) => { if (sourceShot) { jump(sourceShot.id); setTarget({ i, at: Date.now() }); } };
  // "Back to the note": the notes tab again, focus on that note's quote.
  const backToNote = () => {
    if (!reviewShot || !target) return;
    returnNote.current = target.i;
    setTarget(null);
    jump(reviewShot.id);
  };
  const targetNote = target && reviewShot ? reviewShot.notes[target.i] : null;
  useEffect(() => {
    if (!target || !sourceShot || shown?.id !== sourceShot.id) return;
    later(() => {
      const el = panelRef.current?.querySelector(`[data-quote="${target.i}"]`);
      const panel = panelRef.current;
      if (!el || !panel) return;
      // The passage just under the sticky note, inside the screen; then the screen itself in view on the page.
      const callout = panel.querySelector("[data-callout]");
      const top = el.getBoundingClientRect().top - panel.getBoundingClientRect().top + panel.scrollTop;
      panel.scrollTop = Math.max(0, top - (callout?.offsetHeight || 0) - 40);
      panel.scrollIntoView({ block: "nearest" });
      const tag = panel.querySelector(`[data-tag="${target.i}"]`);
      (tag || el).focus({ preventScroll: true });
    });
  }, [target, shown?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // More below: a fade at the bottom edge says so.
  const [more, setMore] = useState(false);
  const checkMore = () => {
    const el = panelRef.current;
    setMore(!!el && el.scrollHeight - el.scrollTop - el.clientHeight > 8);
  };
  useEffect(() => { later(checkMore); }, [shown?.id, shown?.status, running, isMobile]); // eslint-disable-line react-hooks/exhaustive-deps
  // A mouse wheel over the tab strip scrolls it sideways (it has no scrollbar).
  const onStripWheel = (e) => {
    const el = stripRef.current;
    if (!el || el.scrollWidth <= el.clientWidth || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    el.scrollLeft += e.deltaY;
  };
  const backToLive = () => {
    // Finished: "Show the latest" stays on the newest tab (not the endOn tab), as a pick with nothing missed.
    if (!running && latest) { setPick(latest.id); setSeenAt(latest.seq); }
    else setPick(null);
    lastTouch.current = 0;
    hovering.current = false;
    setTimeout(() => revealTab(true), 50);
    setSaid(running ? `Showing the latest from ${name} again.` : "Showing the latest tab.");
    setTimeout(() => { const id = shownRef.current; if (id) tabRefs.current.get(id)?.focus({ preventScroll: true }); }, 50);
  };
  const onKey = (e) => {
    const focused = shots.findIndex((s) => tabRefs.current.get(s.id) === document.activeElement);
    const at = focused >= 0 ? focused : shots.findIndex((s) => s.id === shown?.id);
    const go = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: shots.length - 1 }[e.key];
    if (go === undefined) return;
    e.preventDefault();
    const target = shots[Math.max(0, Math.min(shots.length - 1, go))];
    if (!target) return;
    setTarget(null);
    pause(target.id);
    tabRefs.current.get(target.id)?.focus();
  };

  const address = shown ? addressOf(shown, name) : { url: "", text: "" };
  const addressText = shown?.kind !== "search" ? address.text
    : shown.status === "failed" ? "Web search, didn't go through" : "Web search";
  const secure = shown?.kind === "page" && shown.status === "done" && address.url.startsWith("https:");
  const loading = shown?.status === "active";
  const working = newest ? (isMobile || newest.kind === "search" ? tabShort(newest, name) : tabSentence(newest, name))
    : "";
  const missedNames = missed ? shots.filter((s) => s.seq > seenAt).map((s) => tabLabel(s, name)) : [];
  const holding = state === "live" && !!latest && !!newest && newest.id !== latest.id;
  const waiting = shots.filter((s) => newest && s.seq > newest.seq).length;
  const status = state === "paused"
    ? `${name} is still working.${missed ? ` ${missed} new since you paused.` : ""}`
    : holding ? `Waiting while you read. ${waiting} new ${waiting === 1 ? "tab" : "tabs"} after this one.`
    : state === "live" ? (narrated ? "" : isMobile && shots.length > 1 ? `${working} Pick a tab to look back; it stays put.` : working)
      : !shots.length ? ""
        : picked && missed
          ? `${missed} new since you looked back${isMobile ? "." : `: ${missedNames.slice(0, 2).join(", ")}${missedNames.length > 2 ? "…" : "."}`}`
          : "";
  // A tab with nothing to show yet stays short, so there is no tall empty box (and on a phone the page under it stays in view).
  const panelHeight = height ? viewHeight : !shots.length && tabsMode ? EMPTY_HEIGHT : grow ? "auto"
    : running && shown?.status === "active" ? 240 : viewHeight;
  const idleText = idle || IDLE[agent] || `${name}'s searches and the pages it reads open here as it goes.`;
  const fade = (side) => ({ position: "absolute", top: 0, bottom: 0, [side]: 40, width: 32, pointerEvents: "none",
    background: `linear-gradient(to ${side === "left" ? "right" : "left"}, ${SURFACE}, transparent)` });

  return (
    <section ref={sectionRef} aria-label={`${name}'s screen`} style={{ position: "relative", background: WHITE, border: `1px solid ${BORDER}`,
      borderRadius: RADIUS.card, overflow: "hidden", fontFamily: SANS, minWidth: 0, "--as-select": ink.soft, ...style }}>
      {/* Title bar */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 6px 6px 14px", minHeight: 56, boxSizing: "border-box",
        background: SURFACE, borderBottom: `1px solid ${BORDER}`, minWidth: 0 }}>
        {mascot && <Mascot agent={agent} state={running ? "thinking" : "idle"} size={28} title="" />}
        <span style={{ fontSize: "1rem", fontWeight: 800, color: TEXT, whiteSpace: "nowrap", overflow: "hidden",
          textOverflow: "ellipsis", minWidth: 0 }}>{`${name}'s screen`}</span>
        {/* On a phone beside a narrating page, the pill only says you're looking back: the page says the rest. */}
        {tabsMode && running && !(isMobile && narrated && state !== "paused") && <StatePill state={pillState} ink={ink} short={isMobile} />}
        <span style={{ flex: "1 1 0", minWidth: 0 }} />
        {!isMobile && (state === "paused" || (state === "done" && picked && missed > 0)) && (
          <Button kind="secondary" ref={backRef} onClick={backToLive} style={{ padding: "8px 14px", flexShrink: 0 }}
            aria-label={`Show the latest${missed ? `, ${missed} new ${missed === 1 ? "tab" : "tabs"}` : ""}`}>
            Show the latest{missed ? ` (${missed})` : ""}
          </Button>
        )}
        {tabsMode && (
          <Button kind="quiet" aria-expanded={help} aria-controls={`${baseId}-help`} onClick={() => setHelp((h) => !h)}
            style={{ padding: isMobile ? "8px 14px" : "8px 12px", flexShrink: 0 }}>
            {help ? "Hide help" : "What's this?"}
          </Button>
        )}
      </div>

      {tabsMode && help && (
        <div id={`${baseId}-help`} style={{ padding: "12px 16px", background: ink.softer, borderBottom: `1px solid ${ink.soft}`,
          fontSize: "0.95rem", fontWeight: 600, color: TEXT, lineHeight: 1.55 }}>
          <p style={{ margin: 0, maxWidth: MEASURE }}>
            This is {TAB_KINDS[agent] || "what it opened"}, each in its own tab, only once it has happened.
          </p>
          <p style={{ margin: "6px 0 0", maxWidth: MEASURE }}>
            {state === "done"
              ? "Pick any tab to look back."
              : "The latest tab opens by itself. Pick a tab to look back; it stays put until you choose Show the latest."}
          </p>
        </div>
      )}

      {/* Tabs */}
      {tabsMode && shots.length > 0 && (
        <div style={{ position: "relative", background: SURFACE, borderBottom: `1px solid ${BORDER}` }}>
          <div ref={stripRef} role="tablist" aria-label={`What ${name} opened`} onKeyDown={onKey} className="as-tabs"
            onPointerDown={() => { touching.current = true; lastTouch.current = Date.now(); }}
            onPointerUp={() => { touching.current = false; later(() => revealTab(true)); }}
            onPointerCancel={() => { touching.current = false; }}
            onPointerEnter={(e) => { if (e.pointerType === "mouse") hovering.current = true; }}
            onPointerLeave={() => { touching.current = false; hovering.current = false; }}
            onWheel={onStripWheel}
            style={{ position: "relative", display: "flex", alignItems: "flex-end", gap: 4, padding: "8px 10px 0", overflowX: "auto" }}>
            {dropped > 0 && (
              <span style={{ flexShrink: 0, alignSelf: "center", padding: "0 8px 6px", fontSize: "0.9rem", fontWeight: 700,
                color: TEXT_MUTED, whiteSpace: "nowrap" }}>{dropped} older {dropped === 1 ? "tab" : "tabs"} closed</span>
            )}
            {shots.map((s) => {
              const on = s.id === shown?.id;
              const label = tabLabel(s, name);
              return (
                <button key={s.id} type="button" role="tab" id={`${baseId}-tab-${s.id}`} aria-selected={on}
                  aria-controls={`${baseId}-panel`} aria-label={`${label}${tabBusy(s)}`} tabIndex={on ? 0 : -1} title={label.length > 22 ? label : undefined}
                  ref={(el) => { if (el) tabRefs.current.set(s.id, el); else tabRefs.current.delete(s.id); }}
                  onClick={() => { setTarget(null); pause(s.id); }} className={`as-tab ${FOCUS_CLASS}`}
                  style={{ position: "relative", display: "flex", alignItems: "center", gap: 7, flexShrink: 0,
                    maxWidth: isMobile ? 160 : 220, minHeight: 44, padding: "0 12px", marginBottom: -1,
                    border: `1px solid ${on ? BORDER : "transparent"}`, borderBottom: `1px solid ${on ? WHITE : "transparent"}`,
                    borderRadius: `${RADIUS.control}px ${RADIUS.control}px 0 0`, background: on ? WHITE : "transparent",
                    color: on ? TEXT : TEXT_MUTED, fontFamily: SANS, fontSize: "0.9rem", fontWeight: on ? 800 : 700,
                    cursor: "pointer" }}>
                  <TabIcon shot={s} ink={ink} />
                  <span style={isMobile
                    ? { overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", lineHeight: 1.3,
                      textAlign: "left", whiteSpace: "normal", overflowWrap: "anywhere" }
                    : { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</span>
                </button>
              );
            })}
          </div>
          {edges.left && <span aria-hidden="true" style={fade("left")} />}
          {edges.right && <span aria-hidden="true" style={fade("right")} />}
          {edges.left && (
            <button type="button" aria-label="Scroll to earlier tabs" title="Earlier tabs" onClick={() => scrollStrip(-1)}
              ref={leftArrow} className={`as-arrow ${FOCUS_CLASS}`}
              style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 40, border: "none", borderRight: `1px solid ${BORDER}`,
                background: SURFACE, color: TEXT_MID, display: "flex", alignItems: "center", justifyContent: "center",
                cursor: "pointer", padding: 0 }}>
              <PixelArrow size={16} style={{ transform: "scaleX(-1)" }} />
            </button>
          )}
          {edges.right && (
            <button type="button" aria-label="Scroll to more tabs" title="More tabs" onClick={() => scrollStrip(1)}
              ref={rightArrow} className={`as-arrow ${FOCUS_CLASS}`}
              style={{ position: "absolute", right: 0, top: 0, bottom: 0, width: 40, border: "none", borderLeft: `1px solid ${BORDER}`,
                background: SURFACE, color: TEXT_MID, display: "flex", alignItems: "center", justifyContent: "center",
                cursor: "pointer", padding: 0 }}>
              <PixelArrow size={16} />
            </button>
          )}
        </div>
      )}

      {/* Address bar: not before anything has opened, and not for an agent reading the
          student's own words (there is no address; the tab says what it is). */}
      {reader && loading && (
        // The full width under the strip, breathing (still under reduced motion), never a sliding hairline.
        <span aria-hidden="true" className="as-breathe" style={{ display: "block", height: 2, marginTop: -1, background: ink.ring }} />
      )}
      {shown && !reader && (
      <div style={{ position: "relative", display: "flex", alignItems: "center", gap: 6, padding: "8px 12px",
        borderBottom: `1px solid ${BORDER}`, minWidth: 0 }}>
        <div style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 8, minHeight: 36, padding: "0 12px",
          borderRadius: RADIUS.pill, background: SURFACE, border: `1px solid ${BORDER}`, color: TEXT_FAINT }}>
          <span aria-hidden="true" style={{ display: "flex", flexShrink: 0 }}>
            <PixelStamp kind={secure ? "lock" : shown ? STAMP[shown.kind] : "sparkle"} size={16} />
          </span>
          <span aria-hidden={address.url ? undefined : true} style={{ fontSize: "0.9rem", fontWeight: 700, color: TEXT_MID, minWidth: 0, overflow: "hidden",
            textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {address.url && <span style={SR_ONLY}>Address: </span>}{addressText}
          </span>
        </div>
        {shown?.kind === "doc" && address.url && shown.status === "done" && (
          <ExternalLink href={address.url} mark style={{ display: "inline-flex", alignItems: "center", minHeight: 44, padding: "0 12px",
            color: ink.text, fontSize: "0.95rem", fontWeight: 800, whiteSpace: "nowrap", textDecoration: "underline",
            textUnderlineOffset: 3 }}>
            {isMobile ? "Open" : "Open in Google Docs"}
            {isMobile && <span style={SR_ONLY}> in Google Docs</span>}
          </ExternalLink>
        )}
        {loading && (
          <span aria-hidden="true" style={{ position: "absolute", left: 0, right: 0, bottom: -1, height: 2, overflow: "hidden" }}>
            <span className="as-bar" style={{ display: "block", width: "40%", height: "100%", background: ink.ring }} />
          </span>
        )}
      </div>
      )}

      {/* The page */}
      {/* At most two landmarks deep: a tab's page is its tabpanel; only the one-document view is a region. */}
      <div ref={panelRef} id={`${baseId}-panel`} role={tabsMode ? (shots.length ? "tabpanel" : undefined) : "region"}
        aria-labelledby={tabsMode && shown ? `${baseId}-tab-${shown.id}` : undefined}
        aria-label={tabsMode ? undefined : shown?.kind === "doc" && shown.title ? `Your doc: ${shown.title}` : `${name}'s page`}
        tabIndex={shown || !tabsMode ? 0 : undefined}
        onScroll={onPanelScroll}
        onFocus={(e) => { lastFocus.current = e.target; if (e.target !== e.currentTarget) holdHere(); }}
        className={`as-view ${FOCUS_CLASS}`}
        style={{ height: panelHeight, maxHeight: grow ? GROW_MAX : undefined, overflowY: "auto", padding: "18px 20px",
          boxSizing: "border-box", position: "relative",
          background: WHITE }}>
        {!shown ? (
          <div style={{ height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
            gap: 10, textAlign: "center" }}>
            {!mascot && !sceneMascot && <Mascot agent={agent} state={running ? "thinking" : "idle"} size={48} title="" />}
            <p style={{ margin: 0, maxWidth: "44ch", display: "flex", gap: 10, alignItems: "flex-start", fontSize: "1rem", fontWeight: 600,
              color: TEXT_MUTED, lineHeight: 1.55, textAlign: "left" }}>
              {(mascot || sceneMascot) && (
                <span aria-hidden="true" className={running ? "as-breathe" : undefined}
                  style={{ display: "flex", paddingTop: 3, flexShrink: 0, color: ink.text }}><PixelStamp kind={AGENT_STAMP[agent] || "sparkle"} size={16} /></span>
              )}
              <span>{idleText}</span>
            </p>
          </div>
        ) : (
          <div key={`${shown.id}-${shown.status}`} className={shown.status === "done" && animate ? "as-load" : undefined}>
            {shown.kind === "search" && <SearchView shot={shown} readTab={readTab} onJump={jump} ink={ink} name={name} animate={animate}
              next={nextSearch} isMobile={isMobile} />}
            {shown.kind === "page" && <PageView shot={shown} name={name} ink={ink} from={fromSearch} onJump={jump} />}
            {shown.kind === "notes" && <NotesView shot={shown} ink={ink} name={name} />}
            {shown.kind === "compose" && <ComposeView shot={shown} ink={ink} animate={animate} />}
            {shown.kind === "doc" && <DocView shot={shown} name={name} isMobile={isMobile} agent={agent} ink={ink}
              quotes={shown.id === sourceShot?.id ? quotes : null} active={target?.i}
              note={shown.id === sourceShot?.id ? targetNote : null} onBack={backToNote} />}
            {shown.kind === "review" && <ReviewView shot={shown} ink={ink} name={name} agent={agent}
              onShow={shown.id === reviewShot?.id ? showPassage : null} found={found} />}
            {shown.kind === "transcript" && <TranscriptView shot={shown} ink={ink} name={name} isMobile={isMobile}
              quotes={shown.id === sourceShot?.id ? quotes : null} active={target?.i}
              note={shown.id === sourceShot?.id ? targetNote : null} onBack={backToNote} />}
            {shown.kind === "scores" && <ScoresView shot={shown} ink={ink} name={name} isMobile={isMobile} />}
          </div>
        )}
        {shown && more && (
          <div aria-hidden="true" style={{ position: "sticky", bottom: -18, height: 36, marginTop: -36, pointerEvents: "none",
            background: `linear-gradient(to bottom, transparent, ${WHITE})` }} />
        )}
      </div>

      {/* The status line: there from the first tab while the agent works, so pausing or resuming
          never moves anything. Once it has finished it only speaks when there is something to say. */}
      {tabsMode && shots.length > 0 && !!status && (
        <p style={{ margin: 0, height: isMobile ? 64 : 56, boxSizing: "border-box", display: "flex", alignItems: "center", gap: 8, padding: "6px 8px 6px 16px",
          borderTop: `1px solid ${BORDER}`, background: SURFACE, fontSize: "0.9rem", fontWeight: 700, color: TEXT_MID,
          lineHeight: 1.4 }}>
          <span style={{ minWidth: 0, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical",
            flex: 1 }}>{status}</span>
          {isMobile && (state === "paused" || (state === "done" && picked && missed > 0)) && (
            <Button kind="secondary" ref={backRef} onClick={backToLive} style={{ padding: "8px 12px", flexShrink: 0 }}
              aria-label={`Show the latest${missed ? `, ${missed} new ${missed === 1 ? "tab" : "tabs"}` : ""}`}>
              Show the latest{missed ? ` (${missed})` : ""}
            </Button>
          )}
        </p>
      )}
      {tabsMode && <p role="status" style={SR_ONLY}>{said}</p>}
    </section>
  );
}
