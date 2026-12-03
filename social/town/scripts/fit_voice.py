"""Fit a story's timing to a recorded narration.

A story is written against `story.authored.json`: beats with hand-set lengths,
the app-screen inserts inside them, and the overlays. Once there is a voice
take, this script shortens or stretches each beat to its line, and writes:

  story.json   the fitted timeline, read by build.py and the Remotion video.
               Each beat carries `map`, knots from authored frame offsets to
               fitted ones, so build.py's F(beat, seconds) keeps working in
               authored seconds. Each insert keeps `sceneFrames`, the length
               its scene is animated for; Remotion plays it at
               sceneFrames / frames.
  voice.json   the caption words with their frames, and where each line sits.
  <audio>      the narration track for the whole film (AAC).

The take is one generation of the whole script (paragraph per beat), and the
words file is its transcript with per-word start and end seconds, in script
order (ElevenLabs' Scribe on the speech node gives exactly that). The take is
sped up by --speed with ffmpeg's atempo, which keeps the pitch.

Each beat becomes: a short lead, the line, a tail (plus the beat's `hold`,
for punchlines and the end card). A beat never gets shorter than its parts
allow: Blender footage plays at most --max-film times faster and an insert at
most --max-insert times, so a beat full of app screens can keep a pause.

Run from social/town:
  python3 scripts/fit_voice.py stories/003-the-transcript \\
      --take voice/liam_take.mp3 --words voice/liam_words.json \\
      --speed 1.25 --audio ../public/town/story003_voice.m4a
"""

import argparse
import array
import json
import math
import os
import re
import subprocess
import sys
import tempfile
import wave


def norm(w):
    return re.sub(r"[^a-z0-9']", "", w.lower())


def remap(knots, x):
    """Piecewise-linear: authored offset -> fitted offset."""
    for (x0, y0), (x1, y1) in zip(knots, knots[1:]):
        if x <= x1:
            return y0 + (x - x0) * (y1 - y0) / (x1 - x0) if x1 > x0 else y0
    (x0, y0), (x1, y1) = knots[-2], knots[-1]
    return y1 + (x - x1) * (y1 - y0) / (x1 - x0)


def parts_of(beat):
    """The beat as consecutive parts: film (Blender) and inserts, in authored frames."""
    parts, at, end = [], 0, beat["frames"]
    for ins in sorted(beat["inserts"], key=lambda i: i["start"]):
        off = ins["start"] - beat["start"]
        if off > at:
            parts.append(("film", at, off))
        parts.append(("insert", off, off + ins["frames"]))
        at = off + ins["frames"]
    if at < end:
        parts.append(("film", at, end))
    return parts


def fit_parts(parts, target, max_rate):
    """Lengths for each part summing to `target`, none faster than its max rate.
    Returns the knots and the fitted total (which exceeds target when it must)."""
    lens = [b - a for _, a, b in parts]
    mins = [L / max_rate[k] for (k, _, _), L in zip(parts, lens)]
    total = max(target, sum(mins))
    lo, hi = 0.0, 10.0                             # find k with sum(max(L*k, min)) == total
    for _ in range(60):
        k = (lo + hi) / 2
        if sum(max(L * k, m) for L, m in zip(lens, mins)) < total:
            lo = k
        else:
            hi = k
    new = [max(L * hi, m) for L, m in zip(lens, mins)]
    knots, x, y = [[0, 0]], 0, 0.0
    for L, n in zip(lens, new):
        x += L
        y += n
        knots.append([x, y])
    frames = round(y)
    scale = frames / y                             # land the last knot on a whole frame
    return [[a, round(b * scale, 3)] for a, b in knots], frames


def main():
    p = argparse.ArgumentParser()
    p.add_argument("story_dir")
    p.add_argument("--take", required=True, help="the narration take, relative to the story dir")
    p.add_argument("--words", required=True, help="its word timings (JSON), relative to the story dir")
    p.add_argument("--speed", type=float, default=1.25)
    p.add_argument("--lead", type=float, default=0.12, help="seconds of picture before each line")
    p.add_argument("--tail", type=float, default=0.3, help="seconds after each line, before `hold`")
    p.add_argument("--max-film", type=float, default=1.6)
    p.add_argument("--max-insert", type=float, default=1.5)
    p.add_argument("--audio", required=True, help="where to write the narration track (.m4a)")
    a = p.parse_args()

    d = a.story_dir
    A = json.load(open(os.path.join(d, "story.authored.json")))
    fps = A["fps"]
    raw = json.load(open(os.path.join(d, a.words)))
    words = [w for w in (raw["words"] if isinstance(raw, dict) else raw) if w.get("type", "word") == "word"]

    # Split the take's words by beat, by the script's word counts.
    lines, i = [], 0
    for b in A["beats"]:
        toks = b["line"].split()
        seg = words[i:i + len(toks)]
        i += len(toks)
        if len(seg) != len(toks):
            sys.exit(f"beat {b['id']}: the take has fewer words than the script")
        off = [(t, w["text"]) for t, w in zip(toks, seg) if norm(t) != norm(w["text"])]
        if off:
            print(f"  beat {b['id']}: script and take differ on {off}")
        lines.append((toks, seg))
    if i != len(words):
        sys.exit(f"the take has {len(words) - i} words more than the script")

    # Fit each beat.
    rate = {"film": a.max_film, "insert": a.max_insert}
    beats, start, sp = [], 1, a.speed
    for b, (toks, seg) in zip(A["beats"], lines):
        voiced = (seg[-1]["end"] - seg[0]["start"]) / sp
        target = (a.lead + voiced + a.tail + b.get("hold", 0.0)) * fps
        knots, frames = fit_parts(parts_of(b), target, rate)
        nb = {k: v for k, v in b.items() if k not in ("start", "frames", "inserts", "hold")}
        nb.update(start=start, frames=frames, map=knots, inserts=[])
        for ins in b["inserts"]:
            o0 = ins["start"] - b["start"]
            n0, n1 = remap(knots, o0), remap(knots, o0 + ins["frames"])
            nb["inserts"].append(dict(ins, start=start + round(n0), frames=round(n1) - round(n0),
                                      sceneFrames=ins["frames"]))
        beats.append(nb)
        print(f"  beat {b['id']:2d}: {b['frames']:3d} -> {frames:3d} frames  (line {voiced:4.2f}s)"
              + ("  held by its parts" if frames > round(target) + 1 else ""))
        start += frames
    total = start - 1

    old = {b["id"]: b for b in A["beats"]}
    new = {b["id"]: b for b in beats}

    def where(f):
        """An authored story frame, on the fitted timeline."""
        for b in A["beats"]:
            if b["start"] <= f < b["start"] + b["frames"] or b is A["beats"][-1]:
                n = new[b["id"]]
                return n["start"] + remap(n["map"], f - b["start"])

    # Caption words and line placement, in Remotion frames (story frame - 1).
    cap, clips = [], []
    for b, (toks, seg) in zip(beats, lines):
        t0 = (b["start"] - 1) / fps + a.lead              # where the line starts, seconds
        w0 = seg[0]["start"]
        for t, w in zip(toks, seg):
            cap.append({"text": t, "start": round((t0 + (w["start"] - w0) / sp) * fps)})
        off = t0 + (seg[-1]["end"] - w0) / sp + 0.25
        nxt = (b["start"] - 1 + b["frames"]) / fps + a.lead
        cap.append({"text": None, "start": round(min(off, nxt) * fps)})
        clips.append({"beat": b["id"], "at": round(t0, 3), "from": w0, "to": seg[-1]["end"]})

    # Overlays: through the time map; a name tag starts on its spoken name.
    overlays = []
    for o in A["overlays"]:
        s, e = where(o["start"]), where(o["start"] + o["frames"])
        n = dict(o, start=round(s), frames=round(e) - round(s))
        if o["kind"] == "tag":
            key = norm(o["title"])
            for c in cap:
                if c["text"] and norm(c["text"]).startswith(key) and abs(c["start"] + 1 - s) < 4 * fps:
                    n["start"] = c["start"] + 1 - 2
                    n["frames"] = max(round(e) - n["start"], 36)
                    break
        overlays.append(n)
    tags = sorted((o for o in overlays if o["kind"] == "tag"), key=lambda o: o["start"])
    for x, y in zip(tags, tags[1:]):                 # one tag at a time
        x["frames"] = min(x["frames"], y["start"] - x["start"])
    for o in overlays:
        if o["kind"] == "endcard":
            o["frames"] = total + 1 - o["start"]

    S = dict(A, totalFrames=total, beats=beats, overlays=overlays,
             fitted={"take": a.take, "speed": sp, "lead": a.lead, "tail": a.tail})
    json.dump(S, open(os.path.join(d, "story.json"), "w"), indent=1)
    json.dump({"take": a.take, "speed": sp, "words": cap, "clips": clips},
              open(os.path.join(d, "voice.json"), "w"), indent=1)

    # The narration track: the sped-up take, each line cut out and placed.
    with tempfile.TemporaryDirectory() as tmp:
        fast = os.path.join(tmp, "fast.wav")
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", os.path.join(d, a.take),
                        "-filter:a", f"atempo={sp}", "-ac", "1", "-ar", "44100", "-c:a", "pcm_s16le", fast],
                       check=True)
        with wave.open(fast) as w:
            sr = w.getframerate()
            src = array.array("h", w.readframes(w.getnframes()))
        out = array.array("h", bytes(2 * math.ceil(total / fps * sr)))
        fade = int(0.006 * sr)
        for k, c in enumerate(clips):
            before = clips[k - 1]["to"] if k else 0.0
            after = clips[k + 1]["from"] if k + 1 < len(clips) else c["to"] + 0.4
            t_from = max(c["from"] - 0.08, (before + c["from"]) / 2)
            t_to = min(c["to"] + 0.2, (c["to"] + after) / 2)
            a0, a1 = int(t_from / sp * sr), min(len(src), int(t_to / sp * sr))
            at = int((c["at"] - (c["from"] - t_from) / sp) * sr)
            piece = src[a0:a1]
            for j in range(min(fade, len(piece))):
                g = j / fade
                piece[j] = int(piece[j] * g)
                piece[-1 - j] = int(piece[-1 - j] * g)
            n = min(len(piece), len(out) - at)
            out[at:at + n] = piece[:n]
        flat = os.path.join(tmp, "track.wav")
        with wave.open(flat, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(sr)
            w.writeframes(out.tobytes())
        os.makedirs(os.path.dirname(os.path.abspath(a.audio)), exist_ok=True)
        # Loud enough for a phone feed (short-form video sits around -14 LUFS).
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", flat,
                        "-af", "loudnorm=I=-14:TP=-1.5:LRA=11", "-ar", "44100",
                        "-c:a", "aac", "-b:a", "192k", a.audio], check=True)

    skip = []
    for b in beats:
        for ins in b["inserts"]:
            skip.append(f"{ins['start']},{ins['start'] + ins['frames'] - 1}")
    print(f"total {total} frames ({total / fps:.1f}s), was {A['totalFrames']} ({A['totalFrames'] / fps:.1f}s)")
    print("SKIP " + ";".join(skip))


if __name__ == "__main__":
    main()
