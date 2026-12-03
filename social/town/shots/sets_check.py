"""Every story set from a fixed camera, one still per set, with a few
characters for scale. ./render.sh shots/sets_check.py --stills 1,2,3,4,5,6,7,8,9 --scale 40"""

import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from lib import sets, stage                      # noqa: E402
from lib.rig import R6                           # noqa: E402
from lib.town import SIDEWALK_TOP, street        # noqa: E402

opts = stage.args()
stage.reset()
stage.setup(9, samples=opts.samples)
light = stage.Lighting()
street()
sets.water_lab_building()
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

R6("t_hall", (hall["theo_locker"][0], hall["theo_locker"][1], 0), skin="skin_yellow", hair=None)
R6("p_hall", (hall["ox"] + 8, -2, 0), skin=(198, 140, 100), shirt=(240, 240, 240), coat=((250, 250, 250), (90, 150, 220)), hair="long", hair_color=(30, 22, 20), medals=1)
R6("j_hall", (hall["ox"] + 14, -2, 0), skin=(240, 200, 170), shirt=(40, 150, 90), hair="swoop", hair_color=(200, 150, 60), medals=3)
R6("a_hall", (hall["ox"] + 20, -2, 0), skin=(150, 100, 70), coat=((30, 40, 80), (245, 245, 245)), hair="bun", hair_color=(40, 25, 20), wear=("tie",))
R6("lab_t", (lab["ox"], lab["back"] - 10, 0), coat=((250, 250, 250), (196, 40, 28)), wear=("goggles",))
R6("lab_s", (lab["ox"] + 5, lab["back"] - 10, 0), skin=(230, 190, 160), coat=((250, 250, 250), (90, 90, 120)), wear=("glasses",), hair="short", hair_color=(120, 120, 120))
R6("t_street", (10, 0, SIDEWALK_TOP), yaw=math.pi / 2)

cam = stage.CameraRig()
views = [
    ((hall["ox"] + 2, -26, 7), (hall["ox"] + 2, 6, 4.5), 50),
    ((home["ox"] + 2, -22, 8), (home["ox"], 4, 4), 50),
    ((bed["ox"], -18, 8), (bed["ox"], 2, 4), 55),
    ((lab["ox"], -20, 8), (lab["ox"], 4, 4), 50),
    ((office["ox"], -16, 7), (office["ox"], 4, 4), 50),
    ((dmap["ox"], -4, 60), (dmap["ox"], 0, 0), 45),
    ((board["ox"], -30, 10), (board["ox"], 8, 5), 55),
    ((news["ox"], -18, 6), (news["ox"], 6, 4), 50),
    ((40, -30, 18), (60, 4, 5), 55),
]
for i, (loc, at, fov) in enumerate(views, 1):
    cam.shot(i, i, loc, at, fov=fov)
cam.bake()
light.key(1, "day")
light.key(9, "night")
light.finish()
stage.render("sets_check", opts)
