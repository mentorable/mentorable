import { useRef, useState } from "react";
import { BORDER, FOCUS_CLASS, RADIUS, SANS, TEXT, TEXT_MID, TEXT_MUTED, WHITE, useAgentInk } from "../../agentUi.js";
import { Button, CHOICE_CLASS, LINK_CLASS, Notice, SR_ONLY, textOnPage } from "../flowUi.jsx";
import { checkPdf } from "../../../../lib/outreach.js";
import { fileSize } from "./replyRules.js";

// What goes with an owed message when they asked for a CV: the résumé Beaker
// builds from the Portfolio (no street address, no phone, only the student's
// Gmail address), with a preview, or the student's own PDF. Their own file is
// checked here (a real PDF, 2 MB at most) before anything is sent, is held in
// memory only, and goes with the one send: this page never stores it.

const OPTIONS = [
  { key: "portfolio", label: "Your Portfolio résumé", hint: "Built from your Portfolio when you send. No home address or phone number." },
  { key: "own", label: "Your own PDF", hint: "A PDF of 2 MB or less. It goes with this email only, and Mentorable doesn't keep a copy." },
  { key: "none", label: "No attachment", hint: "" },
];

export default function AttachChoice({ name, attach, onAttach, file, onFile, asked = false, disabled = false, preview, onPreview }) {
  const ink = useAgentInk();
  const picker = useRef(null);
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState("");

  const pick = async (e) => {
    const f = e.target.files?.[0] || null;
    e.target.value = "";   // the same file can be picked again after a fix
    if (!f) return;
    setChecking(true); setProblem("");
    const res = await checkPdf(f);
    setChecking(false);
    if (!res.ok) { setProblem(res.message); onFile(null); return; }
    onFile(f);
    if (attach !== "own") onAttach("own");
  };

  return (
    <fieldset disabled={disabled} style={{ margin: 0, padding: 0, border: "none", minWidth: 0 }}>
      <legend style={{ padding: 0, marginBottom: 6, fontFamily: SANS, fontSize: "1rem", fontWeight: 700, color: TEXT }}>
        What to attach
      </legend>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {OPTIONS.map((o) => {
          const on = attach === o.key;
          return (
            <div key={o.key} className={CHOICE_CLASS}
              style={{ border: `1.5px solid ${on ? ink.text : BORDER}`, background: on ? ink.softer : WHITE, borderRadius: RADIUS.control,
                padding: "10px 12px", boxSizing: "border-box" }}>
              <label style={{ display: "flex", alignItems: "flex-start", gap: 10, cursor: "pointer", minHeight: 24 }}>
                <input type="radio" name={`${name}-attach`} value={o.key} checked={on} onChange={() => onAttach(o.key)}
                  style={{ width: 18, height: 18, margin: "3px 0 0", accentColor: ink.button.bg, flexShrink: 0 }} />
                <span style={{ minWidth: 0 }}>
                  <span style={{ display: "block", fontFamily: SANS, fontSize: "1rem", fontWeight: 700, color: TEXT }}>{o.label}</span>
                  {o.hint && (
                    <span style={{ display: "block", fontFamily: SANS, fontSize: "0.93rem", color: TEXT_MUTED, lineHeight: 1.45 }}>{o.hint}</span>
                  )}
                </span>
              </label>
              {o.key === "portfolio" && on && (
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 6, paddingLeft: 28 }}>
                  <Button kind="quiet" busy={preview?.busy} onClick={onPreview} style={{ padding: "8px 8px", marginLeft: -8 }}>
                    {preview?.busy ? "Building..." : "Preview it"}
                  </Button>
                  {preview?.url && (
                    <a href={preview.url} target="_blank" rel="noopener" className={`${FOCUS_CLASS} ${LINK_CLASS}`}
                      style={{ display: "inline-flex", alignItems: "center", minHeight: 44, fontFamily: SANS, fontSize: "0.96rem", fontWeight: 700,
                        color: textOnPage(ink), borderRadius: 4 }}>
                      Open the preview<span style={SR_ONLY}> (opens in a new tab)</span>
                    </a>
                  )}
                </div>
              )}
              {o.key === "own" && on && (
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 12px", marginTop: 8, paddingLeft: 28 }}>
                  <input ref={picker} type="file" accept="application/pdf,.pdf" onChange={pick} tabIndex={-1} aria-hidden="true"
                    style={{ display: "none" }} />
                  <Button kind="secondary" busy={checking} onClick={() => picker.current?.click()}>
                    {file ? "Pick another PDF" : "Pick a PDF"}
                  </Button>
                  {file && (
                    <span style={{ fontFamily: SANS, fontSize: "0.96rem", fontWeight: 600, color: TEXT_MID, overflowWrap: "anywhere", minWidth: 0 }}>
                      {file.name || "Your PDF"} ({fileSize(file.size)})
                    </span>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {problem && <Notice tone="warn" style={{ marginTop: 8 }}>{problem}</Notice>}
      {preview?.error && <Notice tone="warn" style={{ marginTop: 8 }}>{preview.error}</Notice>}
      {asked && attach === "none" && (
        <p style={{ margin: "8px 0 0", fontFamily: SANS, fontSize: "0.93rem", fontWeight: 600, color: TEXT_MUTED, lineHeight: 1.5 }}>
          They asked for your CV, so it's worth attaching one.
        </p>
      )}
    </fieldset>
  );
}
