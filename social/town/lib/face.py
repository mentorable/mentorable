"""The R6 face: drawn in code and switched by keyframes.

Each feature (open eyes, closed eyes, smile, small and big open mouth) is its
own black-on-transparent image, drawn with numpy and supersampled for smooth
edges. The head material projects them onto the front of the head along Y
and mixes them with three keyable values:

    blink        0 open eyes, 1 closed
    mouth_<name> 1 shows that mouth (small, big, flat, frown); the smile
                 shows when they are all 0

Swap a feature by drawing a different mask; the material does not change.
Texture space is the front 1.2 x 1.2 studs of the head, u right, v up.
"""

import bpy
import numpy as np

from .kit import color, srgb

RES = 512
SS = 3          # supersampling for antialiased edges
HEAD = 1.2      # studs covered by the texture, both ways


def _grid():
    n = RES * SS
    c = (np.arange(n) + 0.5) / n
    return np.meshgrid(c, c)   # row 0 is v = 0, the bottom, as Blender stores pixels


def _ellipse(u, v, cx, cy, rx, ry):
    return ((u - cx) / rx) ** 2 + ((v - cy) / ry) ** 2 <= 1.0


def _arc(u, v, cx, cy, r, thick, a0, a1):
    d = np.hypot(u - cx, v - cy)
    ang = np.degrees(np.arctan2(v - cy, u - cx)) % 360
    band = (np.abs(d - r) <= thick / 2) & (ang >= a0) & (ang <= a1)
    for a in (a0, a1):   # round the ends
        ex, ey = cx + r * np.cos(np.radians(a)), cy + r * np.sin(np.radians(a))
        band |= np.hypot(u - ex, v - ey) <= thick / 2
    return band


_IMAGES = {}


def _image(name, mask):
    """Drawn once per feature and shared by every head."""
    if name in _IMAGES:
        return _IMAGES[name]
    alpha = mask.astype(np.float32).reshape(RES, SS, RES, SS).mean(axis=(1, 3))
    px = np.zeros((RES, RES, 4), np.float32)
    px[..., 3] = alpha
    img = bpy.data.images.new(name, RES, RES, alpha=True)
    img.pixels.foreach_set(px.ravel())
    img.pack()
    _IMAGES[name] = img
    return img


_CLASSIC = {}


def classic_masks():
    """The classic smile face plus the frames it needs to blink and talk.
    Drawn once per run."""
    if _CLASSIC:
        return _CLASSIC
    u, v = _grid()
    eye_y = 0.60
    eyes = [(0.39, eye_y), (0.61, eye_y)]
    _CLASSIC.update({
        "eyes_open": _ellipse(u, v, *eyes[0], 0.036, 0.075) | _ellipse(u, v, *eyes[1], 0.036, 0.075),
        "eyes_shut": _ellipse(u, v, eyes[0][0], eye_y - 0.02, 0.046, 0.013)
                     | _ellipse(u, v, eyes[1][0], eye_y - 0.02, 0.046, 0.013),
        "smile": _arc(u, v, 0.5, 0.52, 0.165, 0.03, 208, 332),
        "mouth_small": _ellipse(u, v, 0.5, 0.40, 0.065, 0.045),
        "mouth_big": (v <= 0.45) & _ellipse(u, v, 0.5, 0.45, 0.14, 0.12),
        "mouth_flat": ((np.abs(v - 0.42) <= 0.015) & (np.abs(u - 0.5) <= 0.09))
                      | _ellipse(u, v, 0.41, 0.42, 0.015, 0.015) | _ellipse(u, v, 0.59, 0.42, 0.015, 0.015),
        "mouth_frown": _arc(u, v, 0.5, 0.30, 0.13, 0.028, 40, 140),
    })
    return _CLASSIC

MOUTHS = ("small", "big", "flat", "frown")


def head_material(name, skin, masks=None):
    """Skin plus the face. Returns (material, {key name: value node})."""
    masks = masks or classic_masks()
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    N, L = nt.nodes, nt.links
    p = N["Principled BSDF"]
    p.inputs["Roughness"].default_value = 0.5
    p.inputs["Specular IOR Level"].default_value = 0.35
    mat.diffuse_color = srgb(color(skin))

    tc = N.new("ShaderNodeTexCoord")
    sep = N.new("ShaderNodeSeparateXYZ")
    L.new(tc.outputs["Object"], sep.inputs[0])
    uv = N.new("ShaderNodeCombineXYZ")
    L.new(sep.outputs["X"], uv.inputs["X"])
    L.new(sep.outputs["Z"], uv.inputs["Y"])
    mp = N.new("ShaderNodeMapping")
    mp.vector_type = "POINT"
    mp.inputs["Scale"].default_value = (1 / HEAD, 1 / HEAD, 1)
    mp.inputs["Location"].default_value = (0.5, 0.5, 0)
    L.new(uv.outputs["Vector"], mp.inputs["Vector"])

    def tex(key):
        t = N.new("ShaderNodeTexImage")
        t.image = _image(f"face_{key}", masks[key])
        t.extension = "CLIP"
        t.interpolation = "Linear"
        L.new(mp.outputs["Vector"], t.inputs["Vector"])
        return t.outputs["Alpha"]

    def m(op, a, b=None, clamp=False):
        n = N.new("ShaderNodeMath")
        n.operation = op
        n.use_clamp = clamp
        for i, x in enumerate((a, b)):
            if x is None:
                continue
            if isinstance(x, (int, float)):
                n.inputs[i].default_value = x
            else:
                L.new(x, n.inputs[i])
        return n.outputs[0]

    def value(key):
        n = N.new("ShaderNodeValue")
        n.name = n.label = key
        n.outputs[0].default_value = 0.0
        return n

    keys = {"blink": value("blink")}
    keys.update({f"mouth_{k}": value(f"mouth_{k}") for k in MOUTHS})
    blink = keys["blink"].outputs[0]

    eo, es = tex("eyes_open"), tex("eyes_shut")
    eyes = m("ADD", eo, m("MULTIPLY", m("SUBTRACT", es, eo), blink))
    closed = 1.0
    mouth = None
    for k in MOUTHS:
        on = keys[f"mouth_{k}"].outputs[0]
        closed = m("SUBTRACT", closed, on, clamp=True)
        part = m("MULTIPLY", tex(f"mouth_{k}"), on)
        mouth = part if mouth is None else m("ADD", mouth, part)
    mouth = m("ADD", mouth, m("MULTIPLY", tex("smile"), closed))
    face = m("MAXIMUM", eyes, mouth)

    nsep = N.new("ShaderNodeSeparateXYZ")
    L.new(tc.outputs["Normal"], nsep.inputs[0])
    front = m("LESS_THAN", nsep.outputs["Y"], -0.25)   # only the side facing -Y
    ink = m("MULTIPLY", face, front)

    base = N.new("ShaderNodeVectorMath")
    base.operation = "SCALE"
    base.inputs[0].default_value = srgb(color(skin))[:3]
    L.new(m("SUBTRACT", 1.0, ink), base.inputs["Scale"])
    L.new(base.outputs["Vector"], p.inputs["Base Color"])
    return mat, keys
