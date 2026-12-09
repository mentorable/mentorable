import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { requireUser } from "../lib/auth.js";
import { dismissNudge, fetchMilestoneWrapup, fetchNudge, fetchTaskOutcome, formatDay, questApi, summaryFromState } from "../lib/quest.js";
import { questTaskFor } from "../lib/questLink.js";
import { useQuest } from "../lib/QuestContext.jsx";
import { useIsMobile } from "../hooks/useIsMobile.js";
import { SIDEBAR_WIDTH } from "../components/common/Sidebar.jsx";
import Spinner from "../components/common/Spinner.jsx";
import QuestMap from "../components/quest/QuestMap.jsx";
import SkyBackdrop from "../components/quest/SkyBackdrop.jsx";
import CheckInSheet from "../components/quest/CheckInSheet.jsx";
import QuestChatPanel, { QUEST_PANEL_GAP, QUEST_PANEL_WIDTH } from "../components/quest/QuestChatPanel.jsx";
import { QuestSetup, DraftReview } from "../components/quest/QuestSetup.jsx";
import {
  TopBar, StickyHeader, CatchUpBanner, CatchUpPill, DeadlineNotice, RestNote, PausedCard,
  MilestoneCard, FinishCard, ConfirmModal, PaceModal, PortfolioDraftModal, RulesSheet,
} from "../components/quest/QuestPanels.jsx";
import { SANS, MUTED, Chunky, QuestStyles, useQuestColors } from "../components/quest/questUi.jsx";
import { Button, Card, Heading, SR_ONLY, Toast, pageStyle } from "../components/ui/kit.jsx";

// Quest: one project, a small step every day. The page is a thin shell around
// the server's state: every rule about days, streaks and gates is decided by
// the backend, and this renders what it says and sends the student's actions.

// The map's own column never gets narrower than this beside the docked panel;
// with less room the panel waits behind the Ask button instead.
const MAP_MIN_WIDTH = 480;
const PANEL_MIN_KEY = "mentorable.questPanelMinimized";
const MAP_MAX_WIDTH = 880;
// How long the milestone moment waits for its wrap-up before it settles on
// what it showed before wrap-ups existed. A late answer is then left out.
const WRAPUP_WAIT_MS = 20000;

function focusSlotOf(state) {
  if (!state?.stones?.length) return null;
  if (state.today_slot) return state.today_slot;
  const next = state.stones.find((s) => s.state === "future");
  return next ? next.slot : state.stones[state.stones.length - 1].slot;
}

export default function QuestPage({ navigate }) {
  const isMobile = useIsMobile();
  const narrow = useIsMobile(1100);     // under 1100px the panel is a bottom sheet
  const c = useQuestColors();
  const { setSummary } = useQuest();

  const [phase, setPhase] = useState("loading");         // loading | ready | error
  const [state, setState] = useState(null);
  const [setupOpen, setSetupOpen] = useState(false);     // "start a new quest" from the finish card
  const [sheet, setSheet] = useState(null);              // { slot, stone, task, loading, error }
  const [milestoneCard, setMilestoneCard] = useState(null);   // { milestone, next, id, wrapup, wrapupLoading }
  const [justDone, setJustDone] = useState(null);
  const [glow, setGlow] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);   // { text, error }: shown in the Toast, in view wherever the tap was
  const [confirmRetire, setConfirmRetire] = useState(false);
  const [confirmBreak, setConfirmBreak] = useState(false);
  const [paceOpen, setPaceOpen] = useState(false);
  const [portfolio, setPortfolio] = useState(null);      // { draft, loading, error }
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [nudge, setNudge] = useState(null);              // the advisor's suggestion for today, shown over today's stone
  const nudgeFor = useRef(null);                         // the quest the first fetch was made for
  const nudgeSeq = useRef(0);
  const wrapupReq = useRef(null);                        // { id, promise }: the wrap-up asked for as the check-in landed
  // The docked advisor can be folded away to the Ask button; remembered per browser.
  const [panelMin, setPanelMin] = useState(() => {
    try { return localStorage.getItem(PANEL_MIN_KEY) === "1"; } catch { return false; }
  });
  const setPanelMinimized = useCallback((v) => {
    setPanelMin(v);
    try { localStorage.setItem(PANEL_MIN_KEY, v ? "1" : "0"); } catch { /* storage blocked: kept for this visit only */ }
  }, []);
  const [panelRequest, setPanelRequest] = useState(null); // { id, message }: a message for the panel to send
  const afterCard = useRef(null);                        // a message waiting for the milestone moment to finish closing
  const requestSeq = useRef(0);
  // What the student has typed in each day's check-in, kept while the page is open.
  const drafts = useRef({});

  const focusRef = useRef(null);
  const scrolledFor = useRef(null);
  const openingToday = useRef(null);
  const headerRef = useRef(null);
  const bannerRef = useRef(null);
  const noticeTimer = useRef(null);
  const [headerH, setHeaderH] = useState(0);
  const pageRef = useRef(null);
  const [pageW, setPageW] = useState(0);                 // the content width, to decide if the panel fits beside the map
  const sheetRef = useRef(null);
  sheetRef.current = sheet;
  const returnedFor = useRef(null);
  const [bannerGone, setBannerGone] = useState(false);   // the catch-up banner has scrolled under the bar

  const view = state?.view;
  const showSetup = view === "none" || view === "retired" || (view === "completed" && setupOpen);
  const showMap = ["active", "paused", "completed"].includes(view) && !showSetup;
  const behind = view === "active" && state?.backlog?.count > 0 && !!state?.backlog?.oldest_doable_slot
    && state?.today_state !== "blocked";
  // Today's slot is drawn on the map (not a rest day), so the backlog banner
  // can sit just under its stone.
  const todayOnMap = !!state?.today_slot && !!state?.stones?.some((s) => s.slot === state.today_slot);
  // How much of the top of the screen the stuck bar covers (its 10px strip,
  // the bar, and the catch-up pill under it), and the mobile nav at the foot.
  const coverTop = headerH + (behind ? 52 : 0);
  const coverBottom = isMobile ? 76 : 0;
  // The advisor's side panel: beside an active or paused quest only. Docked
  // as a column when the map keeps a usable width next to it.
  const panelShown = showMap && (view === "active" || view === "paused");
  const roomToDock = panelShown && !isMobile && !narrow && pageW >= MAP_MIN_WIDTH + QUEST_PANEL_GAP + QUEST_PANEL_WIDTH;
  const docked = roomToDock && !panelMin;

  // ── Loading ────────────────────────────────────────────────────────────────

  const load = useCallback(async () => {
    try {
      const s = await questApi.state();
      setState(s);
      setPhase("ready");
    } catch (e) {
      console.error("[quest] load failed:", e);
      setPhase("error");
    }
  }, []);

  // The quest request goes out alongside the sign-in check rather than after
  // it: the backend validates the token anyway, and waiting would add a full
  // round trip to every visit.
  useEffect(() => {
    load();
    requireUser().then((user) => { if (!user) navigate("/auth"); });
  }, [load, navigate]);

  useEffect(() => { if (state) setSummary(summaryFromState(state)); }, [state, setSummary]);

  // The advisor's suggestion for today (a stuck or behind line, or a finished
  // milestone's wrap-up). Only the newest request lands; a failure keeps
  // whatever was there, since a suggestion is never needed.
  const loadNudge = useCallback(() => {
    const seq = ++nudgeSeq.current;
    fetchNudge()
      .then((r) => { if (seq === nudgeSeq.current) setNudge(r?.nudge?.id ? r.nudge : null); })
      .catch((e) => console.warn("[quest] could not load the suggestion:", e.message));
  }, []);

  // Once the state is in, once per quest per visit.
  useEffect(() => {
    if (state?.view !== "active" || !state.quest?.id) return;
    if (nudgeFor.current === state.quest.id) return;
    nudgeFor.current = state.quest.id;
    setNudge(null);   // an earlier quest's suggestion never shows on this one
    loadNudge();
  }, [state, loadNudge]);

  // Today's task is set up as soon as the page opens, so the callout can show
  // what it is instead of a button that makes the student wait.
  useEffect(() => {
    if (!state || state.view !== "active" || state.today_state !== "open" || state.today_task) return;
    const key = `${state.today}:${state.today_slot}`;
    if (openingToday.current === key) return;
    openingToday.current = key;
    questApi.openTask(state.today_slot)
      .then(({ task }) => setState((prev) => (prev && prev.today_slot === task.slot ? {
        ...prev,
        today_task: task,
        stones: prev.stones.map((s) => (s.slot === task.slot ? { ...s, task: { id: task.id, title: task.title } } : s)),
      } : prev)))
      .catch((e) => { openingToday.current = null; console.warn("[quest] could not set up today's task:", e.message); });
  }, [state]);

  // The bar's height, for everything that has to clear it.
  useEffect(() => {
    const el = headerRef.current;
    if (!showMap || !el || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(() => setHeaderH(Math.round(el.getBoundingClientRect().height)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [showMap]);

  // Keyboard focus on the map keeps clear of the stuck bar and the mobile
  // nav, so a focused stone or Start is never hidden under either. A scroll
  // margin on those controls, not scroll-padding on the page: the bar's own
  // controls are sticky, and a page-wide padding made focusing them scroll.
  const coverCss = showMap
    ? `.quest-map-cover [data-slot] .quest-stone, .quest-map-cover [data-today-callout] button,
       .quest-map-cover [data-today-trail] button {
        scroll-margin-top: ${coverTop + 8}px; scroll-margin-bottom: ${coverBottom + 8}px; }`
    : "";

  // The catch-up pill takes over once the full banner is out of view, above
  // or below: it sits beside today, so scrolling up the map leaves it behind too.
  useEffect(() => {
    const el = bannerRef.current;
    if (!behind || !el || typeof IntersectionObserver === "undefined") { setBannerGone(false); return undefined; }
    const io = new IntersectionObserver(([e]) => {
      setBannerGone(!e.isIntersecting);
    }, { rootMargin: `-${headerH}px 0px -${isMobile ? 76 : 0}px 0px` });
    io.observe(el);
    return () => io.disconnect();
  }, [behind, headerH, isMobile, todayOnMap]);

  // Today's callout and stone, centred in the part of the screen the bar and
  // the nav leave free (plain scrollIntoView centres on the whole window, so
  // the bar covered the callout).
  const scrollToToday = useCallback((behavior = "auto") => {
    const stone = focusRef.current;
    if (!stone) return false;
    const slotEl = stone.closest("[data-slot]") || stone;
    // From today's callout (above the stone, or beside it) down to today's
    // stone and the backlog banner under it, if any.
    let first = slotEl;
    const prev = slotEl.previousElementSibling;
    if (prev?.hasAttribute("data-today-callout")) first = prev;
    const next = slotEl.nextElementSibling;
    const last = next?.hasAttribute("data-today-trail") ? next : slotEl;
    // A callout beside the stone sits inside its row, centred on the stone, so
    // it can reach above and below the row: count all of it.
    const beside = slotEl.querySelector("[data-today-callout]")?.getBoundingClientRect();
    const top = Math.min(first.getBoundingClientRect().top, beside ? beside.top : Infinity) + window.scrollY;
    const bottom = Math.max(last.getBoundingClientRect().bottom, beside ? beside.bottom : -Infinity) + window.scrollY;
    const free = window.innerHeight - coverTop - coverBottom;
    const y = bottom - top > free - 24 ? top - coverTop - 12 : (top + bottom) / 2 - coverTop - free / 2;
    window.scrollTo({ top: Math.max(0, Math.round(y)), behavior });
    return true;
  }, [coverTop, coverBottom]);

  // Land on today, once per quest per visit. The backlog banner, with the
  // comeback offer to count time away as a break, sits just above today's
  // callout, so landing on today shows it with the missed stones.
  useEffect(() => {
    if (!state?.quest || !["active", "paused"].includes(state.view)) return;
    const key = state.quest.id;
    if (scrolledFor.current === key) return;
    const id = requestAnimationFrame(() => {
      if (scrollToToday()) scrolledFor.current = key;
    });
    return () => cancelAnimationFrame(id);
  }, [state, scrollToToday]);

  // Measured before paint, so a wide screen never flashes the Ask button first.
  useLayoutEffect(() => {
    const el = pageRef.current;
    if (!el) return undefined;
    setPageW(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(() => setPageW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [phase]);

  // Back from the agent today's task was meant for: when something happened
  // there, the check-in opens already filled in from it (the sheet fetches the
  // line). Only once per task per visit, and only for the task the agent page
  // was opened from. The student still checks in themselves.
  useEffect(() => {
    const t = state?.today_task;
    if (!t?.agent || state.view !== "active" || state.today_state !== "open" || t.status === "done") return;
    if (returnedFor.current === t.id) return;
    const kept = questTaskFor(t.agent);
    if (!kept || String(kept.id) !== String(t.id)) return;
    returnedFor.current = t.id;
    fetchTaskOutcome(t.slot)
      // The sheet is handed this answer, so it does not fetch it again.
      .then((r) => {
        if (r?.outcome?.line && !sheetRef.current && state.today_slot) {
          openStone(state.stones[state.today_slot - 1], { outcome: r.outcome });
        }
      })
      .catch(() => { /* the plain Start is still there */ });
  }, [state]); // openStone reads the same state

  const openAgent = (link) => navigate(link);

  const showNotice = (text, { error = false } = {}) => {
    clearTimeout(noticeTimer.current);
    setNotice({ text, error });
    if (!error) noticeTimer.current = setTimeout(() => setNotice(null), 5000);
  };
  const dismissNotice = () => { clearTimeout(noticeTimer.current); setNotice(null); };
  useEffect(() => () => clearTimeout(noticeTimer.current), []);

  // ── Actions ────────────────────────────────────────────────────────────────

  const run = async (fn, { reload = false } = {}) => {
    setBusy(true); dismissNotice();
    try {
      const s = await fn();
      if (s && s.view !== undefined) setState(s);
      else if (reload) await load();
      return s;
    } catch (e) {
      showNotice(e.message || "That did not go through. Try again.", { error: true });
      return null;
    } finally {
      setBusy(false);
    }
  };

  const currentMilestone = state?.milestones?.find((m) => m.state === "current");

  // `extra.outcome`: what the agent did, when the page already fetched it.
  const openStone = async (stone, extra) => {
    if (!state || stone.state === "future") return;
    const reviewing = stone.state === "done" || stone.state === "late";
    if (!reviewing && state.view !== "active") return;
    if (!stone.doable && (stone.state === "missed" || stone.state === "today")) {
      if (stone.state === "today") { catchUp(); return; }
      showNotice(currentMilestone ? `Finish Milestone ${currentMilestone.position} to unlock that day.` : "That day is locked.");
      return;
    }
    const cached = stone.slot === state.today_slot && state.today_task ? state.today_task : null;
    setSheet({ slot: stone.slot, stone, task: cached, loading: !cached, error: null, outcome: extra?.outcome || null });
    if (cached) return;
    try {
      const { task } = await questApi.openTask(stone.slot);
      // Links found while this response was in flight are newer than it is.
      setSheet((prev) => (prev && prev.slot === stone.slot
        ? { ...prev, task: { ...task, resources: prev.task?.resources ?? task.resources }, loading: false } : prev));
    } catch (e) {
      setSheet((prev) => (prev && prev.slot === stone.slot ? { ...prev, loading: false, error: e.message } : prev));
    }
  };

  const catchUp = () => {
    const slot = state?.backlog?.oldest_doable_slot;
    if (!slot) return;
    openStone(state.stones[slot - 1]);
  };

  const startToday = () => {
    if (!state?.today_slot) return;
    openStone(state.stones[state.today_slot - 1]);
  };

  // The skip link and the comeback banner's choices: bring today into view
  // and put focus on its Start button (or its stone).
  const goToday = (behavior = "smooth") => {
    scrollToToday(behavior);
    const stone = focusRef.current;
    const callout = stone?.closest("[data-slot]")?.previousElementSibling;
    const start = callout?.querySelector?.("[data-today-start]:not([disabled])");
    (start || (stone?.tagName === "BUTTON" ? stone : null))?.focus({ preventScroll: true });
  };

  const takeBreak = async () => {
    const s = await run(() => questApi.takeBreak(q.id));
    setConfirmBreak(false);
    if (s) requestAnimationFrame(() => goToday("auto"));
  };

  // Saved on the task, so it is kept in both places the task is held: the open
  // sheet, and today's cached task the map hands to a reopened sheet.
  const findResources = async (slot) => {
    const r = await questApi.resources(slot);
    const withLinks = (t) => (t && t.slot === slot ? { ...t, resources: r.resources } : t);
    setSheet((prev) => (prev && prev.slot === slot ? { ...prev, task: withLinks(prev.task) } : prev));
    setState((prev) => (prev ? { ...prev, today_task: withLinks(prev.today_task) } : prev));
    return r;
  };

  // A finished milestone's wrap-up, asked for once per milestone. Resolves to
  // the wrap-up or null, never rejects.
  const askWrapup = (id) => {
    if (!id) return Promise.resolve(null);
    if (wrapupReq.current?.id === id) return wrapupReq.current.promise;
    const promise = fetchMilestoneWrapup(id)
      .then((r) => {
        const w = r?.wrapup;
        return w && typeof w === "object" && (!w.milestone_id || String(w.milestone_id) === String(id)) ? w : null;
      })
      .catch((e) => { console.warn("[quest] could not load the wrap-up:", e?.message); return null; });
    wrapupReq.current = { id, promise };
    return promise;
  };

  const milestoneIdOf = (s, position) => s?.milestones?.find((m) => m.position === position)?.id || null;

  // A check-in can finish a milestone or end a stuck spell, so the suggestion
  // is asked for again; it is on its way while the student reads the reward.
  // So is a finished milestone's wrap-up, for the moment that opens next.
  const submitCheckIn = async (slot, body) => {
    const r = await questApi.checkIn(slot, body);
    loadNudge();
    const ms = r?.result?.milestone_completed;
    if (ms && !r.result.quest_completed) askWrapup(ms.id || milestoneIdOf(r.state, ms.position));
    return r;
  };

  // The moment's two actions are messages for the panel. The card closes
  // first; the message goes to the panel once its exit has finished, so the
  // dialog handing focus back cannot pull it away from the panel.
  const momentAction = (message) => {
    afterCard.current = message;
    setMilestoneCard(null);
  };
  const flushAfterCard = () => {
    const message = afterCard.current;
    if (!message) return;
    afterCard.current = null;
    requestSeq.current += 1;
    setPanelRequest({ id: requestSeq.current, message });
  };
  const answerFollowup = (id, answer) => questApi.followup(id, answer);

  // Today's suggestion sits in the callout over today's stone. Acting on it
  // or putting it away hides it for the day (the server is told once; a
  // failed call only means it may come back after a reload). An action is a
  // message the panel sends for the student, like typing it.
  const putNudgeAway = () => {
    const id = nudge?.id;
    setNudge(null);
    if (id) dismissNudge(id).catch((e) => console.warn("[quest] could not dismiss the suggestion:", e?.message));
  };
  const onNudgeAction = (message) => {
    putNudgeAway();
    requestSeq.current += 1;
    setPanelRequest({ id: requestSeq.current, message });
  };

  // The map only updates once the sheet closes, so the student sees the stone
  // fill and the milestone light up instead of it happening behind the sheet.
  const closeSheet = (outcome) => {
    const slot = sheet?.slot;
    setSheet(null);
    if (!outcome?.state) return;
    setState(outcome.state);
    if (outcome.result) {
      setJustDone(slot);
      setTimeout(() => setJustDone(null), 1200);
      const ms = outcome.result.milestone_completed;
      if (ms && !outcome.result.quest_completed) {
        setGlow(ms.position);
        setTimeout(() => setGlow(null), 2400);
        const next = outcome.state.milestones?.find((m) => m.position === ms.position + 1);
        const id = ms.id || milestoneIdOf(outcome.state, ms.position);
        setMilestoneCard({ milestone: ms, next, id, wrapup: null, wrapupLoading: !!id });
        if (id) {
          let settled = false;
          const settle = (w) => {
            if (settled) return;
            settled = true;
            setMilestoneCard((prev) => (prev && prev.id === id ? { ...prev, wrapup: w, wrapupLoading: false } : prev));
          };
          askWrapup(id).then(settle);
          setTimeout(() => settle(null), WRAPUP_WAIT_MS);
        }
      }
      if (outcome.result.quest_completed) window.scrollTo({ top: 0, behavior: "smooth" });
    } else if (outcome.already) {
      load();
    }
  };

  const q = state?.quest;
  // A day's kept draft, unless it was typed for another task: a task changed
  // from the panel keeps its slot, and the old task's words must not land on it.
  const draftFor = (s) => {
    const d = drafts.current[`${q?.id}:${s.slot}`];
    if (!d) return "";
    return !s.task?.id || !d.taskId || d.taskId === s.task.id ? d.text : "";
  };
  const rulesItem = { label: "How Quest works", onClick: () => setRulesOpen(true) };
  const menu = q && state.view === "active" ? [
    { label: "Change pace", onClick: () => setPaceOpen(true) },
    { label: "Pause quest", onClick: async () => { if (await run(() => questApi.pause(q.id))) showNotice("Quest paused. Your streak is safe."); } },
    rulesItem,
    { label: "Retire quest", onClick: () => setConfirmRetire(true), danger: true },
  ] : q && state.view === "paused" ? [
    { label: "Change pace", onClick: () => setPaceOpen(true) },
    rulesItem,
    { label: "Retire quest", onClick: () => setConfirmRetire(true), danger: true },
  ] : [];


  const openPortfolioDraft = async () => {
    setPortfolio({ draft: null, loading: true, error: null });
    try {
      const { draft } = await questApi.portfolioDraft(q.id);
      setPortfolio({ draft, loading: false, error: null });
    } catch (e) {
      setPortfolio({ draft: null, loading: false, error: e.message });
    }
  };

  const savePortfolio = async (fields) => {
    await questApi.portfolioSave(q.id, fields);
    setPortfolio(null);
    await load();
  };

  // ── Render ─────────────────────────────────────────────────────────────────

  // The kit's page frame (four padding longhands, so one side can be
  // overridden). The map sets its own top spacing, since the sky scene
  // starts right under the top of the page.
  const basePad = pageStyle({ isMobile, sidebar: SIDEBAR_WIDTH, ink: c });
  // Beside the docked advisor, the space under the map moves inside the row
  // that holds them (as a spacer at the end of the map column). A sticky
  // panel cannot sit lower than the bottom of its row, so with the space
  // left outside it, scrolling to the very end pulled the panel's top off
  // the screen.
  const rowPad = panelShown && roomToDock ? basePad.paddingBottom : null;
  const pagePad = {
    ...basePad,
    ...(showMap ? { paddingTop: 0 } : null),
    ...(rowPad ? { paddingBottom: 0 } : null),
  };

  if (phase === "loading") {
    return (
      <div data-sidebar-offset className="ui-page" style={{ ...pagePad, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Spinner size={26} color={c.page} />
      </div>
    );
  }

  if (phase === "error") {
    return (
      <div data-sidebar-offset className="ui-page" style={{ ...pagePad, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Card style={{ textAlign: "center", maxWidth: 420, width: "100%", padding: "1.6rem 1.4rem" }}>
          <Heading style={{ margin: "0 0 8px" }}>We could not load your quest</Heading>
          <p style={{ fontFamily: SANS, fontSize: "1rem", color: MUTED, lineHeight: 1.6, margin: "0 0 18px" }}>
            Your progress is saved. Try again in a moment.
          </p>
          <Chunky onClick={() => { setPhase("loading"); load(); }}>Try again</Chunky>
        </Card>
      </div>
    );
  }

  const streakLit = ["done", "rest"].includes(state.today_state);
  const hasToday = showMap && view !== "completed" && focusSlotOf(state) != null;

  const banner = view === "active" ? (
    <CatchUpBanner ref={bannerRef} state={state} onCatchUp={catchUp} onBreak={() => setConfirmBreak(true)} isMobile={isMobile} />
  ) : null;
  // The banner draws itself whenever there is a backlog it can speak to.
  const hasBacklog = view === "active" && state.backlog?.count > 0 && state.today_state !== "blocked";
  // Under today's stone when today is on the map (so Start comes first),
  // above the map otherwise.
  const trail = todayOnMap && hasBacklog ? banner : null;

  // The whole quest in one line under the bar, so the first screen says how
  // far along today is, not only within its milestone.
  const progress = (() => {
    if (!showMap || view === "completed" || !state.milestones?.length) return null;
    const ms = state.milestones;
    const cur = ms.find((m) => m.state === "current") || ms.find((m) => m.state !== "done") || ms[ms.length - 1];
    const day = focusSlotOf(state);
    const total = state.total || state.stones?.length;
    const parts = [`Milestone ${cur.position} of ${ms.length}`];
    if (day && total) parts.push(`day ${day} of ${total}`);
    if (!isMobile && state.projected_finish) parts.push(`on pace for ${formatDay(state.projected_finish)}`);
    return parts.join(", ");
  })();

  return (
    <div data-sidebar-offset className="ui-page" style={pagePad}>
      <QuestStyles />
      {coverCss && <style>{coverCss}</style>}
      <div ref={pageRef} style={{ width: "100%" }}>
      {/* The map, with the advisor's column beside it when there is room. The
          panel keeps this place in the tree either way, so its conversation
          survives the window crossing the docked width. */}
      {/* The row is always wide enough for both; with the panel folded away the
          map's auto margins take the room back, so it widens and recentres as
          the panel slides out (the panel animates its own width and gap). */}
      <div style={{ display: "flex", alignItems: "flex-start", margin: "0 auto", width: "100%",
        maxWidth: panelShown && roomToDock ? MAP_MAX_WIDTH + QUEST_PANEL_GAP + QUEST_PANEL_WIDTH : MAP_MAX_WIDTH }}>
      <div style={{ flex: "1 1 0", minWidth: 0, maxWidth: MAP_MAX_WIDTH, margin: "0 auto", width: "100%" }}>

        {/* With a quest on the map, the whole section (the bar, the notices
            and the map) sits in the beach-to-space scene. */}
        <div className={showMap ? "quest-map-cover" : undefined} style={showMap ? { position: "relative", isolation: "isolate", marginTop: isMobile ? 10 : 18,
          padding: isMobile ? "10px 10px 0" : "14px 16px 0" } : undefined}>
        {showMap && <SkyBackdrop isMobile={isMobile} dockKey={docked} />}

        {showMap && (
          <StickyHeader ref={headerRef}>
            <TopBar title={q.title} stats={state.stats} streakLit={streakLit} menu={menu} isMobile={isMobile} progress={progress} />
            {hasToday && <SkipToToday onGo={() => goToday()} />}
            <AnimatePresence>
              {behind && bannerGone && <CatchUpPill key="pill" state={state} onCatchUp={catchUp} />}
            </AnimatePresence>
          </StickyHeader>
        )}

        {showSetup && (
          <QuestSetup
            today={state.today}
            onPlanned={(s) => { setSetupOpen(false); setState(s); window.scrollTo({ top: 0 }); }}
            canCancel={view === "completed"}
            onCancel={() => setSetupOpen(false)}
          />
        )}

        {view === "draft" && (
          <DraftReview
            state={state} busy={busy}
            onStart={() => run(() => questApi.start(q.id))}
            onDiscard={() => setConfirmDiscard(true)}
          />
        )}

        {showMap && (
          <>
            {view === "paused" && (
              <PausedCard state={state} busy={busy} isMobile={isMobile}
                onResume={() => run(() => questApi.resume(q.id))}
                onRetire={() => setConfirmRetire(true)} />
            )}
            {view === "active" && (
              <>
                {!todayOnMap && banner}
                <DeadlineNotice state={state} onAskAdvisor={() => navigate("/chat")} isMobile={isMobile} />
                <RestNote state={state} />
              </>
            )}
            {view === "completed" && (
              <FinishCard state={state} busy={busy}
                onAddToPortfolio={openPortfolioDraft}
                onDismissPortfolio={() => run(() => questApi.portfolioDismiss(q.id), { reload: true })}
                onNewQuest={() => { setSetupOpen(true); window.scrollTo({ top: 0 }); }} />
            )}
            <QuestMap
              state={state}
              todayRef={focusRef}
              focusSlot={focusSlotOf(state)}
              onOpen={openStone}
              onStartToday={startToday}
              onCatchUp={catchUp}
              onOpenAgent={openAgent}
              justDone={justDone}
              glowMilestone={glow}
              isMobile={isMobile}
              trail={trail}
              nudge={view === "active" && nudge && nudge.kind !== "wrapup" ? nudge : null}
              onNudgeAction={onNudgeAction}
              onNudgeDismiss={putNudgeAway}
            />
          </>
        )}
        </div>
        {rowPad && <div aria-hidden="true" style={{ height: rowPad }} />}
      </div>
      {panelShown && (
        <QuestChatPanel quest={q} todayTask={state.today_task} onQuestChanged={() => load()}
          isMobile={isMobile} docked={docked} panelLeft={state.panel_left}
          onMinimize={roomToDock ? () => setPanelMinimized(true) : null}
          onRestore={roomToDock && panelMin ? () => setPanelMinimized(false) : null}
          request={panelRequest} />
      )}
      </div>
      </div>

      <AnimatePresence onExitComplete={flushAfterCard}>
        {sheet && (
          <CheckInSheet
            key={`sheet-${sheet.slot}`}
            slot={sheet.slot} stone={sheet.stone} today={state.today}
            task={sheet.task} loading={sheet.loading} loadError={sheet.error}
            draft={draftFor(sheet)}
            onDraft={(text) => { drafts.current[`${q?.id}:${sheet.slot}`] = { text, taskId: sheet.task?.id ?? null }; }}
            knownOutcome={sheet.outcome}
            onRetry={() => openStone(sheet.stone)}
            onSubmit={submitCheckIn} onAnswer={answerFollowup} onFindResources={findResources} onClose={closeSheet}
            onOpenAgent={openAgent}
          />
        )}
        {milestoneCard && (
          <MilestoneCard key="milestone" milestone={milestoneCard.milestone} next={milestoneCard.next}
            wrapup={milestoneCard.wrapup} wrapupLoading={milestoneCard.wrapupLoading}
            onAction={panelShown ? momentAction : undefined}
            onClose={() => setMilestoneCard(null)} />
        )}
        {confirmRetire && (
          <ConfirmModal key="retire" danger busy={busy}
            title="Retire this quest?"
            body="It ends here. You keep all your XP and your streak, and you can start a new quest right away."
            confirm="Retire quest"
            onClose={() => setConfirmRetire(false)}
            onConfirm={async () => { await run(() => questApi.retire(q.id)); setConfirmRetire(false); }} />
        )}
        {confirmBreak && (
          <ConfirmModal key="break" busy={busy}
            title="Count it as a break?"
            body="The days you missed move to start from today, so there is nothing left to catch up on. Your finish date moves later to make room, and your streak starts fresh with today's check-in."
            confirm="Count it as a break" cancel="Not now"
            onClose={() => setConfirmBreak(false)}
            onConfirm={takeBreak} />
        )}
        {confirmDiscard && (
          <ConfirmModal key="discard" danger busy={busy}
            title="Discard this plan?"
            body="It is deleted, and mapping a new quest uses another of this month's plans."
            confirm="Discard plan" cancel="Keep this plan"
            onClose={() => setConfirmDiscard(false)}
            onConfirm={async () => { await run(() => questApi.discard(q.id)); setConfirmDiscard(false); }} />
        )}
        {rulesOpen && (
          <RulesSheet key="rules" stats={state.stats} onClose={() => setRulesOpen(false)} />
        )}
        {paceOpen && q && (
          <PaceModal key="pace" quest={q} isMobile={isMobile} onClose={() => setPaceOpen(false)}
            onSave={async (body) => { const s = await questApi.settings(q.id, body); setState(s); setPaceOpen(false); }} />
        )}
        {portfolio && (
          <PortfolioDraftModal key="portfolio" draft={portfolio.draft} loading={portfolio.loading} error={portfolio.error}
            onSave={savePortfolio} onClose={() => setPortfolio(null)} />
        )}
      </AnimatePresence>

      <Toast notice={notice} onDismiss={dismissNotice} isMobile={isMobile} sidebar={SIDEBAR_WIDTH} />
    </div>
  );
}

/** "Skip to today", for the keyboard: hidden until it has focus, then shown
 *  just under the bar. It sits right after the bar, so it is the first stop
 *  past the quest options. */
function SkipToToday({ onGo }) {
  const [shown, setShown] = useState(false);
  return (
    <div style={shown ? { position: "absolute", top: "calc(100% - 2px)", left: 0, zIndex: 2 } : SR_ONLY}>
      <Button kind="secondary" onClick={onGo} onFocus={() => setShown(true)} onBlur={() => setShown(false)}>
        Skip to today
      </Button>
    </div>
  );
}
