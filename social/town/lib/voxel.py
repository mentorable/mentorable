"""The agent mascots as chunky voxel toys, built from the app's pixel art.

The sprites are the 32 x 32 grids the web app draws (exported to sprites/*.json
by scripts/export_sprites.mjs). Every frame of every state becomes its own
mesh under one root empty, and animation is a matter of showing one frame mesh
at a time, the way the app flips frames.

Each pixel becomes a column of voxels through the bird's depth (Y), centred
on Y = 0, so a camera at -Y sees the sprite exactly as drawn (beak toward +X)
and the back is its mirror image. How deep a column goes follows a rounded
cross-section: thick in the middle of a broad form (body, head, pouch), thin
at its edges and through narrow ones (legs, neck, tail, crest). The dark
outline round the silhouette is kept as a thin rim, so straight on it still
reads as the sprite's outline and from a 3/4 view it is a fine seam rather
than a dark band round the sides. Only faces between a filled voxel and an
empty cell are built.

    bird = Mascot("talon", "talon", height=4.0, loc=(3, 0, 0))
    bird.play("idle", 1, 99)
    bird.play("flying", 100, 180)
"""

import json
import math
import os

import bmesh
import bpy
import numpy as np

from .kit import empty, link, plastic
from .rig import set_interpolation

SPRITES = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "sprites")
_REACH = 12     # how far (in pixels) the distance search looks; wider than any form on a 32 grid


def load(sprite):
    """The sprite's data: width, height, palette and states."""
    with open(os.path.join(SPRITES, f"{sprite}.json")) as fh:
        return json.load(fh)


def hex_rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def _offsets(reach):
    out = []
    for dy in range(-reach, reach + 1):
        for dx in range(-reach, reach + 1):
            r = math.hypot(dx, dy)
            if 0 < r <= reach:
                out.append((dy, dx, r))
    out.sort(key=lambda o: o[2])
    return out


_OFFS = _offsets(_REACH)


def _shifted(a, dy, dx, fill):
    """a[y + dy, x + dx], with fill outside the grid."""
    h, w = a.shape
    out = np.full_like(a, fill)
    ys, yd = (slice(dy, h), slice(0, h - dy)) if dy >= 0 else (slice(0, h + dy), slice(-dy, h))
    xs, xd = (slice(dx, w), slice(0, w - dx)) if dx >= 0 else (slice(0, w + dx), slice(-dx, w))
    out[yd, xd] = a[ys, xs]
    return out


def _depths(grid, depth, outline, rim, cap, smooth=True):
    """Half-depth in voxels (a column spans 2k + 1 voxels) for every filled pixel.

    Distance to the nearest empty pixel gives how far in from the edge each
    pixel is; the largest such distance whose disc covers the pixel gives how
    wide the form it belongs to is (local thickness). The column is then as
    deep as a round cross-section of that width at that point, times depth.
    """
    filled = grid != "."
    dist = np.where(filled, float(_REACH + 1), 0.0)
    for dy, dx, r in _OFFS:
        hole = ~_shifted(filled, dy, dx, False)
        dist = np.where(filled & hole & (dist > r), r, dist)
    wide = dist.copy()
    for dy, dx, r in _OFFS:
        other = _shifted(dist, dy, dx, 0.0)
        wide = np.where(filled & (other > r) & (other > wide), other, wide)
    radius = np.maximum(wide - 0.5, 0.5)            # edge of the form to its middle
    off = radius - (dist - 0.5)                     # how far this pixel is from the middle
    half = np.sqrt(np.clip(radius ** 2 - off ** 2, 0.0, None)) * depth
    if smooth:      # average with filled neighbours, so the terraces run in clean bands
        total, count = half.copy(), filled.astype(float)
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            nf = _shifted(filled, dy, dx, False)
            total += np.where(nf, _shifted(half, dy, dx, 0.0), 0.0)
            count += nf
        half = np.where(filled, total / np.maximum(count, 1), 0.0)
    k = np.clip(np.round(half - 0.5), 0, cap).astype(int)
    if outline:
        edge = np.zeros_like(filled)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                if dy or dx:
                    edge |= ~_shifted(filled, dy, dx, False)
        k = np.where(filled & edge & (grid == outline), np.minimum(k, rim), k)
    return np.where(filled, k, -1)


def _frame_mesh(name, rows, chars, size, cx, base, depth, outline, rim, cap, smooth):
    """One frame as a mesh: x right, z up, feet on z = 0, centred on Y."""
    grid = np.array([list(r) for r in rows])
    h, w = grid.shape
    k = _depths(grid, depth, outline, rim, cap, smooth)
    bm = bmesh.new()
    verts = {}

    def v(x, y, z):
        key = (x, y, z)            # in half-voxel steps, so keys are exact
        if key not in verts:
            verts[key] = bm.verts.new((x * size / 2, y * size / 2, z * size / 2))
        return verts[key]

    def quad(mat, *pts):
        f = bm.faces.new([v(*p) for p in pts])
        f.material_index = mat

    for r in range(h):
        for c in range(w):
            kk = k[r, c]
            if kk < 0:
                continue
            m = chars[grid[r, c]]
            x0, x1 = 2 * (c - cx), 2 * (c - cx) + 2          # half-voxel units
            z0, z1 = 2 * (base - r), 2 * (base - r) + 2
            y = 2 * kk + 1                                  # the column spans -y .. y
            quad(m, (x0, -y, z0), (x1, -y, z0), (x1, -y, z1), (x0, -y, z1))      # front, -Y
            quad(m, (x0, y, z1), (x1, y, z1), (x1, y, z0), (x0, y, z0))          # back, +Y
            for dr, dc in ((0, -1), (0, 1), (-1, 0), (1, 0)):
                rr, cc = r + dr, c + dc
                kn = k[rr, cc] if 0 <= rr < h and 0 <= cc < w else -1
                if kn >= kk:
                    continue
                spans = [(-y, y)] if kn < 0 else [(-y, -(2 * kn + 1)), (2 * kn + 1, y)]
                for ya, yb in spans:
                    if dc == -1:      # facing -X
                        quad(m, (x0, ya, z0), (x0, ya, z1), (x0, yb, z1), (x0, yb, z0))
                    elif dc == 1:     # facing +X
                        quad(m, (x1, ya, z0), (x1, yb, z0), (x1, yb, z1), (x1, ya, z1))
                    elif dr == -1:    # the row above: facing +Z
                        quad(m, (x0, ya, z1), (x1, ya, z1), (x1, yb, z1), (x0, yb, z1))
                    else:             # the row below: facing -Z
                        quad(m, (x0, ya, z0), (x0, yb, z0), (x1, yb, z0), (x1, ya, z0))
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    return me


class Mascot:
    """A voxel mascot standing on its root's origin.

    name: object name prefix (and the root empty's name)
    sprite: "talon", "poise" or "beaker" (a file in sprites/)
    height: studs from the feet to the top of the standing (idle) pose
    loc, yaw: where the root starts; key self.root afterwards to move it.
        yaw = pi turns the bird to face -X (the camera at -Y then sees the
        mirror image, which is what flipping the sprite looks like)
    depth: how round the forms are; 1.0 is a circular cross-section
    rim: half-depth (in voxels) of the outline round the silhouette; 0 is
        one voxel thick. None keeps the outline as deep as the body
    cap: the largest half-depth, in voxels
    smooth: even out the depth between neighbouring pixels, so the terraces
        run in clean bands instead of jagged steps

    self.root is the empty to move, turn and scale; self.frames maps each
    state to its list of frame objects; self.voxel is the voxel size in studs.
    """

    def __init__(self, name, sprite, height=4.0, loc=(0, 0, 0), yaw=0.0,
                 depth=0.9, rim=0, cap=6, smooth=True, state="idle", index=0):
        self.name = name
        self.sprite = sprite
        self.data = load(sprite)
        self.states = self.data["states"]
        palette = {ch: hx for ch, hx in self.data["palette"].items() if hx}
        order = sorted(palette)
        chars = {ch: i for i, ch in enumerate(order)}
        mats = [plastic(f"vox_{palette[ch].lstrip('#').lower()}", hex_rgb(palette[ch])) for ch in order]

        stand = self.states["idle"]["frames"][0]
        rows = [i for i, row in enumerate(stand) if row.strip(".")]
        top, base = rows[0], rows[-1]
        feet = [i for i, ch in enumerate(stand[base]) if ch != "."]
        cx = (feet[0] + feet[-1] + 1) / 2                   # the middle of the feet
        self.voxel = height / (base - top + 1)
        self.height = height

        self.root = empty(name, loc, size=1.0)
        self.root.rotation_euler.z = yaw
        self.frames = {}
        outline = "k" if "k" in palette else None
        rim_k = rim if rim is not None else cap
        for st, spec in self.states.items():
            objs = []
            for i, rows_i in enumerate(spec["frames"]):
                tag = f"vox_{sprite}_{st}_{i}_{self.voxel:.4f}_{depth:g}_{rim_k}_{cap}_{int(smooth)}"
                me = bpy.data.meshes.get(tag)
                if me is None:
                    me = _frame_mesh(tag, rows_i, chars, self.voxel, cx, base, depth, outline, rim_k, cap, smooth)
                    for m in mats:
                        me.materials.append(m)
                obj = link(bpy.data.objects.new(f"{name}_{st}_{i}", me), self.root)
                objs.append(obj)
            self.frames[st] = objs
        self.pose(state, index)

    @property
    def objects(self):
        return [o for objs in self.frames.values() for o in objs]

    def sequence(self, state):
        """The order the state's frames play in."""
        spec = self.states[state]
        return spec.get("sequence") or list(range(len(spec["frames"])))

    def pose(self, state, index=0):
        """Show one frame now, without keys (for a still, or the default)."""
        shown = self.frames[state][index]
        for o in self.objects:
            o.hide_render = o.hide_viewport = o is not shown

    def _key(self, frame, state, index):
        shown = self.frames[state][index]
        for o in self.objects:
            o.hide_render = o.hide_viewport = o is not shown
            o.keyframe_insert("hide_render", frame=frame)
            o.keyframe_insert("hide_viewport", frame=frame)

    def _constant(self):
        for o in self.objects:
            set_interpolation(o, "CONSTANT")

    def show(self, frame, state, index=0):
        """From scene frame on, show frame `index` of `state` (held until the
        next key)."""
        self._key(frame, state, index)
        self._constant()

    def play(self, state, start, end, fps=None, offset=0):
        """Play state from scene frame start to end at the sprite's own fps
        (or fps), following its sequence and looping. offset shifts where in
        the loop it starts, in sprite frames, so two birds can be out of step.
        The last frame shown is held after end until the next key. Returns
        end + 1, the next free frame."""
        rate = fps or self.states[state]["fps"]
        scene_fps = bpy.context.scene.render.fps
        seq = self.sequence(state)
        last = None
        for f in range(start, end + 1):
            tick = int(math.floor((f - start) / scene_fps * rate + 1e-6)) + offset
            idx = seq[tick % len(seq)]
            if idx != last:
                self._key(f, state, idx)
                last = idx
        self._constant()
        return end + 1
