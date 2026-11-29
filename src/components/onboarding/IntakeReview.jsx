import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { FOCUS_CLASS, SANS, TEXT, TEXT_MUTED, WHITE, ringVar, useIntakeInk } from "./intakeTheme.js";
import { DANGER, DANGER_BG, DANGER_LINE } from "../ui/tokens.js";
import { ArrowGlyph, Glyph } from "../ui/Icons.jsx";
import Spinner from "../common/Spinner.jsx";
import { useIsMobile } from "../../hooks/useIsMobile.js";
import { hexToRgbString, lighten, readableOn } from "../../lib/theme.js";
import Ledger from "./review/Ledger.jsx";
import NoteList from "./review/NoteList.jsx";
import {
  EASE, GROUND, HAIR, PAD, PANEL_ART, PANEL_DARKEST, PILL, R_BAR, R_PANEL, R_PANEL_PHONE, R_SHEET, useAutosize, useMedia,
} from "./review/reviewKit.js";

// "Here's what we heard", as "Statement and ledger" (the owner's pick:
// .claude/mockups/onboarding-options/sets/review/a.html). The through-line
// holds still on the left as a large statement the student can reword in
// place, with the count of what was written up and the save button; the
// detail scrolls on the right as a ledger of activities and two short lists.
// A phone gets one column and the save button in a bar at the bottom.
//
// Everything here was inferred by the model, not typed by the student, so all
// of it is correctable before it commits. Nothing is saved until the main
// button, which hands onConfirm the whole draft: keys this screen does not
// edit (theme_evidence, student_voice, summary, anything else) pass through
// untouched, and each activity keeps its id and every field.
//
// The page must not wrap this in a scrolling box: the statement panel is
// sticky against the window, and the phone's save bar is sticky to its bottom.

const TITLE = "Here's what we heard";
const SUB = "We filled some of this in from the conversation, so check it before we save. Anything here can be edited now or later.";
const THEME_LABEL = "Your through-line";
const THEME_HINT = "What we think connects your activities. Reword it if we read it wrong.";
const THEME_HINT_EMPTY = "Optional. If you see something that connects your activities, put it in a sentence.";
const THEME_PLACEHOLDER = "Nothing stood out as a through-line yet.";
const ACT_TITLE = "What you told us about";
const ACT_HINT = "We wrote these up in Common App format. Hours and roles were inferred from the conversation, so fix anything that's off.";
const GAPS_TITLE = "What's missing";
const GAPS_HINT = "Honest gaps between where you are and where you're aiming.";
const CONCERNS_TITLE = "What you're worried about";
const CONCERNS_HINT = "Things you mentioned that your advisor should keep in mind.";
const CONFIRM = "Looks right, save it";
const NEXT_NOTE = "Next, you'll see it all on your portfolio.";

/** The statement's display sizes, largest first: the mock's, then smaller steps
 *  for a long through-line, or when the panel is short of room (desktop only). */
const STMT_SIZES = {
  desk: ["clamp(1.5rem, min(2.25vw, 3.6vh), 2rem)", "clamp(1.3rem, min(1.85vw, 3vh), 1.65rem)", "clamp(1.15rem, min(1.5vw, 2.6vh), 1.35rem)", "1.05rem"],
  phone: ["1.5rem", "1.3rem", "1.15rem"],
};
/** Where on that ladder a through-line of this length starts. */
const startStep = (len) => (len > 360 ? 2 : len > 220 ? 1 : 0);

/** The phone's save bar: its distance from the window's edges. */
const BAR_GAP = 12;

const filled = (list) => list.filter((s) => typeof s === "string" && s.trim()).length;

/**
 * @param draft       the extracted draft (profiles.intake_draft)
 * @param activities  the student's activity rows [{ id, title }], for the names
 * @param onConfirm   (draft) => void: the edited draft, every key kept
 * @param committing  the save is in flight
 * @param error       a message to show by the save button, or null
 * @param isMobile    the page's phone flag (the layout also follows the window width itself)
 */
export default function IntakeReview({ draft, activities, onConfirm, committing, error, isMobile }) {
  const ink = useIntakeInk();
  const A = hexToRgbString(ink.accent);
  const reduce = !!useReducedMotion();
  const narrow = useIsMobile(901);                    // 900px or narrower: one column
  const oneCol = narrow || !!isMobile;
  const stackLower = useMedia("(max-width: 1180px)"); // the two lists one above the other
  const short = useMedia("(max-height: 760px)");
  const tiny = useMedia("(max-height: 700px)");       // a short laptop (1366x660): tighter still, so the panel fits whole

  const [d, setD] = useState(() => ({
    theme: "", theme_evidence: [], concerns: [], gaps: [],
    student_voice: [], summary: "", enriched_activities: [], ...(draft || {}),
  }));
  const set = (patch) => setD((prev) => ({ ...prev, ...patch }));

  const acts = useMemo(() => (Array.isArray(d.enriched_activities) ? d.enriched_activities : []), [d.enriched_activities]);
  const gaps = Array.isArray(d.gaps) ? d.gaps : [];
  const concerns = Array.isArray(d.concerns) ? d.concerns : [];
  const theme = typeof d.theme === "string" ? d.theme : "";

  const titleFor = (id) =>
    (activities || []).find((a) => String(a.id) === String(id))?.title || "Activity";

  // A stable key per activity row: its id (a repeat gets a suffix), else its place.
  const keys = useMemo(() => {
    const seen = {};
    return acts.map((a, i) => {
      if (a?.id == null || a.id === "") return `at${i}`;
      const k = `id:${a.id}`;
      seen[k] = (seen[k] || 0) + 1;
      return seen[k] > 1 ? `${k}#${seen[k]}` : k;
    });
  }, [acts]);
  const [openKey, setOpenKey] = useState(null);

  const patchActivity = (i, patch) =>
    setD((prev) => ({ ...prev, enriched_activities: prev.enriched_activities.map((a, j) => (j === i ? { ...a, ...patch } : a)) }));
  const dropActivity = (i) => {
    setOpenKey(null);
    setD((prev) => ({ ...prev, enriched_activities: prev.enriched_activities.filter((_, j) => j !== i) }));
  };

  // What is typed in an add row but not yet added still counts at save.
  const [pending, setPending] = useState({ gaps: "", concerns: "" });

  // ── The through-line: one text area styled as the statement ──
  const themeRef = useRef(null);
  useAutosize(themeRef, theme);
  const [rewording, setRewording] = useState(false);
  // The display size follows the length and, on desktop, steps down until the
  // statement fits the panel whole. Only between edits: typing never reflows the
  // panel (while editing, a statement too long for its box scrolls inside it).
  const ladder = oneCol ? STMT_SIZES.phone : STMT_SIZES.desk;
  const [sizedFor, setSizedFor] = useState(theme.length);
  const [shrink, setShrink] = useState(0);
  const step = Math.min(ladder.length - 1, startStep(sizedFor) + shrink);
  const stmtSize = ladder[step];
  const stmtBoxRef = useRef(null);
  const [clipped, setClipped] = useState(false);
  const [atEnd, setAtEnd] = useState(false);       // scrolled to the bottom of a clipped statement
  const onStmtScroll = (e) => {
    const b = e.currentTarget;
    setAtEnd(b.scrollTop + b.clientHeight >= b.scrollHeight - 2);
  };
  // Losing a few pixels of the box's empty bottom padding is invisible (the box clips, it does not scroll, until then).
  const overflows = () => {
    const box = stmtBoxRef.current;
    return !!box && box.scrollHeight > box.clientHeight + 8;
  };
  // After every render (the text, the counts line and the size all move the
  // room it has; the error note shares the counts line's slot, so a failed save
  // does not resize the statement): still too tall, so one step smaller, or say it
  // scrolls. Both updates stop by themselves: the step has a floor, and the same
  // `clipped` value does not re-render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (oneCol) { setClipped(false); return; }
    const over = overflows();
    if (over && !rewording && step < ladder.length - 1) { setShrink((n) => n + 1); return; }
    setClipped(over);
  });
  // The room changes (a resize, the error note, a font landing): start the fit again from the top.
  const [, setFitPass] = useState(0);                 // a new pass re-measures even when shrink is already 0
  const refit = () => { if (!rewording) { setShrink(0); setFitPass((n) => n + 1); } };
  const refitRef = useRef(refit);
  refitRef.current = refit;
  useEffect(() => {
    const box = stmtBoxRef.current;
    if (!box || oneCol || typeof ResizeObserver === "undefined") return undefined;
    let h = box.parentElement.clientHeight;
    const ro = new ResizeObserver(() => {
      const nh = box.parentElement.clientHeight;
      if (nh !== h) { h = nh; refitRef.current(); }
    });
    ro.observe(box.parentElement);
    const fonts = document.fonts;
    const onFonts = () => refitRef.current();
    fonts?.addEventListener?.("loadingdone", onFonts);
    fonts?.ready?.then(onFonts);
    return () => { ro.disconnect(); fonts?.removeEventListener?.("loadingdone", onFonts); };
  }, [oneCol]);
  useEffect(() => { refitRef.current(); }, [oneCol]);
  const toggleReword = () => {
    const el = themeRef.current;
    if (!el) return;
    if (rewording) { el.blur(); return; }
    el.focus();
    const end = el.value.length;
    el.setSelectionRange(end, end);
  };

  // A failed save on a window too short for the whole panel: bring the button and its note into view.
  const panelRef = useRef(null);
  useEffect(() => {
    const el = panelRef.current;
    if (!error || oneCol || !el) return undefined;
    const raf = requestAnimationFrame(() => {     // once the fit has settled
      if (el.scrollHeight > el.clientHeight + 1) el.scrollTo({ top: el.scrollHeight, behavior: reduce ? "auto" : "smooth" });
    });
    return () => cancelAnimationFrame(raf);
  }, [error, oneCol, reduce]);

  // The phone's save bar floats over the bottom of the window, so a control the
  // browser scrolls to (Tab, or a tap on a half-hidden line) must stop above it:
  // the window gets a bottom scroll-padding the bar's height (it grows with an
  // error), and a control Tab still leaves under the bar is nudged up.
  const barRef = useRef(null);
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!oneCol || !bar) return undefined;
    const html = document.documentElement;
    const before = html.style.scrollPaddingBottom;
    const apply = () => { html.style.scrollPaddingBottom = `${bar.offsetHeight + BAR_GAP * 2}px`; };
    apply();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(apply);
    ro?.observe(bar);
    // Only focus the keyboard moved: a row's editor places itself when it opens,
    // and a tap lands on what the student can already see.
    let raf = 0;
    let tabAt = -1e9;
    const onKey = (e) => { if (e.key === "Tab") tabAt = performance.now(); };
    const onFocus = (e) => {
      const t = e.target;
      if (performance.now() - tabAt > 400 || typeof t?.getBoundingClientRect !== "function" || bar.contains(t)) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const r = t.getBoundingClientRect();
        const limit = bar.getBoundingClientRect().top - BAR_GAP;
        if (r.bottom <= limit) return;
        // Up far enough to clear the bar, but never past the control's own top.
        const by = Math.min(r.bottom - limit, r.top - BAR_GAP);
        if (by > 0) window.scrollBy({ top: by, behavior: "auto" });
      });
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("focusin", onFocus);
    return () => {
      ro?.disconnect();
      cancelAnimationFrame(raf);
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("focusin", onFocus);
      html.style.scrollPaddingBottom = before;
    };
  }, [oneCol]);

  // ── Save ──
  const lock = useRef(false);
  const save = () => {
    if (committing || lock.current) return;
    lock.current = true;
    setTimeout(() => { lock.current = false; }, 600);   // a double click sends once
    const extraGap = pending.gaps.trim();
    const extraConcern = pending.concerns.trim();
    onConfirm(extraGap || extraConcern ? {
      ...d,
      ...(extraGap ? { gaps: [...gaps, extraGap] } : {}),
      ...(extraConcern ? { concerns: [...concerns, extraConcern] } : {}),
    } : d);
  };

  // The panel's tint comes from the accent; accent text on it is darkened until it reads there.
  const panelBase = lighten(ink.accent, 0.89);
  const panelInk = readableOn(readableOn(ink.accent, panelBase, 4.5), PANEL_DARKEST, 4.5);
  const panelBg = [
    ...PANEL_ART,
    `linear-gradient(160deg, ${lighten(ink.accent, 0.905)} 0%, ${panelBase} 55%, #eeeafa 100%)`,
  ].join(", ");

  const rise = (delay) => (reduce
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.3, delay } }
    : { initial: { opacity: 0, y: 24 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.8, ease: EASE, delay } });

  const nGaps = filled(gaps) + (pending.gaps.trim() ? 1 : 0);
  const nConcerns = filled(concerns) + (pending.concerns.trim() ? 1 : 0);

  // ── Pieces ──
  const errorNote = error ? (
    <div role="alert" style={{
      display: "flex", alignItems: "flex-start", gap: 10, padding: "10px 14px", borderRadius: 14,
      background: DANGER_BG, border: `1px solid ${DANGER_LINE}`, color: DANGER,
      fontFamily: SANS, fontSize: "0.95rem", fontWeight: 600, lineHeight: 1.45, textAlign: "left",
    }}>
      <Glyph kind="alert" size={18} style={{ marginTop: 1 }} />
      <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>{error}</span>
    </div>
  ) : null;

  const saveButton = (big) => (
    <button type="button" onClick={save} disabled={!!committing} aria-busy={committing ? true : undefined}
      className={`ob-rv-primary ob-rv-wide ${FOCUS_CLASS}`}
      style={{
        width: "100%", minHeight: big ? 56 : 54, border: 0, borderRadius: PILL, display: "inline-flex", alignItems: "center",
        justifyContent: "center", gap: 8, whiteSpace: "nowrap", fontFamily: SANS, fontWeight: 600,
        fontSize: big ? "1.05rem" : "1.02rem", padding: "0 1.5rem", background: ink.button.bg, color: ink.button.fg,
        boxShadow: `0 6px 24px rgba(${A},0.35)`,
      }}>
      {committing
        ? <><Spinner size={17} color="#ffffff" />Saving…</>
        : <>{CONFIRM}<ArrowGlyph size={17} /></>}
    </button>
  );

  const counts = (
    <p aria-live="polite" style={{
      margin: oneCol ? "18px 0 0" : 0, padding: oneCol ? "16px 0 0" : "18px 0 0", borderTop: `1px solid rgba(${A},0.14)`,
      fontFamily: SANS, fontSize: oneCol ? "0.95rem" : "1.05rem", fontWeight: 600, color: TEXT_MUTED, lineHeight: 1.4,
    }}>
      <Counts acts={acts.length} gaps={nGaps} concerns={nConcerns} color={panelInk} big={oneCol ? "1.3rem" : "1.55rem"} />
    </p>
  );

  const statement = (
    <motion.div ref={panelRef} {...rise(0)} style={{
      position: "relative", borderRadius: oneCol ? R_PANEL_PHONE : R_PANEL, background: panelBg,
      border: "1px solid rgba(255, 255, 255, 0.9)",
      boxShadow: `0 10px 40px rgba(${A},0.08), inset 0 1px 0 rgba(255, 255, 255, 0.8)`,
      // On a very short window the panel scrolls inside itself rather than cut the save button off.
      display: "flex", flexDirection: "column", overflowX: "hidden", overflowY: oneCol ? "hidden" : "auto", boxSizing: "border-box",
      ...(oneCol
        ? { padding: "22px 22px 24px" }
        : {
          height: `calc(100vh - ${PAD * 2}px)`, minHeight: 600, maxHeight: 880,
          padding: tiny ? "22px 36px 20px" : short ? "26px 38px 26px" : "32px 38px 30px",
        }),
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
        <img src="/favicon.png" alt="" width={oneCol ? 30 : 34} height={oneCol ? 30 : 34}
          style={{ width: oneCol ? 30 : 34, height: oneCol ? 30 : 34, borderRadius: "50%", display: "block" }} />
        <span style={{ fontFamily: SANS, fontWeight: 700, fontSize: "1.15rem", letterSpacing: "-0.03em", color: panelInk }}>mentorable</span>
      </div>

      <header style={{ marginTop: oneCol ? 22 : tiny ? 16 : short ? 24 : 30, flexShrink: 0 }}>
        <h1 style={{
          margin: 0, fontFamily: SANS, fontWeight: 800, color: TEXT, lineHeight: 1.05, letterSpacing: "-0.035em",
          fontSize: oneCol ? "1.75rem" : "clamp(2rem, 2.5vw, 2.4rem)",
        }}>{TITLE}</h1>
        <p style={{
          margin: "12px 0 0", maxWidth: "30em", fontFamily: SANS, fontSize: "1rem", lineHeight: 1.55, fontWeight: 500,
          color: TEXT_MUTED, textWrap: "pretty",
        }}>{SUB}</p>
      </header>

      <div style={{
        display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexShrink: 0,
        marginTop: oneCol ? 26 : tiny ? 16 : short ? 26 : 34,
      }}>
        <label htmlFor="ob-rv-theme" style={{
          display: "flex", alignItems: "center", gap: 8, fontFamily: SANS, fontWeight: 700, fontSize: "1rem",
          letterSpacing: "-0.005em", color: panelInk, cursor: "text",
        }}>
          <Glyph kind="sparkle" size={18} />{THEME_LABEL}
        </label>
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={toggleReword}
          aria-controls="ob-rv-theme" className={`ob-rv-reword ${FOCUS_CLASS}`}
          style={{
            flex: "none", minHeight: 44, padding: "0 16px 0 13px", borderRadius: PILL, display: "inline-flex",
            alignItems: "center", gap: 7, fontFamily: SANS, fontWeight: 700, fontSize: "0.92rem",
          }}>
          <Glyph kind={rewording ? "check" : "pencil"} size={16} />
          {rewording ? "Done" : theme.trim() ? "Reword" : "Write one"}
        </button>
      </div>

      {/* The statement's box: on desktop it gives way (and scrolls) before anything else does. */}
      <div ref={stmtBoxRef} className="ob-rv-stmtbox" onScroll={onStmtScroll} style={{
        position: "relative", margin: oneCol ? "3px -15px 0" : "7px -19px 0", padding: 5,
        ...(oneCol ? {} : { flex: "0 1 auto", minHeight: 96, overflowY: clipped || rewording ? "auto" : "hidden" }),
        // Cut short (while editing, or at the smallest size): fade the edge so the cut reads as "more below".
        ...(clipped && !atEnd ? {
          WebkitMaskImage: "linear-gradient(180deg, #000 calc(100% - 28px), transparent 100%)",
          maskImage: "linear-gradient(180deg, #000 calc(100% - 28px), transparent 100%)",
        } : {}),
      }}>
        <textarea ref={themeRef} id="ob-rv-theme" className="ob-rv-stmt ob-rv-fit" rows={oneCol ? 2 : 3} spellCheck
          value={theme} placeholder={THEME_PLACEHOLDER} aria-describedby="ob-rv-theme-hint"
          onChange={(e) => set({ theme: e.target.value })}
          onFocus={() => setRewording(true)}
          onBlur={() => { setRewording(false); setSizedFor(themeRef.current ? themeRef.current.value.length : 0); setShrink(0); }}
          style={{
            display: "block", width: "100%", boxSizing: "border-box", margin: 0, borderRadius: 20,
            padding: oneCol ? "8px 10px" : "10px 14px", fontFamily: SANS, fontWeight: 600, fontSize: stmtSize, "--ob-rv-fs": stmtSize,
            lineHeight: 1.28, letterSpacing: "-0.02em", color: TEXT,
          }} />
      </div>
      <p id="ob-rv-theme-hint" style={{
        margin: "3px 0 0", maxWidth: "34em", flexShrink: 0, fontFamily: SANS, fontSize: "0.98rem", lineHeight: 1.55,
        fontWeight: 500, color: TEXT_MUTED, textWrap: "pretty",
      }}>{theme.trim() ? THEME_HINT : THEME_HINT_EMPTY}</p>

      {oneCol ? counts : (
        <>
          <div aria-hidden="true" style={{ flex: "1 1 0", minHeight: tiny ? 14 : 22 }} />
          {/* A failed save shows its note in the counts line's place (the counts keep
              the slot's height), so the statement above never moves when it comes or goes. */}
          <div style={{ flexShrink: 0, display: "grid" }}>
            <div style={{ gridArea: "1 / 1", visibility: error ? "hidden" : "visible" }}>{counts}</div>
            {error && <div style={{ gridArea: "1 / 1", alignSelf: "end" }}>{errorNote}</div>}
          </div>
          <div style={{ marginTop: tiny ? 12 : short ? 16 : 20, display: "flex", flexDirection: "column", gap: tiny ? 10 : 12, flexShrink: 0 }}>
            {saveButton(true)}
            <p style={{ margin: 0, textAlign: "center", fontFamily: SANS, fontSize: "0.92rem", fontWeight: 500, color: TEXT_MUTED }}>
              {NEXT_NOTE}
            </p>
          </div>
        </>
      )}
    </motion.div>
  );

  const sheet = { background: WHITE, border: `1px solid ${HAIR}`, borderRadius: R_SHEET, boxShadow: `0 4px 30px rgba(${A},0.06)` };

  const ledger = acts.length > 0 && (
    <motion.section {...rise(0.08)} aria-labelledby="ob-rv-acts" style={{ ...sheet, minWidth: 0 }}>
      <div style={{ padding: oneCol ? "22px 20px 4px" : "22px 28px 4px" }}>
        <h2 id="ob-rv-acts" style={{ margin: 0, fontFamily: SANS, fontWeight: 800, fontSize: "1.3rem", letterSpacing: "-0.015em", lineHeight: 1.25, color: TEXT }}>
          {ACT_TITLE}
        </h2>
      </div>
      <p style={{
        margin: 0, padding: oneCol ? "6px 20px 8px" : "6px 28px 8px", fontFamily: SANS, fontSize: "0.95rem", lineHeight: 1.55,
        fontWeight: 500, color: TEXT_MUTED, textWrap: "pretty",
      }}>{ACT_HINT}</p>
      <Ledger acts={acts} keys={keys} titleFor={titleFor} openKey={openKey}
        onOpen={setOpenKey} onClose={() => setOpenKey(null)} onPatch={patchActivity} onRemove={dropActivity}
        oneCol={oneCol} ink={ink} A={A} />
    </motion.section>
  );

  const lists = (
    <motion.div {...rise(0.14)} style={{
      display: "grid", gridTemplateColumns: stackLower || oneCol ? "minmax(0, 1fr)" : "minmax(0, 1fr) minmax(0, 1fr)",
      gap: 18, alignItems: "stretch", marginTop: acts.length ? 18 : 0,
    }}>
      <NoteList headingId="ob-rv-gaps" title={GAPS_TITLE} hint={GAPS_HINT} icon="target" noun="gap"
        items={gaps} onChange={(v) => set({ gaps: v })}
        pending={pending.gaps} onPending={(v) => setPending((p) => ({ ...p, gaps: v }))}
        addLabel="Add a gap" placeholder="A gap in your application" emptyNote="No gaps came up in the conversation."
        oneCol={oneCol} ink={ink} A={A} />
      <NoteList headingId="ob-rv-concerns" title={CONCERNS_TITLE} hint={CONCERNS_HINT} icon="chat" noun="worry"
        items={concerns} onChange={(v) => set({ concerns: v })}
        pending={pending.concerns} onPending={(v) => setPending((p) => ({ ...p, concerns: v }))}
        addLabel="Add a worry" placeholder="Something on your mind" emptyNote="Nothing you're worried about came up."
        oneCol={oneCol} ink={ink} A={A} />
    </motion.div>
  );

  return (
    <motion.div className="ob-rv-root"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.35, ease: EASE }}
      style={{
        flex: 1, minHeight: "100vh", background: GROUND, fontFamily: SANS, color: TEXT,
        display: "flex", flexDirection: "column",
        ...ringVar(ink), "--ob-rv-a": A, "--ob-rv-accent": ink.accent, "--ob-rv-text": ink.text,
        "--ob-rv-btn": ink.button.bg, "--ob-rv-panel-ink": panelInk,
      }}>
      <main style={{
        width: "100%", maxWidth: 1340, margin: "0 auto", boxSizing: "border-box", display: "grid", flex: 1,
        ...(oneCol
          ? { gridTemplateColumns: "minmax(0, 1fr)", rowGap: 18, padding: "12px 16px 18px", alignContent: "start" }
          // Under 1180px the mock's 2:3 split leaves the statement too narrow to hold its panel: halves instead.
          : { gridTemplateColumns: stackLower ? "minmax(0, 1fr) minmax(0, 1fr)" : "minmax(0, 2fr) minmax(0, 3fr)", columnGap: 28, alignItems: "start", padding: PAD }),
      }}>
        <aside aria-label={THEME_LABEL} style={{ minWidth: 0, alignSelf: "stretch" }}>
          <div style={oneCol ? undefined : { position: "sticky", top: PAD }}>{statement}</div>
        </aside>
        <div style={{ minWidth: 0, paddingBottom: oneCol ? 0 : 40 }}>
          {ledger}
          {lists}
        </div>
      </main>

      {oneCol && (
        // The save button rides along the bottom of the screen, in the page's flow.
        <div ref={barRef} style={{
          position: "sticky", bottom: BAR_GAP, zIndex: 5, margin: `0 ${BAR_GAP}px ${BAR_GAP}px`, padding: 10, borderRadius: R_BAR,
          background: "rgba(255, 255, 255, 0.92)", border: `1px solid ${HAIR}`, boxShadow: `0 10px 40px rgba(${A},0.16)`,
          backdropFilter: "blur(14px)", WebkitBackdropFilter: "blur(14px)",
          display: "flex", flexDirection: "column", gap: 10,
        }}>
          {errorNote}
          {saveButton(false)}
        </div>
      )}
    </motion.div>
  );
}

/** "3 activities written up, 2 gaps, 2 worries", the numbers carrying the weight. */
function Counts({ acts, gaps, concerns, color, big }) {
  if (!acts && !gaps && !concerns) return <>The conversation didn't give us much to write up. Add anything you like.</>;
  const b = (n) => (
    <b style={{ fontWeight: 700, fontSize: big, color, letterSpacing: "-0.01em", marginRight: "0.18em" }}>{n}</b>
  );
  const parts = [
    acts ? <>{b(acts)}{acts === 1 ? "activity" : "activities"} written up</> : <>no activities written up</>,
    gaps ? <>{b(gaps)}{gaps === 1 ? "gap" : "gaps"}</> : <>no gaps noted</>,
    concerns ? <>{b(concerns)}{concerns === 1 ? "worry" : "worries"}</> : <>no worries noted</>,
  ];
  return parts.map((p, i) => <span key={i}>{i ? ", " : ""}{p}</span>);
}
