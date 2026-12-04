import { useEffect, useRef, useState } from "react";
import { Button } from "../ui/kit.jsx";
import { BORDER, DANGER, RADIUS, SANS, TEXT, TEXT_MUTED, WHITE } from "../ui/tokens.js";
import { deleteOffered } from "../../lib/chatOffers.js";

// A delete the chat advisor asked about. The advisor's tool call only offers
// it (a `delete_offer` event, built by `deleteOfferFrom`); nothing is removed
// until the student taps Delete here, which deletes the row from the browser
// under RLS. The table comes from `offer.kind` inside chatOffers.js, never from
// anything else. The parent saves the new state with the message and shows
// the "Removed ..." record toast.

const STATUS = {
  deleted: "Deleted from your record.",
  kept: "Kept. Nothing was deleted.",
  gone: "Already gone from your record.",
};

export default function ChatDeleteCard({ offer, streaming = false, isMobile = false, onChange }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const busyRef = useRef(false);        // a ref, so a double tap in one frame can't run two deletes
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  if (!offer) return null;
  const waiting = offer.state === "waiting";
  const status = STATUS[offer.state] || "";

  const decide = (state) => {
    if (typeof onChange === "function") onChange({ ...offer, state });
  };

  const remove = async () => {
    if (busyRef.current || streaming || !waiting) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const removed = await deleteOffered(offer);
      if (!mounted.current) return;
      decide(removed ? "deleted" : "gone");
    } catch (err) {
      console.error("[chat] delete failed:", err?.message || err);
      if (mounted.current) setError("That didn't delete. Check your connection and try again.");
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const keep = () => {
    if (busyRef.current || streaming || !waiting) return;
    setError("");
    decide("kept");
  };

  return (
    <div style={{ marginTop: 14, background: WHITE, border: `1px solid ${waiting ? DANGER : BORDER}`,
      borderRadius: RADIUS.card, padding: "14px 16px", fontFamily: SANS, minWidth: 0 }}>
      <p style={{ margin: 0, fontSize: "1rem", fontWeight: 800, color: TEXT, lineHeight: 1.4, overflowWrap: "anywhere" }}>
        {waiting ? `Delete "${offer.title}"?` : offer.title}
      </p>
      {offer.detail && (
        <p style={{ margin: "4px 0 0", fontSize: "0.95rem", fontWeight: 600, color: TEXT_MUTED, lineHeight: 1.45,
          overflowWrap: "anywhere" }}>{offer.detail}</p>
      )}
      {waiting && (
        <>
          <p style={{ margin: "8px 0 0", fontSize: "0.95rem", fontWeight: 600, color: TEXT_MUTED, lineHeight: 1.45 }}>
            This removes it from your record for good.
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 12,
            flexDirection: isMobile ? "column" : "row" }}>
            <Button kind="danger" busy={busy} disabled={streaming} onClick={remove}
              style={isMobile ? { width: "100%" } : undefined}>
              {busy ? "Deleting" : "Delete"}
            </Button>
            <Button kind="secondary" disabled={streaming || busy} onClick={keep}
              style={isMobile ? { width: "100%" } : undefined}>
              Keep
            </Button>
          </div>
        </>
      )}
      {/* Always mounted, so screen readers hear the change when it fills in. */}
      <div role="status" aria-live="polite">
        {error && (
          <p style={{ margin: "10px 0 0", fontSize: "0.95rem", fontWeight: 700, color: DANGER, lineHeight: 1.45 }}>{error}</p>
        )}
        {!waiting && status && (
          <p style={{ margin: "10px 0 0", fontSize: "0.95rem", fontWeight: 700, color: TEXT, lineHeight: 1.45 }}>{status}</p>
        )}
      </div>
    </div>
  );
}
