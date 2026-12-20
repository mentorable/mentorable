import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowGlyph } from "../Icons.jsx";
import Mascot from "../Mascot.jsx";
import { SpeechBubble } from "../SpeechBubble.jsx";
import { BG, BORDER, SANS, TEXT, TEXT_MUTED } from "../agentUi.js";
import { Button, Heading } from "./flowUi.jsx";
import { BLOCK_COPY, PER_DEPARTMENT, PICK_MAX } from "./options.js";
import { hasToggle, suggested } from "./pick/PersonRow.jsx";
import PlaceList from "./pick/PlaceList.jsx";
import Programs from "./pick/Programs.jsx";
import { SoundLine, SoundPanel } from "./pick/Sound.jsx";
import { draftedOf, fill, peopleOf, placesOf } from "./pick/places.js";
import { useIsMobile } from "../../../hooks/useIsMobile.js";

// The pick: the 50 to 60 people (or organisations) a find turned up, each on
// the page a search really returned, one block per place with its people
// inside by department. Everyone the server suggests starts ticked (at most 2
// in one department, never more than the drafts left), so the usual path is
// one glance and one press: the student unticks, a person or a whole place,
// rather than ticks. "Write N emails" starts the batch at once and spends one
// draft per pick. For an organisation the student chooses between a person
// there and the team inbox, with Beaker's suggestion preselected. Anyone
// already drafted from this list stays visible, cannot be picked again, and
// still counts toward their department. Above the places: formal programs the
// same searches found, and one line for how the emails sound.
//
// With 60 rows on the page, a tick redraws only the rows it changes and
// typing the note redraws none of them: the rows and the list are memoised,
// and everything handed to them keeps its identity between renders.

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const str = (v) => (typeof v === "string" ? v.trim() : "");
const strings = (v) => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);

// ── Beaker's line ────────────────────────────────────────────────────────────

const SHORT_LIST = 40;   // discover.FIND_MIN: under this, say the list is short on purpose

/** Who is here and why, never a word about how good the student is. */
function sayFor(find, people) {
  const n = people.length;
  if (!n) return "There is no one on this list.";
  const orgs = people.filter((p) => p.isOrg).length;
  const who = orgs === n ? plural(n, "place", "places") : orgs ? `${n} people and places` : plural(n, "person", "people");
  // A list from before Beaker matched people to the student says only that it fits.
  if (!people.some((p) => str(p.c.reach))) return `I found ${who} for your goal.`;
  const bits = [`I found ${who}. I aimed for ones likely to have time for a high school student.`];
  const own = strings(find?.depth_items).slice(0, 2);
  if (own.length && people.some((p) => p.c.reach === "senior")) {
    bits.push(`Your own work (${own.join(" and ")}) opened up some more senior people too.`);
  }
  if (n < SHORT_LIST) bits.push("I'd rather stop here than pad the list.");
  return bits.join(" ");
}

/** Beaker and its line, as wide as the step (MascotSays stops at 560px). */
function Says({ state, size, children }) {
  return (
    <div style={{ flex: "1 1 380px", minWidth: 0, display: "flex", alignItems: "center", gap: 14 }}>
      <Mascot agent="beaker" state={state} size={size} title="" />
      <SpeechBubble side="left" name="Beaker" tailAt="calc(50% - 6px)" style={{ flex: "0 1 auto", maxWidth: 780, textWrap: "pretty" }}>
        {children}
      </SpeechBubble>
    </div>
  );
}

// ── Columns ──────────────────────────────────────────────────────────────────

const COLUMN = 290;   // the narrowest a place reads well, plus its gap below
const COLUMN_GAP = 14;
const columnsIn = (width) => Math.min(4, Math.max(1, Math.floor((width + COLUMN_GAP) / (COLUMN + COLUMN_GAP))));

/** How many columns of places fit in the element. */
function useColumns(ref) {
  const [cols, setCols] = useState(1);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const read = () => setCols(columnsIn(el.clientWidth));
    read();
    if (typeof ResizeObserver === "undefined") return undefined;
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref]);
  return cols;
}

// ── The step ─────────────────────────────────────────────────────────────────

/**
 * find: the find as getFind gives it ({ goal, ask, candidates, cards,
 * programs, default_picks, depth_items }; an older one has only the first
 * few). draftsLeft: drafts the student has left (a number), or null when
 * unknown. choices / onChoices: voice, length and note (and, on a find with
 * no ask, the purpose). onContinue(picks): picks are [{ index, choice:
 * "person" | "inbox" }], in list order. initialPicks: the picks to start from
 * (a reload, or a refused batch), or null for the server's suggestion.
 * onPicks(picks): told of every change, so the page can keep them.
 * onBack: "Change my goal". prefer: "person" or "inbox" from the question
 * card, the default for every card with the toggle; null keeps Beaker's
 * suggestion for each.
 */
export default function PickStep({
  find, draftsLeft = null, perDepartment = PER_DEPARTMENT, choices, onChoices, onContinue, onBack, initialPicks = null, onPicks,
  busy = false, prefer = null,
}) {
  const isMobile = useIsMobile();
  const formRef = useRef(null);
  const cols = useColumns(formRef);
  const single = cols === 1;
  const [soundOpen, setSoundOpen] = useState(false);
  const soundId = useId();
  const people = useMemo(() => peopleOf(find), [find]);
  const places = useMemo(() => placesOf(people), [people]);
  const drafted = useMemo(() => draftedOf(find), [find]);
  const programs = useMemo(() => (Array.isArray(find?.programs) ? find.programs : [])
    .filter((g) => g && typeof g === "object" && str(g.name) && str(g.url)), [find]);

  const left = Number.isFinite(draftsLeft) ? Math.max(0, draftsLeft) : null;
  // With no drafts left nothing on this list can be written to, so the list
  // is shown for reference only: no ticking, no tick-all, Beaker says why.
  const none = left === 0;
  const limit = Math.min(PICK_MAX, left === null ? PICK_MAX : left);
  const inOrder = useMemo(() => people.map((p) => p.index), [people]);

  const [ticked, setTicked] = useState(() => {
    const rules = { drafted, limit, perDepartment };
    if (Array.isArray(initialPicks)) return fill(people, initialPicks.map((p) => p.index), rules);
    return fill(people, Array.isArray(find?.default_picks) ? find.default_picks : inOrder, rules);
  });
  const [kinds, setKinds] = useState(() => {
    const out = {};
    for (const p of Array.isArray(initialPicks) ? initialPicks : []) {
      if (p && (p.choice === "inbox" || p.choice === "person")) out[p.index] = p.choice;
    }
    return out;
  });
  const leaning = prefer === "person" || prefer === "inbox" ? prefer : null;

  // What a place's tick could not do, beside the count until the next change.
  const [roomNote, setRoomNote] = useState("");

  const picks = useMemo(() => people.filter((p) => ticked.has(p.index)).map((p) => ({
    index: p.index, choice: hasToggle(p.c) ? kinds[p.index] || leaning || suggested(p.c) : "person",
  })), [people, ticked, kinds, leaning]);
  useEffect(() => { onPicks?.(picks); }, [picks, onPicks]);

  const n = none ? 0 : picks.length;
  const reason = none ? BLOCK_COPY.drafts.short
    : n === 0 ? "Tick at least one person."
    : left !== null && n > left ? `You have ${plural(left, "draft", "drafts")} left, so untick ${n - left}.`
    : n > PICK_MAX ? `Beaker writes up to ${PICK_MAX} at a time, so untick ${n - PICK_MAX}.`
    : null;

  // Tick all: whoever is ticked stays, then down the list while they fit.
  const everyone = useMemo(() => fill(people, inOrder, { start: [...ticked], drafted, limit, perDepartment }),
    [people, inOrder, ticked, drafted, limit, perDepartment]);
  // With nothing left to change these look off but stay pressable: a button
  // that disables itself under the keyboard drops the student's place.
  const tickButton = (idle, change) => ({
    kind: "secondary", disabled: busy, "aria-disabled": idle || undefined, onClick: () => { if (!idle) change(); },
    style: idle ? { opacity: 0.55, cursor: "default" } : undefined,
  });

  const onTick = useCallback((index, on) => {
    setRoomNote("");
    setTicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(index); else next.delete(index);
      return next;
    });
  }, []);

  /** A place's tick: everyone there who still fits, or, when nobody else
   *  does, everyone there out. Only the drafts left (or the most one batch
   *  writes) can leave someone out unseen, so that is said. */
  const onPlace = useCallback((place) => {
    const here = place.people.map((p) => p.index);
    const on = here.filter((i) => ticked.has(i)).length;
    const rules = { start: [...ticked], drafted, perDepartment };
    const full = fill(people, here, { ...rules, limit: Infinity });
    const next = fill(people, here, { ...rules, limit: Math.max(limit, ticked.size) });
    const wanted = full.size - ticked.size;
    const got = next.size - ticked.size;
    if (got === 0 && on > 0) {
      setRoomNote("");
      setTicked(new Set([...ticked].filter((i) => !here.includes(i))));
      return;
    }
    const why = limit >= PICK_MAX ? `Beaker writes up to ${PICK_MAX} at a time`
      : limit === 1 ? "Your last draft is taken" : `All ${limit} of your drafts are taken`;
    setRoomNote(got === wanted ? "" : got === 0 ? `${why}, so nobody at ${place.name} fits. Untick someone first.`
      : `${why}, so only ${got} more at ${place.name} ${got === 1 ? "fits" : "fit"}.`);
    setTicked(next);
  }, [ticked, people, drafted, limit, perDepartment]);
  const onKind = useCallback((index, value) => setKinds((prev) => ({ ...prev, [index]: value })), []);

  // The bar at the bottom floats over the list: keep a focused row clear of it.
  useEffect(() => {
    const root = document.documentElement;
    const before = root.style.scrollPaddingBottom;
    root.style.scrollPaddingBottom = isMobile ? "calc(190px + env(safe-area-inset-bottom, 0px))" : "110px";
    return () => { root.style.scrollPaddingBottom = before; };
  }, [isMobile]);

  const submit = (e) => {
    e.preventDefault();
    if (reason || busy) return;
    onContinue(picks);
  };

  return (
    <form ref={formRef} onSubmit={submit} noValidate style={{ display: "flex", flexDirection: "column", gap: 14, minWidth: 0 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: single ? 12 : "10px 18px" }}>
        <Says state={none ? "idle" : "delivering"} size={isMobile ? 32 : 64}>
          {none ? BLOCK_COPY.drafts.line : sayFor(find, people)}
        </Says>
        {!none && (
          <SoundLine ask={find?.ask} choices={choices} open={soundOpen} onToggle={() => setSoundOpen((v) => !v)} panelId={soundId}
            row={single} />
        )}
      </div>
      {!none && soundOpen && (
        <SoundPanel id={soundId} ask={find?.ask} choices={choices} onChoices={onChoices} disabled={busy} />
      )}

      <Programs programs={programs} folded={single} />

      <section aria-labelledby="oa-people" style={{ minWidth: 0 }}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "6px 12px",
          marginBottom: 10 }}>
          <div style={{ flex: "1 1 260px", minWidth: 0 }}>
            <Heading level={3} id="oa-people">People to write to</Heading>
            {str(find?.goal) && (
              <p style={{ margin: "1px 0 0", fontFamily: SANS, fontSize: "0.95rem", color: TEXT_MUTED, lineHeight: 1.4,
                overflowWrap: "anywhere" }}>For: {str(find.goal)}</p>
            )}
          </div>
          {!none && people.length > 0 && (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <Button {...tickButton(everyone.size <= ticked.size, () => { setRoomNote(""); setTicked(everyone); })}>Tick all</Button>
              <Button {...tickButton(n === 0, () => { setRoomNote(""); setTicked(new Set()); })}>Untick all</Button>
            </div>
          )}
        </div>
        {people.length > 0 && (
          <PlaceList places={places} people={people} ticked={ticked} drafted={drafted} choices={kinds} prefer={leaning}
            perDepartment={perDepartment} locked={none} cols={cols} onTick={onTick} onPlace={onPlace} onChoice={onKind} />
        )}
      </section>

      {/* On a phone the bar sits on the nav bar, and its left edge leaves room
          for the round Feedback button that floats there (MobileNav). */}
      <div style={{ position: "sticky", zIndex: 3, background: BG, borderTop: `1px solid ${BORDER}`, boxSizing: "border-box",
        display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 14px",
        ...(isMobile
          ? { bottom: "calc(60px + env(safe-area-inset-bottom, 0px))", margin: "0 -1rem", padding: "10px 1rem 12px 68px" }
          : { bottom: 0, padding: "12px 0" }) }}>
        <div style={{ flex: isMobile ? "1 1 100%" : "1 1 240px", order: isMobile ? 0 : 1, minWidth: 0, fontFamily: SANS, lineHeight: 1.4 }}>
          <p id="oa-pick-count" aria-live="polite" style={{ margin: 0, fontSize: "0.97rem", fontWeight: 700, color: TEXT,
            fontVariantNumeric: "tabular-nums" }}>
            {`${n} picked${left !== null ? `, ${plural(left, "draft", "drafts")} left` : ""}.`}
            {reason && n > 0 ? ` ${reason}` : roomNote && ` ${roomNote}`}
          </p>
          <p id="oa-pick-note" style={{ margin: 0, fontSize: "0.93rem", fontWeight: 600, color: TEXT_MUTED }}>
            {reason && n === 0 ? reason : isMobile ? "" : "Nothing is sent until you've read the list and pressed Send all."}
          </p>
        </div>
        <Button kind="primary" type="submit" disabled={!!reason} busy={busy} aria-describedby="oa-pick-count oa-pick-note"
          style={isMobile ? { flex: "1 1 auto" } : { minWidth: 190, order: 0 }}>
          {n > 0 ? `Write ${plural(n, "email", "emails")}` : "Write emails"}
          {!busy && <ArrowGlyph size={16} />}
        </Button>
        {onBack && !isMobile && <Button kind="quiet" onClick={onBack} disabled={busy} style={{ order: 2 }}>Change my goal</Button>}
      </div>
      {onBack && isMobile && (
        <Button kind="quiet" onClick={onBack} disabled={busy} style={{ alignSelf: "flex-start" }}>Change my goal</Button>
      )}
    </form>
  );
}
