import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { requireUser } from "../lib/auth.js";
import { agentErrorMessage, agentsApi, finishGmailReturn, needsSignIn } from "../lib/agentsApi.js";
import {
  SEND_ALL_MAX, isWaiting, lastSentAt, loadFindCards, loadFindPicks, loadFollowups, queueByContact, queueOrder,
  roomToSend, saveEmail, toContact, updateContact, waitingCount,
} from "../lib/outreach.js";
import { BEAKER_LINES } from "../lib/agents/registry.js";
import Mascot, { mascotFit } from "../components/agents/Mascot.jsx";
import { MascotSays } from "../components/agents/SpeechBubble.jsx";
import { SpeechBubble, TAIL_AT, TIP } from "../components/ui/SpeechBubble.jsx";
import { ArrowGlyph } from "../components/agents/Icons.jsx";
import {
  BG, BORDER, FOCUS_CLASS, RADIUS, SANS, TEXT, TEXT_MID, TEXT_MUTED, WHITE, ringVar, useAgentInk,
} from "../components/agents/agentUi.js";
import { Button, Notice, SR_ONLY, textOnPage } from "../components/agents/outreach/flowUi.jsx";
import EmailPanel from "../components/agents/outreach/list/EmailPanel.jsx";
import { EmailRow, FollowRow } from "../components/agents/outreach/list/ListRow.jsx";
import SendAllSheet from "../components/agents/outreach/list/SendAllSheet.jsx";
import SendStrip from "../components/agents/outreach/list/SendStrip.jsx";
import { askWords, checkEmail, checkFollowup, nameList, plural } from "../components/agents/outreach/list/listRules.js";
import { createRowStore, useChecks } from "../components/agents/outreach/list/rowStore.js";
import { useSendQueue } from "../components/agents/outreach/list/useSendQueue.js";
import GmailConnectSheet from "../components/agents/outreach/GmailConnectSheet.jsx";
import Spinner from "../components/common/Spinner.jsx";
import { SIDEBAR_WIDTH } from "../components/common/Sidebar.jsx";
import { useIsMobile } from "../hooks/useIsMobile.js";

// The list (/agents/outreach/list): every email one find drafted (?find=<id>),
// or every follow-up that is due (?kind=followup), with one Send all at the
// bottom. Nothing leaves from here without that button and its confirm, which
// names the address and the count.
//
// The list is the one sentence each email says about its person (ListRow),
// the part that differs most and the part that can be wrong. The ones that
// need the student come first: no address, then a note or a fix, then the
// rest. Opening a line shows the whole email beside the list (EmailPanel). A
// row the student is working on stays where it is, and settles into its place
// once they leave it.
//
// What goes out is exactly what is on the page. Before anything is queued,
// every edit is saved (one that won't save stops the send, with a message on
// its row) and the cards are read once more and compared with the screen. The
// backend then queues the text the cards hold and sends it about a minute
// apart (useSendQueue and SendStrip follow it).
//
// Rows left out stay where they are, crossed through with a way back, and are
// remembered in this browser, so a trip to a card's own page or to Google
// never puts one back into the send.

// The real calls. The page takes them as one object so it can be driven with
// made-up data when checking it by hand (see CollegeListPage).
const REAL_API = { requireUser, ...agentsApi, loadFindCards, loadFindPicks, loadFollowups, saveEmail, updateContact };

const BOARD = "/agents/outreach";
const LIST = "/agents/outreach/list";
// Google's return path can't carry a query, so which list this was waits here.
const RETURN_KEY = "mentorable.outreachListReturn";
const OUT_KEY = (scope) => `mentorable.outreachLeftOut.${scope}`;
const POLL_MS = 4000;
const STATUS_EVERY = 15;          // every 15th poll also asks the status, which settles a batch a restart cut off
const FOLLOW_WAIT_MS = 150_000;   // how long to keep looking for follow-ups after the stream dropped
const SETTLE_MS = 120;            // after focus leaves a row, so the click that took it away still lands
const READ_LINE = "Read down what each email says about its person. Open any that look off.";
const SAY_EVERY_MS = 20_000;      // arriving emails are announced together, at most this often
const PHONE_NAV = 60;
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Refusals after which the emails may be queued anyway (the answer was lost).
const UNSURE = new Set(["network", "server_error", "error", "busy"]);

const GMAIL_RETURN = {
  connected: { tone: "success", text: (email) => `Gmail is connected${email ? ` as ${email}` : ""}. Press Send all when your list is ready.` },
  denied: { tone: "warn", text: () => "Gmail wasn't connected, so nothing can be sent from here yet. Your emails are safe on this list." },
  no_send: { tone: "warn", text: () => "Gmail wasn't connected because the \u201cSend email on your behalf\u201d box was left unticked on Google's screen. Connect again and tick it." },
  error: { tone: "warn", text: () => "Google didn't finish connecting your Gmail. Try again." },
  expired: { tone: "warn", text: () => "That Gmail connection took too long to finish. Connect again when you're ready to send." },
  wrong_account: { tone: "warn", text: () => "That Gmail connection was started from a different Mentorable account, so it wasn't saved. Connect Gmail again from your own account." },
};

const pathOf = (t) => (t.kind === "followup" ? `${LIST}?kind=followup` : `${LIST}?find=${encodeURIComponent(t.findId)}`);

/** Which list this is: { kind, findId, back } from the URL or, back from
 *  Google, from what was kept before leaving. null when neither says. */
function readTarget(search) {
  let q;
  try { q = new URLSearchParams(search || ""); } catch { q = new URLSearchParams(); }
  const of = (kind, find) => (kind === "followup" ? { kind: "followup", findId: "" }
    : ID_RE.test(find || "") ? { kind: "first", findId: find } : null);
  const back = !!q.get("gmail");
  let t = of(q.get("kind"), q.get("find"));
  if (!t && back) {
    try { const kept = JSON.parse(sessionStorage.getItem(RETURN_KEY) || "null"); t = of(kept?.kind, kept?.findId); } catch { t = null; }
  }
  return t && { ...t, back };
}

// A row left out of a follow-up send is left out of that round only, so its
// key carries how many have gone.
const outKey = (kind, card) => (kind === "followup" ? `${card.id}#${Number(card.follow_ups_sent) || 0}` : card.id);
function readOut(scope) {
  try {
    const v = JSON.parse(localStorage.getItem(OUT_KEY(scope)) || "[]");
    return new Set(Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
  } catch { return new Set(); }
}
function writeOut(scope, set) {
  try {
    if (set.size) localStorage.setItem(OUT_KEY(scope), JSON.stringify([...set]));
    else localStorage.removeItem(OUT_KEY(scope));
  } catch { /* storage blocked: kept for as long as the page is open */ }
}

/** The button on a row to put focus on: the way back when it is out, else Read. */
const rowControl = (id) => document.querySelector(`[data-row-back="${id}"]`) || document.querySelector(`[data-row-focus="${id}"]`);

const inPanel = () => !!document.activeElement?.closest?.("#oa-open-email");

const unsent = (c) => !lastSentAt(c) && (c.stage === "drafted" || c.stage === "to_contact");
const sameText = (a, b) => (a || "").trim() === (b || "").trim();

/** Fresh rows over the ones on the page: the page's order stays, so nothing
 *  moves under the student's eyes, and new ones go to the end. A row the
 *  fresh read no longer has goes, unless `keep` says otherwise. */
function mergeRows(prev, rows, keep = () => false) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out = prev.filter((c) => byId.has(c.id) || keep(c)).map((c) => (byId.has(c.id) ? { ...c, ...byId.get(c.id) } : c));
  const have = new Set(out.map((c) => c.id));
  return [...out, ...rows.filter((r) => !have.has(r.id))];
}

/** How many of a batch's picks have neither a draft nor a failure yet. */
function stillWriting(find, picks) {
  if (find?.status !== "drafting") return 0;
  return picks.filter((i) => !find.cards?.[String(i)]).length;
}

/** Back from Google with nothing kept to say which list it was (another tab,
 *  an in-app browser): the board finishes the connection and says how it went. */
const strayReturn = (search) => {
  try { return !!new URLSearchParams(search || "").get("gmail"); } catch { return false; }
};

export default function OutreachListPage({ navigate, api = REAL_API, search }) {
  const isMobile = useIsMobile();
  const roomy = !useIsMobile(1180);      // an open email fits beside the list
  const snug = useIsMobile(1380);
  const narrow = useIsMobile(860);
  const ink = useAgentInk();
  const query = search ?? (typeof window !== "undefined" ? window.location.search : "");
  const [target] = useState(() => readTarget(query));
  const kind = target?.kind || "first";
  const findId = target?.findId || "";

  const [phase, setPhase] = useState(target || strayReturn(query) ? "loading" : "missing");   // loading | ready | missing | error
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState(null);
  const [find, setFind] = useState(null);
  const [picks, setPicks] = useState([]);
  const [cards, setCards] = useState([]);
  const [out, setOut] = useState(() => new Set());
  const [replied, setReplied] = useState({});          // id -> "saving" | "done" (marked here, with Undo)
  const [openId, setOpenId] = useState(null);          // the email open beside the list, or over it
  const [focusTitle, setFocusTitle] = useState(0);     // counts up each time the student opens one
  const [working, setWorking] = useState([]);          // the row that holds focus, and one it only just left
  const [writing, setWriting] = useState(false);       // follow-ups being written
  const [failures, setFailures] = useState({});        // id -> why that follow-up wasn't written
  const [sheet, setSheet] = useState(null);            // null | { type: "send", ids, ... } | { type: "gmail", reason }
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState(null);          // { tone, text, retry? }
  const [said, setSaid] = useState(null);              // { text, n }

  const alive = useRef(true);
  const userId = useRef(null);
  const focusRow = useRef(null);
  const barRef = useRef(null);
  const scope = useRef("");
  const repliedNow = useRef(replied);
  repliedNow.current = replied;
  const navRef = useRef(navigate);
  navRef.current = navigate;

  const announce = useCallback((text) => setSaid((prev) => ({ text, n: (prev?.n || 0) + 1 })), []);

  const [store] = useState(() => createRowStore({
    save: (id, patch) => api.saveEmail(userId.current, id, patch),
    check: checkEmail,
    onSaved: (card) => { if (alive.current) setCards((prev) => prev.map((c) => (c.id === card.id ? { ...c, ...card } : c))); },
  }));
  const version = useChecks(store);

  /** Take freshly read cards: their words into the store first, since a row
   *  reads them as it renders. */
  const takeRows = useCallback((rows) => {
    if (kind === "first") rows.forEach((r) => store.adopt(r));
    setCards((prev) => mergeRows(prev, rows, (c) => !!repliedNow.current[c.id]));
  }, [kind, store]);

  const readRows = useCallback(
    () => (kind === "followup" ? api.loadFollowups(userId.current) : api.loadFindCards(userId.current, findId)),
    [api, kind, findId],
  );

  const refreshStatus = useCallback(async () => {
    try {
      const s = await api.status();
      if (alive.current) setStatus(s);
      return s;
    } catch (e) {
      if (alive.current && needsSignIn(e)) setNotice({ tone: "error", text: agentErrorMessage(e), signIn: true });
      return null;
    }
  }, [api]);

  // Some went out, or stopped waiting: the list and the counts follow.
  const onQueueMoved = useCallback(async () => {
    refreshStatus();
    try { const rows = await readRows(); if (alive.current) takeRows(rows); } catch { /* the next change reads them again */ }
  }, [refreshStatus, readRows, takeRows]);
  const { queue, seed, refresh: refreshQueue, cancel, resume } = useSendQueue(api, onQueueMoved);

  useEffect(() => {
    alive.current = true;
    const onHide = () => store.flushLeft();
    const onOnline = () => store.retryFailed();
    window.addEventListener("pagehide", onHide);
    window.addEventListener("online", onOnline);
    return () => {
      alive.current = false;
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("online", onOnline);
      store.flushLeft();
    };
  }, [store]);

  // ── Follow-ups: written as the page opens ─────────────────────────────────

  const abort = useRef(null);
  const reread = useRef(null);
  const writeFollowups = useCallback(async () => {
    setWriting(true); setFailures({}); setNotice(null);
    abort.current = new AbortController();
    const { signal } = abort.current;
    const read = async () => {
      const rows = await api.loadFollowups(userId.current);
      if (!signal.aborted) takeRows(rows);
      return rows;
    };
    const onEvent = (e) => {
      if (signal.aborted || e?.type !== "card") return;
      if (e.status === "failed") {
        setFailures((prev) => ({ ...prev, [e.contact_id]: e.message || "Beaker couldn't write this one just now." }));
        return;
      }
      // Several land close together: read them in one go.
      clearTimeout(reread.current);
      reread.current = setTimeout(() => { read().catch(() => {}); }, 1200);
    };
    try {
      const res = await api.draftFollowups({ onEvent, signal });
      if (signal.aborted) return;
      const landed = new Map(res.contacts.map((c) => [c.id, toContact(c)]));
      setCards((prev) => prev.map((c) => (landed.has(c.id) ? { ...c, ...landed.get(c.id) } : c)));
      await read().catch(() => {});
    } catch (e) {
      if (signal.aborted || e?.name === "AbortError") return;
      if (e?.code === "stream_lost" || e?.code === "busy") {
        // Beaker keeps writing without the page: look until they are all in.
        const until = Date.now() + FOLLOW_WAIT_MS;
        while (!signal.aborted && Date.now() < until) {
          await new Promise((done) => { setTimeout(done, POLL_MS); });
          const rows = signal.aborted ? null : await read().catch(() => null);
          if (rows && rows.every((c) => checkFollowup(c).state !== "missing")) break;
        }
      } else {
        setNotice({ tone: "error", text: agentErrorMessage(e), signIn: needsSignIn(e) });
      }
    } finally {
      clearTimeout(reread.current);
      if (!signal.aborted) setWriting(false);
    }
  }, [api, takeRows]);

  // ── Load ──────────────────────────────────────────────────────────────────

  useEffect(() => {
    if (!target) {
      if (strayReturn(query)) navRef.current?.(`${BOARD}${query}`, { replace: true });
      return undefined;
    }
    let cancelled = false;
    (async () => {
      setPhase("loading");
      let user = null;
      try { user = await api.requireUser(); } catch { user = null; }
      if (cancelled) return;
      if (!user) { navRef.current?.("/auth"); return; }
      userId.current = user.id;
      scope.current = kind === "followup" ? `followup.${user.id}` : findId;
      setOut(readOut(scope.current));
      // Back from Google: finish the connection first, so the status sees it.
      const outcome = target.back ? await finishGmailReturn(query, api) : "";
      if (cancelled) return;
      if (target.back) navRef.current?.(pathOf(target), { replace: true });

      const [s, rows, f, p] = await Promise.all([
        api.status().catch((e) => { console.warn("[outreach] status failed:", e?.code || "error"); return null; }),
        readRows().catch((e) => { console.error("[outreach] list load failed:", e); return null; }),
        kind === "first" ? api.getFind(findId).catch(() => null) : null,
        kind === "first" ? api.loadFindPicks(user.id, findId).catch(() => []) : [],
      ]);
      if (cancelled) return;
      if (!rows) { setPhase("error"); return; }
      if (kind === "first" && !f && !rows.length) { setPhase("missing"); return; }
      setStatus(s); setFind(f); setPicks(p); seed(s?.queue);
      const byId = new Map(rows.map((r) => [r.id, r]));
      const ordered = kind === "first" ? queueOrder(f, rows).map((x) => byId.get(x.id)) : rows;
      if (kind === "first") ordered.forEach((r) => store.adopt(r));
      setCards(ordered);
      const note = GMAIL_RETURN[outcome];
      if (note) setNotice({ tone: note.tone, text: note.text(s?.gmail?.email) });
      setPhase("ready");
      const live = queueByContact(s, null);
      if (kind === "followup" && rows.some((c) => c.followup_drafts_left > 0 && checkFollowup(c).state === "missing"
        && !isWaiting({ queue: live.get(c.id) }))) writeFollowups();
    })();
    return () => {
      cancelled = true;
      abort.current?.abort();
      clearTimeout(reread.current);
    };
    // The target and the return from Google are read once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, attempt]);

  // While the find is still being written, its emails arrive: every few
  // seconds, only while the page is on screen.
  const drafting = kind === "first" && phase === "ready" && find?.status === "drafting";
  const have = useRef(0);
  have.current = cards.length;
  useEffect(() => {
    if (!drafting) return undefined;
    let stop = false;
    let busy = false;
    let turns = 0;
    const tick = async () => {
      if (stop || busy || document.visibilityState === "hidden") return;
      busy = true;
      try {
        turns += 1;
        if (turns % STATUS_EVERY === 0) await refreshStatus();
        const f = await api.getFind(findId);
        const done = f.status !== "drafting";
        const landed = Object.values(f.cards || {}).filter((c) => c?.contact_id).length;
        // The notes on each email are written when the batch ends, so read once more then.
        if (done || landed !== have.current) {
          const rows = await api.loadFindCards(userId.current, findId);
          if (stop) return;
          takeRows(rows);
          if (done) refreshStatus();
        }
        if (stop) return;
        setFind(f);
      } catch (e) {
        console.warn("[outreach] list poll failed:", e?.code || e?.name || "error");
      } finally {
        busy = false;
      }
    };
    const timer = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => { stop = true; clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, [api, drafting, findId, refreshStatus, takeRows]);

  // ── What is on the list, and what Send all would send ─────────────────────

  const waitingBy = useMemo(() => queueByContact(status, queue), [status, queue]);
  const shown = useMemo(
    () => cards.filter((c) => !isWaiting({ queue: waitingBy.get(c.id) }) && (kind === "followup" || unsent(c))),
    [cards, waitingBy, kind],
  );
  const checks = useMemo(
    () => new Map(shown.map((c) => [c.id, kind === "followup" ? checkFollowup(c) : store.check(c.id) || checkEmail(c, c)])),
    // `version` moves when any email's readiness or notes change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shown, kind, store, version],
  );
  const isOut = (c) => out.has(outKey(kind, c));

  // Where each row stands: 0 needs an address, 1 has a note or a fix, 2 the
  // rest. It is worked out again as things change, but never for the row being
  // worked on (open, or holding focus) or for one taken out of the send, which
  // keep the place they had.
  const ranks = useRef(new Map());
  const rankOf = (c) => {
    const had = ranks.current.get(c.id);
    const away = isOut(c) || !!replied[c.id];
    if (had !== undefined && (away || c.id === openId || working.includes(c.id))) return had;
    const { state, flags } = checks.get(c.id);
    const coming = state === "missing" && writing && !failures[c.id];
    const rank = away ? 2 : state === "no_address" ? 0 : (state !== "ready" && !coming) || flags.length ? 1 : 2;
    ranks.current.set(c.id, rank);
    return rank;
  };
  const byRank = [[], [], []];
  shown.forEach((c) => byRank[rankOf(c)].push(c));
  const first = [...byRank[0], ...byRank[1]];
  const rest = byRank[2];
  const ordered = [...first, ...rest];
  const orderedNow = useRef(ordered);
  orderedNow.current = ordered;
  const inList = ordered.filter((c) => !replied[c.id] && !isOut(c));
  const of = (state) => inList.filter((c) => checks.get(c.id).state === state);
  const ready = of("ready");
  const room = roomToSend(status, kind);
  const going = ready.slice(0, Math.min(SEND_ALL_MAX, room.left ?? SEND_ALL_MAX));
  const held = ready.length - going.length;
  const toWrite = kind === "first" ? stillWriting(find, picks) : writing ? of("missing").filter((c) => !failures[c.id]).length : 0;
  const ahead = waitingCount(status, queue);
  const gmail = status?.gmail || null;

  // Arriving emails are said together, now and then, and once when all are in.
  const lastSaid = useRef({ at: 0, left: 0, n: 0 });
  useEffect(() => {
    if (phase !== "ready") return;
    const was = lastSaid.current;
    const busy = drafting || writing;
    if (!busy && was.n > 0 && was.busy) {
      lastSaid.current = { at: Date.now(), n: ready.length, busy };
      announce(`All written. ${plural(ready.length, "email is", "emails are")} ready to send.`);
    } else if (busy && ready.length !== was.n && Date.now() - was.at > SAY_EVERY_MS) {
      lastSaid.current = { at: Date.now(), n: ready.length, busy };
      announce(`${plural(ready.length, "email", "emails")} ready, ${toWrite} still being written.`);
    } else {
      lastSaid.current = { ...was, busy };
    }
  }, [phase, drafting, writing, ready.length, toWrite, announce]);

  // When the button that was pressed is gone (They replied, an email closed),
  // focus goes to what stands in its place on the row.
  useEffect(() => {
    const id = focusRow.current;
    if (!id) return;
    focusRow.current = null;
    const el = rowControl(id);
    if (!el || el === document.activeElement) return;
    // The row comes into view, not only its button.
    el.focus({ preventScroll: true });
    (el.closest("li") || el).scrollIntoView({ block: "nearest" });
  });

  // The bar sits over the foot of the window, so a focused control scrolled
  // into view has to stop above it.
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return undefined;
    const html = document.documentElement;
    const before = html.style.scrollPaddingBottom;
    const apply = () => { html.style.scrollPaddingBottom = `${bar.offsetHeight + (isMobile ? PHONE_NAV : 0) + 20}px`; };
    apply();
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(apply);
    watch?.observe(bar);
    return () => { watch?.disconnect(); html.style.scrollPaddingBottom = before; };
  }, [phase, isMobile, shown.length === 0]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ── Rows ──────────────────────────────────────────────────────────────────

  // The button that leaves a row out is the one that puts it back, so focus
  // stays on it.
  const changeOut = useCallback((card, gone) => {
    setOut((prev) => {
      const next = new Set(prev);
      if (gone) next.add(outKey(kind, card)); else next.delete(outKey(kind, card));
      writeOut(scope.current, next);
      return next;
    });
    announce(gone ? `${card.name} is left out of this send.` : `${card.name} is back on the list.`);
  }, [kind, announce]);
  const leaveOut = useCallback((card) => { store.flush(card.id); changeOut(card, true); }, [store, changeOut]);
  const putBack = useCallback((card) => changeOut(card, false), [changeOut]);

  const openNow = useRef(null);
  openNow.current = openId;
  const roomyNow = useRef(roomy);
  roomyNow.current = roomy;
  /** Open an email (null closes it). What was typed in the one before is saved. */
  const show = useCallback((id) => {
    if (openNow.current && openNow.current !== id) store.flush(openNow.current);
    setOpenId(id);
  }, [store]);
  const openRow = useCallback((id) => {
    if (openNow.current === id && roomyNow.current) { focusRow.current = id; show(null); return; }
    show(id);
    setFocusTitle((n) => n + 1);
  }, [show]);
  const openWhole = (id) => { show(id); setFocusTitle((n) => n + 1); };
  const closeRow = () => { focusRow.current = openId; show(null); };
  const stepTo = (id) => {
    if (!id) return;
    if (!inPanel()) focusRow.current = id;
    show(id);
  };

  // The open one left the list (its email went out, or the card is gone).
  const openAt = ordered.findIndex((c) => c.id === openId);
  const openCard = openAt === -1 ? null : ordered[openAt];
  const titleRef = useRef(null);
  useEffect(() => {
    if (!openId || openCard || phase !== "ready") return;
    setOpenId(null);
    titleRef.current?.focus({ preventScroll: true });
  }, [openId, openCard, phase]);
  // Beside the list, the line of the open email stays in view.
  useEffect(() => {
    if (openId && roomy) rowControl(openId)?.closest("li")?.scrollIntoView({ block: "nearest" });
  }, [openId, roomy]);

  // Which row holds focus. A row lets go a moment after focus has gone somewhere
  // else on the page, and never in the middle of a press: the row moving away
  // would take the button from under the pointer.
  const pressing = useRef(false);
  useEffect(() => {
    const down = () => { pressing.current = true; };
    const up = () => { pressing.current = false; };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
    };
  }, []);
  const rowOf = (el) => el?.closest?.("[data-row]")?.dataset.row || null;
  const onRowsFocus = (e) => {
    const id = rowOf(e.target);
    if (id) setWorking((now) => (now.includes(id) ? now : [...now, id]));
  };
  const onRowsBlur = (e) => {
    const id = rowOf(e.target);
    const settle = () => {
      if (!alive.current || rowOf(document.activeElement) === id) return;   // another tab or window took focus, not another row
      if (pressing.current) { setTimeout(settle, SETTLE_MS); return; }
      setWorking((now) => (now.includes(id) ? now.filter((x) => x !== id) : now));
    };
    setTimeout(settle, SETTLE_MS);
  };
  const onRowsKey = (e) => {
    if (!openCard || !e.target.matches("[data-row-focus], [data-row-back]")) return;
    if (e.key === "Escape") { closeRow(); return; }
    if (e.altKey || e.metaKey || e.ctrlKey || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
    e.preventDefault();
    stepTo(ordered[openAt + (e.key === "ArrowDown" ? 1 : -1)]?.id);
  };

  // Its own page reads the card, so what was typed here is saved first.
  const openFull = useCallback(async (card) => {
    await store.flush(card.id);
    navRef.current?.(`${BOARD}/${card.id}${findId ? `?find=${encodeURIComponent(findId)}` : ""}`);
  }, [store, findId]);

  const setReply = useCallback((id, value) => setReplied((prev) => {
    const next = { ...prev };
    if (value) next[id] = value; else delete next[id];
    return next;
  }), []);
  const focusBack = useCallback((id) => { if (!inPanel()) focusRow.current = id; }, []);
  const markReplied = useCallback(async (card) => {
    focusBack(card.id);
    setReply(card.id, "saving");
    try {
      await api.updateContact(userId.current, card.id, { stage: "heard_back" });
      if (!alive.current) return;
      setReply(card.id, "done");
      announce(`${card.name} moved to Replied.`);
    } catch (e) {
      console.warn("[outreach] mark as replied failed:", e);
      if (!alive.current) return;
      focusBack(card.id);
      setReply(card.id, null);
      setNotice({ tone: "error", text: `Couldn't move ${card.name} to Replied, so the follow-up is still on the list. Try again.` });
    }
  }, [api, announce, setReply, focusBack]);
  const undoReplied = useCallback(async (card) => {
    setReply(card.id, "saving");
    try {
      await api.updateContact(userId.current, card.id, { stage: "sent" });
      if (!alive.current) return;
      focusBack(card.id);
      setReply(card.id, null);
      announce(`${card.name} is back on the list.`);
    } catch (e) {
      console.warn("[outreach] undo replied failed:", e);
      if (!alive.current) return;
      setReply(card.id, "done");
      setNotice({ tone: "error", text: `Couldn't bring ${card.name} back. Try again, or move the card to Sent on your board.` });
    }
  }, [api, announce, setReply, focusBack]);

  // ── Send all ──────────────────────────────────────────────────────────────

  const openGmail = (reason) => {
    if (gmail?.configured === false) {
      setSheet(null);
      setNotice({ tone: "warn", text: agentErrorMessage({ code: "not_configured" }) });
      return;
    }
    setSheet({ type: "gmail", reason });
  };

  const pressSendAll = async () => {
    if (!going.length || checking) return;
    setNotice(null);
    const ids = going.map((c) => c.id);
    if (kind === "first") store.flushAll(ids);     // a head start; the send waits for it again
    let g = gmail;
    if (!g?.email && g?.connected !== false) {
      // The status never answered. The confirm has to name the address, so ask now.
      setChecking(true);
      g = (await refreshStatus())?.gmail || null;
      if (!alive.current) return;
      setChecking(false);
      if (!g) {
        setNotice({ tone: "error", text: "Beaker couldn't check your Gmail just now, so nothing was sent. Try again in a moment." });
        return;
      }
    }
    if (!g.connected || !g.email) { openGmail("send"); return; }
    // What the bar says now, kept with the emails it is about: more can arrive
    // while the sheet is open.
    setSheet({ type: "send", ids, flagged: going.filter((c) => checks.get(c.id).flags.length).map((c) => c.name), limit, apart });
  };

  /** Close the sheet and put the student at the row that stopped the send
   *  (id null: the row has left the list, so focus stays by the button). */
  const stopAt = (id, text, tone = "error") => {
    setSheet(null);
    setNotice({ tone, text });
    // Over the list, the open email would cover the message: there the row
    // itself says what is wrong.
    if (id && kind === "first" && roomy) show(id);
    // After the sheet has gone and handed focus back to the button that opened it.
    const until = Date.now() + 3000;
    const go = () => {
      if (!alive.current) return;
      if (document.querySelector('[role="dialog"]') && Date.now() < until) { setTimeout(go, 60); return; }
      if (id) rowControl(id)?.focus?.();
    };
    setTimeout(go, 120);
    return { stopped: true };
  };

  const confirmSendAll = async () => {
    const { ids } = sheet;
    const from = gmail?.email || "";
    const nameOf = (id) => cards.find((c) => c.id === id)?.name || "one email";

    // 1. Every edit on these is on its card, or nothing goes.
    if (kind === "first") {
      // One that went out or was deleted elsewhere can't be saved: the check
      // below finds it and takes it off the list.
      const failed = (await store.flushAll(ids)).filter((id) => !store.view(id)?.gone);
      if (failed.length) {
        return stopAt(failed[0], `Couldn't save your changes to ${nameList(failed.map(nameOf))}, so nothing was sent. Try again from there.`);
      }
    }
    // 2. The cards hold exactly what is on this page: the backend sends the
    // text they hold, and another tab may have changed one since.
    let rows;
    try { rows = await readRows(); } catch {
      throw Object.assign(new Error("Beaker couldn't check your emails just now, so nothing was sent. Try again."), { code: "recheck" });
    }
    const byId = new Map(rows.map((r) => [r.id, r]));
    const moved = ids.filter((id) => {
      const r = byId.get(id);
      if (!r) return true;
      if (kind === "followup") return !sameText(r.followup_body, cards.find((c) => c.id === id)?.followup_body);
      const now = store.now(id);
      return !unsent(r) || !sameText(r.email, now.email) || !sameText(r.subject, now.subject) || !sameText(r.body, now.body);
    });
    if (moved.length) {
      if (kind === "first") moved.forEach((id) => byId.has(id) && store.adopt(byId.get(id), { force: true }));
      takeRows(rows);
      if (kind === "first" && moved.every((id) => !byId.has(id) || !unsent(byId.get(id)))) {
        return stopAt(null, `${nameList(moved.map(nameOf))} ${moved.length === 1 ? "is" : "are"} off this list: already sent or deleted somewhere else. Nothing was sent just now. Press Send all again for the rest.`, "warn");
      }
      return stopAt(moved[0], `${nameList(moved.map(nameOf))} changed somewhere else since you opened this list, so nothing was sent. The list is up to date now. Take a look, then press Send all again.`, "warn");
    }

    // 3. Queue them.
    try {
      const res = await api.sendAll({ kind, contactIds: ids, fromEmail: from });
      return { queued: Number(res?.queued) || 0, skipped: Array.isArray(res?.skipped) ? res.skipped : [] };
    } catch (e) {
      if (e?.code === "from_changed" || e?.code === "SEND_LIMIT") refreshStatus();
      if (UNSURE.has(e?.code)) {
        // The answer was lost. If the queue has them, they are on their way.
        const q = await refreshQueue();
        const took = new Set((q?.kind === kind ? q.rows || [] : [])
          .filter((r) => r.status !== "cancelled" && r.status !== "failed").map((r) => r.contact_id));
        const queued = ids.filter((id) => took.has(id)).length;
        if (queued) {
          return { queued, skipped: ids.filter((id) => !took.has(id))
            .map((id) => ({ contact_id: id, name: nameOf(id), message: "It wasn't added this time. It's still on your list." })) };
        }
      }
      throw e;
    }
  };

  const afterSend = (res) => {
    if (res.queued > 0) { navigate?.(`${BOARD}?queued=${res.queued}`); return; }
    setSheet(null);
    onQueueMoved();
  };

  const needGmail = (err) => {
    setStatus((s) => ({ ...(s || {}), gmail: { ...(s?.gmail || {}), configured: true, connected: false } }));
    openGmail(err?.code === "gmail_reconnect" ? "reconnect" : "send");
  };
  const connectGmail = async () => {
    if (kind === "first") await store.flushAll(cards.map((c) => c.id));
    try { sessionStorage.setItem(RETURN_KEY, JSON.stringify({ kind, findId })); } catch { /* storage blocked: Google returns to a page that says where to go */ }
    const res = await api.googleConnect(LIST);
    if (!res?.url) throw new Error("Google did not answer. Try again.");
    window.location.href = res.url;
  };

  // ── Layout ────────────────────────────────────────────────────────────────

  // Room for the email open beside the list.
  const beside = roomy && !!openCard;
  const panelWidth = snug ? 400 : 440;
  const pagePad = {
    minHeight: "100vh", background: BG, fontFamily: SANS, boxSizing: "border-box",
    paddingTop: isMobile ? "0.75rem" : "1.1rem",
    paddingRight: isMobile ? "1rem" : beside ? panelWidth + 24 : "2rem",
    paddingBottom: isMobile ? 60 : 0,
    paddingLeft: isMobile ? "1rem" : `calc(${SIDEBAR_WIDTH} + 2rem)`,
    ...ringVar(ink),
  };
  const backLink = (
    <button type="button" className={FOCUS_CLASS} onClick={() => navigate?.(BOARD)}
      style={{ display: "inline-flex", alignItems: "center", gap: 8, minHeight: 44, padding: "0 6px", marginLeft: -6, border: "none",
        background: "none", cursor: "pointer", fontFamily: SANS, fontSize: "0.98rem", fontWeight: 700, color: textOnPage(ink), borderRadius: 10 }}>
      <ArrowGlyph size={16} style={{ transform: "scaleX(-1)" }} />
      Your board
    </button>
  );

  if (phase !== "ready") {
    return (
      <div data-sidebar-offset style={pagePad}>
        <div style={{ maxWidth: 1040, margin: "0 auto" }}>
          {backLink}
          <div style={{ minHeight: "50vh", display: "flex", alignItems: "center", justifyContent: "center" }}>
            {phase === "loading" ? (
              <div role="status" style={{ display: "flex", alignItems: "center", gap: 10, color: TEXT_MUTED, fontWeight: 600 }}>
                <Spinner size={22} color={ink.text} /> Opening your list
              </div>
            ) : (
              <div style={{ maxWidth: 560 }}>
                <MascotSays state="thinking" size={80} layout="auto">
                  {phase === "missing" ? "I can't find that list. Your drafts are still on your board." : BEAKER_LINES.error}
                </MascotSays>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 18 }}>
                  {phase === "error" && <Button kind="primary" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>}
                  <Button kind={phase === "missing" ? "primary" : "secondary"} onClick={() => navigate?.(BOARD)}>Back to your board</Button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  const follow = kind === "followup";
  const busyWriting = drafting || writing;
  const nothing = shown.length === 0;
  const noun = (n) => (follow ? plural(n, "follow-up", "follow-ups") : plural(n, "email", "emails"));
  const line = nothing
    ? (busyWriting ? BEAKER_LINES.listWriting : follow ? BEAKER_LINES.followListEmpty : BEAKER_LINES.listEmpty)
    : follow ? BEAKER_LINES.followList : busyWriting ? BEAKER_LINES.listWriting : READ_LINE;

  // What isn't in the count on the button, and why.
  const noAddress = of("no_address").length;
  const fix = of("fix").length;
  const edited = of("edited").length;
  const left = shown.filter((c) => !replied[c.id] && isOut(c)).length;
  const unwritten = follow ? of("missing").length - toWrite : 0;
  const apart = [
    noAddress && `${noAddress} ${noAddress === 1 ? "has" : "have"} no address`,
    fix && `${fix} ${fix === 1 ? "needs" : "need"} a fix`,
    edited && `${edited} you changed ${edited === 1 ? "goes" : "go"} from ${edited === 1 ? "its" : "their"} own page`,
    unwritten > 0 && `${unwritten} ${unwritten === 1 ? "isn't" : "aren't"} written`,
    left && `${left} left out`,
    toWrite && `${toWrite} still being written`,
  ].filter(Boolean);
  const notes = drafting && !toWrite ? [...apart, "Beaker is finishing up"] : apart;
  const limit = !held ? ""
    : room.left !== null && room.left < Math.min(ready.length, SEND_ALL_MAX)
      ? room.left === 0
        ? (room.todayOnly ? "You've reached today's limit, so these can go tomorrow."
          : "You've used every first email this demo allows.")
        : room.todayOnly
          ? `${room.left} more can go today, so this sends the first ${going.length}. The other ${held} can go tomorrow.`
          : `You have ${room.left} first ${room.left === 1 ? "email" : "emails"} left, so this sends the first ${going.length} on the list.`
      : `Up to ${SEND_ALL_MAX} go at once, so this sends the first ${going.length}. Come back for the other ${held}.`;
  const cut = held && going.length ? going[going.length - 1].id : null;

  const layout = narrow ? "phone" : beside ? "beside" : "wide";
  const rowFor = (c) => {
    const shared = { card: c, open: c.id === openId, out: isOut(c), layout, onOpen: openRow, onOut: leaveOut, onBack: putBack };
    return follow ? (
      <FollowRow key={c.id} {...shared} check={checks.get(c.id)} writing={writing && !failures[c.id]} failed={failures[c.id] || ""}
        replied={replied[c.id] || ""} onReplied={markReplied} onUndoReplied={undoReplied} />
    ) : <EmailRow key={c.id} {...shared} store={store} />;
  };
  const group = (id, title, says, list) => list.length > 0 && (
    <section aria-labelledby={id} style={{ marginTop: 18 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "0 10px", margin: "0 0 8px", fontVariantNumeric: "tabular-nums" }}>
        <h2 id={id} style={{ margin: 0, fontFamily: SANS, fontSize: "1.15rem", fontWeight: 800, color: TEXT, lineHeight: 1.35 }}>{title}</h2>
        {says && <p style={{ margin: 0, fontFamily: SANS, fontSize: "0.95rem", fontWeight: 600, color: TEXT_MUTED, lineHeight: 1.45 }}>{says}</p>}
      </div>
      <ul style={{ margin: 0, padding: 0, background: WHITE, border: `1px solid ${BORDER}`, borderRadius: RADIUS.card, overflow: "hidden" }}>
        {list.flatMap((c) => (c.id === cut ? [rowFor(c), (
          <li key="cut" style={{ listStyle: "none", display: "flex", alignItems: "center", gap: 12, padding: "8px 16px", background: BG, fontFamily: SANS,
            borderTop: `1px solid ${BORDER}`, fontSize: "0.95rem", fontWeight: 700, color: TEXT_MUTED }}>
            <span aria-hidden="true" style={{ flex: 1, borderTop: `2px dashed ${BORDER}` }} />
            The ones below wait for another send
            <span aria-hidden="true" style={{ flex: 1, borderTop: `2px dashed ${BORDER}` }} />
          </li>
        )] : [rowFor(c)]))}
      </ul>
    </section>
  );

  // The heading over the ones to look at counts those still in the send.
  const look = first.filter((c) => !replied[c.id] && !isOut(c));
  const lookAt = (test) => look.filter((c) => test(checks.get(c.id))).length;
  const toAdd = lookAt((k) => k.state === "no_address");
  const toFix = lookAt((k) => k.state === "fix");
  const unsaid = lookAt((k) => k.state === "missing");
  const yours = lookAt((k) => k.state === "edited");
  const noted = lookAt((k) => k.state === "ready" && k.flags.length > 0);
  const lookSays = !look.length ? "Nothing left to look at here" : [
    toAdd && `${toAdd} ${toAdd === 1 ? "needs" : "need"} an address`,
    toFix && `${toFix} ${toFix === 1 ? "needs" : "need"} a fix`,
    unsaid && `${unsaid} ${unsaid === 1 ? "isn't" : "aren't"} written`,
    yours && `${yours} you changed`,
    noted && `${noted} ${noted === 1 ? "has" : "have"} a note`,
  ].filter(Boolean).join(", ");
  const lookTitle = look.length === 1 ? "Look at this one first" : look.length ? `Look at these ${look.length} first` : "Look at these first";
  const restTitle = first.length ? (rest.length === 1 ? "The other one" : `The other ${rest.length}`)
    : rest.length === 1 ? (follow ? "Your follow-up" : "Your email") : `All ${noun(rest.length)}`;
  // A batch's notes are written when its last email is.
  const restSays = busyWriting && !follow ? "Beaker adds any notes once they are all written" : rest.length ? "No notes from Beaker" : "";

  const asked = follow ? "" : askWords(find?.ask);
  const whole = ordered.find((c) => !replied[c.id] && !isOut(c)) || ordered[0];
  const step = (by) => ordered[openAt + by]?.id || null;

  // Beaker and its line, the beak level with the bubble's tail.
  const size = isMobile ? 32 : 64;
  const fit = mascotFit(size, "beaker");
  const says = (
    <div style={{ display: "flex", alignItems: "flex-start", gap: 14, minWidth: 0, flex: isMobile ? "1 1 100%" : "1 1 300px" }}>
      <div style={{ flexShrink: 0, marginTop: Math.max(0, TAIL_AT + TIP - fit.top - fit.beakRow * fit.scale) }}>
        <Mascot agent="beaker" state={busyWriting ? "flying" : "delivering"} size={size} title="" />
      </div>
      <SpeechBubble side="left" name="Beaker" style={{ flex: "0 1 auto", maxWidth: 620 }}>{line}</SpeechBubble>
    </div>
  );

  return (
    <div data-sidebar-offset style={pagePad}>
      <div style={{ maxWidth: 1280, margin: "0 auto", width: "100%", display: "flex", flexDirection: "column",
        minHeight: isMobile ? "calc(100vh - 60px - 0.75rem)" : "calc(100vh - 1.1rem)" }}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: isMobile ? "6px 0" : "8px 22px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 4, marginLeft: -10 }}>
            <button type="button" className={FOCUS_CLASS} aria-label="Your board" title="Your board" onClick={() => navigate?.(BOARD)}
              style={{ width: 44, height: 44, flexShrink: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", padding: 0,
                border: "none", background: "none", cursor: "pointer", color: textOnPage(ink), borderRadius: 10 }}>
              <ArrowGlyph size={20} style={{ transform: "scaleX(-1)" }} />
            </button>
            <h1 ref={titleRef} tabIndex={-1} className={FOCUS_CLASS} style={{ margin: 0, fontFamily: SANS, fontWeight: 800, fontSize: isMobile ? "1.6rem" : "1.75rem",
              color: ink.title, letterSpacing: "-0.03em", lineHeight: 1.15, whiteSpace: "nowrap", borderRadius: 6 }}>
              {follow ? "Your follow-ups" : "Your emails"}
            </h1>
          </div>
          {says}
        </div>

        <div role="status" aria-live="polite" aria-atomic="true" style={SR_ONLY}>{said && <span key={said.n}>{said.text}</span>}</div>

        <SendStrip queue={queue} gmail={gmail} onCancel={cancel} onResume={resume} onReconnect={() => needGmail({ code: "gmail_reconnect" })}
          onOpen={(id) => navigate?.(`${BOARD}/${id}`)} onCancelled={(n) => announce(`${plural(n, "email", "emails")} stopped.`)}
          style={{ marginTop: 14 }} />

        {nothing ? (
          <div style={{ padding: "20px 0 40px" }}>
            {busyWriting ? (
              <p style={{ margin: 0, display: "flex", alignItems: "center", gap: 10, fontFamily: SANS, fontSize: "1rem", fontWeight: 600, color: TEXT_MID }}>
                <Spinner size={18} color={ink.text} /> Beaker is writing. The first ones land here in a moment.
              </p>
            ) : <Button kind="primary" onClick={() => navigate?.(BOARD)}>Back to your board</Button>}
          </div>
        ) : (
          <div onFocus={onRowsFocus} onBlur={onRowsBlur} onKeyDown={onRowsKey} style={{ paddingBottom: 22 }}>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "0 14px", marginTop: 10, marginBottom: -10 }}>
              <p style={{ margin: 0, flex: "1 1 260px", fontFamily: SANS, fontSize: "0.97rem", fontWeight: 500, color: TEXT_MID, lineHeight: 1.5 }}>
                {follow ? <><strong style={{ fontWeight: 800, color: TEXT }}>Each one</strong> goes as a reply, in the same thread as your first email.</>
                  : asked ? <><strong style={{ fontWeight: 800, color: TEXT }}>The rest of each email</strong> was written to {asked}.</>
                  : <><strong style={{ fontWeight: 800, color: TEXT }}>This is one line</strong> from each email, with the rest a press away.</>}
              </p>
              <button type="button" className={FOCUS_CLASS} onClick={() => openWhole(whole.id)}
                style={{ minHeight: 44, padding: "0 10px", margin: isMobile ? "0 0 0 -10px" : 0, border: "none", background: "none", cursor: "pointer",
                  borderRadius: 10, fontFamily: SANS, fontSize: "0.97rem", fontWeight: 700, color: textOnPage(ink) }}>
                Read one whole
              </button>
            </div>
            {group("oa-look-first", lookTitle, lookSays, first)}
            {group("oa-the-rest", restTitle, restSays, rest)}
          </div>
        )}

        {(!nothing || notice) && (
          <div ref={barRef} style={{ position: "sticky", bottom: isMobile ? `calc(${PHONE_NAV}px + env(safe-area-inset-bottom, 0px))` : 0, zIndex: 20,
            marginTop: "auto", background: BG, borderTop: `1px solid ${BORDER}`, padding: isMobile ? "10px 0 12px" : "14px 0 16px",
            display: "flex", flexDirection: "column", gap: 10 }}>
            {notice && (
              <Notice tone={notice.tone} onDismiss={() => setNotice(null)}
                action={notice.signIn ? <Button kind="primary" onClick={() => navigate?.("/auth")}>Sign in again</Button> : undefined}>
                {notice.text}
              </Notice>
            )}
            {!nothing && (
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: isMobile ? 8 : "8px 20px" }}>
                <div id="oa-list-count" style={{ flex: "1 1 180px", minWidth: 0, ...(isMobile ? { paddingLeft: 54 } : null), fontFamily: SANS, lineHeight: 1.45, fontVariantNumeric: "tabular-nums" }}>
                  <p style={{ margin: 0, fontSize: "1.05rem", fontWeight: 800, color: TEXT }}>{noun(ready.length)} ready to send</p>
                  {notes.length > 0 && <p style={{ margin: "1px 0 0", fontSize: "0.95rem", fontWeight: 600, color: TEXT_MUTED }}>{`${notes.join(", ")}.`}</p>}
                  {limit && <p style={{ margin: "1px 0 0", fontSize: "0.95rem", fontWeight: 600, color: TEXT_MID }}>{limit}</p>}
                </div>
                {/* On a phone the feedback button floats in the bottom-left corner. */}
                <Button kind="primary" disabled={!going.length} busy={checking} onClick={pressSendAll} aria-describedby="oa-list-count"
                  style={{ minHeight: 50, fontSize: "1.08rem", fontWeight: 800, padding: "10px 26px",
                    ...(isMobile ? { flex: "1 1 100%", marginLeft: 54 } : { minWidth: 220 }) }}>
                  {held && going.length ? `Send the first ${going.length}` : going.length === 1 ? "Send 1" : `Send all ${going.length || ""}`.trim()}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {openCard && (
        <EmailPanel kind={kind} card={openCard} store={store} place={{ at: openAt + 1, of: ordered.length }} prev={step(-1)} next={step(1)}
          modal={!roomy} width={panelWidth} focusTitle={focusTitle} out={isOut(openCard)} replied={replied[openCard.id] || ""}
          follow={follow ? { check: checks.get(openCard.id), writing: writing && !failures[openCard.id], failed: failures[openCard.id] || "" } : null}
          onStep={stepTo} onClose={closeRow} onFull={openFull} onOut={leaveOut} onBack={putBack} onReplied={markReplied} onUndoReplied={undoReplied} />
      )}

      <AnimatePresence>
        {sheet?.type === "send" && (
          <SendAllSheet key="send" kind={kind} count={sheet.ids.length} from={gmail?.email || ""} flagged={sheet.flagged}
            minutes={sheet.ids.length + ahead} ahead={ahead} limit={sheet.limit} apart={sheet.apart}
            onConfirm={confirmSendAll} onDone={afterSend} onClose={() => setSheet(null)} onNeedGmail={needGmail} />
        )}
        {sheet?.type === "gmail" && (
          <GmailConnectSheet key="gmail" reason={sheet.reason} gmail={{ configured: true, connected: false, email: null }} showSafety={false}
            onConnect={connectGmail} onClose={() => setSheet(null)} />
        )}
      </AnimatePresence>
    </div>
  );
}
