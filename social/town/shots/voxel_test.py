"""Test shot: the three agent mascots as voxel toys, next to an R6 for scale.

  1-60    3/4 view: idle, then flying (lifted off the ground) from 41
  61-120  straight on (the sprites as drawn): idle, then flying from 101

The test is landscape so the whole line-up fits; story shots stay portrait.

Run from social/town:
  ./render.sh shots/voxel_test.py --stills 10,50,70,110 --scale 50
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from lib import stage                          # noqa: E402
from lib.kit import box, plastic               # noqa: E402
from lib.rig import R6                         # noqa: E402
from lib.voxel import Mascot                   # noqa: E402

NAME = "voxel_test"
FRAMES = 120
HEIGHT = 4.0          # each bird, feet to the top of its standing pose
LIFT = 1.6            # how high they fly

opts = stage.args()
stage.reset()
s = stage.setup(FRAMES, samples=opts.samples)
s.render.resolution_x, s.render.resolution_y = 1920, 1080
stage.sky()
stage.sun()
box("ground", (80, 50, 1), (0, 6, -0.5), plastic("ground", (200, 200, 196)), round=0)

hero = R6("hero")
hero.root.location = (-9.5, 0, 0)

birds = [
    Mascot("talon", "talon", height=HEIGHT, loc=(-3.6, 0, 0)),
    Mascot("poise", "poise", height=HEIGHT, loc=(1.6, 0, 0)),
    Mascot("beaker", "beaker", height=HEIGHT, loc=(7.2, 0, 0)),
]
for i, b in enumerate(birds):
    x = b.root.location.x
    b.play("idle", 1, 40, offset=i * 3)
    b.play("flying", 41, 60, offset=i)
    b.play("idle", 61, 100, offset=i * 3)
    b.play("flying", 101, FRAMES, offset=i)
    stage.move(b.root, [(40, (x, 0, 0)), (44, (x, 0, LIFT)), (60, (x, 0, LIFT)),
                        (61, (x, 0, 0)), (100, (x, 0, 0)), (104, (x, 0, LIFT))])

three_q, three_q_t = stage.camera("cam_34", fov=30)
three_q.location = (10, -21, 7.5)
three_q_t.location = (-0.6, 0, 2.0)

front, front_t = stage.camera("cam_front", fov=26)
front.location = (-1.0, -30, 2.8)
front_t.location = (-1.0, 0, 2.6)

stage.cut(1, three_q)
stage.cut(61, front)

stage.render(NAME, opts)
