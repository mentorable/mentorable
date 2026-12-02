"""Building blocks: colours, plastic materials, parts and empties.

One Blender unit is one Roblox stud. Every helper builds its mesh with bmesh
and links it straight into the scene, so nothing depends on the UI context and
the whole scene can be built in background mode.
"""

import math

import bmesh
import bpy
from mathutils import Vector

# Roblox BrickColors and set colours, as sRGB 0-255. Materials convert them.
COLORS = {
    "skin_yellow": (245, 205, 48),     # Bright yellow, the classic skin
    "shirt_red": (196, 40, 28),        # Bright red
    "pants_navy": (32, 52, 86),
    "grass": (91, 154, 76),
    "road": (64, 64, 68),
    "road_line": (238, 238, 232),
    "sidewalk": (200, 200, 196),
    "curb": (170, 170, 166),
    "trunk": (105, 64, 40),            # Reddish brown
    "leaves": (75, 151, 75),           # Bright green
    "leaves_dark": (39, 112, 58),
    "pole": (60, 62, 66),
    "lamp": (255, 238, 190),
    "window": (150, 200, 235),
    "trim": (248, 248, 248),           # Institutional white
    "door": (105, 64, 40),
    "path": (180, 176, 168),
    "house_blue": (128, 170, 214),
    "house_cream": (238, 222, 180),
    "house_mint": (160, 210, 180),
    "house_peach": (240, 176, 140),
    "house_white": (236, 236, 236),
    "roof_dark": (86, 66, 60),
    "roof_grey": (90, 94, 104),
    "roof_red": (150, 60, 48),
}


def srgb(c):
    """sRGB 0-255 to the linear RGBA Blender's colour inputs expect."""
    def ch(v):
        v /= 255.0
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    return (ch(c[0]), ch(c[1]), ch(c[2]), 1.0)


def color(name_or_rgb):
    return COLORS[name_or_rgb] if isinstance(name_or_rgb, str) else name_or_rgb


def plastic(name, rgb, rough=0.55, spec=0.35, emit=0.0):
    """Roblox SmoothPlastic: mostly diffuse, a soft highlight."""
    mat = bpy.data.materials.get(name)
    if mat:
        return mat
    mat = bpy.data.materials.new(name)
    p = mat.node_tree.nodes["Principled BSDF"]
    lin = srgb(color(rgb))
    p.inputs["Base Color"].default_value = lin
    p.inputs["Roughness"].default_value = rough
    p.inputs["Specular IOR Level"].default_value = spec
    if emit:
        p.inputs["Emission Color"].default_value = lin
        p.inputs["Emission Strength"].default_value = emit
    mat.diffuse_color = lin
    return mat


def link(obj, parent=None):
    bpy.context.scene.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def empty(name, loc=(0, 0, 0), parent=None, size=0.5):
    obj = bpy.data.objects.new(name, None)
    obj.empty_display_size = size
    obj.location = loc
    return link(obj, parent)


def _mesh_obj(name, bm, mat, loc, parent, smooth=False, sharp_angle=None):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if smooth:
        me.shade_smooth()
        if sharp_angle is not None:
            me.set_sharp_from_angle(angle=math.radians(sharp_angle))
    if mat is not None:
        me.materials.append(mat)
    obj = bpy.data.objects.new(name, me)
    obj.location = loc
    return link(obj, parent)


def bevel(obj, width, segments=2, angle=40, harden=False):
    if width <= 0:
        return
    mod = obj.modifiers.new("Bevel", "BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(angle)
    mod.harden_normals = harden


def box(name, size, loc=(0, 0, 0), mat=None, parent=None, round=0.035):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co = Vector((v.co.x * size[0], v.co.y * size[1], v.co.z * size[2]))
    obj = _mesh_obj(name, bm, mat, loc, parent)
    bevel(obj, min(round, min(size) * 0.2))
    return obj


def cylinder(name, radius, height, loc=(0, 0, 0), mat=None, parent=None, segments=24):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segments,
                          radius1=radius, radius2=radius, depth=height)
    return _mesh_obj(name, bm, mat, loc, parent, smooth=True, sharp_angle=40)


def ball(name, radius, loc=(0, 0, 0), mat=None, parent=None, subdivisions=1):
    """Low-poly and flat shaded, like a Roblox tree crown."""
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdivisions, radius=radius)
    return _mesh_obj(name, bm, mat, loc, parent)


def gable_roof(name, width, depth, height, loc=(0, 0, 0), mat=None, parent=None):
    """A gable roof with its ridge along X, sitting on loc."""
    bm = bmesh.new()
    hw, hd = width / 2, depth / 2
    v = [bm.verts.new(c) for c in (
        (-hw, -hd, 0), (hw, -hd, 0), (hw, hd, 0), (-hw, hd, 0), (-hw, 0, height), (hw, 0, height))]
    bm.faces.new((v[0], v[1], v[5], v[4]))
    bm.faces.new((v[2], v[3], v[4], v[5]))
    bm.faces.new((v[0], v[4], v[3]))
    bm.faces.new((v[1], v[2], v[5]))
    bm.faces.new((v[3], v[2], v[1], v[0]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return _mesh_obj(name, bm, mat, loc, parent)
