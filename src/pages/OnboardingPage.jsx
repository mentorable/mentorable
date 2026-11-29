import { useState, useEffect, useRef, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useConversation } from "@elevenlabs/react";
import { supabase } from "../lib/supabase.js";
import { requireUser } from "../lib/auth.js";
import Spinner from "../components/common/Spinner.jsx";
import { useIsMobile } from "../hooks/useIsMobile.js";
import IntakeForm, { EMPTY_INTAKE, clearDraft } from "../components/onboarding/IntakeForm.jsx";
import TextInterview from "../components/onboarding/TextInterview.jsx";
import IntakeReview from "../components/onboarding/IntakeReview.jsx";
import ChannelPick from "../components/onboarding/ChannelPick.jsx";
import ProcessingScreen from "../components/onboarding/ProcessingScreen.jsx";
import CallWindow from "../components/onboarding/voice/CallWindow.jsx";
import { useSpokenLine, useCallMode } from "../components/onboarding/voice/useSpokenLine.js";
import {
  AMBER_BG, AMBER_TEXT, BG, DANGER, RADIUS, SANS, TEXT_MUTED,
  ringVar, titleStyle, useIntakeInk,
} from "../components/onboarding/intakeTheme.js";
import { Button, Notice } from "../components/ui/kit.jsx";
import { Glyph } from "../components/ui/Icons.jsx";
import { HOME_PATH, POST_ONBOARDING_PATH } from "../lib/features.js";
import {
  saveIntakeForm, fetchIntakeContext, extractIntake, commitIntake, fetchActivities,
  fetchStudentRecord, skipIntake, startVoiceSession,
} from "../lib/intake.js";

const MAX_CALL_SECONDS = 180; // ~3 min cap — keeps ElevenLabs credit cost down; the agent is prompted to wrap up by ~2.5 min
const SILENCE_TIMEOUT_MS = 45000; // auto-end only if the call sits FULLY silent (agent done, user not talking, no replies) this long
const SPEAKING_VOLUME_THRESHOLD = 0.02; // mic input above this = user is actively talking (counts as activity)

// The look comes from the shared kit (src/components/ui): the calm shell's
// grey page, white cards, flat buttons, and the student's accent only through
// useIntakeInk. Character comes from the line marks, never from louder
// chrome.

const ERROR_TILE = { background: "#fdf1f0", border: "1px solid #f4c7c2", color: DANGER };
const AMBER_TILE = { background: AMBER_BG, border: "1px solid #f3d9a4", color: AMBER_TEXT };

// ─── Framer-motion variant helper ────────────────────────────────────────────
const fadeUp = (delay = 0) => ({
  initial:    { opacity:0, y:22 },
  animate:    { opacity:1, y:0 },
  transition: { duration:0.65, ease:[0.16,1,0.3,1], delay },
});

// ─── MicIcon ──────────────────────────────────────────────────────────────────
function MicIcon({ color = "currentColor", size = 22 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true"
      stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <rect x="9" y="2" width="6" height="12" rx="3"/>
      <path d="M5 10a7 7 0 0 0 14 0"/>
      <line x1="12" y1="17" x2="12" y2="21"/>
      <line x1="8" y1="21" x2="16" y2="21"/>
    </svg>
  );
}

/** A square tile for the status screens' mark (an error, the mic). */
function StatusTile({ tone, children }) {
  return (
    <span aria-hidden="true" style={{
      width:56, height:56, borderRadius:RADIUS.control, boxSizing:"border-box",
      display:"inline-flex", alignItems:"center", justifyContent:"center", ...tone,
    }}>
      {children}
    </span>
  );
}

/** A centred status screen: a mark, a title, a line, and the actions. */
function StatusScreen({ phaseKey, mark, title, children, actions }) {
  const ink = useIntakeInk();
  const isMobile = useIsMobile();
  return (
    <motion.div
      key={phaseKey}
      initial={{ opacity:0, scale:0.97 }}
      animate={{ opacity:1, scale:1 }}
      exit={{ opacity:0 }}
      transition={{ duration:0.45, ease:[0.16,1,0.3,1] }}
      style={{
        flex:1, minHeight:"100vh", display:"flex", flexDirection:"column",
        alignItems:"center", justifyContent:"center",
        textAlign:"center", padding:isMobile ? "2rem 1rem" : "2rem", position:"relative", zIndex:1,
      }}
    >
      <motion.div
        initial={{ scale:0.7, opacity:0 }}
        animate={{ scale:1, opacity:1 }}
        transition={{ delay:0.15, duration:0.5, ease:[0.16,1,0.3,1] }}
        style={{ marginBottom:"1.5rem" }}
      >
        {mark}
      </motion.div>
      <motion.h2 {...fadeUp(0.25)} style={{ ...titleStyle(ink, isMobile), fontSize:isMobile ? "1.9rem" : "2.1rem", marginBottom:"0.8rem" }}>
        {title}
      </motion.h2>
      <motion.div {...fadeUp(0.35)} style={{ maxWidth:440, marginBottom:"2rem" }}>
        {children}
      </motion.div>
      <motion.div {...fadeUp(0.45)} style={{ display:"flex", gap:"0.75rem", flexWrap:"wrap", justifyContent:"center" }}>
        {actions}
      </motion.div>
    </motion.div>
  );
}

// ─── Phase 3: Processing ──────────────────────────────────────────────────────
// ─── Error Phase ──────────────────────────────────────────────────────────────
function ErrorPhase({ error, onRetry }) {
  return (
    <StatusScreen phaseKey="error" title="Something went wrong"
      mark={<StatusTile tone={ERROR_TILE}><Glyph kind="question" size={24} /></StatusTile>}
      actions={<Button kind="primary" onClick={onRetry} style={{ padding:"10px 26px" }}>Try again</Button>}>
      <p style={{ fontFamily:SANS, color:TEXT_MUTED, fontSize:"1.1rem", lineHeight:1.65, margin:0 }}>
        {error || "An unexpected error occurred. Please try again."}
      </p>
    </StatusScreen>
  );
}

// ─── Mic Denied Phase ─────────────────────────────────────────────────────────
function MicDeniedPhase({ onRetry }) {
  return (
    <StatusScreen phaseKey="mic-denied" title="Microphone access needed"
      mark={<StatusTile tone={AMBER_TILE}><MicIcon size={26} /></StatusTile>}
      actions={<Button kind="primary" onClick={onRetry} style={{ padding:"10px 26px" }}>Try again</Button>}>
      <p style={{ fontFamily:SANS, color:TEXT_MUTED, fontSize:"1.1rem", lineHeight:1.65, margin:0 }}>
        We need microphone access to continue. Please allow access in your browser settings and try again.
      </p>
    </StatusScreen>
  );
}

// ─── RecoveryPhase ────────────────────────────────────────────────────────────
function RecoveryPhase({ onRetryExtraction, onRetry }) {
  const [retrying, setRetrying] = useState(false);
  const [error, setError]       = useState(null);

  // The parent still holds the transcript in memory, so a retry just re-runs
  // extraction on it rather than re-reading a saved copy from the database.
  const handleRetry = async () => {
    if (retrying) return;
    setRetrying(true);
    setError(null);
    try {
      await onRetryExtraction();
    } catch (err) {
      console.error("[Recovery] retry error:", err);
      setError(err?.message || "Something went wrong. Please try again.");
      setRetrying(false);
    }
  };

  return (
    <StatusScreen phaseKey="recovery" title="Processing hiccup"
      mark={(
        <StatusTile tone={ERROR_TILE}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
        </StatusTile>
      )}
      actions={(
        <>
          <Button kind="primary" onClick={handleRetry} busy={retrying} style={{ padding:"10px 26px" }}>
            {retrying ? "Retrying…" : "Try again"}
          </Button>
          <Button kind="secondary" onClick={onRetry}>
            Record new conversation
          </Button>
        </>
      )}>
      <p style={{ fontFamily:SANS, color:TEXT_MUTED, fontSize:"1.1rem", lineHeight:1.65, margin:0 }}>
        We ran into an issue turning your conversation into a profile. Your transcript was saved, so click below to try again.
      </p>
      {error && <Notice tone="error" style={{ marginTop:"1rem", textAlign:"left" }}>{error}</Notice>}
    </StatusScreen>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────
export default function OnboardingPage() {
  const isMobile = useIsMobile();
  const ink = useIntakeInk();
  const [phase, setPhase]               = useState("loading");
  const [transcript, setTranscript]     = useState([]);
  const [elapsed, setElapsed]           = useState(0);
  const [error, setError]               = useState(null);
  const [user, setUser]                 = useState(null);
  const [startingConv, setStartingConv] = useState(false);

  // ── College intake ──────────────────────────────────────────────────────────
  const [intake, setIntake]         = useState(EMPTY_INTAKE);
  const [savingForm, setSavingForm] = useState(false);
  const [draft, setDraft]           = useState(null);
  const [activities, setActivities] = useState([]);
  const [committing, setCommitting] = useState(false);
  const [reviewError, setReviewError] = useState(null);
  const [channel, setChannel]       = useState(null);   // "text" | "voice"
  const intakeContextRef            = useRef("");
  const [savedRecord, setSavedRecord] = useState(null);
  // Where the error screen's "Try again" goes, and which form step "Add one" opens.
  const [errorReturn, setErrorReturn] = useState("channel");
  const [formStartAt, setFormStartAt] = useState(null);
  const [skipping, setSkipping] = useState(false);

  const timerRef         = useRef(null);
  const transcriptRef    = useRef([]);
  const lastActivityRef  = useRef(Date.now()); // last agent speech / message — drives silence auto-end

  useEffect(() => {
    const checkAuth = async () => {
      const user = await requireUser();
      if (!user) return;
      const { data: profile } = await supabase
        .from("profiles").select("onboarding_completed, intake_draft, intake_channel")
        .eq("id", user.id).single();
      if (profile?.onboarding_completed) { window.location.href = HOME_PATH; return; }
      setUser(user);

      // A saved draft means extraction already ran, so a refresh shouldn't make
      // them redo the interview. Pick the review screen back up instead.
      const saved = profile?.intake_draft;
      if (saved && typeof saved === "object" && Object.keys(saved).length) {
        setDraft(saved);
        setChannel(profile.intake_channel === "voice" ? "voice" : "text");
        setActivities(await fetchActivities(user.id));
        setPhase("review");
        return;
      }
      setPhase("form");
    };
    checkAuth();
  }, []);

  // ── Form → channel picker ───────────────────────────────────────────────────
  const handleFormComplete = async (values) => {
    setSavingForm(true);
    setIntake(values);
    try {
      await saveIntakeForm(user.id, values);
      // The draft deliberately survives until onboarding actually completes.
      // Clearing it here meant a refresh at the channel picker came back to an
      // empty form, and since saving replaces rather than appends, resubmitting
      // it half-filled wiped the complete record they had already saved.
      // Build the context once, here: both channels use the same rendered summary,
      // so the text interviewer and the voice agent see identical facts.
      try {
        const { context } = await fetchIntakeContext();
        intakeContextRef.current = context || "";
      } catch (err) {
        console.warn("[Onboarding] context fetch failed, continuing:", err);
      }
      // Powers the record panel shown beside both interview channels, and
      // whether there is anything to interview about. Cleared first so a failed
      // read falls back to what was just submitted, never to an older read.
      setSavedRecord(null);
      setFormStartAt(null);
      try {
        setSavedRecord(await fetchStudentRecord(user.id));
      } catch (err) {
        console.warn("[Onboarding] record fetch failed, continuing:", err);
      }
      setPhase("channel");
    } catch (err) {
      console.error("[Onboarding] form save error:", err);
      setError(err?.message || "We couldn't save that. Please try again.");
      setErrorReturn("form");
      setPhase("error");
    } finally {
      setSavingForm(false);
    }
  };

  // What the interview can talk about: the saved rows when we have them (what
  // the interviewer will actually see), otherwise the form as submitted.
  const listed = savedRecord || intake || {};
  const canTalk = (listed.activities?.length || 0) + (listed.awards?.length || 0) > 0;
  // The item the voice call is told to start with (the same expression
  // startConversation sends as first_item), and every name the interview will
  // walk, in the same source order as canTalk. The channel doors show both.
  const firstItem = (intake.activities || [])[0] || (intake.awards || [])[0] || null;
  const listedNames = savedRecord
    ? [...(savedRecord.activities || []).map((a) => a.title), ...(savedRecord.awards || []).map((a) => a.title)]
    : [...(intake.activities || []), ...(intake.awards || [])];

  // ── Shared: transcript → draft → review ─────────────────────────────────────
  const lastAttemptRef = useRef({ transcript: "", via: "text" });
  // What the wait screen shows: the student's own lines from the conversation just sent.
  const [processingInput, setProcessingInput] = useState({ transcript: "", via: "text" });

  const runExtraction = useCallback(async (transcriptText, via) => {
    lastAttemptRef.current = { transcript: transcriptText, via };
    setProcessingInput({ transcript: transcriptText, via });
    setPhase("processing");
    try {
      // No "not enough" path: an interview that happened always goes to review,
      // even if it produced little. Being sent back to start over after using
      // the whole call is worse than confirming a thin draft.
      const result = await extractIntake(transcriptText, via);

      if (!result?.success) {
        console.error("[Onboarding] extraction failed:", result?.error);
        setPhase("recovery");
        return;
      }

      setDraft(result.draft);
      setActivities(await fetchActivities(user.id));
      setPhase("review");
    } catch (err) {
      console.error("[Onboarding] extraction error:", err);
      setError(err?.message || "Something went wrong reading the conversation. Please try again.");
      setPhase("error");
    }
  }, [user]);

  // ── Skip the interview entirely ─────────────────────────────────────────────
  const handleSkip = async () => {
    setSkipping(true);
    try {
      const result = await skipIntake();
      if (!result?.success) throw new Error(result?.error || "Could not finish setting up");
      clearDraft(user.id);   // onboarding is done, the record is the source of truth
      window.location.href = POST_ONBOARDING_PATH;
    } catch (err) {
      console.error("[Onboarding] skip error:", err);
      setError(err?.message || "We couldn't finish setting up. Please try again.");
      setPhase("error");
      setSkipping(false);
    }
  };

  // ── Review → commit ─────────────────────────────────────────────────────────
  const handleConfirm = async (edited) => {
    setCommitting(true);
    setReviewError(null);
    try {
      const result = await commitIntake(edited, channel);
      if (!result?.success) throw new Error(result?.error || "Save failed");
      clearDraft(user.id);   // onboarding is done, the record is the source of truth
      window.location.href = POST_ONBOARDING_PATH;
    } catch (err) {
      console.error("[Onboarding] commit error:", err);
      setReviewError(err?.message || "We couldn't save that. Please try again.");
      setCommitting(false);
    }
  };

  // The spoken line: fed by the call's audio, mode and message events. Every
  // handler keeps one identity, because the SDK keeps the callbacks it was
  // given when startSession ran.
  const spoken = useSpokenLine();
  const elapsedRef = useRef(0);
  useEffect(() => { elapsedRef.current = elapsed; }, [elapsed]);

  const conversation = useConversation({
    onMessage: (msg) => {
      // ElevenLabs SDK may use msg.source ("user"/"ai") or msg.role ("user"/"agent")
      const role    = msg.role ?? (msg.source === "ai" ? "agent" : "user");
      const message = msg.message ?? msg.text ?? "";
      if (!message) return; // skip empty frames
      spoken.handlers.onMessage(msg);
      lastActivityRef.current = Date.now(); // any message = activity → reset silence timer
      const newMsg = { role, message, id: `${Date.now()}-${Math.random()}`, at: elapsedRef.current };
      setTranscript((prev) => {
        const next = [...prev, newMsg];
        transcriptRef.current = next;
        // Persist transcript to DB every 4 messages for recovery if extraction fails
        if (next.length % 4 === 0) {
          const transcriptText = next.map((m) => `${m.role === "agent" ? "Mentorable" : "Student"}: ${m.message}`).join("\n");
          supabase.auth.getUser().then(({ data }) => {
            if (data?.user) {
              supabase.from("profiles").update({ raw_voice_transcript: transcriptText }).eq("id", data.user.id).then(() => {});
            }
          });
        }
        return next;
      });
    },
    onDisconnect: () => {
      // Intentionally a no-op: onDisconnect fires on normal ElevenLabs turn
      // transitions, not only on real session ends. Only the manual End button
      // should trigger endConversation.
      console.log("[ElevenLabs] onDisconnect fired (ignored)");
    },
    onError: (err) => {
      console.error("[ElevenLabs] onError:", err);
      const msg = typeof err === "string" ? err : "Connection error. Please try again.";
      setError(msg); setPhase("error"); setStartingConv(false);
    },
    onModeChange: spoken.handlers.onModeChange,
    onAudioAlignment: spoken.handlers.onAudioAlignment,
    onAudio: spoken.handlers.onAudio,
    onInterruption: spoken.handlers.onInterruption,
  });

  useEffect(() => {
    if (phase !== "active") {
      clearInterval(timerRef.current);
      return;
    }
    lastActivityRef.current = Date.now(); // start the silence clock fresh when the call begins
    timerRef.current = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(timerRef.current);
  }, [phase]);

  // Speaking state flipping (agent starts OR stops talking) counts as activity — so the
  // student gets a full silence window after the agent finishes a turn.
  useEffect(() => {
    if (phase === "active") lastActivityRef.current = Date.now();
  }, [conversation.isSpeaking, phase]);

  useEffect(() => {
    if (phase !== "active") return;
    if (elapsed >= MAX_CALL_SECONDS) { endConversation(); return; }

    // A long SPOKEN answer emits no onMessage until the turn ends, so the agent isn't speaking
    // and lastActivityRef goes stale even though the user is mid-sentence. Sample the mic input
    // volume each tick: if the user is audibly talking, that's activity — never end on them.
    try {
      const vol = conversation.getInputVolume?.();
      if (typeof vol === "number" && vol > SPEAKING_VOLUME_THRESHOLD) {
        lastActivityRef.current = Date.now();
      }
    } catch { /* SDK may not expose input volume; fall through to the timeout check */ }

    // Silent-call safety net: the agent reached a closing point and went quiet but the session
    // never ended. Only after a full silent window (agent not speaking, USER not speaking, no
    // new messages, conversation actually underway) do we end so the user isn't stuck on a dead call.
    if (
      transcriptRef.current.length >= 2 &&
      !conversation.isSpeaking &&
      Date.now() - lastActivityRef.current >= SILENCE_TIMEOUT_MS
    ) {
      endConversation();
    }
  }, [elapsed, phase]);  // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    return () => { conversation.endSession().catch(() => {}); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Raw levels handed to the call window (and the mode). useCallback keeps the
  // identity stable so the sampling loops aren't torn down on every render.
  const getInputLevel = useCallback(() => {
    try { return conversation.getInputVolume?.() ?? 0; } catch { return 0; }
  }, [conversation]);
  const getOutputVolume = useCallback(() => {
    try { return conversation.getOutputVolume?.() ?? 0; } catch { return 0; }
  }, [conversation]);

  const callMode = useCallMode({
    phase: phase === "active" ? "live" : "ready", loading: startingConv, spoken, getInputVolume: getInputLevel,
  });

  const startConversation = async () => {
    spoken.reset();
    // A second call in the same visit (after "Record new conversation") starts
    // clean: the first call's clock would otherwise put it near the cap, and its
    // lines would be sent to extraction again.
    setElapsed(0);
    setTranscript([]);
    transcriptRef.current = [];
    setStartingConv(true);
    try {
      await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setPhase("mic-denied"); setStartingConv(false); return;
    }
    try {
      // The agent's opening line is a static template on the ElevenLabs dashboard,
      // spoken before the contextual update below can land. So the first item is
      // passed as a dynamic variable: otherwise the agent says "let's start with
      // the first one on your list", which asks the student to recall their own
      // list back to the agent that is holding it.
      const firstName = (intake.fullName || "").trim().split(/\s+/)[0];
      const firstItem = (intake.activities || [])[0] || (intake.awards || [])[0];

      const signedUrl = await startVoiceSession();
      await conversation.startSession({
        signedUrl,
        dynamicVariables: {
          student_name: firstName || "there",
          first_item: firstItem || "the first thing you've been involved in",
        },
      });
      setPhase("active");
      // Seed the agent with the full form data so it can keep naming specific
      // activities as it works down the list. Contextual updates need no
      // dashboard override permissions.
      if (intakeContextRef.current) {
        try {
          conversation.sendContextualUpdate(
            "Here is the student's application record, which they just filled in. " +
            "Do not ask them to repeat any of it. Use it to ask about specific " +
            "activities and awards by name.\n\n" + intakeContextRef.current
          );
        } catch (_) { /* best-effort */ }
      }
    } catch (err) {
      console.error("[ElevenLabs] startSession error:", err);
      setError(typeof err === "string" ? err
        : err?.name === "VoiceSessionError" ? err.message
        : "Connection error. Please try again.");
      setPhase("error");
    } finally {
      setStartingConv(false);
    }
  };

  const endConversation = async (manual = false) => {
    clearInterval(timerRef.current);
    try { await conversation.endSession(); } catch { /* already closed */ }

    const messages = transcriptRef.current;
    const transcriptText = messages.length > 0
      ? messages.map((m) => `${m.role === "agent" ? "Interviewer" : "Student"}: ${m.message}`).join("\n")
      : "";

    // `force` skips the sufficiency gate when the student deliberately ended the call.
    // That's their call to make, so we take our best shot instead of making them start
    // over. Auto-ends (silence timeout, max call time) still go through the gate.
    await runExtraction(transcriptText, "voice");
  };

  if (phase === "loading") {
    return (
      <div style={{ minHeight:"100vh", background:BG, display:"flex", alignItems:"center", justifyContent:"center" }}>
        <Spinner size={26} color={ink.accent}/>
      </div>
    );
  }

  return (
    <div className="ui-page" style={{
      minHeight:"100vh", background:BG,
      display:"flex", flexDirection:"column",
      fontFamily:SANS, position:"relative", overflowX:"clip",
      ...ringVar(ink),
    }}>
      <style>{`
        *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

        @keyframes spinner-rotate {
          from { transform:rotate(0deg); }
          to   { transform:rotate(360deg); }
        }
      `}</style>

      <AnimatePresence mode="wait">
        {phase === "form" && (
          <IntakeForm key="form" initial={intake} startAt={formStartAt} onComplete={handleFormComplete}
            submitting={savingForm} isMobile={isMobile} userId={user?.id} />
        )}
        {phase === "channel" && (
          <ChannelPick key="channel" skipping={skipping} canTalk={canTalk} firstItem={firstItem} listed={listedNames}
            onBackToForm={() => { setFormStartAt("record"); setPhase("form"); }}
            onPick={(c) => {
              if (c !== "skip" && !canTalk) return;
              setChannel(c);
              if (c === "skip") { handleSkip(); return; }
              setPhase(c === "voice" ? "voice-confirm" : "text-interview");
            }} />
        )}
        {phase === "text-interview" && (
          <div key="text-interview" style={{ flex: 1, minHeight: 0, display: "flex" }}>
            <TextInterview
              record={savedRecord} isMobile={isMobile}
              onFinish={(transcriptText) => runExtraction(transcriptText, "text")}
              onBack={() => setPhase("channel")}
            />
          </div>
        )}
        {phase === "review" && (
          <div key="review" style={{ flex: 1, overflowY: "auto", padding: isMobile ? "1.5rem 0 3rem" : "2.5rem 0 3rem" }}>
            <IntakeReview draft={draft} activities={activities} onConfirm={handleConfirm}
              committing={committing} error={reviewError} isMobile={isMobile} />
          </div>
        )}
        {(phase === "voice-confirm" || phase === "active") && (
          // One key across both phases keeps the window (and its orb) mounted
          // from the ready screen into the call. 100dvh keeps the controls
          // clear of a phone's browser bar.
          <div key="call" style={{ height: "100dvh" }}>
            <CallWindow phase={phase === "active" ? "live" : "ready"} loading={startingConv} mode={callMode}
              elapsed={elapsed} maxSeconds={MAX_CALL_SECONDS} transcript={transcript} sampleLine={spoken.sample}
              getOutputVolume={getOutputVolume} getInputVolume={getInputLevel}
              onStart={startConversation}
              onTypeInstead={() => { setChannel("text"); setPhase("text-interview"); }}
              onEnd={() => endConversation(true)} />
          </div>
        )}
        {phase === "processing" && <ProcessingScreen key="processing" transcript={processingInput.transcript} channel={processingInput.via} />}
        {phase === "recovery"   && <RecoveryPhase   key="recovery"   onRetryExtraction={() => { const a = lastAttemptRef.current; return runExtraction(a.transcript, a.via); }} onRetry={() => { setPhase("channel"); }}/>}
        {phase === "error"      && <ErrorPhase      key="error"      error={error} onRetry={() => { setError(null); setPhase(errorReturn); setErrorReturn("channel"); }}/>}
        {phase === "mic-denied" && <MicDeniedPhase  key="mic-denied" onRetry={() => setPhase("voice-confirm")}/>}
      </AnimatePresence>
    </div>
  );
}



