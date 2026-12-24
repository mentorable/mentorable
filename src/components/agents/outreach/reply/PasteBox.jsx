import { useEffect, useRef } from "react";
import { SANS, TEXT_MUTED } from "../../agentUi.js";
import { Button, Counter, FieldLabel, INPUT_CLASS, Notice, inputStyle } from "../flowUi.jsx";
import { REPLY_LIMITS } from "../../../../lib/outreach.js";

// The box a reply is pasted into. What is in it is kept in this browser by the
// flow (replyRules.keepPaste) from the first keystroke until Beaker has it, so
// a reload, a dropped connection or a refusal never loses it. `restored`: the
// text came back from an earlier visit. The box takes a paste of any length
// (a cap would cut the end off unseen, and the end is screened too); past the
// limit, Read it waits until the student trims it.

export default function PasteBox({ id = "oa-reply-paste", text, onText, reading, restored, error, canMark, marking, onRead, onCancel,
  onMark, readsLeft, autoFocus = false }) {
  const area = useRef(null);
  useEffect(() => { if (autoFocus) area.current?.focus({ preventScroll: false }); }, [autoFocus]);
  const n = text.length;
  const empty = !text.trim();
  const tooLong = text.trim().length > REPLY_LIMITS.replyChars;
  const out = readsLeft === 0;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {restored && !reading && !error && (
        <Notice tone="info">Your pasted reply is back from last time. Beaker hasn't read it yet.</Notice>
      )}
      <div>
        <FieldLabel htmlFor={id} hint="Paste their whole reply. It stays on this card only: it isn't saved anywhere else or shown in chat.">
          Paste their reply
        </FieldLabel>
        <textarea ref={area} id={id} className={INPUT_CLASS} rows={8} value={text}
          readOnly={reading} aria-describedby={tooLong ? `${id}-count ${id}-long` : `${id}-count`} aria-invalid={tooLong || undefined}
          onChange={(e) => onText(e.target.value)}
          style={{ ...inputStyle, resize: "vertical", minHeight: 170 }} />
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 4 }}>
          <Counter id={`${id}-count`} n={n} max={REPLY_LIMITS.replyChars} unit=" characters" />
        </div>
      </div>
      {tooLong && (
        <div id={`${id}-long`}>
          <Notice tone="warn">
            That's longer than Beaker can read at once. Trim the earlier emails quoted under their reply, but keep everything they wrote.
          </Notice>
        </div>
      )}
      {error && <Notice tone={error.tone || "error"}>{error.text}</Notice>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
        <Button kind="primary" busy={reading} disabled={empty || out || tooLong} onClick={onRead} data-oa-read>
          {reading ? "Reading..." : "Read it"}
        </Button>
        <Button kind="secondary" disabled={reading} onClick={onCancel}>Not now</Button>
        {canMark && (
          <Button kind="quiet" busy={marking} disabled={reading} onClick={onMark}>Just mark it replied</Button>
        )}
      </div>
      <p style={{ margin: 0, fontFamily: SANS, fontSize: "0.93rem", color: TEXT_MUTED, lineHeight: 1.5 }}>
        {out
          ? "Beaker has read all the replies this demo allows. You can still answer from your own email."
          : `Beaker checks it for anything unusual first, then reads what they asked for.${readsLeft != null ? ` ${readsLeft} ${readsLeft === 1 ? "read" : "reads"} left.` : ""}`}
      </p>
    </div>
  );
}
