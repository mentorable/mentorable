"""Story 003, "The transcript": every beat of SCRIPT.md, staged in Blender.

Timing comes from story.json (shared with the Remotion overlay). Times here are
in the authored seconds of story.authored.json; scripts/fit_voice.py fits the
beats to the recorded voice and writes story.json with a `map` per beat, which
F() follows, so re-timing never means editing this file. Frames that an
app-screen insert covers are still rendered, but nobody sees them.

Run from social/town:
  ./render.sh stories/003-the-transcript/build.py --stills 60,200 --scale 40
  ./render.sh stories/003-the-transcript/build.py --save          # the whole film
"""

import json
import math
import os
import random
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(os.path.dirname(HERE)))

import bpy                                                   # noqa: E402
from bpy_extras.object_utils import world_to_camera_view     # noqa: E402
from mathutils import Vector                                 # noqa: E402
from lib import sets, stage                                  # noqa: E402
from lib.actor import Actor                                  # noqa: E402
from lib.kit import box, cylinder, plastic                   # noqa: E402
from lib.rig import R6                                       # noqa: E402
from lib.town import SIDEWALK_TOP, street                    # noqa: E402

STORY = json.load(open(os.path.join(HERE, "story.json")))
BEAT = {b["id"]: b for b in STORY["beats"]}
TOTAL = STORY["totalFrames"]
FPS = STORY["fps"]


def remap(knots, x):
    """Authored frame offset in a beat -> fitted offset (piecewise linear)."""
    if not knots:
        return x
    for (x0, y0), (x1, y1) in zip(knots, knots[1:]):
        if x <= x1:
            return y0 + (x - x0) * (y1 - y0) / (x1 - x0) if x1 > x0 else y0
    (x0, y0), (x1, y1) = knots[-2], knots[-1]
    return y1 + (x - x1) * (y1 - y0) / (x1 - x0)


def F(n, sec=0.0):
    """The frame `sec` authored seconds into beat n, on the fitted timeline."""
    return BEAT[n]["start"] + round(remap(BEAT[n].get("map"), sec * FPS))


def END(n):
    return BEAT[n]["start"] + BEAT[n]["frames"] - 1


def R(n, a=0.0, b=None):
    return (F(n, a), END(n) if b is None else F(n, b) - 1)


PI = math.pi
FACE_PX, FACE_NX, FACE_PY = PI / 2, -PI / 2, PI     # yaws that face +X, -X, +Y (0 faces -Y)

# ── looks ────────────────────────────────────────────────────────────────────
THEO = dict(skin="skin_yellow", shirt=(13, 105, 172), pants=(164, 189, 71))          # the classic noob
THEO_LAB = dict(THEO, coat=((250, 250, 250), (13, 105, 172)), wear=("goggles",))
PRIYA = dict(skin=(198, 140, 100), pants=(60, 60, 80), coat=((250, 250, 250), (220, 90, 120)),
             hair="long", hair_color=(30, 22, 20), medals=1)
JAKE = dict(skin=(240, 200, 170), shirt=(40, 150, 90), arms=(40, 150, 90), pants=(70, 70, 80),
            hair="swoop", hair_color=(200, 150, 60), medals=3)
AVA = dict(skin=(150, 100, 70), coat=((30, 40, 80), (245, 245, 245)), pants=(30, 40, 80),
           hair="bun", hair_color=(40, 25, 20), wear=("tie",))
MUM = dict(skin="skin_yellow", shirt=(230, 120, 150), arms=(230, 120, 150), pants=(70, 80, 120),
           hair="bun", hair_color=(110, 70, 40))
DAD = dict(skin="skin_yellow", shirt=(120, 124, 132), arms=(120, 124, 132), pants=(190, 170, 130),
           hair="short", hair_color=(60, 40, 30), wear=("glasses",))
REYES = dict(skin=(190, 135, 100), coat=((130, 40, 60), (245, 245, 245)), pants=(40, 40, 50),
             hair="bun", hair_color=(70, 70, 74), wear=("glasses",))
SCIENTIST = dict(skin=(230, 190, 160), coat=((250, 250, 250), (90, 90, 120)), pants=(60, 60, 70),
                 hair="short", hair_color=(150, 150, 150), wear=("glasses",))
ANCHOR = dict(skin=(220, 170, 130), coat=((40, 70, 140), (245, 245, 245)), pants=(30, 30, 40),
              hair="short", hair_color=(30, 25, 20), wear=("tie",))

SKINS = [(245, 205, 48), (240, 200, 170), (198, 140, 100), (150, 100, 70), (230, 190, 160), (110, 75, 55)]
SHIRTS = [(200, 70, 60), (60, 120, 190), (90, 170, 110), (230, 190, 70), (150, 90, 190), (240, 240, 240), (60, 60, 70)]
PANTS = [(40, 52, 86), (70, 70, 80), (90, 70, 50), (30, 30, 34), (120, 130, 150)]
HAIRS = ["short", "long", "bun", "swoop", "cap", None]
HAIR_COLORS = [(30, 22, 20), (70, 45, 30), (200, 150, 60), (120, 60, 30), (40, 40, 60)]


def extra_look(seed, **over):
    r = random.Random(seed)
    look = dict(skin=r.choice(SKINS), shirt=r.choice(SHIRTS), pants=r.choice(PANTS),
                hair=r.choice(HAIRS), hair_color=r.choice(HAIR_COLORS))
    if r.random() < 0.5:
        look["arms"] = look["shirt"]
    look.update(over)
    return look


def actor(name, look, pos, yaw=0.0):
    return Actor(R6(name, pos, yaw, **look), pos=pos, yaw=yaw)


def bundle(name, build):
    """Run build() and parent everything it made to one new empty."""
    before = set(bpy.data.objects.keys())
    build()
    made = [o for o in bpy.data.objects if o.name not in before]
    root = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(root)
    for o in made:
        if o.parent is None:
            o.parent = root
    return root


def visible_only(obj, ranges):
    """Key obj (and its children) visible only on ranges [(f0, f1)]."""
    objs = [obj] + list(obj.children_recursive)
    hidden, f = [], 1
    for a, b in sorted(ranges):
        if a > f:
            hidden.append((f, a - 1))
        f = b + 1
    if f <= TOTAL:
        hidden.append((f, TOTAL))
    sets.hide_between(objs, hidden, TOTAL)


# ── build ────────────────────────────────────────────────────────────────────
opts = stage.args()
stage.reset()
stage.setup(TOTAL, samples=opts.samples)
light = stage.Lighting()
street()
labb = sets.water_lab_building()
sets.party()
sets.street_lamps_lit()
hall = sets.hallway()
home = sets.home()
bed = sets.bedroom()
lab = sets.lab()
office = sets.office()
dmap = sets.district_map()
board = sets.board_room()
news = sets.news_studio()
cam = stage.CameraRig()
actors = {}          # actor -> the set it is baked over

# ranges each set is on screen
SET_RANGES = {
    "hall": [R(1), R(2), R(3), R(4), R(9, 0, 2.8), R(18, 0, 1.53), R(22), R(24), R(25)],
    "home": [R(5), R(23, 1.9)],
    "bed": [(F(6), END(11)), R(12, 4.2), R(13), R(15), R(16, 0, 1.5)],
    "street": [R(12, 0, 4.2), R(17), R(18, 3.07)],
    "lab": [R(14), R(18, 1.53, 3.07)],
    "office": [R(16, 1.5)],
    "map": [R(19)],
    "board": [R(20), R(21)],
    "news": [R(23, 0, 1.9)],
}


def cast(name, look, pos, yaw, where):
    a = actor(name, look, pos, yaw)
    actors[a] = where
    return a


# ── lighting ─────────────────────────────────────────────────────────────────
for f, mode in [(1, "day"), (F(6), "night"), (F(9), "day"), (F(9, 2.8), "night"), (F(12), "day"),
                (F(12, 4.2), "night"), (F(14), "day"), (F(15), "night"), (F(16, 1.5), "day"), (F(17), "night"),
                (F(18), "day")]:
    light.key(f, mode)
light.finish()

# ═════════════════════════════════════════════════════════════════════════════
# Hallway: beats 1, 2, 3, 4, 9a, 18a, 22, 24, 25
# ═════════════════════════════════════════════════════════════════════════════
HX, HB = hall["ox"], hall["back"]
LX, LY = hall["theo_locker"][0], hall["theo_locker"][1]
FX, FY = hall["fountain"][0], hall["fountain"][1]

theo_h = cast("theo_h", THEO, (LX, LY, 0), 0.0, "hall")
theo_h.mouth(F(3), "flat").mouth(F(4), "flat")
theo_h.gesture(F(3, 0.3), F(3, 2.6), "hold_up")
theo_h.place(F(9), (FX, FY, 0), FACE_PY)
theo_h.gesture(F(9, 0.2), F(9, 1.3), "drink")
theo_h.turn(F(9, 1.45), yaw=0.0, frames=5)
theo_h.mouth(F(9, 1.45), "frown")
theo_h.place(F(18), (FX, FY, 0), FACE_PY)
theo_h.gesture(F(18), F(18, 1.53), "drink")
theo_h.place(F(22), (LX, LY, 0), 0.0)
theo_h.mouth(F(22), "smile")
theo_h.talk(F(24, 4.3), F(24, 5.7))
theo_h.gesture(F(25, 0.15), END(25), "hold_both")
theo_h.mouth(F(25, 0.2), "big")

card = bundle("report_card", lambda: (
    box("card_paper", (1.2, 0.06, 1.6), (0, 0, 0), plastic("paper", (252, 252, 248)), round=0),
    sets.text("card_grades", "A\nA\nA\nA\nA", (0.2, -0.05, 0), size=0.28, color=(200, 40, 40)),
    sets.text("card_subjects", "Chem\nCalc\nHist\nEng\nBio", (-0.25, -0.05, 0), size=0.2, color=(60, 60, 70))))
theo_h.rig.hold(card, offset=(0, 0, -0.6))
card.rotation_euler.x = 1.35
visible_only(card, [R(3)])

h_bottle = bundle("h_bottle", lambda: sets.bottle("hb", (0, 0, -0.4)))
theo_h.rig.hold(h_bottle, offset=(0, -0.1, -0.2))
h_bottle.rotation_euler.x = 0.7
visible_only(h_bottle, [R(18, 0, 1.53)])

h_phone = sets.phone("h_phone")
h_phone.parent = theo_h.rig.body
h_phone.location = (0, -1.9, 3.3)
h_phone.rotation_euler.x = 0.15
visible_only(h_phone, [R(25)])

locker_frame = bundle("locker_frame", lambda: (
    box("lf_wood", (1.5, 0.1, 1.9), (0, 0, 0), plastic("frame_wood", (60, 40, 30)), round=0.02),
    box("lf_paper", (1.2, 0.12, 1.6), (0, -0.02, 0), plastic("newsprint", (236, 232, 220)), round=0),
    box("lf_photo", (0.9, 0.14, 0.6), (0, -0.03, 0.35), plastic("frame_photo", (100, 170, 210)), round=0),
    box("lf_head", (1.0, 0.14, 0.12), (0, -0.03, -0.2), plastic("print_dark", (40, 40, 40)), round=0)))
locker_frame.location = hall["locker_door"]
visible_only(locker_frame, [R(24), R(25)])

sets.science_board("isef_board", (HX + 8.5, 8.4, 0))
priya_h = cast("priya_h", PRIYA, (HX + 5.5, 6.0, 0), 0.0, "hall")
jake_h = cast("jake_h", JAKE, (HX + 16, 6.0, 0), 0.0, "hall")
ava_h = cast("ava_h", AVA, (HX + 26, 6.0, 0), 0.0, "hall")
priya_h.gesture(F(2, 0.1), F(2, 1.4), "talk_hands").talk(F(2, 0.1), F(2, 1.3))
jake_h.gesture(F(2, 1.6), F(2, 2.9), "cheer")
ava_h.gesture(F(2, 3.1), END(2), "hold_up")
trophy = bundle("ava_trophy", lambda: sets.trophy("avat", (0, 0, 0), scale=0.9))
ava_h.rig.hold(trophy, offset=(0, 0, -0.3))
trophy.rotation_euler.x = 1.35
# beat 4: Jake and Ava stop by Theo's locker and laugh at him
jake_h.place(F(4), (LX + 7, 6.2, 0), FACE_NX)
ava_h.place(F(4), (LX + 9.5, 6.2, 0), FACE_NX)
jake_h.walk(F(4), F(4, 0.6), (LX + 2.2, 6.2, 0), face=(LX, LY, 0))
ava_h.walk(F(4), F(4, 0.6), (LX + 4.8, 6.2, 0), face=(LX, LY, 0))
jake_h.gesture(F(4, 0.6), F(4, 1.5), "point_laugh")
ava_h.gesture(F(4, 0.6), F(4, 1.5), "laugh")
for a in (priya_h, jake_h, ava_h):          # out of the way until beat 24
    a.place(F(4, 1.6) if a is not priya_h else F(3), (HX + 40, -30, 0), 0.0)
# beat 24: they come over
for a, start, spot in ((priya_h, (LX + 9, 6.0, 0), (LX + 3.2, 7.4, 0)),
                       (ava_h, (LX + 11, 5.0, 0), (LX + 5.6, 6.0, 0)),
                       (jake_h, (LX - 9, 6.0, 0), (LX - 3.2, 7.4, 0))):
    a.place(F(24), start, FACE_NX)
    a.walk(F(24), F(24, 1.5), spot, face=(LX, LY, 0))
priya_h.talk(F(24, 1.7), F(24, 2.9)).gesture(F(24, 1.7), F(24, 2.9), "talk_hands")
ava_h.talk(F(24, 3.0), F(24, 4.1))
jake_h.gesture(F(24, 3.0), F(24, 4.1), "shrug")

# extras: medal-wearers crossing the hall (beat 1), the fountain queue (beat 22)
hall_extras = []
for i in range(5):
    look = extra_look(f"hall{i}", medals=1 + i % 3)
    y = [0.5, 3.0, 5.5, 1.8, 4.3][i]
    x0, x1 = (HX - 2, HX + 34) if i % 2 == 0 else (HX + 34, HX - 2)
    e = cast(f"hall_extra_{i}", look, (x0 - (i * 3 if i % 2 == 0 else -i * 3), y, 0), 0.0, "hall")
    e.walk(F(1), END(1), (x1 - (i * 3 if i % 2 == 0 else -i * 3), y, 0))
    e.place(F(1) + BEAT[1]["frames"], (HX + 60, -40, 0), 0.0)
    hall_extras.append(e)
for i, e in enumerate(hall_extras[:4]):
    if i == 0:
        e.place(F(22), (FX, FY, 0), FACE_PY)
        e.gesture(F(22, 0.5), END(22), "drink")
    else:
        e.place(F(22), (FX + 1.5 + i * 2.6, FY - 1.2, 0), FACE_NX)
    e.place(END(22) + 1, (HX + 60, -40, 0), 0.0)

sets.hide_between(hall["fountain_new_objs"], [(1, F(22) - 1)], TOTAL)
sets.hide_between(hall["fountain_objs"], [(F(22), TOTAL)], TOTAL)

# cameras
cam.shot(*R(1), (HX + 15, -14, 7.5), (HX + 15, 10, 5.5), (HX + 15, -5, 6.5), (HX + 15, 10, 5.0), fov=50)
for k, x in enumerate((HX + 6.5, HX + 16, HX + 26)):
    a, b = F(2, k * 1.533), (F(2, (k + 1) * 1.533) - 1 if k < 2 else END(2))
    cam.shot(a, b, (x, -3, 4.8), (x, 6, 3.8), (x, -2, 4.7), (x, 6, 3.8), fov=45)
cam.shot(*R(3), (LX - 1.2, 0, 4.6), (LX - 1, LY, 3.6), (LX - 1.2, 1.5, 4.5), (LX - 1, LY, 3.6), fov=48)
cam.shot(*R(4, 0, 1.6), (LX + 2.5, -6, 5.2), (LX + 2.5, 8, 3.8), fov=50)
cam.shot(*R(4, 1.6), (LX, 4.2, 4.75), (LX, LY, 4.6), (LX, 4.8, 4.75), (LX, LY, 4.6), fov=38)
cam.shot(*R(9, 0, 2.8), (FX + 5.5, 2, 4.8), (FX, FY + 1, 4.0), (FX + 4.8, 3, 4.8), (FX, FY + 1, 4.0), fov=48)
cam.shot(*R(18, 0, 1.53), (FX + 8, 0, 5.6), (FX, FY + 1, 3.8), fov=48)
cam.shot(*R(22), (FX + 1.8, -4, 6.2), (FX + 1.5, FY, 3.8), (FX + 1.8, -3, 6.0), (FX + 1.5, FY, 3.8), fov=55)
cam.shot(*R(24), (LX + 1, -7, 5.6), (LX + 1, 8, 4.0), (LX + 1, -4, 5.3), (LX + 1, 8, 4.0), fov=50)
cam.shot(*R(25), (LX, 2.6, 4.9), (LX, LY, 4.3), (LX, 4.0, 4.8), (LX, LY, 4.3), fov=45)

# ═════════════════════════════════════════════════════════════════════════════
# Home: beats 5 and 23b
# ═════════════════════════════════════════════════════════════════════════════
KX = home["ox"]
seats = home["seats"]
clip = home["clip"][0]
mum = cast("mum", MUM, (KX - 7.5, 4.2, 0), FACE_NX, "home")
dad = cast("dad", DAD, (seats["dad"][0], seats["dad"][1], 0), 0.0, "home")
theo_k = cast("theo_k", THEO, (seats["theo"][0], seats["theo"][1], 0), FACE_PY, "home")
mum.gesture(F(5, 0.2), F(5, 2.5), "point").talk(F(5, 0.2), F(5, 2.4))
dad.sit(1, seats["dad"], 0.0).gesture(F(5, 0.6), F(5, 2.5), "shake")
theo_k.sit(1, seats["theo"], FACE_PY).gesture(F(5), END(5), "sad").mouth(F(5), "frown")
# 23b: the clipping comes down, the framed article goes up
mum.place(F(23, 1.9), (KX - 8.6, 5.4, 0), FACE_NX)
mum.gesture(F(23, 2.1), F(23, 3.0), "hold_up")
dad.stand(F(23, 1.9), (KX - 4.8, 3.6, 0)).turn(F(23, 1.9), towards=(KX - 11.5, 7, 0), frames=1)
dad.gesture(F(23, 2.6), END(23), "nod")
sets.hide_between(home["clip"], [(F(23, 2.6), TOTAL)], TOTAL)
sets.hide_between(home["frame"], [(1, F(23, 2.6) - 1)], TOTAL)
cam.shot(*R(5, 0, 1.6), (KX - 6.5, -6, 6.6), (KX - 8.5, 6, 4.8), (KX - 6.5, -5, 6.4), (KX - 8.5, 6, 4.8), fov=50)
cam.shot(*R(5, 1.6, 2.8), (seats["dad"][0] - 1, -6, 6.4), (seats["dad"][0], seats["dad"][1], 4.4), fov=42)
cam.shot(*R(5, 2.8), (KX + 13, -4.6, 5.0), (seats["theo"][0], seats["theo"][1], 4.2), fov=36)
cam.shot(*R(23, 1.9), (KX - 7.5, -4.5, 6.2), (KX - 10, 6.5, 5.0), (KX - 7.8, -3.5, 6.0), (KX - 10, 6.5, 5.0), fov=45)

# ═════════════════════════════════════════════════════════════════════════════
# Bedroom: beats 6 to 11, 13, 15, 16a, and the app screens he reads at home
# ═════════════════════════════════════════════════════════════════════════════
# The agents live in the app, so they only ever appear on his phone.
BX = bed["ox"]
bed_seat = (BX - 7.5, 1.6, 2.5)
theo_b = cast("theo_b", THEO, (bed_seat[0], bed_seat[1], 1.0), 0.0, "bed")
theo_b.sit(1, bed_seat, 0.0)
theo_b.gesture(F(6), END(6), "sad").mouth(F(6), "frown")
theo_b.gesture(F(7), END(13), "phone").mouth(F(7, 0.3), "small").mouth(F(7, 1.2), "smile")
theo_b.mouth(F(11, 0.3), "big").mouth(F(11, 1.6), "smile")
theo_b.talk(F(13, 0.3), F(13, 3.4))                 # 13: a practice interview, out loud, into the phone
theo_b.place(F(15), (BX + 6.5, 4.5, 0.1), FACE_PY)  # 15 and 16a: at the desk
theo_b.sit(F(15), bed["desk_seat"], FACE_PY)
theo_b.gesture(F(15), F(16, 1.5), "phone").mouth(F(15), "small")
theo_b.mouth(F(16, 0.25), "big")
b_phone = sets.phone("b_phone")
b_phone.parent = theo_b.rig.body
b_phone.location = (0, -1.65, 3.3)
b_phone.rotation_euler = (-0.6, 0, PI)
visible_only(b_phone, [(F(7), END(13)), (F(15), F(16, 1.5))])
phone_light = sets.light("phone_glow", "POINT", (0, 0, 0), 25, (190, 215, 255), size=0.3)
phone_light.parent = b_phone
phone_light.location = (0, 0.6, 0.1)

cam.shot(*R(6), (BX - 7, -2.5, 5.2), (bed_seat[0], bed_seat[1], 4.2), (BX - 5.5, -11, 6.8), (bed_seat[0], bed_seat[1], 4.0), fov=50)
cam.shot(F(7), END(10), (bed_seat[0] + 0.3, -3.8, 5.0), (bed_seat[0], bed_seat[1], 4.6), (bed_seat[0] + 0.3, -3.2, 5.0), (bed_seat[0], bed_seat[1], 4.6), fov=40)
cam.shot(*R(11), (BX - 3.5, -9, 6.4), (bed_seat[0], bed_seat[1], 4.2), (BX - 4.0, -8, 6.2), (bed_seat[0], bed_seat[1], 4.2), fov=45)
cam.shot(*R(13), (bed_seat[0] + 4.5, -6, 5.4), (bed_seat[0], bed_seat[1], 4.4), (bed_seat[0] + 4.0, -5.2, 5.3), (bed_seat[0], bed_seat[1], 4.4), fov=42)
cam.shot(*R(15), (BX + 12, 0, 7.0), (BX + 8, 5.4, 4.4), (BX + 11.5, 1, 6.8), (BX + 8, 5.4, 4.4), fov=52)
cam.shot(*R(16, 0, 1.5), (BX + 10, 1.5, 6.2), (BX + 7, 5.2, 4.6), (BX + 9.4, 2.0, 6.0), (BX + 7, 5.2, 4.6), fov=44)

# ═════════════════════════════════════════════════════════════════════════════
# Street: 12 (the water lab, day), 17 (the party, night), 18c (day)
# ═════════════════════════════════════════════════════════════════════════════
lab_x, lab_y = labb["roof"][0], labb["roof"][1]
cam.shot(*R(12, 0, 4.2), (lab_x - 3, lab_y - 36, 19), (lab_x, lab_y, 10.5), (lab_x - 2, lab_y - 29, 16.5), (lab_x, lab_y, 10), fov=55)

theo_s = cast("theo_s", THEO, (44, 300, SIDEWALK_TOP), FACE_NX, "street")    # off set until beat 17
theo_s.place(F(17), (44, 0, SIDEWALK_TOP), FACE_NX)
cool = sets.cooler("theo_cooler")
cool.parent = theo_s.rig.body
cool.location = (0, -1.7, 2.1)
visible_only(cool, [R(17, 0, 4.8), R(18, 3.07)])
cool_down = sets.cooler("theo_cooler_down")         # set down while he checks his streak
cool_down.location = (-6 - 0.4, -1.6, SIDEWALK_TOP + 0.5)
visible_only(cool_down, [R(17, 4.8)])
walk0, walk1 = F(17), F(17, 4.8)
theo_s.walk(walk0, walk1, (-6, 0, SIDEWALK_TOP))
theo_s.gesture(walk0, walk1, "hold_both", ease=0)
theo_s.gesture(walk1, END(17), "phone").mouth(walk1, "smile")
s_phone = sets.phone("s_phone")
s_phone.parent = theo_s.rig.body
s_phone.location = (0, -1.65, 3.3)
s_phone.rotation_euler = (-0.6, 0, PI)
visible_only(s_phone, [R(17, 4.8)])
s_light = sets.light("s_phone_glow", "POINT", (0, 0, 0), 25, (190, 215, 255), size=0.3)
s_light.parent = s_phone
s_light.location = (0, 0.6, 0.1)
for f in range(walk0, END(17) + 1):
    x = 44 + (-6 - 44) * min(1.0, (f - walk0) / (walk1 - walk0))
    cam.shot(f, f, (x - 1, -13, 5.2), (x - 3, 3, 4.0), fov=50)
for i in range(6):
    d = cast(f"dancer_{i}", extra_look(f"dance{i}"), (12 + i * 2.4, 3.6 + (i % 2) * 1.6, 0), 0.0, "street")
    d.gesture(F(17) + i * 3, END(17), "dance", ease=2).talk(F(17) + i * 5, END(17) - 10, nod=False, rest="big")
theo_s.place(F(18, 3.07), (50, 0, SIDEWALK_TOP), FACE_PX)
theo_s.walk(F(18, 3.07), END(18), (62, 0, SIDEWALK_TOP))
theo_s.gesture(F(18, 3.07), END(18), "hold_both", ease=0)
c0, c1 = R(18, 3.07)
for f in range(c0, c1 + 1):
    x = 50 + 12 * (f - c0) / (c1 - c0)
    cam.shot(f, f, (x + 1, -12, 5.0), (x + 2.5, 3, 4.0), fov=50)

# ═════════════════════════════════════════════════════════════════════════════
# Lab: beat 14 and the wall of bottles (18b)
# ═════════════════════════════════════════════════════════════════════════════
AX = lab["ox"]
theo_l = cast("theo_l", THEO_LAB, (AX + 1, 2.3, 0), 0.0, "lab")
sci = cast("scientist", SCIENTIST, (AX + 5.2, 2.6, 0), -0.5, "lab")
tube = bundle("test_tube", lambda: (
    cylinder("tube_glass", 0.16, 1.2, (0, 0, 0), plastic("tube_glass", (220, 236, 245), rough=0.1, spec=0.8), segments=12),
    cylinder("tube_water", 0.13, 0.7, (0, 0, -0.22), plastic("tube_water", (120, 190, 235), emit=0.3), segments=12)))
theo_l.rig.hold(tube, offset=(0, -0.05, -0.5))
tube.rotation_euler.x = 1.35
theo_l.gesture(F(14, 0.1), END(14), "hold_up").mouth(F(14, 0.1), "big")
sci.gesture(F(14, 0.5), END(14), "thumbs_up").mouth(F(14, 0.5), "big")
cam.shot(*R(14), (AX + 3, -10, 7.8), (AX + 3, 2.4, 4.4), (AX + 3, -9, 7.6), (AX + 3, 2.4, 4.4), fov=45)
sx, sy, sz = lab["shelf_wall"]
cam.shot(*R(18, 1.53, 3.07), (sx - 3, 3.5, 5.6), (sx - 3.5, 11, 4.4), (sx + 1.5, 3.5, 5.2), (sx + 1, 11, 4.4), fov=42, ease="linear")

# ═════════════════════════════════════════════════════════════════════════════
# District office: 16b
# ═════════════════════════════════════════════════════════════════════════════
OX = office["ox"]
reyes = cast("reyes", REYES, (OX, 7.1, 0), 0.0, "office")
reyes.sit(1, office["seat"], 0.0)
reyes.gesture(F(16, 1.5), F(16, 2.3), "look_down")
reyes.gesture(F(16, 2.3), END(16), "nod").mouth(F(16, 2.3), "big")
cam.shot(*R(16, 1.5), (OX + 1, -7, 6.2), (OX + 1, 5, 4.6), (OX + 1, -5.5, 6.0), (OX + 1, 5, 4.6), fov=46)

# ═════════════════════════════════════════════════════════════════════════════
# The map: beat 19
# ═════════════════════════════════════════════════════════════════════════════
MX = dmap["ox"]
r0, r1 = F(19, 0.35), F(19, 2.6)
for i, dot in enumerate(dmap["reds"]):
    show = r0 + round(i * (r1 - r0) / len(dmap["reds"]))
    sets.hide_between([dot], [(1, show - 1)], TOTAL)
cam.shot(*R(19), (MX, -9, 56), (MX, 0, 0), (MX, -6, 47), (MX, 0, 0), fov=55)

# ═════════════════════════════════════════════════════════════════════════════
# Board room: 20 and 21
# ═════════════════════════════════════════════════════════════════════════════
GX, GB = board["ox"], board["back"]
theo_r = cast("theo_r", THEO, (GX, -15, 0), FACE_PY, "board")
theo_r.walk(F(20), F(20, 2.4), board["podium"], face=FACE_PY)
members = []
for i, seat in enumerate(board["seats"]):
    m = cast(f"member_{i}", extra_look(f"board{i}", coat=(SHIRTS[i % len(SHIRTS)], (245, 245, 245)), hair="short"),
             (seat[0], seat[1], 0), 0.0, "board")
    m.sit(1, seat, 0.0)
    m.gesture(F(21, 0.1 + 0.08 * i), F(21, 1.5), "raise_hand")
    members.append(m)
audience = [("priya_r", PRIYA), ("jake_r", JAKE), ("ava_r", AVA), ("mum_r", MUM), ("dad_r", DAD)]
spots = [(0, 2), (0, 3), (0, 4), (0, 5), (1, 3)]
people = []
for (name, look), (r, c) in zip(audience, spots):
    people.append((cast(name, look, (0, 0, 0), FACE_PY, "board"), board["rows"][r][c]))
k = 0
for r, row in enumerate(board["rows"]):
    for c, seat in enumerate(row):
        if (r, c) in spots or (r == 1 and c == 4):
            continue
        if (r + c) % 3 == 0:
            continue
        people.append((cast(f"aud_{k}", extra_look(f"aud{k}"), (0, 0, 0), FACE_PY, "board"), seat))
        k += 1
for a, seat in people:
    a.sit(1, seat, FACE_PY)
    a.stand(F(21, 1.6), (seat[0], seat[1] + 1.0, 0))
    a.gesture(F(21, 1.7), END(21), "clap").mouth(F(21, 1.7), "big")
cam.shot(*R(20), (GX, -15.5, 11), (GX, 8, 5.5), (GX, -13.5, 10.2), (GX, 8, 5.5), fov=55)
cam.shot(*R(21, 0, 1.6), (GX + 2, -8, 8.5), (GX, 12, 6.2), (GX + 1.6, -7, 8.3), (GX, 12, 6.2), fov=58)
cam.shot(*R(21, 1.6), (GX - 4.5, 4.5, 6.8), (GX - 3, -6, 4.3), (GX - 4.2, 3.8, 6.6), (GX - 3, -6, 4.3), fov=55)

# ═════════════════════════════════════════════════════════════════════════════
# News: 23a
# ═════════════════════════════════════════════════════════════════════════════
NX, NB = news["ox"], news["back"]
anchor = cast("anchor", ANCHOR, (NX - 2, NB - 6.2, 0), 0.0, "news")
anchor.talk(F(23, 0.1), F(23, 1.8)).gesture(F(23, 0.3), F(23, 1.8), "talk_hands")
cam.shot(*R(23, 0, 1.9), (NX, -15, 5.0), (NX, 0, 4.0), (NX, -14, 5.0), (NX, 0, 4.0), fov=50)

# ── bake ─────────────────────────────────────────────────────────────────────
for a, where in actors.items():
    a.bake(SET_RANGES[where])

# ── the app on his phone ─────────────────────────────────────────────────────
# Each app-screen insert is his view of the phone in his hands: the camera
# just in front of his face, looking down at the screen, his arms coming in
# from the corners, the room behind, held a little unsteadily. The screen's
# corners are tracked so Remotion can draw the app on it (phone_track.json,
# story frames).
INSERT_PHONE = {"questStreak": s_phone}
EYE = Vector((0, -0.95, 4.7))                         # body-local: just in front of his face
spans = []
for b in STORY["beats"]:
    for ins in b["inserts"]:
        f0, f1 = ins["start"], ins["start"] + ins["frames"] - 1
        ph = INSERT_PHONE.get(ins["key"], b_phone)
        if spans and spans[-1][2] is ph and spans[-1][1] == f0 - 1:
            spans[-1][1] = f1                             # back to back on one phone: one shot
        else:
            spans.append([f0, f1, ph, b["id"]])


def screen_of(ph):
    return next(c for c in ph.children if c.name.endswith("_screen"))


# From his eyes the portrait frame is too narrow for his real arms, so in
# these shots the phone gets a pair of blocky hands of its own, gripping its
# lower sides from behind (never over the screen).
for ph in {sp[2] for sp in spans}:
    grip = plastic("pov_hand", (245, 205, 48))
    hands = []
    for side in (-1, 1):
        hd = box(f"{ph.name}_hand{side}", (0.5, 0.4, 0.75), (0, 0, 0), grip)
        hd.parent = ph
        hd.location = (side * 0.55, 0.3, -0.22)
        hands.append(hd)
    for hd in hands:
        visible_only(hd, [(f0, f1) for f0, f1, p2, _ in spans if p2 is ph])


for f0, f1, ph, beat in spans:
    bpy.context.scene.frame_set(f0)
    m = screen_of(ph).matrix_world
    up = (m.to_3x3() @ Vector((0, 0, 1))).normalized()
    eye = ph.parent.matrix_world @ EYE
    at = m.translation + up * 0.26                    # aim above the screen: it sits low, under the caption and tag
    seed = random.Random(f"pov{f0}")
    ph1, ph2, ph3 = (seed.uniform(0, 6.3) for _ in range(3))
    for f in range(f0, f1 + 1):
        t = (f - f0) / 30
        u = (f - f0) / max(1, f1 - f0)
        wob = Vector((0.018 * math.sin(t * 1.7 + ph1), 0.012 * math.sin(t * 1.3 + ph2), 0.016 * math.sin(t * 2.1 + ph3)))
        loc = eye + (at - eye) * (0.06 * u) + wob     # a slow lean in, held by hand
        cam.shot(f, f, tuple(loc), tuple(at), fov=56, pri=1)
cam.bake()

W, H = STORY["width"], STORY["height"]
w2, h2 = sets.PHONE_SCREEN[0] / 2, sets.PHONE_SCREEN[1] / 2
CORNERS = [Vector((-w2, -0.01, h2)), Vector((w2, -0.01, h2)), Vector((w2, -0.01, -h2)), Vector((-w2, -0.01, -h2))]
# The render's record, next to its MP4: the timing it was rendered at and the
# phone screen's corners on every app-screen frame. scripts/retime_film.py
# maps that footage onto whatever timing story.json has now (the voice fit
# can change without a new render) and writes phone_track.json for Remotion.
out_dir = os.path.join(os.path.dirname(os.path.dirname(HERE)), "out", opts.name or "story003")
os.makedirs(out_dir, exist_ok=True)
want = None if not opts.stills else {int(x) for x in opts.stills.split(",")}
track = {}
for f0, f1, ph, _ in spans:
    scr = screen_of(ph)
    for f in range(f0, f1 + 1):
        if want is not None and f not in want:
            continue
        bpy.context.scene.frame_set(f)
        pts = []
        for p in CORNERS:
            v = world_to_camera_view(bpy.context.scene, cam.cam, scr.matrix_world @ p)
            pts.append([round(v.x * W, 2), round((1 - v.y) * H, 2)])
        track[str(f)] = pts
record = {"size": [W, H], "totalFrames": TOTAL, "fitted": STORY.get("fitted"),
          "beats": [{k: b[k] for k in ("id", "start", "frames", "map") if k in b} for b in STORY["beats"]]}
with open(os.path.join(out_dir, "render.json"), "w") as fh:      # the phone track one frame per line
    rows = [f"  {json.dumps(str(f))}: {json.dumps(track[str(f)])}" for f in sorted(map(int, track))]
    head = json.dumps(record)[:-1]
    fh.write(head + ', "corners": "top-left, top-right, bottom-right, bottom-left", "phone": {\n'
             + ",\n".join(rows) + "\n}}\n")
print(f"TRACKED {len(track)} phone frames -> {out_dir}/render.json")
stage.render("story003", opts)
