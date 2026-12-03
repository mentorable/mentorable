"""Render settings, sky, sun, cameras and cuts, and the command line.

The look aims at Roblox Studio with Future lighting: a crisp sun shadow, a
bright gradient sky, saturated plastic colours (the Standard view transform,
not Filmic or AgX, which wash Roblox colours out).
"""

import argparse
import math
import os
import shutil
import subprocess
import sys
import time

import bpy

from .kit import srgb

FPS = 30
WIDTH, HEIGHT = 1080, 1920


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def setup(frame_end, samples=32):
    s = bpy.context.scene
    s.render.engine = "BLENDER_EEVEE"
    s.render.resolution_x, s.render.resolution_y = WIDTH, HEIGHT
    s.render.fps = FPS
    s.frame_start, s.frame_end = 1, frame_end
    s.render.image_settings.file_format = "PNG"
    s.render.image_settings.color_mode = "RGB"
    s.view_settings.view_transform = "Standard"
    s.view_settings.look = "None"
    e = s.eevee
    e.taa_render_samples = samples
    e.use_shadows = True
    e.shadow_ray_count = 2
    e.shadow_step_count = 8
    e.use_raytracing = True
    e.use_fast_gi = True          # horizon scan: contact shadows in corners and under parts
    return s


def sky(horizon=(206, 228, 246), zenith=(92, 158, 226), ambient=(160, 196, 232), strength=0.9):
    """A gradient for the camera to see; a flat sky-blue fill for the lighting."""
    w = bpy.data.worlds.new("sky")
    bpy.context.scene.world = w
    N, L = w.node_tree.nodes, w.node_tree.links
    N.remove(N["Background"])
    out = N["World Output"]   # fetched after the removal: older references go stale
    tc = N.new("ShaderNodeTexCoord")
    sep = N.new("ShaderNodeSeparateXYZ")
    L.new(tc.outputs["Generated"], sep.inputs[0])
    ramp = N.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = srgb(horizon)
    ramp.color_ramp.elements[1].position = 0.55
    ramp.color_ramp.elements[1].color = srgb(zenith)
    L.new(sep.outputs["Z"], ramp.inputs["Fac"])
    seen = N.new("ShaderNodeBackground")
    L.new(ramp.outputs["Color"], seen.inputs["Color"])
    fill = N.new("ShaderNodeBackground")
    fill.inputs["Color"].default_value = srgb(ambient)
    fill.inputs["Strength"].default_value = strength
    path = N.new("ShaderNodeLightPath")
    mix = N.new("ShaderNodeMixShader")
    L.new(path.outputs["Is Camera Ray"], mix.inputs[0])
    L.new(fill.outputs[0], mix.inputs[1])
    L.new(seen.outputs[0], mix.inputs[2])
    L.new(mix.outputs[0], out.inputs["Surface"])


def sun(pitch=50, heading=-35, strength=3.2, angle=1.5, warmth=(255, 246, 232)):
    """pitch: degrees down from straight overhead; heading turns it round Z.
    The defaults light the character's face (it faces -Y) from front left."""
    d = bpy.data.lights.new("sun", "SUN")
    d.energy = strength
    d.angle = math.radians(angle)
    d.color = srgb(warmth)[:3]
    o = bpy.data.objects.new("sun", d)
    o.rotation_euler = (math.radians(pitch), 0, math.radians(heading))
    bpy.context.scene.collection.objects.link(o)
    return o


def camera(name, fov=60):
    """fov is vertical, in degrees. The camera looks at its own target empty;
    key camera.location and target.location to move it."""
    data = bpy.data.cameras.new(name)
    data.sensor_fit = "VERTICAL"
    data.angle_y = math.radians(fov)
    data.clip_end = 1000
    cam = bpy.data.objects.new(name, data)
    target = bpy.data.objects.new(f"{name}_target", None)
    for o in (cam, target):
        bpy.context.scene.collection.objects.link(o)
    c = cam.constraints.new("TRACK_TO")
    c.target = target
    c.track_axis = "TRACK_NEGATIVE_Z"
    c.up_axis = "UP_Y"
    return cam, target


def move(obj, frames_and_locs):
    """Key obj.location at each (frame, (x, y, z))."""
    for f, loc in frames_and_locs:
        obj.location = loc
        obj.keyframe_insert("location", frame=f)


def cut(frame, cam):
    """A hard cut to cam at frame."""
    m = bpy.context.scene.timeline_markers.new(cam.name, frame=frame)
    m.camera = cam


def camera_at(frame):
    markers = sorted(bpy.context.scene.timeline_markers, key=lambda m: m.frame)
    cam = None
    for m in markers:
        if m.frame <= frame:
            cam = m.camera
    return cam


def args():
    p = argparse.ArgumentParser()
    p.add_argument("--stills", help="comma-separated frames to render as PNGs instead of the video")
    p.add_argument("--scale", type=int, default=100, help="resolution percentage")
    p.add_argument("--samples", type=int, default=32)
    p.add_argument("--save", action="store_true", help="also save the .blend, to scrub in Blender")
    p.add_argument("--range", help="first,last frame to render (default: all)")
    p.add_argument("--name", help="output folder name (default: the shot's)")
    p.add_argument("--skip", help="frames nobody sees, as a,b;c,d ranges: rendered black, quickly")
    p.add_argument("--keep-frames", action="store_true", help="keep the JPEG frames after the MP4 is made")
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    return p.parse_args(argv)


def render(name, opts):
    name = opts.name or name
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    out = os.path.join(here, "out", name)
    os.makedirs(out, exist_ok=True)
    s = bpy.context.scene
    s.render.resolution_percentage = opts.scale
    if opts.save:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(out, f"{name}.blend"))
    if opts.stills:
        for f in (int(x) for x in opts.stills.split(",")):
            s.frame_set(f)
            s.camera = camera_at(f) or s.camera
            s.render.filepath = os.path.join(out, "stills", f"f{f:04d}.png")
            t = time.time()
            bpy.ops.render.render(write_still=True)
            print(f"STILL {f} {time.time() - t:.1f}s -> {s.render.filepath}")
        return
    frames = os.path.join(out, "frames")
    # JPEG at high quality: about a tenth of a PNG's size, which matters at
    # thousands of frames (a PNG run of a two-minute film filled the disk).
    s.render.image_settings.file_format = "JPEG"
    s.render.image_settings.quality = 94
    if opts.range:
        s.frame_start, s.frame_end = (int(x) for x in opts.range.split(","))
    else:
        shutil.rmtree(frames, ignore_errors=True)
    s.camera = camera_at(s.frame_start) or s.camera
    s.render.filepath = os.path.join(frames, "f")
    t = time.time()
    first, last = s.frame_start, s.frame_end
    skip = [tuple(int(x) for x in r.split(",")) for r in opts.skip.split(";")] if opts.skip else []
    todo, f = [], first
    for a, b in sorted(skip):
        if a > f:
            todo.append((f, min(a - 1, last)))
        f = max(f, b + 1)
    if f <= last:
        todo.append((f, last))
    for a, b in todo:
        s.frame_start, s.frame_end = a, b
        bpy.ops.render.render(animation=True)
    s.frame_start, s.frame_end = first, last
    if skip:
        black = os.path.join(frames, "_black.jpg")
        ffmpeg = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
        subprocess.run([ffmpeg, "-y", "-loglevel", "error", "-f", "lavfi", "-i",
                        f"color=c=black:s={s.render.resolution_x * s.render.resolution_percentage // 100}x"
                        f"{s.render.resolution_y * s.render.resolution_percentage // 100}", "-frames:v", "1", black], check=True)
        for fr in range(first, last + 1):
            p = os.path.join(frames, f"f{fr:04d}.jpg")
            if not os.path.exists(p):
                shutil.copyfile(black, p)
    print(f"RENDERED {s.frame_end - s.frame_start + 1} frames in {time.time() - t:.0f}s")
    if opts.range:
        return
    mp4 = os.path.join(out, f"{name}.mp4")
    ffmpeg = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
    subprocess.run([ffmpeg, "-y", "-loglevel", "error", "-framerate", str(FPS), "-start_number", str(s.frame_start),
                    "-i", os.path.join(frames, "f%04d.jpg"), "-c:v", "libx264", "-pix_fmt", "yuv420p",
                    "-crf", "16", "-movflags", "+faststart", mp4], check=True)
    print(f"VIDEO {mp4}")
    if not opts.keep_frames:
        shutil.rmtree(frames, ignore_errors=True)


# ── Story tools: day and night, one camera for a whole film ──────────────────

class Lighting:
    """A sky and sun that switch between day and night on keyed frames.
    The camera sees a gradient; the lighting gets a flat fill."""

    DAY = {"sun": 3.2, "sun_color": (255, 246, 232), "fill": 0.9}
    NIGHT = {"sun": 0.5, "sun_color": (150, 170, 255), "fill": 0.3}

    def __init__(self):
        w = bpy.data.worlds.new("sky")
        bpy.context.scene.world = w
        N, L = w.node_tree.nodes, w.node_tree.links
        N.remove(N["Background"])
        out = N["World Output"]
        tc = N.new("ShaderNodeTexCoord")
        sep = N.new("ShaderNodeSeparateXYZ")
        L.new(tc.outputs["Generated"], sep.inputs[0])

        def gradient(low, high):
            ramp = N.new("ShaderNodeValToRGB")
            ramp.color_ramp.elements[0].color = srgb(low)
            ramp.color_ramp.elements[1].position = 0.55
            ramp.color_ramp.elements[1].color = srgb(high)
            L.new(sep.outputs["Z"], ramp.inputs["Fac"])
            bg = N.new("ShaderNodeBackground")
            L.new(ramp.outputs["Color"], bg.inputs["Color"])
            return bg

        def flat(c, strength):
            bg = N.new("ShaderNodeBackground")
            bg.inputs["Color"].default_value = srgb(c)
            bg.inputs["Strength"].default_value = strength
            return bg

        self.night = N.new("ShaderNodeValue")
        self.night.name = self.night.label = "night"

        def mix(a, b):
            m = N.new("ShaderNodeMixShader")
            L.new(self.night.outputs[0], m.inputs[0])
            L.new(a.outputs[0], m.inputs[1])
            L.new(b.outputs[0], m.inputs[2])
            return m

        seen = mix(gradient((206, 228, 246), (92, 158, 226)), gradient((40, 52, 96), (8, 12, 34)))
        fill = mix(flat((160, 196, 232), self.DAY["fill"]), flat((70, 90, 150), self.NIGHT["fill"]))
        path = N.new("ShaderNodeLightPath")
        final = N.new("ShaderNodeMixShader")
        L.new(path.outputs["Is Camera Ray"], final.inputs[0])
        L.new(fill.outputs[0], final.inputs[1])
        L.new(seen.outputs[0], final.inputs[2])
        L.new(final.outputs[0], out.inputs["Surface"])
        self.world = w
        self.sun = sun()

    def key(self, frame, mode):
        v = self.NIGHT if mode == "night" else self.DAY
        self.night.outputs[0].default_value = 1.0 if mode == "night" else 0.0
        self.night.outputs[0].keyframe_insert("default_value", frame=frame)
        self.sun.data.energy = v["sun"]
        self.sun.data.color = srgb(v["sun_color"])[:3]
        self.sun.data.keyframe_insert("energy", frame=frame)
        self.sun.data.keyframe_insert("color", frame=frame)

    def finish(self):
        from .rig import set_interpolation
        set_interpolation(self.world.node_tree, "CONSTANT")
        set_interpolation(self.sun.data, "CONSTANT")


class CameraRig:
    """One camera for the whole film. Each shot holds a frame range, moves
    from (loc0, at0) to (loc1, at1) with an ease, and the next shot cuts in.
    Baked to a key on every frame."""

    def __init__(self):
        self.cam, self.target = camera("cam", fov=50)
        bpy.context.scene.camera = self.cam
        self.shots = []

    def shot(self, f0, f1, loc0, at0, loc1=None, at1=None, fov=50, fov1=None, ease="inout", pri=0):
        """`pri`: where shots overlap, the higher one wins (an insert's phone
        shot over the scene's wider shot)."""
        self.shots.append((pri, f0, f1, loc0, at0, loc1 or loc0, at1 or at0, fov, fov1 or fov, ease))

    def bake(self):
        from .motion import smooth
        from .rig import set_interpolation
        for _, f0, f1, l0, a0, l1, a1, v0, v1, ease in sorted(self.shots, key=lambda s: (s[0], s[1])):
            for f in range(f0, f1 + 1):
                u = (f - f0) / max(1, f1 - f0)
                u = smooth(u) if ease == "inout" else (1 - (1 - u) ** 2 if ease == "out" else u)
                self.cam.location = tuple(a + (b - a) * u for a, b in zip(l0, l1))
                self.target.location = tuple(a + (b - a) * u for a, b in zip(a0, a1))
                self.cam.data.angle_y = math.radians(v0 + (v1 - v0) * u)
                self.cam.keyframe_insert("location", frame=f)
                self.target.keyframe_insert("location", frame=f)
                self.cam.data.keyframe_insert("lens", frame=f)
        for idb in (self.cam, self.target, self.cam.data):
            set_interpolation(idb, "LINEAR")
