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

The voice is laid out first: each line cut from the take inside the real
silence around it (found from the audio, since word stamps can be a tenth of
a second off), then line after line --gap apart (plus the beat's `hold`, for
punchlines and the end card). Each beat's picture runs from just before its
line to just before the next. A beat never gets shorter than its parts allow
(film plays at most --max-film times faster, an app screen at most
--max-insert times); when one needs the time, the next line starts up to
--jcut seconds before the cut rather than leaving a silence.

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


def read_wav(path):
    with wave.open(path) as w:
        return w.getframerate(), array.array("h", w.readframes(w.getnframes()))


def speech_spans(x, sr, stamped, quiet=-50.0, hop=0.005, win=0.01):
    """Each line's real onset and offset in the take (seconds), and how much
    silence can go with it on either side. `stamped` is each line's (start,
    end) from the word stamps; the boundary between two lines is the longest
    stretch below `quiet` dBFS around the stamps' gap."""
    h, w = int(hop * sr), int(win * sr)
    lv = []
    for i in range(0, len(x) - w, h):
        seg = x[i:i + w]
        lv.append(20 * math.log10(math.sqrt(sum(v * v for v in seg) / w) / 32768 + 1e-9))
    t = lambda j: (j * h + w / 2) / sr               # noqa: E731  (h is a whole number of samples, not exactly `hop`)

    def quiet_run(t0, t1):
        j0, j1 = max(0, int(t0 * sr / h)), min(len(lv) - 1, int(t1 * sr / h))
        best, run = None, None
        for j in range(j0, j1 + 1):
            if lv[j] < quiet:
                run = (run[0], j) if run else (j, j)
                if not best or run[1] - run[0] > best[1] - best[0]:
                    best = run
            else:
                run = None
        if best:
            return t(best[0]), t(best[1])
        j = min(range(j0, j1 + 1), key=lambda j: lv[j])   # no silence: the quietest point
        return t(j), t(j)

    spans = [{} for _ in stamped]
    loud = [j for j, v in enumerate(lv) if v >= quiet]
    spans[0]["on"], spans[0]["pre"] = max(0.0, t(loud[0]) - win / 2), 0.0
    spans[-1]["off"], spans[-1]["post"] = t(loud[-1]) + win / 2, 0.05
    for k in range(len(stamped) - 1):
        e, s = stamped[k][1], stamped[k + 1][0]
        q0, q1 = quiet_run(min(e, s) - 0.25, max(e, s) + 0.25)
        room = (q1 - q0) / 2
        spans[k]["off"], spans[k]["post"] = q0, min(0.04, room)
        spans[k + 1]["on"], spans[k + 1]["pre"] = q1, min(0.02, room)
    return [{key: round(v, 3) for key, v in sp.items()} for sp in spans]


def main():
    p = argparse.ArgumentParser()
    p.add_argument("story_dir")
    p.add_argument("--take", required=True, help="the narration take, relative to the story dir")
    p.add_argument("--words", required=True, help="its word timings (JSON), relative to the story dir")
    p.add_argument("--speed", type=float, default=1.15)
    p.add_argument("--gap", type=float, default=0.22, help="seconds of silence between lines, before `hold`")
    p.add_argument("--lead", type=float, default=0.08, help="seconds of picture before a line starts")
    p.add_argument("--jcut", type=float, default=0.4,
                   help="how early a line may start over the previous beat's picture when that beat needs the time")
    p.add_argument("--max-film", type=float, default=1.75)
    p.add_argument("--max-insert", type=float, default=1.8)
    p.add_argument("--audio", required=True, help="where to write the narration track (.m4a)")
    a = p.parse_args()

    d = a.story_dir
    A = json.load(open(os.path.join(d, "story.authored.json")))
    fps, sp = A["fps"], a.speed
    raw = json.load(open(os.path.join(d, a.words)))
    words = [w for w in (raw["words"] if isinstance(raw, dict) else raw) if w.get("type", "word") == "word"]

    # Split the take's words by beat, by the script's word counts. A beat whose
    # line was cut after recording keeps what the take said as `recorded`; its
    # line is the start of that, and the rest of the recording is left out
    # (still split off at its real silence, below).
    lines, stamped, i = [], [], 0
    for b in A["beats"]:
        toks = b["line"].split()
        said = b.get("recorded", b["line"]).split()
        if [norm(t) for t in said[:len(toks)]] != [norm(t) for t in toks]:
            sys.exit(f"beat {b['id']}: its line must be the start of what was recorded")
        seg = words[i:i + len(said)]
        i += len(said)
        if len(seg) != len(said):
            sys.exit(f"beat {b['id']}: the take has fewer words than the script")
        off = [(t, w["text"]) for t, w in zip(said, seg) if norm(t) != norm(w["text"])]
        if off:
            print(f"  beat {b['id']}: script and take differ on {off}")
        lines.append((toks, seg[:len(toks)]))
        stamped.append((seg[0]["start"], seg[len(toks) - 1]["end"], True))
        if len(said) > len(toks):
            stamped.append((seg[len(toks)]["start"], seg[-1]["end"], False))    # recorded, left out
    if i != len(words):
        sys.exit(f"the take has {len(words) - i} words more than the script")

    with tempfile.TemporaryDirectory() as tmp:
        take = os.path.join(tmp, "take.wav")
        fast = os.path.join(tmp, "fast.wav")
        for path, filt in ((take, "anull"), (fast, f"atempo={sp}")):
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", os.path.join(d, a.take), "-filter:a", filt,
                            "-ac", "1", "-ar", "44100", "-c:a", "pcm_s16le", path], check=True)
        sr, x = read_wav(take)
        _, src = read_wav(fast)

    # Where each line really starts and stops in the take. Word stamps can be
    # a tenth of a second off, and where the narrator runs lines together the
    # silence between them is shorter than that, so cutting by the stamps
    # clipped a sliver of the next line onto the end of this one. The cut goes
    # in the silence the audio actually has.
    spans = [sp for sp, (_, _, kept) in zip(speech_spans(x, sr, [st[:2] for st in stamped]), stamped) if kept]

    # Lay the voice out first: line after line, `gap` (plus the beat's hold)
    # apart. Then each beat's picture runs from just before its line to just
    # before the next. A beat whose film or screens can't go that fast keeps
    # its minimum, and the next line starts up to `jcut` before the cut
    # rather than waiting in silence.
    rate = {"film": a.max_film, "insert": a.max_insert}
    n = len(lines)
    V, P, N = [a.lead], [0], []                       # line starts (s), beat starts (frames), lengths
    for k, b in enumerate(A["beats"]):
        dur = (spans[k]["off"] - spans[k]["on"]) / sp
        parts = parts_of(b)
        need = math.ceil(sum((e - s) / rate[kind] for kind, s, e in parts) - 1e-6)
        end = V[k] + dur
        if k + 1 < n:
            natural = end + a.gap + b.get("hold", 0.0)
            N.append(max(round((natural - a.lead) * fps) - P[k], need))
            P.append(P[k] + N[k])
            V.append(max(natural, P[k + 1] / fps + a.lead - a.jcut))
        else:
            N.append(max(round((end + b.get("hold", 0.0)) * fps) - P[k], need))
    total = P[-1] + N[-1]

    beats = []
    for k, b in enumerate(A["beats"]):
        knots, frames = fit_parts(parts_of(b), N[k], rate)
        assert frames == N[k], (b["id"], frames, N[k])
        start = P[k] + 1                                 # story frames count from 1
        nb = {key: v for key, v in b.items() if key not in ("start", "frames", "inserts", "hold")}
        nb.update(start=start, frames=frames, map=knots, inserts=[])
        for ins in b["inserts"]:
            o0 = ins["start"] - b["start"]
            n0, n1 = remap(knots, o0), remap(knots, o0 + ins["frames"])
            nb["inserts"].append(dict(ins, start=start + round(n0), frames=round(n1) - round(n0),
                                      sceneFrames=ins["frames"]))
        beats.append(nb)
        early = P[k] / fps + a.lead - V[k]
        print(f"  beat {b['id']:2d}: {b['frames']:3d} -> {frames:3d} frames  line {V[k]:5.2f}s"
              f" + {(spans[k]['off'] - spans[k]['on']) / sp:4.2f}s"
              + (f"  starts {early:.2f}s before its cut" if early > 0.01 else ""))

    new = {b["id"]: b for b in beats}

    def where(f):
        """An authored story frame, on the fitted timeline."""
        for b in A["beats"]:
            if b["start"] <= f < b["start"] + b["frames"] or b is A["beats"][-1]:
                nb = new[b["id"]]
                return nb["start"] + remap(nb["map"], f - b["start"])

    # Caption words (Remotion frames) and where each line's audio goes.
    cap, clips = [], []
    for k, (toks, seg) in enumerate(lines):
        w0 = seg[0]["start"]
        for t, w in zip(toks, seg):
            cap.append({"text": t, "start": round((V[k] + (w["start"] - w0) / sp) * fps)})
        end = V[k] + (spans[k]["off"] - spans[k]["on"]) / sp
        clear = min(end + 0.15, V[k + 1]) if k + 1 < n else end + 0.3
        cap.append({"text": None, "start": round(clear * fps)})
        clips.append({"beat": A["beats"][k]["id"], "at": round(V[k], 3), **spans[k]})

    # Overlays: through the time map; a name tag starts on its spoken name.
    overlays = []
    for o in A["overlays"]:
        s, e = where(o["start"]), where(o["start"] + o["frames"])
        ov = dict(o, start=round(s), frames=round(e) - round(s))
        if o["kind"] == "tag":
            key = norm(o["title"])
            for c in cap:
                if c["text"] and norm(c["text"]).startswith(key) and abs(c["start"] + 1 - s) < 4 * fps:
                    ov["start"] = c["start"] + 1 - 2
                    ov["frames"] = max(round(e) - ov["start"], 36)
                    break
        overlays.append(ov)
    tags = sorted((o for o in overlays if o["kind"] == "tag"), key=lambda o: o["start"])
    for t1, t2 in zip(tags, tags[1:]):               # one tag at a time
        t1["frames"] = min(t1["frames"], t2["start"] - t1["start"])
    for o in overlays:
        if o["kind"] == "endcard":
            o["frames"] = total + 1 - o["start"]

    S = dict(A, totalFrames=total, beats=beats, overlays=overlays,
             fitted={"take": a.take, "speed": sp, "gap": a.gap, "lead": a.lead, "jcut": a.jcut})
    json.dump(S, open(os.path.join(d, "story.json"), "w"), indent=1)
    json.dump({"take": a.take, "speed": sp, "words": cap, "clips": clips},
              open(os.path.join(d, "voice.json"), "w"), indent=1)

    # The narration track: each line cut from the sped-up take, inside the
    # silence around it, and placed.
    out = array.array("h", bytes(2 * math.ceil(total / fps * sr)))
    fade = int(0.008 * sr)
    for c in clips:
        a0 = int((c["on"] - c["pre"]) / sp * sr)
        a1 = min(len(src), int((c["off"] + c["post"]) / sp * sr))
        at = int((c["at"] - c["pre"] / sp) * sr)
        piece = src[a0:a1]
        for j in range(min(fade, len(piece) // 2)):
            g = j / fade
            piece[j] = int(piece[j] * g)
            piece[-1 - j] = int(piece[-1 - j] * g)
        m = min(len(piece), len(out) - at)
        out[at:at + m] = piece[:m]
    with tempfile.TemporaryDirectory() as tmp:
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
    print("insert frames (for --skip, if they are ever drawn over the film again): " + ";".join(skip))


if __name__ == "__main__":
    main()
