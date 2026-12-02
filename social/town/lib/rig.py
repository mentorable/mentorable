"""A classic R6 character built to Roblox's proportions, posed frame by frame.

R6 is six rigid parts on five joints, so there is no skinning: each limb hangs
from an empty at its joint and a pose is just joint rotations. Sizes are the
real ones in studs: torso 2 x 1 x 2, arms and legs 1 x 1 x 2, shoulders 0.5
below the top of the torso, hips at its bottom.

The character faces -Y. Its right side is -X. A positive X rotation on a
shoulder or hip swings that limb backwards.

Once a real avatar is exported from Studio, its meshes can replace these
boxes under the same joints and every animation keeps working.
"""

from .face import head_material
from .kit import box, cylinder, empty, plastic


class R6:
    def __init__(self, name, skin="skin_yellow", shirt="shirt_red", pants="pants_navy", arms=None):
        arms = arms or skin
        self.name = name
        skin_m = plastic(f"{name}_skin", skin)
        shirt_m = plastic(f"{name}_shirt", shirt)
        pants_m = plastic(f"{name}_pants", pants)
        arm_m = skin_m if arms == skin else plastic(f"{name}_sleeve", arms)
        head_m, self.face = head_material(f"{name}_head", skin)

        self.root = empty(f"{name}", size=1.0)            # between the feet, on the ground
        self.body = empty(f"{name}_body", parent=self.root)
        box(f"{name}_torso", (2, 1, 2), (0, 0, 3), shirt_m, self.body)

        self.neck = empty(f"{name}_neck", (0, 0, 4), self.body)
        head = cylinder(f"{name}_headmesh", 0.6, 1.2, (0, 0, 0.55), head_m, self.neck, segments=40)
        mod = head.modifiers.new("Round", "BEVEL")       # the rounded top and bottom of the classic head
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

    def key(self, frame, pose):
        """Key one frame. pose holds any of: pos (x, y, z), yaw, r_arm, l_arm,
        r_leg, l_leg (X rotations, radians), r_arm_out, l_arm_out (raise sideways),
        head (x, y, z rotation)."""
        if "pos" in pose:
            self.root.location = pose["pos"]
            self.root.keyframe_insert("location", frame=frame)
        if "yaw" in pose:
            self.root.rotation_euler.z = pose["yaw"]
            self.root.keyframe_insert("rotation_euler", frame=frame)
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

    def finish(self):
        """Call after the last key: joints move linearly between per-frame keys,
        face shapes switch instead of blending."""
        for obj in (self.root, self.body, self.neck, self.r_shoulder, self.l_shoulder, self.r_hip, self.l_hip):
            set_interpolation(obj, "LINEAR")
        set_interpolation(self.face["blink"].id_data, "CONSTANT")

    def key_face(self, frame, blink=None, mouth=None):
        """mouth: 0 smile, 1 small open, 2 big open. Held until the next key
        once finish() has run."""
        vals = {}
        if blink is not None:
            vals["blink"] = 1.0 if blink else 0.0
        if mouth is not None:
            vals["mouth_small"] = 1.0 if mouth == 1 else 0.0
            vals["mouth_big"] = 1.0 if mouth == 2 else 0.0
        for k, v in vals.items():
            sock = self.face[k].outputs[0]
            sock.default_value = v
            sock.keyframe_insert("default_value", frame=frame)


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
