import { useCallback, useEffect, useRef, useState } from "react";

// The send queue as the board and the list show it. The status carries the
// first copy (`seed`); after that it is read again every 15 seconds, only
// while emails are waiting and only while the page is on screen, and at once
// when the student comes back to the tab.

const POLL_MS = 15000;

const waitingIn = (q) => (Number(q?.waiting) > 0 || Number(q?.waiting_all) > 0);
const mark = (q) => (q ? [q.batch_id, q.sent, q.waiting, q.waiting_all, q.failed, q.cancelled, !!q.paused].join("|") : "");

/**
 * api: { getQueue, cancelQueue, resumeQueue }. onChange(queue): the counts
 * moved since the last copy, so the cards have too. Returns { queue, seed,
 * refresh, cancel, resume }; `cancel` and `resume` throw a refusal.
 */
export function useSendQueue(api, onChange) {
  const [queue, setQueue] = useState(null);
  const now = useRef(null);
  const turn = useRef(0);         // the newest call wins: a slow read never undoes a cancel
  const alive = useRef(true);
  const changed = useRef(onChange);
  changed.current = onChange;

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  const take = useCallback((next, { quiet = false } = {}) => {
    const q = next && typeof next === "object" ? next : null;
    const moved = mark(q) !== mark(now.current);
    now.current = q;
    setQueue(q);
    if (moved && !quiet) changed.current?.(q);
  }, []);

  /** The copy that came with the status (undefined from an older backend). */
  const seed = useCallback((q) => { turn.current += 1; take(q, { quiet: true }); }, [take]);

  const refresh = useCallback(async () => {
    const mine = ++turn.current;
    let res;
    try { res = await api.getQueue(); } catch (e) {
      // Kept as it was: the next turn asks again.
      console.warn("[outreach] queue read failed:", e?.code || e?.name || "error");
      return null;
    }
    if (alive.current && mine === turn.current) take(res?.queue);
    return res?.queue || null;
  }, [api, take]);

  const act = useCallback(async (call) => {
    turn.current += 1;
    const res = await call();
    turn.current += 1;
    if (alive.current && res && "queue" in res) take(res.queue);
    return res;
  }, [take]);
  const cancel = useCallback(() => act(() => api.cancelQueue()), [act, api]);
  const resume = useCallback(() => act(() => api.resumeQueue()), [act, api]);

  const waiting = waitingIn(queue);
  useEffect(() => {
    if (!waiting) return undefined;
    const read = () => { if (document.visibilityState !== "hidden") refresh(); };
    const timer = setInterval(read, POLL_MS);
    document.addEventListener("visibilitychange", read);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", read); };
  }, [waiting, refresh]);

  return { queue, seed, refresh, cancel, resume };
}
