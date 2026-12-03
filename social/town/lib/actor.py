"""Actors: an R6 plus a timeline of actions, baked to keys.

Each action covers a frame range. Moves (walk, turn, sit, stand) change where
the actor is and stay changed afterwards; gestures (talk, point, clap...)
ease in and out and leave nothing behind. Every frame is computed by
replaying the actions in order from the actor's starting state, so a pose is
a pure function of the frame number and renders always repeat.

    theo = Actor(R6("theo", ...), pos=(0, 0, 0.25), yaw=0)
    theo.walk(10, 60, to=(8, 0, 0.25))
    theo.turn(62, yaw=0)
    theo.talk(70, 130)
    theo.gesture(90, 120, "point")
    theo.bake(1, 200)            # keys every frame from 1 to 200

Only the frames an actor is seen in need baking; keys hold either side.
"""

import math
import random

from .motion import IDLE_AMP, IDLE_RATE, WALK_AMP, WALK_RATE, smooth, stiff
from .rig import SEAT

FPS = 30
EASE = 5      # frames a gesture takes to come in and go out


def _lerp(a, b, u):
    return a + (b - a) * u


def _lerp3(a, b, u):
    return tuple(_lerp(x, y, u) for x, y in zip(a, b))


def _angle_to(a, b):
    """The yaw that makes an R6 at a face towards b (it faces -Y at yaw 0)."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    return math.atan2(dx, -dy)


def _wrap(a, target):
    """target, moved by whole turns to sit nearest to a."""
    while target - a > math.pi:
        target -= 2 * math.pi
    while target - a < -math.pi:
        target += 2 * math.pi
    return target


def _window(f, f0, f1, ease=EASE):
    if f < f0 - ease or f > f1 + ease:
        return 0.0
    w_in = smooth((f - (f0 - ease)) / ease) if ease else 1.0
    w_out = 1 - smooth((f - f1) / ease) if ease else 1.0
    return min(w_in, w_out, 1.0)


# Gestures: joint targets (blended in with the window) and oscillations
# (added on top). t is seconds since the gesture began.
def _g_point(t):
    return {"r_arm": -1.45, "r_arm_out": 0.15}, {}


def _g_laugh(t):
    return ({"lean": -0.12, "r_arm": -0.5, "l_arm": -0.5, "r_arm_out": -0.25, "l_arm_out": -0.25},
            {"head_x": -0.12 + 0.06 * math.sin(t * 22), "lean": 0.05 * math.sin(t * 22)})


def _g_point_laugh(t):
    target, osc = _g_laugh(t)
    target.update({"r_arm": -1.45, "r_arm_out": 0.15})
    return target, osc


def _g_shake(t):
    return {}, {"head_z": 0.28 * math.sin(t * 9)}


def _g_nod(t):
    return {}, {"head_x": 0.12 * max(0.0, math.sin(t * 8))}


def _g_clap(t):
    s = 0.5 + 0.5 * math.sin(t * 22)
    return {"r_arm": -1.3, "l_arm": -1.3}, {"r_arm_out": -0.35 * s, "l_arm_out": -0.35 * s}


def _g_raise_hand(t):
    return {"r_arm": -2.95, "r_arm_out": 0.08}, {}


def _g_hold_up(t):
    return {"r_arm": -1.35, "r_arm_out": -0.12}, {}


def _g_hold_both(t):
    return {"r_arm": -1.2, "l_arm": -1.2, "r_arm_out": -0.3, "l_arm_out": -0.3}, {}


def _g_cross_arms(t):
    return {"r_arm": -1.15, "l_arm": -1.15, "r_arm_out": -0.42, "l_arm_out": -0.42}, {}


def _g_type(t):
    return ({"r_arm": -1.25, "l_arm": -1.25, "r_arm_out": -0.15, "l_arm_out": -0.15, "head_x": 0.18},
            {"r_arm": 0.05 * math.sin(t * 30), "l_arm": 0.05 * math.sin(t * 30 + 1.7)})


def _g_phone(t):
    return {"r_arm": -1.5, "l_arm": -1.5, "r_arm_out": 0.42, "l_arm_out": 0.42, "head_x": 0.22}, {}


def _g_drink(t):
    return {"lean": 0.32, "head_x": 0.25, "r_arm": -0.7}, {}


def _g_dance(t):
    s = math.sin(t * 9)
    return ({"r_arm": -2.6, "l_arm": -2.6},
            {"r_arm": 0.5 * s, "l_arm": -0.5 * s, "yaw": 0.25 * s, "z": 0.25 * abs(math.sin(t * 9))})


def _g_cheer(t):
    return {"r_arm": -2.9, "l_arm": -2.9, "r_arm_out": 0.25, "l_arm_out": 0.25}, {"z": 0.5 * abs(math.sin(t * 7))}


def _g_talk_hands(t):
    return {"r_arm": -0.5, "r_arm_out": 0.18}, {"r_arm": 0.12 * math.sin(t * 5)}


def _g_tap(t):
    return {"r_arm": -0.9}, {"r_arm": 0.25 * max(0.0, math.sin(t * 10))}


def _g_look_down(t):
    return {"head_x": 0.35}, {}


def _g_thumbs_up(t):
    return {"r_arm": -1.25, "r_arm_out": 0.1}, {}


def _g_shrug(t):
    return {"r_arm_out": 0.35, "l_arm_out": 0.35, "r_arm": -0.3, "l_arm": -0.3, "head_x": 0.1}, {}


def _g_sad(t):
    return {"head_x": 0.3, "lean": 0.05}, {}


GESTURES = {name[3:]: fn for name, fn in globals().items() if name.startswith("_g_")}
MOUTH_FOR = {"laugh": "big", "point_laugh": "big", "cheer": "big", "sad": "frown", "shake": "flat"}


class Actor:
    def __init__(self, rig, pos, yaw=0.0, seed=None, blinks=True):
        self.rig = rig
        self.start = {"pos": tuple(pos), "yaw": yaw, "sit": False}
        self.moves = []        # (f0, f1, kind, kw)
        self.gestures = []     # (f0, f1, name, kw)
        self.face = {}         # frame -> {"mouth":..., "blink":...}
        self.talks = []        # (f0, f1)
        self.rng = random.Random(seed if seed is not None else rig.name)
        self.blinks = blinks

    # ── moves ────────────────────────────────────────────────────────────────
    def walk(self, f0, f1, to, face=None):
        """Walk in a straight line to `to`, arriving at f1. face: a yaw to
        turn to on arrival, or a point to face."""
        self.moves.append((f0, f1, "walk", {"to": tuple(to), "face": face}))
        return self

    def turn(self, f, yaw=None, towards=None, frames=6):
        self.moves.append((f, f + frames, "turn", {"yaw": yaw, "towards": towards}))
        return self

    def place(self, f, pos, yaw=None):
        """Jump to a new spot at frame f (between cuts)."""
        self.moves.append((f, f, "place", {"pos": tuple(pos), "yaw": yaw}))
        return self

    def sit(self, f, seat, yaw=None):
        """Sit on a seat whose top centre is `seat`, from frame f."""
        pos = (seat[0], seat[1], seat[2] - SEAT)
        self.moves.append((f, f, "sit", {"pos": pos, "yaw": yaw}))
        return self

    def stand(self, f, pos):
        self.moves.append((f, f, "stand", {"pos": tuple(pos)}))
        return self

    # ── gestures and face ────────────────────────────────────────────────────
    def gesture(self, f0, f1, name, ease=EASE):
        self.gestures.append((f0, f1, name, {"ease": ease}))
        if name in MOUTH_FOR:
            self.mouth(f0, MOUTH_FOR[name])
            self.mouth(f1 + ease, "smile")
        return self

    def mouth(self, f, shape):
        self.face.setdefault(f, {})["mouth"] = shape
        return self

    def talk(self, f0, f1, nod=True, rest="smile"):
        """Flap the mouth like syllables and nod a little while talking."""
        self.talks.append((f0, f1, nod))
        f = f0
        while f < f1:
            self.mouth(f, self.rng.choice(("small", "big", "big", "small", "smile")))
            f += self.rng.randint(2, 4)
        self.mouth(f1, rest)
        return self

    def blink(self, f):
        self.face.setdefault(f, {})["blink"] = True
        self.face.setdefault(f + 3, {})["blink"] = False
        return self

    # ── evaluation ───────────────────────────────────────────────────────────
    def _state(self, f):
        s = dict(self.start)
        s["walking"] = 0.0
        for f0, f1, kind, kw in sorted(self.moves, key=lambda m: m[0]):
            if f < f0:
                break
            if kind == "walk":
                frm = s["pos"]
                head = _angle_to(frm, kw["to"]) if kw["to"][:2] != frm[:2] else s["yaw"]
                head = _wrap(s["yaw"], head)
                u = min(1.0, (f - f0) / max(1, f1 - f0))
                s["pos"] = _lerp3(frm, kw["to"], u)
                s["yaw"] = _lerp(s["yaw"], head, smooth((f - f0) / 5))
                s["walking"] = 1.0 if f <= f1 else max(0.0, 1 - (f - f1) / 6)
                s["walk_t0"] = f0
                if f > f1 and kw["face"] is not None:
                    face = kw["face"]
                    target = _angle_to(s["pos"], face) if isinstance(face, tuple) else face
                    s["yaw"] = _lerp(s["yaw"], _wrap(s["yaw"], target), smooth((f - f1) / 6))
            elif kind == "turn":
                target = kw["yaw"] if kw["yaw"] is not None else _angle_to(s["pos"], kw["towards"])
                s["yaw"] = _lerp(s["yaw"], _wrap(s["yaw"], target), smooth((f - f0) / max(1, f1 - f0)))
            elif kind == "place":
                s["pos"] = kw["pos"]
                s["walking"] = 0.0
                if kw["yaw"] is not None:
                    s["yaw"] = kw["yaw"]
            elif kind == "sit":
                s["pos"], s["sit"], s["walking"] = kw["pos"], True, 0.0
                if kw["yaw"] is not None:
                    s["yaw"] = kw["yaw"]
            elif kind == "stand":
                s["pos"], s["sit"] = kw["pos"], False
        return s

    def pose(self, f):
        s = self._state(f)
        t = f / FPS
        tw = (f - s.get("walk_t0", 0)) / FPS
        walk = WALK_AMP * stiff(math.sin(WALK_RATE * tw)) * s["walking"]
        idle = IDLE_AMP * math.sin(IDLE_RATE * t + sum(map(ord, self.rig.name)) % 7) * (1 - s["walking"])
        p = {"r_arm": -walk - idle, "l_arm": walk - idle, "r_leg": walk, "l_leg": -walk,
             "r_arm_out": 0.0, "l_arm_out": 0.0, "lean": 0.0, "head_x": 0.0, "head_y": 0.0, "head_z": 0.0,
             "yaw": 0.0, "z": 0.0}
        if s["sit"]:
            p["r_leg"] = p["l_leg"] = -math.pi / 2
        for f0, f1, nod in self.talks:
            w = _window(f, f0, f1, 6)
            if w and nod:
                p["head_x"] += w * (0.05 * math.sin(2 * math.pi * f / 14) - 0.02)
                p["head_z"] += w * 0.07 * math.sin(2 * math.pi * f / 50)
        for f0, f1, name, kw in self.gestures:
            w = _window(f, f0, f1, kw["ease"])
            if not w:
                continue
            target, osc = GESTURES[name]((f - f0) / FPS)
            for k, v in target.items():
                p[k] = _lerp(p[k], v, w)
            for k, v in osc.items():
                p[k] += v * w
        x, y, z = s["pos"]
        return {"pos": (x, y, z + p["z"]), "yaw": s["yaw"] + p["yaw"], "lean": p["lean"],
                "r_arm": p["r_arm"], "l_arm": p["l_arm"], "r_leg": p["r_leg"], "l_leg": p["l_leg"],
                "r_arm_out": p["r_arm_out"], "l_arm_out": p["l_arm_out"],
                "head": (p["head_x"], p["head_y"], p["head_z"])}

    def bake(self, ranges):
        """ranges: [(f0, f1), ...] the frames this actor is seen in."""
        frames = sorted({f for a, b in ranges for f in range(a, b + 1)})
        for f in frames:
            self.rig.key(f, self.pose(f))
        if self.blinks:
            for a, b in ranges:
                f = a + self.rng.randint(10, 60)
                while f < b - 4:
                    if f not in self.face:
                        self.blink(f)
                    f += self.rng.randint(70, 130)
        self.rig.key_face(1, blink=False, mouth="smile")
        for f in sorted(self.face):
            self.rig.key_face(max(1, f), **self.face[f])
        self.rig.finish()
