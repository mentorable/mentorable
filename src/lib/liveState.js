// Live, navigation-surviving UI state. Module-level (like cache.js): persists
// across in-app page switches (React unmount/remount) but resets on hard refresh.
//
// Used so that returning to a page restores the exact chat you were on, and
// reflects work that's still generating/loading in the background. In-flight
// fetches are NOT aborted on unmount, so server-side work (research, chat's
// onDone save) finishes on its own — we just need to show it on return.

const S = {
  activeChat: {},       // uid -> chatId | null   (which chat session was open)
  chatGenerating: {},   // uid -> Map<chatId, messages as sent>  (chats with a reply in flight)
};

// ── Chat ─────────────────────────────────────────────────────────────────────
export const getActiveChat = (uid) => (uid ? S.activeChat[uid] ?? null : null);
export const setActiveChat = (uid, id) => { if (uid) S.activeChat[uid] = id; };

export const isChatGenerating = (uid, chatId) => !!(uid && S.chatGenerating[uid]?.has(chatId));
// `sent` is the conversation as sent, the student's message last. The saved
// row has no new message until the reply is saved, so a page that comes back
// mid-reply shows this. The sender clears the mark only after saving the reply.
export const markChatGenerating = (uid, chatId, sent = null) => {
  if (!uid || !chatId) return;
  (S.chatGenerating[uid] ??= new Map()).set(chatId, sent);
};
export const getChatSent = (uid, chatId) => (uid && S.chatGenerating[uid]?.get(chatId)) || null;
export const clearChatGenerating = (uid, chatId) => { S.chatGenerating[uid]?.delete(chatId); };

