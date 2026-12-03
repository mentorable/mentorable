import { useRef } from "react";
import { useCurrentFrame } from "remotion";
import { PhoneFrame, SCREEN } from "../../../kit/PhoneFrame.jsx";
import { PHONE_SCREEN_BOTTOM, SAFARI_BAR_HEIGHT } from "../../../screens/outreach/ui.jsx";
import { LISTING } from "../demoData.js";
import {
  BAND, BG, BORDER, Glyph, Insert, RADIUS, SANS, SURFACE, SourceLink, TEXT, TEXT_MID, TEXT_MUTED, WHITE, useMarks,
} from "./appKit.jsx";
import { useInk } from "../../../brand/brand.js";
import { Thumb } from "./Thumb.jsx";
import { glide } from "./motion.js";

// 3.8 s, under "found me an internship at a water lab, and checked it on the
// lab's own site." One find opened from Talon's board: the listing drawer
// (agents/finder/ListingDrawer.jsx), which a phone shows full screen. Trust
// and freshness come first, as the app orders it:
//   0    "Internship", its name, "Verified on its own page", "Checked today",
//        the link to the lab's page, and the facts Talon read there (who
//        offers it, the deadline, the cost, the dates), held 1.5 s
//   44   a slow drag up the drawer
//   70   What it is, and "Why it fits you", naming AP Chemistry from his
//        record, held to the end (1.5 s)
// The line icons are the app's (since 2026-12-02 only the mascots are pixel),
// so this is rebuilt here rather than from screens/finder, which still draws
// the earlier pixel marks.

const AT = { drag: 44, dragEnd: 70 };
const DRAWER_BOTTOM = PHONE_SCREEN_BOTTOM - SAFARI_BAR_HEIGHT;   // the page ends above Safari's bar

/** A small pill (ListingCard.jsx Pill). */
function Pill({ children, style }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 10px", borderRadius: RADIUS.pill,
      fontFamily: SANS, fontSize: "0.9rem", fontWeight: 800, lineHeight: 1.35, maxWidth: "100%", boxSizing: "border-box",
      ...style }}>
      {children}
    </span>
  );
}

function TrustBadge() {
  const ink = useInk();
  return (
    <Pill style={{ background: ink.softer, color: ink.onSoft, border: `1px solid ${ink.soft}` }}>
      <Glyph kind="check" size={16} />
      Verified on its own page
    </Pill>
  );
}

function KindTag() {
  return (
    <Pill style={{ background: SURFACE, color: TEXT_MID, border: `1px solid ${BORDER}`, borderRadius: 6 }}>
      <Glyph kind="sparkle" size={16} />
      Internship
    </Pill>
  );
}

function Section({ title, children, mark }) {
  return (
    <section data-mark={mark} style={{ marginTop: 22 }}>
      <h3 style={{ margin: 0, fontFamily: SANS, fontSize: "1.05rem", fontWeight: 800, color: TEXT }}>{title}</h3>
      <div style={{ marginTop: 8 }}>{children}</div>
    </section>
  );
}

const text = { fontFamily: SANS, fontSize: "1rem", color: TEXT, lineHeight: 1.55, margin: 0, overflowWrap: "anywhere" };

function Body() {
  const facts = [
    { label: "Offered by", value: LISTING.provider },
    { label: "Deadline", value: LISTING.deadline },
    { label: "Cost", value: LISTING.cost },
    { label: "When", value: LISTING.when },
  ];
  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 12px" }}>
        <TrustBadge />
        <span style={{ fontFamily: SANS, fontSize: "0.95rem", fontWeight: 700, color: TEXT_MUTED }}>{LISTING.checked}</span>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0 16px", marginTop: 10 }}>
        <SourceLink>Open its page</SourceLink>
      </div>
      <div data-mark="facts" style={{ margin: "12px 0 0", background: WHITE, border: `1px solid ${BORDER}`,
        borderRadius: RADIUS.control, padding: "4px 14px" }}>
        {facts.map((f, i) => (
          <div key={f.label} style={{ display: "grid", gridTemplateColumns: "1fr", gap: 2, padding: "10px 0",
            borderTop: i ? `1px solid ${BORDER}` : "none" }}>
            <div style={{ fontFamily: SANS, fontSize: "0.92rem", fontWeight: 700, color: TEXT_MUTED }}>{f.label}</div>
            <div style={{ fontFamily: SANS, fontSize: "1rem", fontWeight: 600, lineHeight: 1.5, color: TEXT,
              fontVariantNumeric: "tabular-nums" }}>{f.value}</div>
          </div>
        ))}
      </div>
      <Section title="What it is" mark="summary"><p style={text}>{LISTING.summary}</p></Section>
      <Section title="Why it fits you" mark="fit"><p style={text}>{LISTING.fit}</p></Section>
      <Section title="Who it's for">
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
          {LISTING.eligibility.map((e) => (
            <li key={e} style={{ display: "flex", gap: 10, alignItems: "flex-start", fontFamily: SANS, fontSize: "0.98rem",
              fontWeight: 600, color: TEXT_MID, lineHeight: 1.5 }}>
              <span style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 16, height: 16, marginTop: 3,
                flexShrink: 0 }}>
                <span style={{ width: 6, height: 6, background: TEXT_MUTED }} />
              </span>
              <span>{e}</span>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}

function Drawer({ frame }) {
  const inner = useRef(null);
  const marks = useMarks(inner);
  // The body scrolls under the drawer's header. Marks are measured from the
  // drawer's top, unscrolled: after the drag, "Why it fits you" sits on the
  // band's bottom line.
  const after = marks?.fit ? Math.max(0, SCREEN.statusBar + marks.fit.bottom - (BAND.bottom - 8)) : 0;
  const y = glide(frame, AT.drag, AT.dragEnd, 0, after);
  return (
    <div ref={inner} style={{ position: "absolute", left: 0, top: SCREEN.statusBar, width: SCREEN.width,
      height: DRAWER_BOTTOM - SCREEN.statusBar, background: BG, display: "flex", flexDirection: "column",
      fontFamily: SANS, lineHeight: 1.5, overflow: "hidden" }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: 12,
        padding: "12px 12px 12px 20px", background: WHITE, borderBottom: `1px solid ${BORDER}`, position: "relative", zIndex: 2 }}>
        <div style={{ flex: 1, minWidth: 0, paddingTop: 4 }}>
          <KindTag />
          <h2 style={{ margin: "8px 0 0", fontFamily: SANS, fontSize: "1.3rem", fontWeight: 800, color: TEXT,
            letterSpacing: "-0.01em", lineHeight: 1.25 }}>
            {LISTING.title}
          </h2>
        </div>
        <span style={{ flexShrink: 0, width: 44, height: 44, display: "inline-flex", alignItems: "center",
          justifyContent: "center", borderRadius: 10, background: "rgba(20,20,19,0.05)", color: TEXT_MID }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </span>
      </div>
      <div style={{ flex: 1, overflow: "hidden", position: "relative" }}>
        <div style={{ padding: "16px 20px 24px", transform: `translateY(${-y}px)` }}>
          <Body />
        </div>
      </div>
      {/* Dismiss and Delete, pinned to the drawer's foot (below the frame in this shot). */}
      <div style={{ borderTop: `1px solid ${BORDER}`, background: WHITE, padding: "12px 20px", display: "flex", gap: 10 }}>
        {["Dismiss", "Delete"].map((l) => (
          <span key={l} style={{ flex: "1 1 140px", minHeight: 44, display: "inline-flex", alignItems: "center",
            justifyContent: "center", borderRadius: RADIUS.control, background: WHITE, fontFamily: SANS, fontSize: "0.98rem",
            fontWeight: 700, color: l === "Delete" ? "#b42318" : TEXT_MID,
            border: `1.5px solid ${l === "Delete" ? "#f1c4bf" : BORDER}` }}>{l}</span>
        ))}
      </div>
    </div>
  );
}

export default function TalonListing() {
  const frame = useCurrentFrame();
  return (
    <Insert>
      <PhoneFrame seed="talon-listing" time="4:16">
        <Drawer frame={frame} />
        <Thumb at={AT.drag} end={AT.dragEnd} x={250} y={420} dy={-200} />
      </PhoneFrame>
    </Insert>
  );
}
