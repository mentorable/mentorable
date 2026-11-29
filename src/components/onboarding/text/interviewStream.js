import { supabase } from "../../../lib/supabase.js";

const LANGGRAPH_URL = import.meta.env.VITE_LANGGRAPH_CHAT_URL;

/** A failed interview request. `code` is the server's (TURN_CAP, LIMIT,
 *  TOO_LONG, NO_ITEMS, READ_FAILED, BUDGET_UNAVAILABLE), or one of ours:
 *  HTTP_<status> for a refused request, EMPTY for a reply with no text, null
 *  for a dropped stream or a network failure. */
export class InterviewError extends Error {
  constructor(message, code = null) {
    super(message);
    this.name = "InterviewError";
    this.code = code;
  }
}

/**
 * One interviewer turn from POST /onboarding/interview (SSE).
 *
 * `history` is the whole conversation so far, `[{ role: "user" | "assistant",
 * content }]`, sent as `{ messages: history }` exactly as before (an empty list
 * asks for the opening question). `onText(textSoFar)` is called as each piece
 * arrives. Resolves with the full reply; throws `InterviewError` on any failure,
 * including a reply with no text.
 *
 * TextInterview takes this as its `stream` prop so a harness can replace it.
 */
export async function streamInterview(history, onText) {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await fetch(`${LANGGRAPH_URL}/onboarding/interview`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token}` },
    body: JSON.stringify({ messages: history }),
  });
  if (!res.ok || !res.body) throw new InterviewError(`Interview failed (${res.status})`, `HTTP_${res.status}`);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let acc = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";
    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;
      const payload = line.slice(6);
      if (payload === "[DONE]") continue;
      let parsed;
      try {
        parsed = JSON.parse(payload);
      } catch {
        continue;   // a partial JSON chunk
      }
      if (parsed.error) throw new InterviewError(parsed.error, parsed.code || null);
      if (parsed.text) {
        acc += parsed.text;
        onText(acc);
      }
    }
  }
  if (!acc.trim()) throw new InterviewError("The interviewer didn't respond. Please try again.", "EMPTY");
  return acc;
}
