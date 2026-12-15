"""LOD comparison renders + map-scale visibility tests.

Run headless (Blender only renders single panels; compositing is done by
src/montage.py with plain Python + PIL):
    blender --background --python src/render_lod_compare.py [-- model ...]

For every model:
  * compare panels: LOD0 / LOD1 / LOD2 from the same elevated 3/4 camera
    (identical framing) -> previews/work/compare_<model>_<lod>.png
  * visibility panels: each LOD at projected heights 16/32/64/128 px on
    green-terrain / urban-grey / night backgrounds (orthographic front
    camera, exact pixel height by construction) ->
    previews/work/vis_<model>_<bg>_<lod>_<px>.png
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


# Portable paths: outputs live next to this script's parent (project root).
SRC_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_ROOT = os.path.normpath(os.path.join(SRC_DIR, os.pardir))
BLEND_DIR = os.path.join(OUT_ROOT, "blend")
WORK_DIR = os.path.join(OUT_ROOT, "previews", "work")
os.makedirs(WORK_DIR, exist_ok=True)

MODELS = [
    "repeater",
    "room_server",
    "companion",
    "observer",
]
LODS = ("lod0", "lod1", "lod2")
SIZES = (16, 32, 64, 128)

BGS = {
    "terrain": dict(world="#4E7A38", floor="#3E6330", sun=3.0),
    "urban": dict(world="#8C8E93", floor="#7A7C81", sun=3.0),
    "night": dict(world="#05070D", floor="#0B0D12", sun=1.6),
}


def setup_studio(res, samples, bg, floor, sun_energy):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.device = "CPU"
    scene.cycles.use_denoising = False
    scene.render.resolution_x = res
    scene.render.resolution_y = res
    scene.render.film_transparent = False
    world = bpy.data.worlds.new("WorkWorld")
    world.use_nodes = True
    wbg = world.node_tree.nodes.get("Background")
    wbg.inputs["Color"].default_value = (*hex_to_linear(bg), 1.0)
    wbg.inputs["Strength"].default_value = 1.0
    scene.world = world
    sun_data = bpy.data.lights.new("Key", "SUN")
    sun_data.energy = sun_energy
    sun = bpy.data.objects.new("Key", sun_data)
    sun.rotation_euler = (math.radians(55), 0, math.radians(35))
    scene.collection.objects.link(sun)
    fill_data = bpy.data.lights.new("Fill", "SUN")
    fill_data.energy = sun_energy * 0.25
    fill = bpy.data.objects.new("Fill", fill_data)
    fill.rotation_euler = (math.radians(40), 0, math.radians(-140))
    scene.collection.objects.link(fill)
    bpy.ops.mesh.primitive_plane_add(size=400, location=(0, 0, -0.002))
    floor_o = bpy.context.active_object
    floor_o.name = "WorkFloor"
    mat = bpy.data.materials.new("FloorMat")
    mat.use_nodes = True
    mat.node_tree.nodes.get("Principled BSDF").inputs["Base Color"].default_value = (
        *hex_to_linear(floor),
        1.0,
    )
    floor_o.data.materials.append(mat)


def bounds_of(model, lod):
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


def render_panel(filepath, cam_pos, target_loc, ortho_scale=None):
    scene = bpy.context.scene
    cam_data = bpy.data.cameras.new("WorkCam")
    cam_data.lens = 50
    cam_data.clip_start = 0.01
    cam_data.clip_end = 5000
    if ortho_scale is not None:
        cam_data.type = "ORTHO"
        cam_data.ortho_scale = ortho_scale
    cam = bpy.data.objects.new("WorkCam", cam_data)
    scene.collection.objects.link(cam)
    cam.location = cam_pos
    con = cam.constraints.new("TRACK_TO")
    con.target = target_loc
    con.track_axis = "TRACK_NEGATIVE_Z"
    con.up_axis = "UP_Y"
    scene.camera = cam
    scene.render.filepath = filepath
    bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(cam, do_unlink=True)
    bpy.data.cameras.remove(cam_data, do_unlink=True)


def show_only(model, lod):
    for coll in bpy.data.collections:
        if coll.name.startswith(model + "_lod"):
            coll.hide_render = coll.name != f"{model}_{lod}"


def main():
    only = None
    if "--" in sys.argv:
        only = sys.argv[sys.argv.index("--") + 1 :]
    models = [m for m in MODELS if (not only or m in only)]
    for model in models:
        bpy.ops.wm.open_mainfile(filepath=os.path.join(BLEND_DIR, f"{model}.blend"))
        scene = bpy.context.scene
        mn, mx = bounds_of(model, "lod0")
        center = (mn + mx) / 2.0
        cx, cy, cz = center
        height = mx.z - mn.z

        # ---- LOD comparison: identical elevated perspective framing ----
        setup_studio(600, 64, "#6B6E75", "#9A9CA0", 3.0)
        size = max((mx - mn).length, height)
        dist = (size / 2.0) / math.tan(math.radians(39.6 / 2.0)) * 1.22
        az, el = math.radians(40), math.radians(32)
        off = (
            Vector(
                (math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el))
            )
            * dist
        )
        tgt = bpy.data.objects.new("AimTarget", None)
        scene.collection.objects.link(tgt)
        tgt.location = center
        for lod in LODS:
            show_only(model, lod)
            render_panel(
                os.path.join(WORK_DIR, f"compare_{model}_{lod}.png"),
                (cx + off.x, cy + off.y, cz + off.z),
                tgt,
            )
        bpy.data.objects.remove(tgt, do_unlink=True)
        print(f"COMPARE {model} dist={dist:.2f}", flush=True)

        # ---- visibility tests: ortho front, exact projected heights ----
        for bg_name, bg in BGS.items():
            bpy.ops.wm.open_mainfile(filepath=os.path.join(BLEND_DIR, f"{model}.blend"))
            scene = bpy.context.scene
            setup_studio(192, 32, bg["world"], bg["floor"], bg["sun"])
            tgt = bpy.data.objects.new("AimTarget", None)
            scene.collection.objects.link(tgt)
            tgt.location = center
            for lod in LODS:
                show_only(model, lod)
                for px in SIZES:
                    scale = height * 192.0 / px
                    render_panel(
                        os.path.join(WORK_DIR, f"vis_{model}_{bg_name}_{lod}_{px}.png"),
                        (cx + 50.0, cy, cz),
                        tgt,
                        ortho_scale=scale,
                    )
            bpy.data.objects.remove(tgt, do_unlink=True)
            print(f"VISIBILITY {model} {bg_name}", flush=True)
    print("LOD WORK RENDERS DONE")


if __name__ == "__main__":
    main()
