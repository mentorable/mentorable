import { TEXT_MUTED } from "../../agentUi.js";

/** The arrow on anything that folds: down when closed, up when open. */
export default function Fold({ open, size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={TEXT_MUTED} strokeWidth="2.2" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0, transform: open ? "rotate(180deg)" : "none" }}>
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}
