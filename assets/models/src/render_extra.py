"""Accessory pairing renders + monochrome silhouette checks.

Run headless (optionally filtered to primaries):
    blender --background --python src/render_extra.py [-- repeater ...]

* pairs: <primary> + observer accessory side by side (elevated view) ->
  previews/work/pair_<primary>_observer.png
* silhouettes: LOD0 front view, all materials black on white, ortho ->
  previews/work/silhouette_<model>.png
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
WORK_DIR = os.path.join(OUT_ROOT, "previews", "work")
os.makedirs(WORK_DIR, exist_ok=True)

PRIMARIES = ["repeater", "room_server", "companion"]
PAIR_DX = {"repeater": 1.5, "room_server": 1.6, "companion": 1.1}


def setup_studio(res, samples, bg, floor, sun_energy):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.device = "CPU"
    scene.cycles.use_denoising = False
    scene.render.resolution_x = res
    scene.render.resolution_y = res
    scene.render.film_transparent = False
    world = bpy.data.worlds.new("ExtraWorld")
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
    mat = bpy.data.materials.new("FloorMat")
    mat.use_nodes = True
    mat.node_tree.nodes.get("Principled BSDF").inputs["Base Color"].default_value = (
        *hex_to_linear(floor),
        1.0,
    )
    floor_o.data.materials.append(mat)


def bounds_of(coll_name):
    coll = bpy.data.collections.get(coll_name)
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
    cam_data = bpy.data.cameras.new("ExtraCam")
    cam_data.lens = 50
    cam_data.clip_start = 0.01
    cam_data.clip_end = 5000
    if ortho_scale is not None:
        cam_data.type = "ORTHO"
        cam_data.ortho_scale = ortho_scale
    cam = bpy.data.objects.new("ExtraCam", cam_data)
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


def main():
    only = None
    if "--" in sys.argv:
        only = sys.argv[sys.argv.index("--") + 1 :]
    primaries = [m for m in PRIMARIES if (not only or m in only)]
    for model in primaries:
        # ---- pair: primary + observer side by side ----
        bpy.ops.wm.open_mainfile(filepath=os.path.join(BLEND_DIR, f"{model}.blend"))
        scene = bpy.context.scene
        for coll in bpy.data.collections:
            if coll.name.startswith(model + "_lod"):
                coll.hide_render = coll.name != f"{model}_lod0"
        with bpy.data.libraries.load(os.path.join(BLEND_DIR, "observer.blend")) as (
            df,
            dt,
        ):
            dt.collections = ["observer_lod0"]
        obs = dt.collections[0]
        scene.collection.children.link(obs)
        dx = PAIR_DX[model]
        for o in obs.all_objects:
            o.location.x += dx
        setup_studio(700, 64, "#6B6E75", "#9A9CA0", 3.0)
        mn, mx = bounds_of(f"{model}_lod0")
        center = (mn + mx) / 2.0
        cx, cy, cz = center
        size = max((mx - mn).length, mx.z - mn.z)
        dist = (size / 2.0) / math.tan(math.radians(39.6 / 2.0)) * 1.45
        tgt = bpy.data.objects.new("AimTarget", None)
        scene.collection.objects.link(tgt)
        tgt.location = Vector((cx + dx / 2.0, cy, cz))
        az, el = math.radians(40), math.radians(32)
        off = (
            Vector(
                (math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el))
            )
            * dist
        )
        render_panel(
            os.path.join(WORK_DIR, f"pair_{model}_observer.png"),
            (cx + off.x, cy + off.y, cz + off.z),
            tgt,
        )
        print(f"PAIR {model}+observer", flush=True)

    for model in primaries + ["observer"]:
        # ---- silhouette: black LOD0 on white, ortho front ----
        bpy.ops.wm.open_mainfile(filepath=os.path.join(BLEND_DIR, f"{model}.blend"))
        scene = bpy.context.scene
        for coll in bpy.data.collections:
            if coll.name.startswith(model + "_lod"):
                coll.hide_render = coll.name != f"{model}_lod0"
        for mat in bpy.data.materials:
            if mat.use_nodes:
                bsdf = mat.node_tree.nodes.get("Principled BSDF")
                if bsdf:
                    bsdf.inputs["Base Color"].default_value = (0, 0, 0, 1)
                    for key in ("Emission Color",):
                        if key in bsdf.inputs:
                            bsdf.inputs[key].default_value = (0, 0, 0, 1)
                    if "Emission Strength" in bsdf.inputs:
                        bsdf.inputs["Emission Strength"].default_value = 0.0
        setup_studio(600, 48, "#FFFFFF", "#FFFFFF", 2.5)
        mn, mx = bounds_of(f"{model}_lod0")
        center = (mn + mx) / 2.0
        cx, cy, cz = center
        height = mx.z - mn.z
        tgt = bpy.data.objects.new("AimTarget", None)
        scene.collection.objects.link(tgt)
        tgt.location = center
        render_panel(
            os.path.join(WORK_DIR, f"silhouette_{model}.png"),
            (cx + 50.0, cy, cz),
            tgt,
            ortho_scale=height * 1.12,
        )
        print(f"SILHOUETTE {model}", flush=True)
    print("EXTRA RENDERS DONE")


if __name__ == "__main__":
    main()
