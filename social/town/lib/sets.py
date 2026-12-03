"""Interior sets and set dressing for story shots.

Every set stands on its own patch of the world, far from the others, so
they never see each other: the street at x = 0, the rest every 400 studs
along X. Each builder returns a dict of named spots (floor points, seat tops,
hands-free prop positions) for staging. A room's back wall is at +Y and its
open side faces the camera at -Y, like a stage. Floors sit at z = 0.
"""

import math

import bpy

from .kit import ball, box, cylinder, gable_roof, plastic, srgb
from .town import SIDEWALK_TOP

HALL, HOME, BEDROOM, LAB, OFFICE, MAP, BOARD, NEWS = (400 * i for i in range(1, 9))


# ── helpers ──────────────────────────────────────────────────────────────────

def text(name, body, loc, size=1.0, color=(255, 255, 255), rot=(math.pi / 2, 0, 0), extrude=0.04,
         align="CENTER", emit=0.0):
    """Flat 3D lettering, standing upright and facing -Y by default."""
    cu = bpy.data.curves.new(name, "FONT")
    cu.body = body
    cu.size = size
    cu.extrude = extrude
    cu.align_x = align
    cu.align_y = "CENTER"
    ob = bpy.data.objects.new(name, cu)
    ob.location = loc
    ob.rotation_euler = rot
    ob.data.materials.append(plastic(f"text_{name}", color, rough=0.6, emit=emit))
    bpy.context.scene.collection.objects.link(ob)
    return ob


def light(name, kind, loc, energy, color=(255, 240, 220), size=0.5, rot=(0, 0, 0)):
    d = bpy.data.lights.new(name, kind)
    d.energy = energy
    d.color = srgb(color)[:3]
    if kind == "AREA":
        d.size = size
    else:
        d.shadow_soft_size = size
    ob = bpy.data.objects.new(name, d)
    ob.location = loc
    ob.rotation_euler = rot
    bpy.context.scene.collection.objects.link(ob)
    return ob


def room(name, ox, width, depth, wall, floor, height=14, oy=0.0, sides=True):
    floor_m = plastic(f"{name}_floor", floor, rough=0.7, spec=0.3)
    wall_m = plastic(f"{name}_wall", wall, rough=0.8, spec=0.2)
    box(f"{name}_floor", (width, depth, 1), (ox, oy, -0.5), floor_m, round=0)
    box(f"{name}_back", (width, 1, height), (ox, oy + depth / 2, height / 2), wall_m, round=0)
    if sides:
        for s in (-1, 1):
            box(f"{name}_side_{s}", (1, depth, height), (ox + s * width / 2, oy, height / 2), wall_m, round=0)
    return oy + depth / 2 - 0.5     # the back wall's front face


def hide_between(objs, frames_hidden, total):
    """Key objects hidden on the given [(f0, f1)] ranges, shown elsewhere."""
    from .rig import set_interpolation
    for ob in objs:
        def put(f, hidden):
            ob.hide_render = hidden
            ob.hide_viewport = hidden
            ob.keyframe_insert("hide_render", frame=f)
            ob.keyframe_insert("hide_viewport", frame=f)
        put(1, False)
        for a, b in frames_hidden:
            put(a, True)
            if b < total:
                put(b + 1, False)
        set_interpolation(ob, "CONSTANT")


def group(objs_before, name):
    """Everything created since objs_before, for showing and hiding together."""
    return [o for o in bpy.data.objects if o.name not in objs_before]


def names():
    return {o.name for o in bpy.data.objects}


# ── props ────────────────────────────────────────────────────────────────────

def trophy(name, loc, scale=1.0, mat=None):
    gold = mat or plastic("trophy_gold", (232, 184, 56), rough=0.25, spec=0.9)
    base = plastic("trophy_base", (60, 44, 36), rough=0.6)
    x, y, z = loc
    s = scale
    box(f"{name}_base", (0.9 * s, 0.9 * s, 0.4 * s), (x, y, z + 0.2 * s), base)
    cylinder(f"{name}_stem", 0.12 * s, 0.6 * s, (x, y, z + 0.7 * s), gold, segments=12)
    cylinder(f"{name}_cup", 0.42 * s, 0.8 * s, (x, y, z + 1.35 * s), gold, segments=20)
    for side in (-1, 1):
        box(f"{name}_handle_{side}", (0.12 * s, 0.12 * s, 0.5 * s), (x + side * 0.5 * s, y, z + 1.4 * s), gold)


def fountain(name, loc, chrome=False):
    """A wall drinking fountain, its back against a wall facing -Y."""
    body_m = plastic("fountain_new" if chrome else "fountain_old", (200, 205, 212) if chrome else (196, 186, 160),
                     rough=0.2 if chrome else 0.6, spec=0.9 if chrome else 0.3)
    x, y, z = loc
    objs = [box(f"{name}_basin", (2.6, 1.8, 0.8), (x, y - 0.9, 3.3), body_m),
            box(f"{name}_back", (2.6, 0.3, 2.4), (x, y - 0.15, 3.6), body_m),
            box(f"{name}_skirt", (1.4, 1.2, 2.9), (x, y - 0.6, 1.45), body_m),
            cylinder(f"{name}_spout", 0.12, 0.5, (x, y - 0.9, 3.9), plastic("chrome", (210, 214, 220), rough=0.15, spec=1.0), segments=12)]
    return objs


def bottle(name, loc, color=(120, 190, 235), label=True, height=0.8):
    x, y, z = loc
    objs = [cylinder(f"{name}_b", 0.22, height, (x, y, z + height / 2), plastic("sample_bottle", (225, 238, 245), rough=0.2, spec=0.7), segments=12),
            cylinder(f"{name}_cap", 0.17, 0.16, (x, y, z + height + 0.08), plastic(f"bottle_cap_{color}", color), segments=12)]
    if label:
        objs.append(box(f"{name}_label", (0.34, 0.05, 0.28), (x, y - 0.21, z + height * 0.45), plastic("label_white", (250, 250, 250)), round=0))
    return objs


# The screen's proportions are the app screens' (374 x 662 CSS px, the part of
# the phone a Remotion insert draws), so an insert maps onto it edge to edge.
PHONE_SCREEN = (0.62, 1.0975)


def phone(name, glow=True):
    """A phone held flat in front of a hand: built at the origin, screen
    facing -Y. Its screen is the child `<name>_screen`; story films track its
    corners so Remotion can put the app on it."""
    w, h = PHONE_SCREEN
    body = box(f"{name}_body", (w + 0.1, 0.1, h + 0.14), (0, 0, 0), plastic("phone_body", (30, 30, 36), rough=0.3))
    screen = box(f"{name}_screen", (w, 0.02, h), (0, -0.06, 0),
                 plastic("phone_screen", (236, 238, 242), emit=1.4 if glow else 0), round=0)
    screen.parent = body
    screen.location = (0, -0.06, 0)
    return body


def cooler(name):
    body = box(f"{name}_body", (1.4, 1.0, 1.0), (0, 0, 0), plastic("cooler", (240, 242, 246)))
    lid = box(f"{name}_lid", (1.5, 1.1, 0.25), (0, 0, 0.6), plastic("cooler_lid", (40, 110, 200)))
    lid.parent = body
    lid.location = (0, 0, 0.6)
    return body


def chair(name, loc, yaw=0.0, color=(90, 60, 40)):
    """Seat top at loc's z + 1.6; returns the seat-top point."""
    x, y, z = loc
    m = plastic(f"chair_{color}", color)
    seat = box(f"{name}_seat", (2.2, 2.2, 0.3), (x, y, z + 1.45), m)
    back = box(f"{name}_back", (2.2, 0.3, 2.6), (x, y + 1.0, z + 2.9), m)
    legs = [box(f"{name}_leg{i}", (0.25, 0.25, 1.3), (x + dx, y + dy, z + 0.65), m)
            for i, (dx, dy) in enumerate(((-0.9, -0.9), (0.9, -0.9), (-0.9, 0.9), (0.9, 0.9)))]
    if yaw:
        import mathutils
        rot = mathutils.Matrix.Rotation(yaw, 4, "Z")
        for o in [seat, back] + legs:
            o.location = mathutils.Vector((x, y, 0)) + rot @ (o.location - mathutils.Vector((x, y, 0)))
            o.rotation_euler.z = yaw
    return (x, y, z + 1.6)


def table(name, loc, size=(8, 5), height=2.8, color=(150, 105, 70)):
    x, y, z = loc
    m = plastic(f"table_{color}", color)
    box(f"{name}_top", (size[0], size[1], 0.3), (x, y, z + height - 0.15), m)
    for i, (dx, dy) in enumerate(((-1, -1), (1, -1), (-1, 1), (1, 1))):
        box(f"{name}_leg{i}", (0.35, 0.35, height - 0.3), (x + dx * (size[0] / 2 - 0.4), y + dy * (size[1] / 2 - 0.4), z + (height - 0.3) / 2), m)
    return z + height


# ── sets ─────────────────────────────────────────────────────────────────────

def hallway(ox=HALL):
    """Brickvale High: lockers, a trophy case that runs the wall, a fountain."""
    back = room("hall", ox, 64, 26, (238, 230, 210), (214, 214, 206), height=22)
    line_m = plastic("hall_tile_line", (186, 186, 178))
    for i in range(-15, 16):
        box(f"hall_tile_x{i}", (0.08, 26, 0.02), (ox + i * 4, 0, 0.01), line_m, round=0)
    for j in range(-3, 4):
        box(f"hall_tile_y{j}", (64, 0.08, 0.02), (ox, j * 4, 0.01), line_m, round=0)
    box("hall_stripe", (64, 0.2, 0.8), (ox, back - 0.1, 9.6), plastic("hall_stripe", (40, 90, 170)), round=0)
    text("hall_sign", "Brickvale High", (ox, back - 0.3, 11.6), size=1.6, color=(40, 90, 170))

    locker_m = plastic("locker", (64, 120, 196), rough=0.45, spec=0.5)
    vent_m = plastic("locker_vent", (40, 84, 150))
    lockers = {}
    for i in range(12):
        x = ox - 25 + i * 2.05
        box(f"locker_{i}", (2.0, 1.4, 7.5), (x, back - 0.7, 3.75), locker_m, round=0.03)
        for k in range(3):
            box(f"locker_{i}_vent{k}", (1.2, 0.05, 0.12), (x, back - 1.42, 6.6 - k * 0.3), vent_m, round=0)
        box(f"locker_{i}_handle", (0.15, 0.1, 0.6), (x + 0.6, back - 1.45, 3.8), plastic("chrome", (210, 214, 220), rough=0.15, spec=1.0))
        lockers[i] = (x, back - 1.45)
    # the neighbour's locker, covered in ribbons; Theo's (the next) is bare
    nx, ny = lockers[9]
    for k, c in enumerate([(40, 80, 200), (200, 40, 50), (240, 200, 60), (60, 160, 90), (200, 40, 50), (40, 80, 200)]):
        rx = nx - 0.55 + (k % 3) * 0.55
        rz = 5.2 - (k // 3) * 1.7
        ball(f"rosette_{k}", 0.32, (rx, ny - 0.05, rz), plastic(f"rosette_{k % 4}", c), subdivisions=1)
        box(f"rosette_tail_{k}", (0.22, 0.05, 0.8), (rx, ny - 0.02, rz - 0.55), plastic(f"rosette_{k % 4}", c), round=0)

    # trophy case
    wood = plastic("case_wood", (110, 70, 45))
    case_x0, case_x1 = ox + 0.5, ox + 30
    cx = (case_x0 + case_x1) / 2
    w = case_x1 - case_x0
    box("case_back", (w, 0.2, 8), (cx, back - 0.1, 5.2), plastic("case_back", (30, 50, 100)), round=0)
    for z in (1.2, 3.8, 6.4, 9.0):
        box(f"case_shelf_{z}", (w, 1.6, 0.25), (cx, back - 0.8, z), wood)
    for x in (case_x0, case_x1):
        box(f"case_side_{x}", (0.3, 1.6, 8.0), (x, back - 0.8, 5.1), wood)
    n = 0
    for z in (1.33, 3.93, 6.53):
        x = case_x0 + 1.2
        while x < case_x1 - 0.8:
            trophy(f"case_trophy_{n}", (x, back - 0.8, z), scale=0.9 + 0.35 * ((n * 7) % 3) / 2)
            x += 2.1
            n += 1

    f_objs = fountain("hall_fountain", (ox - 28.5, back, 0))
    new_objs = fountain("hall_fountain_new", (ox - 28.5, back, 0), chrome=True)
    plaque = box("hall_plaque", (1.4, 0.1, 1.0), (ox - 30.8, back - 0.05, 6.0), plastic("plaque", (200, 160, 60), rough=0.3, spec=0.8))
    return {
        "back": back, "ox": ox,
        "theo_locker": (lockers[10][0], lockers[10][1] - 1.2, 0),
        "locker_door": (lockers[10][0], lockers[10][1] - 0.05, 4.6),
        "fountain": (ox - 28.5, back - 3.2, 0),
        "fountain_objs": f_objs, "fountain_new_objs": new_objs + [plaque],
        "case_mid": (cx, back - 1.0, 0),
    }


def science_board(name, loc):
    """A tri-fold science fair board standing on the floor, facing -Y."""
    x, y, z = loc
    white = plastic("board_white", (248, 248, 248))
    box(f"{name}_mid", (2.6, 0.1, 3.4), (x, y, z + 1.7), white)
    for s in (-1, 1):
        p = box(f"{name}_wing_{s}", (1.8, 0.1, 3.4), (x + s * 2.0, y - 0.5, z + 1.7), white)
        p.rotation_euler.z = -s * 0.5
    for i, c in enumerate([(220, 80, 70), (70, 140, 220), (90, 180, 110)]):
        box(f"{name}_card_{i}", (0.9, 0.05, 0.7), (x - 0.7 + i * 0.7, y - 0.08, z + 2.3 - (i % 2) * 1.1), plastic(f"board_card_{i}", c), round=0)
    text(f"{name}_title", "ISEF", (x, y - 0.1, z + 3.1), size=0.45, color=(40, 40, 60))


def home(ox=HOME):
    back = room("home", ox, 34, 22, (214, 230, 214), (176, 130, 90), height=20)
    for i in range(-8, 9):
        box(f"home_plank_{i}", (0.06, 22, 0.02), (ox + i * 2, 0, 0.01), plastic("plank_line", (150, 108, 72)), round=0)
    # fridge with the clipping, later the framed article
    fx = ox - 11
    box("fridge", (4.4, 3.4, 9.6), (fx, back - 1.7, 4.8), plastic("fridge", (240, 242, 244), rough=0.3, spec=0.6))
    box("fridge_split", (4.42, 3.42, 0.08), (fx, back - 1.7, 6.6), plastic("fridge_line", (200, 204, 210)), round=0)
    box("fridge_handle", (0.2, 0.25, 2.2), (fx + 1.7, back - 3.5, 5.4), plastic("chrome", (210, 214, 220), rough=0.15, spec=1.0))
    clip = [box("clip_paper", (1.6, 0.05, 2.0), (fx - 0.5, back - 3.44, 5.2), plastic("newsprint", (236, 232, 220)), round=0),
            box("clip_photo", (1.2, 0.06, 0.8), (fx - 0.5, back - 3.46, 5.6), plastic("clip_photo", (90, 140, 200)), round=0),
            box("clip_line1", (1.2, 0.06, 0.08), (fx - 0.5, back - 3.46, 5.0), plastic("print_line", (120, 120, 120)), round=0),
            box("clip_line2", (1.2, 0.06, 0.08), (fx - 0.5, back - 3.46, 4.7), plastic("print_line", (120, 120, 120)), round=0)]
    frame = [box("frame_wood", (2.0, 0.12, 2.5), (fx - 0.5, back - 3.47, 5.2), plastic("frame_wood", (60, 40, 30)), round=0.02),
             box("frame_paper", (1.6, 0.14, 2.1), (fx - 0.5, back - 3.48, 5.2), plastic("newsprint", (236, 232, 220)), round=0),
             box("frame_photo", (1.2, 0.16, 0.8), (fx - 0.5, back - 3.49, 5.65), plastic("frame_photo", (100, 170, 210)), round=0),
             box("frame_headline", (1.3, 0.16, 0.16), (fx - 0.5, back - 3.49, 4.95), plastic("print_dark", (40, 40, 40)), round=0),
             box("frame_line", (1.3, 0.16, 0.08), (fx - 0.5, back - 3.49, 4.6), plastic("print_line", (120, 120, 120)), round=0)]
    # counter, window, table
    box("counter", (8, 2.4, 3.2), (ox - 4, back - 1.2, 1.6), plastic("counter", (120, 150, 170)))
    box("counter_top", (8.2, 2.6, 0.3), (ox - 4, back - 1.2, 3.3), plastic("counter_top", (236, 236, 230)))
    box("home_window", (6, 0.2, 4), (ox + 8, back - 0.05, 7.5), plastic("window_day", (170, 215, 245), emit=0.6), round=0)
    box("home_window_frame", (6.6, 0.15, 4.6), (ox + 8, back + 0.02, 7.5), plastic("trim", "trim"), round=0)
    top = table("home_table", (ox + 4, -1, 0), size=(9, 5))
    for i, dx in enumerate((-2.5, 0, 2.5)):
        cylinder(f"plate_{i}", 0.7, 0.1, (ox + 4 + dx, -2.2, top + 0.05), plastic("plate", (250, 250, 250)), segments=20)
    seats = {
        "mum": chair("chair_mum", (ox + 1.5, 2.4, 0), color=(120, 80, 50)),
        "dad": chair("chair_dad", (ox + 6.5, 2.4, 0), color=(120, 80, 50)),
        "theo": chair("chair_theo", (ox + 4, -4.4, 0), yaw=math.pi, color=(120, 80, 50)),
    }
    light("home_light", "POINT", (ox + 4, -1, 11), 900, (255, 236, 210), size=2)
    return {"back": back, "ox": ox, "seats": seats, "clip": clip, "frame": frame,
            "fridge_front": (fx - 0.5, back - 5.2, 0), "table_top": top}


def bedroom(ox=BEDROOM):
    back = room("bed", ox, 28, 22, (120, 140, 180), (110, 96, 140), height=20)
    # window onto the town at night
    box("bed_window", (7, 0.2, 5), (ox - 1, back - 0.05, 7.5), plastic("night_glass", (20, 30, 70), emit=0.4), round=0)
    box("bed_window_frame", (7.6, 0.15, 5.6), (ox - 1, back + 0.02, 7.5), plastic("trim", "trim"), round=0)
    for i, (dx, dz) in enumerate(((-2.4, -1.4), (-1.2, -1.6), (0.6, -1.2), (1.8, -1.7), (2.8, -1.3), (-0.2, -1.8))):
        box(f"bed_window_light_{i}", (0.3, 0.05, 0.3), (ox - 1 + dx, back - 0.17, 7.5 + dz), plastic("far_light", (255, 220, 140), emit=3), round=0)
    # bed
    bx, by = ox - 7.5, back - 6
    box("bed_frame", (6.4, 10, 1.6), (bx, by, 0.8), plastic("bed_frame", (120, 84, 56)))
    box("bed_head", (6.4, 0.6, 4), (bx, by + 5, 2), plastic("bed_frame", (120, 84, 56)))
    box("bed_foot", (6.4, 0.5, 2.4), (bx, by - 5, 1.2), plastic("bed_frame", (120, 84, 56)))
    box("mattress", (6, 9.4, 0.9), (bx, by, 2.05), plastic("mattress", (245, 245, 245)))
    box("blanket", (6.2, 6, 0.4), (bx, by - 1.6, 2.6), plastic("blanket", (60, 120, 200)))
    box("pillow", (4, 1.8, 0.7), (bx, by + 3.8, 2.8), plastic("pillow", (250, 250, 250)), round=0.25)
    # desk, laptop, lamp, chairs
    dx, dy = ox + 7, back - 3
    top = table("desk", (dx, dy, 0), size=(8, 4), height=3.4, color=(170, 130, 90))
    box("laptop_base", (2.4, 1.6, 0.12), (dx - 0.5, dy - 0.3, top + 0.06), plastic("laptop", (180, 184, 190), rough=0.3))
    lid = box("laptop_lid", (2.4, 0.12, 1.6), (dx - 0.5, dy + 0.5, top + 0.85), plastic("laptop", (180, 184, 190), rough=0.3))
    lid.rotation_euler.x = -0.25
    box("laptop_screen", (2.1, 0.05, 1.35), (dx - 0.5, dy + 0.42, top + 0.85), plastic("laptop_screen", (190, 220, 255), emit=1.4), round=0).rotation_euler.x = -0.25
    cylinder("lamp_base", 0.4, 0.15, (dx + 2.8, dy + 0.6, top + 0.08), plastic("lamp_metal", (50, 50, 56)), segments=16)
    cylinder("lamp_pole", 0.08, 1.8, (dx + 2.8, dy + 0.6, top + 1.0), plastic("lamp_metal", (50, 50, 56)), segments=8)
    cylinder("lamp_shade", 0.6, 0.7, (dx + 2.8, dy + 0.6, top + 2.0), plastic("lamp_shade", (255, 220, 150), emit=1.0), segments=16)
    light("bed_lamp", "POINT", (dx + 2.8, dy - 0.2, top + 1.7), 260, (255, 210, 150), size=0.6)
    light("bed_room", "POINT", (ox - 3, back - 9, 11), 1100, (190, 200, 255), size=3)
    desk_seat = chair("desk_chair", (dx - 0.5, dy - 4.2, 0), yaw=math.pi, color=(60, 60, 70))
    guest_seat = chair("guest_chair", (ox - 0.5, back - 10.5, 0), yaw=math.pi / 2, color=(200, 90, 60))
    # shelf and a poster
    box("shelf", (6, 1.6, 0.3), (ox + 3.5, back - 0.8, 8.4), plastic("shelf", (170, 130, 90)))
    for i in range(4):
        box(f"book_{i}", (0.4, 1.2, 1.4), (ox + 1.4 + i * 0.5, back - 0.8, 9.25), plastic(f"book_{i % 3}", [(200, 70, 60), (60, 120, 190), (230, 190, 70)][i % 3]))
    box("poster", (3, 0.1, 4), (ox + 9.5, back - 0.05, 8.2), plastic("poster", (240, 200, 90)), round=0)
    return {"back": back, "ox": ox, "bed_edge": (bx + 3.0, by - 2.0, 2.5), "desk_top": top,
            "desk": (dx, dy), "desk_seat": desk_seat, "guest_seat": guest_seat,
            "perch_desk": (dx + 1.5, dy - 0.6, top), "perch_shelf": (ox + 5.2, back - 0.8, 8.55),
            "perch_foot": (bx + 1.5, by - 5, 2.4), "window": (ox - 1, back - 0.5, 7.5),
            "laptop": (dx - 0.5, dy - 0.3, top)}


def lab(ox=LAB):
    back = room("lab", ox, 36, 24, (210, 232, 232), (226, 228, 230), height=20)
    bench_m = plastic("bench", (80, 86, 96))
    top_m = plastic("bench_top", (40, 44, 50), rough=0.4)
    for i, by in enumerate((back - 6, back - 14)):
        box(f"bench_{i}", (16, 3, 2.8), (ox + 2, by, 1.4), bench_m)
        box(f"bench_{i}_top", (16.4, 3.4, 0.3), (ox + 2, by, 2.95), top_m)
        for k in range(6):
            x = ox - 4.5 + k * 2.4
            cylinder(f"beaker_{i}_{k}", 0.35, 0.9, (x, by + 0.6, 3.55), plastic("glass_blue", (170, 215, 240), rough=0.1, spec=0.8), segments=14)
            cylinder(f"tube_{i}_{k}", 0.12, 1.0, (x + 0.9, by - 0.6, 3.6), plastic(f"tube_{k % 3}", [(120, 200, 230), (230, 200, 90), (140, 220, 160)][k % 3], rough=0.2), segments=10)
    box("hood", (8, 4, 9), (ox - 13, back - 2, 4.5), plastic("hood", (236, 238, 240)))
    box("hood_glass", (7, 0.2, 4), (ox - 13, back - 4.05, 5.5), plastic("hood_glass", (180, 220, 235), rough=0.1, spec=0.8), round=0)
    text("lab_sign", "Brickvale Water Lab", (ox + 4, back - 0.1, 11.2), size=1.3, color=(30, 110, 170))
    # the wall of labelled sample bottles (on a shelf unit at the right)
    sx = ox + 14
    for r in range(4):
        z = 1.2 + r * 2.2
        box(f"bottle_shelf_{r}", (0.3 + 8, 1.4, 0.2), (sx - 3.5, back - 0.7, z), plastic("shelf", (170, 130, 90)))
        for c in range(9):
            bottle(f"wall_bottle_{r}_{c}", (sx - 7.3 + c * 0.9, back - 0.8, z + 0.1), color=[(40, 110, 200), (220, 70, 60)][(r * 9 + c) % 7 == 3])
    light("lab_light", "AREA", (ox, back - 10, 13), 1600, (240, 248, 255), size=14)
    return {"back": back, "ox": ox, "bench_front": (ox + 2, back - 9.2, 0), "shelf_wall": (sx - 3.5, back - 0.8, 4.5)}


def office(ox=OFFICE):
    back = room("office", ox, 28, 22, (232, 222, 200), (120, 124, 136), height=20)
    top = table("office_desk", (ox, back - 6, 0), size=(9, 4), height=3.2, color=(110, 76, 50))
    box("monitor", (3.2, 0.25, 2.0), (ox - 2, back - 5, top + 1.5), plastic("monitor", (30, 30, 36)))
    box("monitor_screen", (2.9, 0.05, 1.7), (ox - 2, back - 5.15, top + 1.5), plastic("screen_glow", (200, 225, 255), emit=1.3), round=0)
    box("monitor_stand", (0.3, 0.3, 0.6), (ox - 2, back - 5, top + 0.3), plastic("monitor", (30, 30, 36)))
    box("keyboard", (2.4, 0.9, 0.12), (ox - 2, back - 6.6, top + 0.06), plastic("keyboard", (60, 60, 66)))
    box("nameplate", (2.2, 0.4, 0.5), (ox + 2.2, back - 7.6, top + 0.25), plastic("nameplate", (60, 40, 30)))
    text("nameplate_text", "D. Reyes", (ox + 2.2, back - 7.82, top + 0.27), size=0.28, color=(230, 200, 120))
    seat = chair("office_chair", (ox, back - 3.4, 0), color=(40, 40, 50))
    box("office_window", (7, 0.2, 5), (ox + 7, back - 0.05, 7.5), plastic("window_day", (170, 215, 245), emit=0.6), round=0)
    box("office_window_frame", (7.6, 0.15, 5.6), (ox + 7, back + 0.02, 7.5), plastic("trim", "trim"), round=0)
    box("bookcase", (5, 1.6, 9), (ox - 9, back - 0.8, 4.5), plastic("bookcase", (110, 76, 50)))
    for r in range(3):
        for i in range(6):
            box(f"obook_{r}_{i}", (0.5, 1.1, 1.6), (ox - 11 + i * 0.75, back - 1.4, 2.0 + r * 2.8), plastic(f"book_{(r + i) % 3}", [(200, 70, 60), (60, 120, 190), (230, 190, 70)][(r + i) % 3]))
    cylinder("plant_pot", 0.8, 1.4, (ox + 11, back - 2, 0.7), plastic("pot", (190, 110, 70)), segments=16)
    ball("plant", 1.6, (ox + 11, back - 2, 2.6), plastic("leaves", "leaves", rough=0.8))
    text("office_sign", "Brickvale Unified School District", (ox, back - 0.1, 11.4), size=0.8, color=(60, 60, 70))
    light("office_light", "AREA", (ox, back - 10, 12.5), 1200, (255, 248, 236), size=12)
    return {"back": back, "ox": ox, "seat": seat, "desk_top": top, "desk_front": (ox + 1.5, back - 7.0, top)}


def district_map(ox=MAP, seed=4):
    """The district, as a flat model on the floor, with every fountain a dot.
    Returns the red dots (hidden at first) in the order they appear."""
    import random
    rng = random.Random(seed)
    box("map_base", (46, 46, 0.6), (ox, 0, 0.3), plastic("map_grass", (120, 176, 110), rough=0.9), round=0)
    road = plastic("map_road", (150, 150, 150))
    for i in range(-4, 5):
        box(f"map_road_x{i}", (46, 0.5, 0.05), (ox, i * 5, 0.62), road, round=0)
        box(f"map_road_y{i}", (0.5, 46, 0.05), (ox + i * 5, 0, 0.62), road, round=0)
    schools = [(-14, 13), (2, 15), (15, 10), (-16, -2), (-2, 2), (13, -4), (-10, -14), (4, -12), (17, -16)]
    blue_m = plastic("dot_blue", (50, 130, 220), emit=0.3)
    red_m = plastic("dot_red", (230, 50, 50), emit=0.6)
    dots, reds = [], []
    per = [24, 23, 24, 23, 24, 23, 24, 24, 23]          # 212
    for (sx, sy), n in zip(schools, per):
        box(f"school_{sx}_{sy}", (3.2, 2.2, 1.2), (ox + sx, sy, 1.2), plastic("map_school", (230, 220, 200)))
        gable_roof(f"school_roof_{sx}_{sy}", 3.6, 2.6, 0.9, (ox + sx, sy, 1.8), plastic("roof_red", "roof_red"))
        for k in range(n):
            a = rng.uniform(0, 2 * math.pi)
            r = rng.uniform(2.2, 4.0)
            dots.append((ox + sx + r * math.cos(a), sy + r * math.sin(a)))
    bad = sorted(rng.sample(range(len(dots)), 31), key=lambda i: rng.random())
    for i, (x, y) in enumerate(dots):
        cylinder(f"dot_{i}", 0.32, 0.25, (x, y, 0.75), blue_m, segments=12)
    for i in bad:
        x, y = dots[i]
        reds.append(cylinder(f"dot_red_{i}", 0.36, 0.3, (x, y, 0.8), red_m, segments=12))
    return {"ox": ox, "reds": reds, "count": len(dots)}


def board_room(ox=BOARD):
    back = room("board", ox, 44, 34, (120, 84, 60), (150, 110, 80), height=22)
    box("board_front", (44, 1, 22), (ox, -17, 11), plastic("board_wall", (120, 84, 60)), round=0)   # for shots facing the audience
    box("dais", (32, 6, 1.6), (ox, back - 3.5, 0.8), plastic("dais", (100, 66, 44)))
    box("dais_desk", (30, 1.2, 3.0), (ox, back - 6.0, 3.1), plastic("dais_desk", (90, 58, 38)))
    seats = []
    for i in range(5):
        x = ox - 12 + i * 6
        seats.append(chair(f"board_chair_{i}", (x, back - 3.6, 1.6), color=(40, 40, 50)))
        box(f"board_plate_{i}", (2.4, 0.3, 0.6), (x, back - 6.7, 4.3), plastic("nameplate", (60, 40, 30)))
    cylinder("board_seal", 2.0, 0.2, (ox, back - 0.2, 13.2), plastic("seal", (200, 170, 80), rough=0.3, spec=0.8), segments=32).rotation_euler.x = math.pi / 2
    # the big screen with the map
    box("board_screen", (12, 0.3, 6.6), (ox - 0, back - 0.3, 8.6), plastic("screen_frame", (20, 20, 24)))
    box("board_screen_glow", (11.4, 0.1, 6.0), (ox, back - 0.5, 8.6), plastic("screen_map", (120, 176, 110), emit=0.5), round=0)
    import random
    rng = random.Random(2)
    for i in range(60):
        red = i % 7 == 0
        x = ox + rng.uniform(-5.2, 5.2)
        z = 8.6 + rng.uniform(-2.7, 2.7)
        box(f"screen_dot_{i}", (0.28, 0.05, 0.28), (x, back - 0.58, z), plastic("dot_red" if red else "dot_blue", (230, 50, 50) if red else (50, 130, 220), emit=0.8), round=0)
    # podium and audience
    box("podium", (2.6, 2.0, 3.6), (ox, back - 13, 1.8), plastic("podium", (90, 58, 38)))
    box("podium_top", (3.0, 2.2, 0.3), (ox, back - 13.1, 3.7), plastic("podium", (90, 58, 38)))
    rows = []
    for r in range(3):
        row = []
        for c in range(8):
            x = ox - 12.6 + c * 3.6 + (1.8 if c >= 4 else -1.8)
            y = back - 19 - r * 4
            row.append(chair(f"aud_{r}_{c}", (x, y, 0), yaw=math.pi, color=(150, 40, 50)))
        rows.append(row)
    cylinder("gavel_head", 0.25, 0.8, (ox + 1, back - 6.2, 4.8), plastic("gavel", (90, 58, 38)), segments=12).rotation_euler.y = math.pi / 2
    light("board_light", "AREA", (ox, back - 14, 15.5), 2600, (255, 244, 228), size=24)
    return {"back": back, "ox": ox, "seats": seats, "rows": rows, "podium": (ox, back - 14.6, 0)}


def news_studio(ox=NEWS):
    back = room("news", ox, 30, 22, (20, 40, 90), (30, 34, 50), height=20)
    box("news_screen", (12, 0.2, 7), (ox + 4, back - 0.2, 7.5), plastic("news_screen", (40, 110, 200), emit=0.9), round=0)
    # the screen shows a fountain and a water drop
    box("news_fountain", (3, 0.1, 2.2), (ox + 4, back - 0.35, 7.0), plastic("fountain_new", (220, 226, 232), emit=0.6), round=0)
    ball("news_drop", 0.9, (ox + 4, back - 0.4, 9.2), plastic("news_drop", (140, 210, 255), emit=1.2), subdivisions=2)
    box("news_desk", (10, 3, 3.4), (ox - 2, back - 8, 1.7), plastic("news_desk", (230, 232, 240), rough=0.3, spec=0.6))
    box("news_desk_band", (10.1, 3.05, 0.6), (ox - 2, back - 8, 2.6), plastic("news_band", (200, 40, 50)))
    # lower third
    box("lower_third", (8.6, 0.2, 2.6), (ox, back - 13, 1.9), plastic("lower_third", (20, 30, 70), emit=0.3), round=0)
    box("lower_tag", (3.6, 0.25, 0.8), (ox - 1.2, back - 13.1, 3.55), plastic("lower_tag", (200, 40, 50), emit=0.4), round=0)
    text("lower_tag_text", "LOCAL NEWS", (ox - 1.2, back - 13.3, 3.55), size=0.42, color=(255, 255, 255), emit=0.5)
    text("headline", "Local junior gets\nthe lead out of\nschool water", (ox, back - 13.3, 1.9), size=0.5, color=(255, 255, 255), emit=0.5)
    light("news_key", "AREA", (ox - 2, back - 16, 10), 1400, (255, 250, 245), size=10, rot=(math.radians(55), 0, 0))
    return {"back": back, "ox": ox, "anchor_seat": (ox - 2, back - 6.2, 0)}


def water_lab_building(x=74, y=8):
    """The lab on the street, for the flyover: flat roof, blue band, sign."""
    walls = plastic("labb_wall", (240, 244, 248))
    box("labb_body", (22, 14, 11), (x, y + 7, 5.5), walls)
    box("labb_band", (22.2, 14.2, 1.4), (x, y + 7, 9.5), plastic("labb_band", (40, 120, 200)))
    box("labb_roof", (23, 15, 0.6), (x, y + 7, 11.3), plastic("roof_grey", "roof_grey"))
    for k in range(4):
        box(f"labb_win_{k}", (3, 0.2, 3), (x - 7.5 + k * 5, y - 0.1, 5.5), plastic("window", "window", rough=0.15, spec=0.6))
    box("labb_door", (3.4, 0.2, 5.5), (x, y - 0.12, 2.75), plastic("labb_door", (40, 120, 200)))
    text("labb_sign", "Brickvale Water Lab", (x, y - 0.3, 8.2), size=1.4, color=(30, 90, 160))
    ball("labb_drop", 1.6, (x, y + 7, 13.6), plastic("drop_blue", (60, 150, 230), rough=0.2, spec=0.7), subdivisions=2)
    cone = cylinder("labb_drop_tip", 0.5, 1.6, (x, y + 7, 15.4), plastic("drop_blue", (60, 150, 230)), segments=16)
    cone.scale = (1, 1, 1)
    return {"door": (x, y - 3, SIDEWALK_TOP), "roof": (x, y + 7, 12)}


def party(house_x=18, front_y=8):
    """Turn one street house into a party: coloured lights, string lights."""
    colours = [(255, 60, 160), (60, 200, 255), (255, 210, 60), (140, 80, 255)]
    lights = []
    for i, c in enumerate(colours):
        lights.append(light(f"party_{i}", "POINT", (house_x - 6 + i * 4, front_y - 3, 3.5), 400, c, size=1.0))
    for i in range(14):
        x = house_x - 7 + i
        sag = 0.6 * math.sin(math.pi * i / 13)
        ball(f"string_{i}", 0.2, (x, front_y - 0.6, 9.2 - sag), plastic(f"string_{i % 4}", colours[i % 4], emit=4), subdivisions=1)
    for s in (-1, 1):
        box(f"party_glow_{s}", (2.8, 0.1, 2.8), (house_x + s * 4.5, front_y + 0.02, 5.0), plastic(f"party_win_{s}", colours[(s + 1) // 2], emit=3), round=0)
    return lights


def street_lamps_lit():
    """Pools of light under the street lamps, for night."""
    for i, x in enumerate((-30, 6, 42)):
        light(f"lamp_pool_{i}", "POINT", (x, -0.6, SIDEWALK_TOP + 9.0), 600, (255, 226, 170), size=0.6)
