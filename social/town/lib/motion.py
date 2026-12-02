"""Motion as pure functions of time, so every render is the same.

The walk follows Roblox's classic R6 Animate script: every limb swings on one
sine wave (amplitude 1 rad, 9 rad/s), arms against legs. R6 joints turn at a
capped speed, which squares off the swing and gives the stiff, toy-like gait.
`stiff` imitates that cap.
"""

import math
import random

WALK_AMP = 0.85      # radians; the R6 Animate script asks for 1, the speed cap stops short of it
WALK_RATE = 9.0      # radians per second, ditto
IDLE_AMP = 0.1
IDLE_RATE = 1.0


def stiff(x, k=1.3):
    return math.tanh(k * x) / math.tanh(k)


def clamp01(x):
    return max(0.0, min(1.0, x))


def smooth(x):
    x = clamp01(x)
    return x * x * (3 - 2 * x)


def ramp(f, start, end):
    """0 before start, 1 after end, smooth in between."""
    if end <= start:
        return 1.0 if f >= end else 0.0
    return smooth((f - start) / (end - start))


def window(f, start, end, ease_in=4, ease_out=6):
    """1 between start and end, easing in and out."""
    return ramp(f, start - ease_in, start) * (1 - ramp(f, end, end + ease_out))


def limb_swing(t, amount):
    """Returns (r_arm, l_arm, r_leg, l_leg) for walking with weight `amount`
    plus the idle sway with the rest. t in seconds."""
    walk = WALK_AMP * stiff(math.sin(WALK_RATE * t)) * amount
    idle = IDLE_AMP * math.sin(IDLE_RATE * t) * (1 - amount)
    return (-walk - idle, walk - idle, walk, -walk)


def mouth_track(spans, fps, seed=7):
    """Placeholder lip flap for frames inside spans [(start, end), ...]: a new
    mouth shape every 2 to 4 frames, like syllables. Returns {frame: 0|1|2}.
    Replace with shapes read off the voice track once there is one."""
    rng = random.Random(seed)
    keys = {}
    for start, end in spans:
        f = start
        while f < end:
            keys[f] = rng.choice((1, 2, 2, 1, 0))
            f += rng.randint(2, 4)
        keys[end] = 0
    return keys
