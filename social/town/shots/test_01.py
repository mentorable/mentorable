"""Test shot: three cuts that exercise the kit, with no story yet.

  1-60    aerial over the street, the character walking in the distance
  61-150  medium-wide on the sidewalk: walks in, stops, turns to camera, talks
  151-240 chest-up close-up, slow push-in: talks, gestures, blinks

Run from social/town:
  ./render.sh shots/test_01.py --stills 30,85,120,190 --scale 50
  ./render.sh shots/test_01.py            # out/test_01/test_01.mp4
"""

import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from lib import stage                                    # noqa: E402
from lib.motion import limb_swing, mouth_track, ramp, window  # noqa: E402
from lib.rig import R6                                   # noqa: E402
from lib.town import SIDEWALK_TOP, street                # noqa: E402

NAME = "test_01"
FRAMES = 240
FPS = stage.FPS

WALK_FROM, WALK_TO, STOP = -26.0, 0.0, 98    # x on the sidewalk, frame he arrives
TURN = (100, 106)                            # frames to turn and face the camera
TALK = [(118, 146), (160, 222)]
GESTURE = (170, 212)
BLINKS = [112, 188, 230]

opts = stage.args()
stage.reset()
stage.setup(FRAMES, samples=opts.samples)
stage.sky()
stage.sun()
street()
hero = R6("hero")


def talking(f):
    return max(window(f, a, b, 4, 6) for a, b in TALK)


for f in range(1, FRAMES + 1):
    t = (f - 1) / FPS
    x = WALK_FROM + (WALK_TO - WALK_FROM) * min(f - 1, STOP - 1) / (STOP - 1)
    walking = 1 - ramp(f, STOP - 2, STOP + 5)
    r_arm, l_arm, r_leg, l_leg = limb_swing(t, walking)
    g = window(f, *GESTURE, 6, 8)
    k = talking(f)
    hero.key(f, {
        "pos": (x, 0, SIDEWALK_TOP),
        "yaw": math.pi / 2 * (1 - ramp(f, *TURN)),
        "r_arm": r_arm - 0.35 * g,
        "r_arm_out": 0.3 * g,
        "l_arm": l_arm,
        "r_leg": r_leg,
        "l_leg": l_leg,
        "head": (0.05 * math.sin(2 * math.pi * f / 14) * k - 0.03 * k,
                 0.0,
                 0.08 * math.sin(2 * math.pi * f / 50) * k),
    })

hero.key_face(1, blink=False, mouth=0)
for b in BLINKS:
    hero.key_face(b, blink=True)
    hero.key_face(b + 3, blink=False)
for f, shape in sorted(mouth_track(TALK, FPS).items()):
    hero.key_face(f, mouth=shape)
hero.finish()

aerial, aerial_t = stage.camera("cam_aerial", fov=60)
stage.move(aerial, [(1, (26, -8, 16)), (60, (21, -8, 14.5))])     # down the street, he walks towards us
stage.move(aerial_t, [(1, (-14, 0, 2.5)), (60, (-10, 0, 2.5))])

walk, walk_t = stage.camera("cam_walk", fov=55)
stage.move(walk, [(61, (-6, -12, 3.6)), (100, (0, -12, 3.6))])
stage.move(walk_t, [(61, (-8, 0, 3.0)), (100, (0, 0, 3.0))])

close, close_t = stage.camera("cam_close", fov=45)
stage.move(close, [(151, (0.4, -8, 4.8)), (240, (0.2, -6.8, 4.7))])
stage.move(close_t, [(151, (0, 0, 3.9))])

stage.cut(1, aerial)
stage.cut(61, walk)
stage.cut(151, close)

stage.render(NAME, opts)
