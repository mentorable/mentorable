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
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    return p.parse_args(argv)


def render(name, opts):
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
    shutil.rmtree(frames, ignore_errors=True)
    s.camera = camera_at(s.frame_start) or s.camera
    s.render.filepath = os.path.join(frames, "f")
    t = time.time()
    bpy.ops.render.render(animation=True)
    print(f"RENDERED {s.frame_end - s.frame_start + 1} frames in {time.time() - t:.0f}s")
    mp4 = os.path.join(out, f"{name}.mp4")
    ffmpeg = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
    subprocess.run([ffmpeg, "-y", "-loglevel", "error", "-framerate", str(FPS), "-start_number", str(s.frame_start),
                    "-i", os.path.join(frames, "f%04d.png"), "-c:v", "libx264", "-pix_fmt", "yuv420p",
                    "-crf", "16", "-movflags", "+faststart", mp4], check=True)
    print(f"VIDEO {mp4}")
