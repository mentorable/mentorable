"""A classic R6 character built to Roblox's proportions, posed frame by frame.

R6 is six rigid parts on five joints, so there is no skinning: each limb hangs
from an empty at its joint and a pose is just joint rotations. Sizes are the
real ones in studs: torso 2 x 1 x 2, arms and legs 1 x 1 x 2, shoulders 0.5
below the top of the torso, hips at its bottom.

The character faces -Y. Its right side is -X. A positive X rotation on a
shoulder or hip swings that limb backwards; -pi/2 holds an arm straight out
in front, -pi straight up.

Looks are built from parts too: hair, a coat over the shirt, medals,
glasses, goggles, a tie. Props are held by parenting them to a hand
(`hold`), so they follow the arm.

Once a real avatar is exported from Studio, its meshes can replace these
boxes under the same joints and every animation keeps working.
"""

import math

from .face import MOUTHS, head_material
from .kit import ball, box, cylinder, empty, plastic

HAND = (0, 0, -1.55)      # the end of an arm, from its shoulder
SEAT = 1.5                # a sitting character's root is this far below the seat top


class R6:
    def __init__(self, name, loc=(0, 0, 0), yaw=0.0, skin="skin_yellow", shirt="shirt_red", pants="pants_navy",
                 arms=None, hair=None, hair_color=(70, 45, 30), coat=None, wear=(), medals=0):
        """arms: sleeve colour (default skin, a T-shirt). hair: None, "short",
        "long", "bun", "swoop" or "cap". coat: (coat colour, colour showing
        down the front), e.g. a lab coat or a blazer; it covers the arms.
        wear: any of "glasses", "goggles", "tie". medals: how many to hang."""
        self.name = name
        torso_c = coat[0] if coat else shirt
        arm_c = coat[0] if coat else (arms or skin)
        torso_m = plastic(f"{name}_torso", torso_c)
        arm_m = plastic(f"{name}_arm", arm_c)
        pants_m = plastic(f"{name}_pants", pants)
        head_m, self.face = head_material(f"{name}_head", skin)

        self.root = empty(name, loc, size=1.0)           # between the feet, on the ground
        self.root.rotation_euler.z = yaw
        self.body = empty(f"{name}_body", parent=self.root)
        box(f"{name}_torso", (2, 1, 2), (0, 0, 3), torso_m, self.body)

        self.neck = empty(f"{name}_neck", (0, 0, 4), self.body)
        head = cylinder(f"{name}_headmesh", 0.6, 1.2, (0, 0, 0.55), head_m, self.neck, segments=40)
        mod = head.modifiers.new("Round", "BEVEL")      # the rounded top and bottom of the classic head
        mod.width = 0.2
        mod.segments = 6
        mod.limit_method = "ANGLE"
        mod.harden_normals = True

        self.r_shoulder = empty(f"{name}_r_shoulder", (-1.5, 0, 3.5), self.body)
        self.l_shoulder = empty(f"{name}_l_shoulder", (1.5, 0, 3.5), self.body)
        box(f"{name}_r_arm", (1, 1, 2), (0, 0, -0.5), arm_m, self.r_shoulder)
        box(f"{name}_l_arm", (1, 1, 2), (0, 0, -0.5), arm_m, self.l_shoulder)

        self.r_hip = empty(f"{name}_r_hip", (-0.5, 0, 2), self.body)
        self.l_hip = empty(f"{name}_l_hip", (0.5, 0, 2), self.body)
        box(f"{name}_r_leg", (1, 1, 2), (0, 0, -1), pants_m, self.r_hip)
        box(f"{name}_l_leg", (1, 1, 2), (0, 0, -1), pants_m, self.l_hip)

        if coat:
            inner = plastic(f"{name}_inner", coat[1])
            box(f"{name}_front", (0.62, 0.06, 1.96), (0, -0.5, 3), inner, self.body, round=0.01)
        if hair:
            self._hair(hair, plastic(f"{name}_hair", hair_color, rough=0.7))
        for w in wear:
            getattr(self, f"_{w}")()
        for i in range(medals):
            self._medal(i, medals)

    # ── looks ────────────────────────────────────────────────────────────────
    def _hair(self, style, mat):
        n, p = self.name, self.neck
        if style == "cap":
            cap = cylinder(f"{n}_cap", 0.66, 0.42, (0, 0, 1.02), mat, p, segments=40)
            box(f"{n}_brim", (1.1, 0.7, 0.1), (0, -0.75, 0.86), mat, p)
            cap.name = f"{n}_cap"
            return
        cylinder(f"{n}_hair_top", 0.65, 0.4, (0, 0, 1.0), mat, p, segments=40)
        box(f"{n}_hair_back", (1.24, 0.3, 0.8), (0, 0.5, 0.72), mat, p, round=0.08)
        box(f"{n}_fringe", (1.12, 0.22, 0.2), (0, -0.54, 1.02), mat, p, round=0.06)
        if style == "long":
            box(f"{n}_hair_long", (1.34, 0.36, 1.7), (0, 0.5, 0.15), mat, p, round=0.1)
            for s in (-1, 1):
                box(f"{n}_hair_side_{s}", (0.18, 0.9, 1.25), (s * 0.66, 0.05, 0.35), mat, p, round=0.06)
        elif style == "bun":
            ball(f"{n}_bun", 0.34, (0, 0.42, 1.2), mat, p, subdivisions=2)
        elif style == "swoop":
            box(f"{n}_swoop", (1.2, 0.5, 0.3), (0.12, -0.38, 1.22), mat, p, round=0.1)

    def _glasses(self):
        frame = plastic("glasses_frame", (30, 30, 34), rough=0.4)
        for s in (-1, 1):
            box(f"{self.name}_lens_{s}", (0.34, 0.06, 0.26), (s * 0.22, -0.62, 0.67), frame, self.neck, round=0.02)
        box(f"{self.name}_bridge", (0.14, 0.05, 0.05), (0, -0.62, 0.7), frame, self.neck, round=0)

    def _goggles(self):
        band = plastic("goggle_band", (40, 44, 52), rough=0.6)
        lens = plastic("goggle_lens", (170, 220, 240), rough=0.1, spec=0.8)
        cylinder(f"{self.name}_goggle_band", 0.63, 0.22, (0, 0, 0.7), band, self.neck, segments=40)
        box(f"{self.name}_goggle_lens", (0.95, 0.14, 0.32), (0, -0.6, 0.7), lens, self.neck, round=0.05)

    def _tie(self):
        box(f"{self.name}_tie", (0.2, 0.08, 1.2), (0, -0.53, 3.25), plastic("tie", (180, 30, 40)), self.body, round=0.01)

    def _medal(self, i, count):
        gold = plastic("medal_gold", (230, 180, 50), rough=0.25, spec=0.9)
        ribbon = plastic(f"ribbon_{i % 3}", [(40, 80, 200), (200, 40, 50), (240, 240, 240)][i % 3])
        x = (i - (count - 1) / 2) * 0.55
        drop = 0.1 * (i % 2)
        box(f"{self.name}_ribbon_{i}", (0.16, 0.05, 0.8), (x, -0.53, 3.55 - drop), ribbon, self.body, round=0)
        disc = cylinder(f"{self.name}_medal_{i}", 0.2, 0.06, (x, -0.56, 3.1 - drop), gold, self.body, segments=20)
        disc.rotation_euler.x = math.pi / 2

    def hold(self, obj, hand="r", offset=(0, 0, 0)):
        """Parent a prop to a hand. Build the prop at the origin, upright."""
        obj.parent = self.r_shoulder if hand == "r" else self.l_shoulder
        obj.location = (HAND[0] + offset[0], HAND[1] + offset[1], HAND[2] + offset[2])
        return obj

    # ── keys ─────────────────────────────────────────────────────────────────
    def key(self, frame, pose):
        """Key one frame. pose holds any of: pos (x, y, z), yaw, lean, r_arm,
        l_arm, r_leg, l_leg (X rotations, radians), r_arm_out, l_arm_out
        (raise sideways; negative swings inwards), head (x, y, z rotation)."""
        if "pos" in pose:
            self.root.location = pose["pos"]
            self.root.keyframe_insert("location", frame=frame)
        if "yaw" in pose:
            self.root.rotation_euler.z = pose["yaw"]
            self.root.keyframe_insert("rotation_euler", frame=frame)
        self.body.rotation_euler.x = -pose.get("lean", 0.0)
        self.body.keyframe_insert("rotation_euler", frame=frame)
        for joint, x_key, y_key in ((self.r_shoulder, "r_arm", "r_arm_out"),
                                    (self.l_shoulder, "l_arm", "l_arm_out"),
                                    (self.r_hip, "r_leg", None),
                                    (self.l_hip, "l_leg", None)):
            joint.rotation_euler.x = pose.get(x_key, 0.0)
            if y_key:
                out = pose.get(y_key, 0.0)
                joint.rotation_euler.y = -out if joint is self.r_shoulder else out
            joint.keyframe_insert("rotation_euler", frame=frame)
        self.neck.rotation_euler = pose.get("head", (0.0, 0.0, 0.0))
        self.neck.keyframe_insert("rotation_euler", frame=frame)

    def key_face(self, frame, blink=None, mouth=None):
        """mouth: "smile", "small", "big", "flat", "frown" (or 0, 1, 2 for
        smile, small, big). Held until the next key once finish() has run."""
        vals = {}
        if blink is not None:
            vals["blink"] = 1.0 if blink else 0.0
        if mouth is not None:
            if isinstance(mouth, int):
                mouth = ("smile", "small", "big")[mouth]
            for k in MOUTHS:
                vals[f"mouth_{k}"] = 1.0 if mouth == k else 0.0
        for k, v in vals.items():
            sock = self.face[k].outputs[0]
            sock.default_value = v
            sock.keyframe_insert("default_value", frame=frame)

    def finish(self):
        """Call after the last key: joints move linearly between per-frame keys,
        face shapes switch instead of blending."""
        for obj in (self.root, self.body, self.neck, self.r_shoulder, self.l_shoulder, self.r_hip, self.l_hip):
            set_interpolation(obj, "LINEAR")
        set_interpolation(self.face["blink"].id_data, "CONSTANT")


def fcurves(idblock):
    """Every F-curve on an object or node tree (Blender 5 keeps them in
    layers, strips and channel bags)."""
    ad = idblock.animation_data
    if not ad or not ad.action:
        return
    for layer in ad.action.layers:
        for strip in layer.strips:
            for bag in strip.channelbags:
                yield from bag.fcurves


def set_interpolation(idblock, kind):
    """LINEAR, CONSTANT or BEZIER on every key of idblock. Keys inserted from
    Python ignore the interpolation preference, so set it afterwards."""
    for fc in fcurves(idblock):
        for k in fc.keyframe_points:
            k.interpolation = kind
