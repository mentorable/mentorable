"""Fit an already rendered film to the story's current timing, without Blender.

build.py renders the film at the timing story.json had then, and leaves a
record next to the MP4 (out/<name>/render.json): each beat's start, length
and time map, and the phone screen's corners on every app-screen frame. When
the voice fit changes afterwards (a new speed or new pauses), this maps the
footage onto the new timing instead of rendering it again:

  - each new frame shows the authored moment it stands for, found through the
    new beat's map and then the rendered beat's map, so a beat that got longer
    plays its footage slower and one that got shorter plays it faster;
  - a frame that falls between two rendered frames blends them, unless a cut
    lies between them (found from ffmpeg's scene score), where it takes the
    nearer one, so no two shots are ever mixed;
  - app-screen frames come only from tracked phone frames and the rest only
    from untracked ones, so the app is never drawn on the wrong shot;
  - the phone track is carried over, blended the same way.

It writes the film Remotion plays (public/town/<name>.mp4) and
phone_track.json (story frames of the current timing). For an overlay marked
`findScreen` (story 003's end card, which puts the website on the phone Theo
holds up), it also finds the glowing phone screen in those frames of the new
film and writes held_phone.json. With unchanged timing
it is a straight copy. Slowing footage much below 0.8x starts to show (the
blends soften motion); it warns, and a new render is better past that.

Run from social/town:
  python3 scripts/retime_film.py stories/003-the-transcript \\
      --film out/story003/story003.mp4 --out ../public/town/story003.mp4
"""

import argparse
import json
import math
import os
import re
import shutil
import subprocess
import sys

from PIL import Image, ImageChops

CUT = 0.1          # ffmpeg scene score above which two frames are different shots


def remap(knots, x):
    for (x0, y0), (x1, y1) in zip(knots, knots[1:]):
        if x <= x1:
            return y0 + (x - x0) * (y1 - y0) / (x1 - x0) if x1 > x0 else y0
    (x0, y0), (x1, y1) = knots[-2], knots[-1]
    return y1 + (x - x1) * (y1 - y0) / (x1 - x0)


def invert(knots):
    return [[b, a] for a, b in knots]


def cuts_in(film, tmp):
    """Frames i where a new shot starts (a cut between i - 1 and i), 0-based."""
    meta = os.path.join(tmp, "scene.txt")
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", film, "-vf",
                    f"scale=270:480,select='gte(scene,0)',metadata=print:file={meta}", "-f", "null", "-"], check=True)
    txt = open(meta).read()
    scores = [float(m) for m in re.findall(r"lavfi.scene_score=([\d.]+)", txt)]
    return {i for i, s in enumerate(scores) if s > CUT and i > 0}


def plan(render, story, cuts):
    """For every frame of the new timing: (a, b, t), blend rendered frames a and
    b (0-based) by t, plus the phone corners if it is an app-screen frame."""
    old = {b["id"]: b for b in render["beats"]}
    tracked = {int(k) - 1: v for k, v in render["phone"].items()}
    in_insert = set()
    for b in story["beats"]:
        for ins in b["inserts"]:
            in_insert.update(range(ins["start"] - 1, ins["start"] - 1 + ins["frames"]))
    frames, fixes, rates = [], 0, []
    for nb in story["beats"]:
        ob = old[nb["id"]]
        lo, hi = ob["start"] - 1, ob["start"] - 1 + ob["frames"] - 1     # this beat's rendered frames
        back = invert(nb["map"])
        prev = None
        for y in range(nb["frames"]):
            o = remap(ob["map"], remap(back, y))
            if prev is not None:                              # (before the clamp below, which only trims a beat's last frame)
                rates.append(lo + o - prev)
            prev = lo + o
            s = min(max(lo + o, lo), hi)
            a = math.floor(s)
            t = s - a
            b = min(a + 1, hi)
            if t < 1e-3 or b == a:                            # on a rendered frame (or the beat's last)
                b = a
                t = 0.0
            elif b in cuts:                                   # a cut between a and b: no blend
                a = b = a if t < 0.5 else b
                t = 0.0
            want = (nb["start"] - 1 + y) in in_insert
            if (a in tracked) != want or (b in tracked) != want:
                pool = [i for i in range(lo, hi + 1) if (i in tracked) == want]
                if not pool:
                    sys.exit(f"beat {nb['id']}: no rendered frame {'with' if want else 'without'} the phone to show")
                a = b = min(pool, key=lambda i: abs(i - s))
                t = 0.0
                fixes += 1
            corners = None
            if want:
                ca, cb = tracked[a], tracked[b]
                corners = [[round(p + (q - p) * t, 2) for p, q in zip(pa, pb)] for pa, pb in zip(ca, cb)]
            frames.append((a, b, t, corners))
    return frames, fixes, rates


def find_screens(film, W, H, ranges, region=(150, 1000, 930, 1920), bright=232):
    """The glowing phone screen in each frame of `ranges` (story frames, inclusive):
    the box around the near-white pixels in `region` (the lower middle of the
    frame, where a held phone sits), as four corners."""
    want = sorted({f for a, b in ranges for f in range(a, b + 1)})
    if not want:
        return {}
    dec = subprocess.Popen(["ffmpeg", "-loglevel", "error", "-i", film, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                           stdout=subprocess.PIPE)
    out, size, f = {}, W * H * 3, 0
    try:
        while f < want[-1]:
            buf = dec.stdout.read(size)
            if len(buf) < size:
                break
            f += 1                                        # story frames count from 1
            if f not in want:
                continue
            r, g, b = Image.frombytes("RGB", (W, H), buf).split()
            lit = ImageChops.darker(r, ImageChops.darker(g, b)).crop(region).point(lambda v: 255 if v > bright else 0)
            box = lit.getbbox()
            if box:
                x0, y0, x1, y1 = box[0] + region[0], box[1] + region[1], box[2] + region[0], box[3] + region[1]
                out[str(f)] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
    finally:
        dec.stdout.close()
        dec.wait()
    missing = len(want) - len(out)
    if missing:
        print(f"  warning: no phone screen found on {missing} of {len(want)} frames")
    return out


def main():
    p = argparse.ArgumentParser()
    p.add_argument("story_dir")
    p.add_argument("--film", required=True, help="the Blender MP4 (its render.json beside it)")
    p.add_argument("--out", required=True, help="the film Remotion plays")
    a = p.parse_args()

    d = a.story_dir
    story = json.load(open(os.path.join(d, "story.json")))
    render = json.load(open(os.path.join(os.path.dirname(a.film), "render.json")))
    W, H = render["size"]
    same = [(b["id"], b["start"], b["frames"], b["map"]) for b in render["beats"]] == \
           [(b["id"], b["start"], b["frames"], b["map"]) for b in story["beats"]]

    tmp = os.path.join(os.path.dirname(os.path.abspath(a.out)), ".retime")
    os.makedirs(tmp, exist_ok=True)
    try:
        cuts = set() if same else cuts_in(a.film, tmp)
        frames, fixes, rates = plan(render, story, cuts)
        slow = min(rates) if rates else 1.0
        print(f"{render['totalFrames']} rendered frames -> {len(frames)}; {len(cuts)} cuts; "
              f"footage plays at {slow:.2f}x to {max(rates) if rates else 1.0:.2f}x; {fixes} frames snapped to the right shot")
        if slow < 0.8:
            print(f"  warning: some footage is slowed to {slow:.2f}x; past 0.8x a new render looks better")

        if same:
            shutil.copyfile(a.film, a.out)
        else:
            dec = subprocess.Popen(["ffmpeg", "-loglevel", "error", "-i", a.film, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
                                   stdout=subprocess.PIPE)
            enc = subprocess.Popen(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
                                    "-s", f"{W}x{H}", "-r", str(story["fps"]), "-i", "-", "-c:v", "libx264", "-crf", "16",
                                    "-pix_fmt", "yuv420p", "-movflags", "+faststart", a.out], stdin=subprocess.PIPE)
            size, cache, read = W * H * 3, {}, 0

            def frame(i):
                nonlocal read
                while read <= i:
                    buf = dec.stdout.read(size)
                    if len(buf) < size:
                        sys.exit(f"the film ended at frame {read}")
                    cache[read] = Image.frombytes("RGB", (W, H), buf)
                    read += 1
                return cache[i]

            for fa, fb, t, _ in frames:
                img = frame(fa) if t == 0 else Image.blend(frame(fa), frame(fb), t)
                enc.stdin.write(img.tobytes())
                for k in [k for k in cache if k < fa]:
                    del cache[k]
            enc.stdin.close()
            enc.wait()
            dec.stdout.close()
            dec.wait()
            if enc.returncode:
                sys.exit("encoding failed")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    held = [(o["start"], o["start"] + o["frames"] - 1) for o in story["overlays"] if o.get("findScreen")]
    if held:
        screens = find_screens(a.out, W, H, held)
        with open(os.path.join(d, "held_phone.json"), "w") as fh:     # one frame per line
            rows = [f"  {json.dumps(k)}: {json.dumps(screens[k])}" for k in sorted(screens, key=int)]
            fh.write('{"note": "the glowing screen of the phone Theo holds up, found in the retimed film by '
                     'scripts/retime_film.py (story frames)", "frames": {\n' + ",\n".join(rows) + "\n}}\n")
        print(f"found the held phone's screen on {len(screens)} frames -> held_phone.json")

    track = {str(i + 1): c for i, (_, _, _, c) in enumerate(frames) if c}
    with open(os.path.join(d, "phone_track.json"), "w") as fh:          # one frame per line
        rows = [f"  {json.dumps(k)}: {json.dumps(track[k])}" for k in sorted(track, key=int)]
        fh.write('{"size": [%d, %d], "corners": "top-left, top-right, bottom-right, bottom-left", "frames": {\n' % (W, H)
                 + ",\n".join(rows) + "\n}}\n")
    print(f"wrote {a.out} and phone_track.json ({len(track)} phone frames)")


if __name__ == "__main__":
    main()
