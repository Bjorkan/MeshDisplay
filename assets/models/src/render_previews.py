"""Render front / rear / side / elevated previews for every LOD0 model.

Run headless (optionally filtered):
    blender --background --python src/render_previews.py [-- repeater ...]

Reads blend/<model>.blend, shows only the <model>_lod0 collection,
builds a small studio (sun + floor + grey backdrop) and renders
4 views per model into previews/.
"""

import bpy
import math
import os
import sys
from mathutils import Vector


def _srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear(h):
    h = h.lstrip("#")
    return tuple(
        _srgb_to_linear(int(h[i:i + 2], 16) / 255.0) for i in (0, 2, 4)
    )


SRC_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_ROOT = os.path.normpath(os.path.join(SRC_DIR, os.pardir))
BLEND_DIR = os.path.join(OUT_ROOT, "blend")
PREV_DIR = os.path.join(OUT_ROOT, "previews")
os.makedirs(PREV_DIR, exist_ok=True)

MODELS = ["repeater", "room_server", "companion", "observer"]
VIEWS = ("front", "rear", "side", "elevated")
RES = 800


def setup_studio():
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 64
    scene.cycles.device = "CPU"
    scene.cycles.use_denoising = False
    scene.render.resolution_x = RES
    scene.render.resolution_y = RES
    scene.render.film_transparent = False
    world = bpy.data.worlds.new("StudioWorld")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs["Color"].default_value = (*hex_to_linear("#6B6E75"), 1.0)
    bg.inputs["Strength"].default_value = 1.0
    scene.world = world
    sun_data = bpy.data.lights.new("Key", "SUN")
    sun_data.energy = 3.0
    sun = bpy.data.objects.new("Key", sun_data)
    sun.rotation_euler = (math.radians(55), 0, math.radians(35))
    scene.collection.objects.link(sun)
    fill_data = bpy.data.lights.new("Fill", "SUN")
    fill_data.energy = 0.7
    fill = bpy.data.objects.new("Fill", fill_data)
    fill.rotation_euler = (math.radians(40), 0, math.radians(-140))
    scene.collection.objects.link(fill)
    bpy.ops.mesh.primitive_plane_add(size=200, location=(0, 0, -0.001))
    floor = bpy.context.active_object
    floor.name = "StudioFloor"
    mat = bpy.data.materials.new("FloorMat")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*hex_to_linear("#9A9CA0"), 1.0)
    bsdf.inputs["Roughness"].default_value = 0.9
    floor.data.materials.append(mat)


def lod_bounds(model, lod):
    coll = bpy.data.collections.get(f"{model}_{lod}")
    mn = Vector((1e9, 1e9, 1e9))
    mx = Vector((-1e9, -1e9, -1e9))
    for o in coll.all_objects:
        if o.type != "MESH":
            continue
        for c in o.bound_box:
            w = o.matrix_world @ Vector(c)
            mn = Vector((min(mn[i], w[i]) for i in range(3)))
            mx = Vector((max(mx[i], w[i]) for i in range(3)))
    return mn, mx


def render_view(model, suffix, cam_pos, target):
    scene = bpy.context.scene
    cam_data = bpy.data.cameras.new(f"Cam_{suffix}")
    cam_data.lens = 50
    cam_data.clip_start = 0.01
    cam_data.clip_end = 2000
    cam = bpy.data.objects.new(f"Cam_{suffix}", cam_data)
    scene.collection.objects.link(cam)
    cam.location = cam_pos
    con = cam.constraints.new("TRACK_TO")
    con.target = target
    con.track_axis = "TRACK_NEGATIVE_Z"
    con.up_axis = "UP_Y"
    scene.camera = cam
    scene.render.filepath = os.path.join(PREV_DIR, f"{model}_{suffix}.png")
    bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(cam, do_unlink=True)
    bpy.data.cameras.remove(cam_data, do_unlink=True)


def main():
    only = None
    if "--" in sys.argv:
        only = sys.argv[sys.argv.index("--") + 1 :]
    models = [m for m in MODELS if (not only or m in only)]
    for model in models:
        bpy.ops.wm.open_mainfile(filepath=os.path.join(BLEND_DIR, f"{model}.blend"))
        scene = bpy.context.scene
        for coll in bpy.data.collections:
            if coll.name.startswith(model + "_lod"):
                coll.hide_render = coll.name != f"{model}_lod0"
        setup_studio()
        mn, mx = lod_bounds(model, "lod0")
        center = (mn + mx) / 2.0
        size = max((mx - mn).length, (mx - mn).x, (mx - mn).y, (mx - mn).z)
        size = max(size, (mx.z - mn.z))
        dist = (size / 2.0) / math.tan(math.radians(39.6 / 2.0)) * 1.22
        tgt = bpy.data.objects.new("AimTarget", None)
        scene.collection.objects.link(tgt)
        tgt.location = center
        cx, cy, cz = center
        render_view(model, "front", (cx + dist, cy, cz), tgt)
        render_view(model, "rear", (cx - dist, cy, cz), tgt)
        render_view(model, "side", (cx, cy + dist, cz), tgt)
        az, el = math.radians(40), math.radians(32)
        off = (
            Vector(
                (math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el))
            )
            * dist
        )
        render_view(model, "elevated", (cx + off.x, cy + off.y, cz + off.z), tgt)
        print(f"RENDERED {model} size={size:.3f}m dist={dist:.2f}")
    print("PREVIEWS DONE")


if __name__ == "__main__":
    main()
