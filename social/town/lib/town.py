"""A blocky suburban street, built from parts.

Layout (studs): the character's sidewalk runs along X at y -2..2, the road at
y -12..-2, a second sidewalk at y -16..-12. Houses face the road from both
sides. Ground level is z 0; sidewalks are 0.25 high, so stand characters at
z = SIDEWALK_TOP.
"""

from .kit import ball, box, cylinder, gable_roof, plastic

SIDEWALK_TOP = 0.25
HOUSE_STYLES = [
    ("house_blue", "roof_grey"),
    ("house_cream", "roof_red"),
    ("house_mint", "roof_dark"),
    ("house_peach", "roof_grey"),
    ("house_white", "roof_red"),
]


def ground():
    box("ground", (600, 600, 1), (0, 0, -0.5), plastic("grass", "grass", rough=0.9, spec=0.2), round=0)


def road(y0=-12, y1=-2, length=160):
    road_m = plastic("road", "road", rough=0.85, spec=0.2)
    line_m = plastic("road_line", "road_line", rough=0.7)
    cy = (y0 + y1) / 2
    box("road", (length, y1 - y0, 0.04), (0, cy, 0.02), road_m, round=0)
    x = -length / 2 + 4
    while x < length / 2 - 2:
        box(f"dash_{x:.0f}", (3, 0.3, 0.02), (x, cy, 0.05), line_m, round=0)
        x += 8


def sidewalk(name, y0, y1, length=160, slab=4.0):
    walk_m = plastic("sidewalk", "sidewalk", rough=0.8, spec=0.25)
    curb_m = plastic("curb", "curb", rough=0.8, spec=0.25)
    depth = y1 - y0
    cy = (y0 + y1) / 2
    box(f"{name}_base", (length, depth, SIDEWALK_TOP - 0.02), (0, cy, (SIDEWALK_TOP - 0.02) / 2), curb_m, round=0)
    x = -length / 2 + slab / 2
    while x < length / 2:   # separate slabs, so the seams read
        box(f"{name}_slab_{x:.0f}", (slab - 0.1, depth - 0.1, 0.04), (x, cy, SIDEWALK_TOP - 0.02), walk_m, round=0.01)
        x += slab


def house(name, x, front_y, path_to, facing=1, style=0, width=14, depth=10, height=9):
    """facing 1: front faces -Y (seen from the road below). -1: faces +Y.
    path_to: the y where the front path meets the sidewalk."""
    wall, roof = HOUSE_STYLES[style % len(HOUSE_STYLES)]
    wall_m = plastic(f"wall_{wall}", wall)
    roof_m = plastic(f"roof_{roof}", roof, rough=0.7)
    trim_m = plastic("trim", "trim")
    glass_m = plastic("window", "window", rough=0.15, spec=0.6)
    door_m = plastic("door", "door", rough=0.6)
    path_m = plastic("path", "path", rough=0.85)

    s = facing
    cy = front_y + s * depth / 2
    box(f"{name}_walls", (width, depth, height), (x, cy, height / 2), wall_m, round=0.05)
    roof_obj = gable_roof(f"{name}_roof", width + 1.6, depth + 2, 5, (x, cy, height), roof_m)
    box(f"{name}_eave", (width + 1.6, depth + 2, 0.35), (x, cy, height + 0.17), trim_m)
    roof_obj.location.z += 0.35
    box(f"{name}_chimney", (1.6, 1.6, 4), (x + width * 0.25, cy + s * 1.5, height + 4), plastic("chimney", "roof_red"))

    face_y = front_y - s * 0.12
    box(f"{name}_door_frame", (3.6, 0.2, 6.5), (x, face_y + s * 0.05, 3.25), trim_m)
    box(f"{name}_door", (3, 0.2, 6), (x, face_y, 3.0), door_m)
    box(f"{name}_knob", (0.3, 0.3, 0.3), (x + 1.0, face_y - s * 0.15, 3.0), plastic("knob", (230, 190, 80), rough=0.3, spec=0.8))
    for wx in (x - 4.5, x + 4.5):
        box(f"{name}_win_frame_{wx:.0f}", (3.6, 0.2, 3.6), (wx, face_y + s * 0.05, 5.0), trim_m)
        box(f"{name}_win_{wx:.0f}", (3, 0.2, 3), (wx, face_y, 5.0), glass_m)
        box(f"{name}_win_bar_{wx:.0f}", (0.2, 0.25, 3), (wx, face_y - s * 0.03, 5.0), trim_m)
    walk_y0, walk_y1 = sorted((front_y, path_to))
    box(f"{name}_path", (3, walk_y1 - walk_y0, 0.1), (x, (walk_y0 + walk_y1) / 2, 0.05), path_m, round=0)


def tree(name, x, y, height=6, crown=4.0, dark=False):
    cylinder(f"{name}_trunk", 0.6, height, (x, y, height / 2), plastic("trunk", "trunk", rough=0.8))
    leaves = plastic("leaves_dark" if dark else "leaves", "leaves_dark" if dark else "leaves", rough=0.8)
    ball(f"{name}_crown", crown, (x, y, height + crown * 0.6), leaves)


def lamp(name, x, y):
    pole_m = plastic("pole", "pole", rough=0.5)
    cylinder(f"{name}_pole", 0.22, 10, (x, y, SIDEWALK_TOP + 5), pole_m, segments=12)
    box(f"{name}_arm", (0.3, 2.4, 0.3), (x, y - 1.0, SIDEWALK_TOP + 9.8), pole_m)
    box(f"{name}_head", (1.0, 1.4, 0.5), (x, y - 2.0, SIDEWALK_TOP + 9.6), plastic("lamp", "lamp", emit=1.5))


def street():
    """The whole set used by the test shot."""
    ground()
    road()
    sidewalk("walk_near", -2, 2)
    sidewalk("walk_far", -16, -12)
    for i, x in enumerate((-54, -36, -18, 0, 18, 36, 54)):
        house(f"house_n{i}", x, 8, 2, facing=1, style=i)
        house(f"house_s{i}", x + 9, -22, -16, facing=-1, style=i + 2)
    for i, x in enumerate((-45, -27, -9, 9, 27, 45)):
        tree(f"tree_n{i}", x, 5, dark=i % 2 == 1)
        tree(f"tree_s{i}", x + 9, -19, dark=i % 2 == 0)
    for i, x in enumerate((-30, 6, 42)):
        lamp(f"lamp_{i}", x, 1.4)
