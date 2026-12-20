import { useCallback, useSyncExternalStore } from "react";
import { validEmail } from "../mailTools.js";
import { dropDraft, keepDraft, readDraft } from "./keptDraft.js";

// The words on the list page, one entry per email, outside React state: typing
// in one row of fifty re-renders that row and nothing else. The rules are the
// review page's:
//
//   * What is on screen is the truth. A save sends only what differs from the
//     card, one save at a time per email, and what the save returns is never
//     put back over newer typing.
//   * Every keystroke is kept in this browser until its save lands
//     (keptDraft.js), so a closed tab or a failed save loses nothing.
//   * An address that isn't one yet is not saved, and its row is not ready to
//     send, so an older saved address never stands in for the one on screen.
//
// The page reads `check(id)` (ready, needs an address, flagged...) and is told
// only when one of those answers changes, not on every letter.

const SAVE_AFTER_MS = 900;
const FIELDS = ["email", "subject", "body"];

const fieldsOf = (card) => ({
  email: typeof card?.email === "string" ? card.email : "",
  subject: typeof card?.subject === "string" ? card.subject : "",
  body: typeof card?.body === "string" ? card.body : "",
});
const older = (a, b) => Date.parse(a || "") < Date.parse(b || "");

/**
 * save(id, patch): writes the changed fields, resolves to the card.
 * check(card, now): { state, problems, flags } (listRules.js).
 * onSaved(card): after each save that landed.
 */
export function createRowStore({ save, check, onSaved }) {
  const rows = new Map();          // id -> entry
  const rowSubs = new Map();       // id -> Set of listeners
  const pageSubs = new Set();
  let version = 0;

  // `view` is what a row renders from: replaced, never changed in place.
  // `gone`: the email went out or was deleted elsewhere, so no save can land.
  const publish = (e, patch) => {
    const now = patch?.now || e.view.now;
    const checked = check(e.card, now);
    const key = JSON.stringify([checked.state, checked.flags.map((f) => f.kind)]);
    e.view = { ...e.view, ...patch, now, check: checked };
    rowSubs.get(e.id)?.forEach((fn) => fn());
    if (key !== e.key) {
      e.key = key;
      version += 1;
      pageSubs.forEach((fn) => fn());
    }
  };

  const patchOf = (e) => {
    const patch = {};
    const { now } = e.view;
    if (now.subject !== e.base.subject) patch.subject = now.subject;
    if (now.body !== e.base.body) patch.body = now.body;
    const email = now.email.trim();
    if (email !== e.base.email.trim() && (email === "" || validEmail(email))) patch.email = email || null;
    return patch;
  };
  const dirty = (e) => Object.keys(patchOf(e)).length > 0;

  const keep = (e) => keepDraft(e.id, {
    to: e.view.now.email, subject: e.view.now.subject, body: e.view.now.body, base: e.stamp,
  });

  const schedule = (e) => {
    clearTimeout(e.timer);
    e.timer = setTimeout(() => { flush(e.id); }, SAVE_AFTER_MS);
  };

  const saveNow = async (e, patch) => {
    publish(e, { save: "saving", error: "", gone: false });
    try {
      const card = await save(e.id, patch);
      for (const k of Object.keys(patch)) e.base[k] = patch[k] || "";
      if (card?.updated_at) e.stamp = card.updated_at;
      if (card) e.card = { ...e.card, ...card };
      const same = FIELDS.every((k) => e.view.now[k].trim() === e.base[k].trim());
      if (same) dropDraft(e.id); else keep(e);
      publish(e, { save: dirty(e) ? "saving" : "saved" });
      if (card) onSaved?.(card);
      return true;
    } catch (err) {
      console.warn("[outreach] list autosave failed:", err?.code || err?.name || "error");
      // Only a refusal with a code was written to be read (OutreachError).
      publish(e, { save: "error", error: err?.code && err.message ? err.message : "Couldn't save that.", gone: err?.code === "gone" });
      return false;
    }
  };

  /** Save what is typed on one email now. True when the card holds every word
   *  on screen that can be saved. */
  async function flush(id) {
    const e = rows.get(id);
    if (!e) return true;
    clearTimeout(e.timer);
    while (e.run) await e.run;
    const patch = patchOf(e);
    if (!Object.keys(patch).length) {
      // Typed, then typed back: nothing to save, whatever the last save did.
      if (e.view.save === "error" || e.view.save === "saving") publish(e, { save: "saved", error: "" });
      return true;
    }
    e.run = saveNow(e, patch);
    const ok = await e.run;
    e.run = null;
    if (ok && dirty(e)) schedule(e);
    return ok;
  }

  return {
    /** Take a card as just read. New: its words, with any kept in this browser
     *  over them. Known: what changed on the card elsewhere, except in a field
     *  the student is in the middle of. An older read is ignored. `force`:
     *  the card's words replace the ones on screen (a check before sending). */
    adopt(card, { force = false } = {}) {
      const server = fieldsOf(card);
      let e = rows.get(card.id);
      if (!e) {
        const kept = readDraft(card);
        const now = kept ? { email: kept.to, subject: kept.subject, body: kept.body } : server;
        e = { id: card.id, card, base: server, stamp: card.updated_at || null, timer: null, run: null, key: "",
          view: { now, save: kept ? "saving" : "idle", error: "", gone: false, restored: !!kept, check: null } };
        rows.set(card.id, e);
        publish(e);
        if (kept) schedule(e);
        return;
      }
      if (!force && (e.run || older(card.updated_at, e.stamp))) {
        // The words are newer here; Beaker's notes on them still count.
        e.card = { ...e.card, flags: card.flags };
        publish(e);
        return;
      }
      const now = { ...e.view.now };
      for (const k of FIELDS) if (force || now[k] === e.base[k]) now[k] = server[k];
      e.base = server;
      e.card = card;
      e.stamp = card.updated_at || e.stamp;
      if (force) { clearTimeout(e.timer); dropDraft(e.id); }
      publish(e, { now, ...(force ? { save: "idle", error: "" } : {}) });
    },
    edit(id, patch) {
      const e = rows.get(id);
      if (!e) return;
      publish(e, { now: { ...e.view.now, ...patch }, restored: false });
      keep(e);
      schedule(e);
    },
    flush,
    /** Save every one of these and say which could not be: [] when the cards
     *  hold exactly what the page shows. */
    async flushAll(ids) {
      const done = await Promise.all(ids.map((id) => flush(id)));
      return ids.filter((id, i) => !done[i] || (rows.has(id) && dirty(rows.get(id))));
    },
    /** Leaving the page: send what is still waiting on its timer. */
    flushLeft() {
      for (const e of rows.values()) {
        clearTimeout(e.timer);
        if (dirty(e) && !e.run) flush(e.id);
      }
    },
    /** The connection is back: try the saves that failed again. */
    retryFailed() {
      for (const e of rows.values()) if (e.view.save === "error") flush(e.id);
    },
    has: (id) => rows.has(id),
    view: (id) => rows.get(id)?.view || null,
    check: (id) => rows.get(id)?.view.check || null,
    now: (id) => rows.get(id)?.view.now || null,
    subscribeRow(id, fn) {
      if (!rowSubs.has(id)) rowSubs.set(id, new Set());
      rowSubs.get(id).add(fn);
      return () => rowSubs.get(id)?.delete(fn);
    },
    subscribe(fn) { pageSubs.add(fn); return () => pageSubs.delete(fn); },
    version: () => version,
  };
}

/** One email's words, save state and check, re-rendering only when they change. */
export function useRow(store, id) {
  return useSyncExternalStore(useCallback((fn) => store.subscribeRow(id, fn), [store, id]), () => store.view(id));
}

/** Re-render when any email's readiness or flags change (not on every letter). */
export function useChecks(store) {
  return useSyncExternalStore(store.subscribe, store.version);
}
