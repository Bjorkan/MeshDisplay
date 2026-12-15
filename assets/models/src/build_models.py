"""Build all Retro Communication Landmarks in Blender and export GLBs.

Run headless (optionally filtered to some families):
    blender --background --python src/build_models.py [-- repeater ...]

Produces (under project root):
    blend/<family>.blend   # editable source, 3 LOD collections + anchors
    glb/<family>_lodN.glb  # 12 files, Y-up, base-centre origin, min Y = 0
    manifest.json          # triangles, vertices, primitives, materials, anchors

Conventions inside Blender (Z-up):
  * world origin (0,0,0) = centre of the physical base
  * lowest geometry point at Z = 0  ->  Y = 0 in the exported Y-up GLB
  * part geometry baked in world coordinates, object matrices identity
  * all meshes triangulated, flat normals, no textures, Principled PBR only
"""

import bpy
import bmesh
import json
import math
import os
import sys
from mathutils import Matrix, Vector, Euler

# Portable paths: outputs live next to this script's parent (project root).
SRC_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_ROOT = os.path.normpath(os.path.join(SRC_DIR, os.pardir))
GLB_DIR = os.path.join(OUT_ROOT, "glb")
BLEND_DIR = os.path.join(OUT_ROOT, "blend")
os.makedirs(GLB_DIR, exist_ok=True)
os.makedirs(BLEND_DIR, exist_ok=True)

MANIFEST = {"models": {}}


# ---------------------------------------------------------------- materials ---
# Palette entries are authored as sRGB hex (the design reference space) and
# converted to linear RGB on assignment: Blender shader inputs are linear,
# so assigning normalized sRGB values directly washes colours out. The
# converter below restores the intended richer, muted retro palette.
def _srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear(h):
    h = h.lstrip("#")
    return tuple(_srgb_to_linear(int(h[i : i + 2], 16) / 255.0) for i in (0, 2, 4))


MATS = {
    # --- repeater: wireless signal sculpture ---
    "petrol": dict(color="#567F91", metallic=0.10, roughness=0.45),
    "skyblue": dict(color="#7099A9", metallic=0.10, roughness=0.45),
    "ochre": dict(color="#D5B77C", metallic=0.10, roughness=0.45),
    "darkmetal": dict(color="#52666B", metallic=0.35, roughness=0.65),
    # --- room server: conversation sculpture ---
    "sage": dict(color="#67948A", metallic=0.10, roughness=0.45),
    "ivory": dict(color="#E4D7B8", metallic=0.10, roughness=0.45),
    "cream": dict(color="#F1ECDD", metallic=0.00, roughness=0.50),
    "support": dict(color="#385D58", metallic=0.20, roughness=0.50),
    # --- companion: personal radio sculpture ---
    "terracotta": dict(color="#BE8567", metallic=0.00, roughness=0.55),
    "brown": dict(color="#8D5D49", metallic=0.00, roughness=0.60),
    "surround": dict(color="#E0DFC7", metallic=0.00, roughness=0.50),
    "screen": dict(color="#232A24", metallic=0.00, roughness=0.40),
    "button": dict(color="#EEE5CD", metallic=0.00, roughness=0.50),
    "antgreen": dict(color="#65706D", metallic=0.10, roughness=0.55),
    # --- observer: MQTT monitoring terminal ---
    "beige": dict(color="#C5AD80", metallic=0.00, roughness=0.55),
    "beigelight": dict(color="#D9C49B", metallic=0.00, roughness=0.55),
    "darkacc": dict(color="#8F7955", metallic=0.10, roughness=0.60),
    "crt": dict(color="#263E35", metallic=0.00, roughness=0.35),
    "phosphor": dict(
        color="#B5E3A8",
        metallic=0.00,
        roughness=0.40,
        emission="#73CC6B",
        emission_strength=1.6,
    ),
    "amber": dict(
        color="#AF8749",
        metallic=0.00,
        roughness=0.40,
        emission="#E68A26",
        emission_strength=1.5,
    ),
    "lampgreen": dict(
        color="#3FA34D",
        metallic=0.00,
        roughness=0.40,
        emission="#26C43F",
        emission_strength=1.5,
    ),
    # --- shared ---
    "concrete": dict(color="#B5B1A6", metallic=0.00, roughness=0.90),
}

_created_mats = {}


def get_mat(key):
    if key not in _created_mats:
        spec = MATS[key]
        mat = bpy.data.materials.new("M_" + key)
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        bsdf.inputs["Base Color"].default_value = (*hex_to_linear(spec["color"]), 1.0)
        bsdf.inputs["Metallic"].default_value = spec["metallic"]
        bsdf.inputs["Roughness"].default_value = spec["roughness"]
        if "emission" in spec:
            bsdf.inputs["Emission Color"].default_value = (
                *hex_to_linear(spec["emission"]),
                1.0,
            )
            bsdf.inputs["Emission Strength"].default_value = spec["emission_strength"]
        _created_mats[key] = mat
    return _created_mats[key]


# --------------------------------------------------------------- bmesh parts --
def bm_cyl(bm, p0, p1, r0, r1, seg, caps=True):
    p0, p1 = Vector(p0), Vector(p1)
    d = p1 - p0
    L = d.length
    if L < 1e-9:
        return
    g = bmesh.ops.create_cone(
        bm,
        cap_ends=caps,
        cap_tris=False,
        segments=seg,
        radius1=r0,
        radius2=r1,
        depth=L,
    )
    q = d.normalized().to_track_quat("Z", "Y")
    M = (
        Matrix.Translation(p0)
        @ q.to_matrix().to_4x4()
        @ Matrix.Translation(Vector((0, 0, L / 2.0)))
    )
    bmesh.ops.transform(bm, matrix=M, verts=g["verts"])


def bm_box(bm, center, size, euler=None):
    g = bmesh.ops.create_cube(bm, size=1.0)
    M = Matrix.Translation(Vector(center))
    if euler is not None:
        M = M @ Euler(euler, "XYZ").to_matrix().to_4x4()
    M = M @ Matrix.Diagonal(Vector(size)).to_4x4()
    bmesh.ops.transform(bm, matrix=M, verts=g["verts"])


def bm_roundbox(bm, center, size, r, seg):
    """Cube with all edges beveled (new geometry only)."""
    g = bmesh.ops.create_cube(bm, size=1.0)
    M = Matrix.Translation(Vector(center))
    M = M @ Matrix.Diagonal(Vector(size)).to_4x4()
    bmesh.ops.transform(bm, matrix=M, verts=g["verts"])
    vs = set(g["verts"])
    edges = [e for e in bm.edges if e.verts[0] in vs and e.verts[1] in vs]
    faces = [f for f in bm.faces if all(v in vs for v in f.verts)]
    bmesh.ops.bevel(
        bm,
        geom=list(vs) + edges + faces,
        offset=r,
        segments=seg,
        affect="EDGES",
        clamp_overlap=True,
    )


def bm_ball(bm, center, r, seg=6, rings=3):
    g = bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=r)
    M = Matrix.Translation(Vector(center))
    bmesh.ops.transform(bm, matrix=M, verts=g["verts"])


def bm_ellipsoid(bm, center, radii, seg=6, rings=3):
    g = bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=1.0)
    M = Matrix.Translation(Vector(center)) @ Matrix.Diagonal(Vector(radii)).to_4x4()
    bmesh.ops.transform(bm, matrix=M, verts=g["verts"])


def bubble_outline(W, H, r, tail_cb, tail_hw, tail_apex, arc, blunt=0.02):
    """Single CCW 2D speech-bubble outline (rounded rect + tail detour).

    The tail apex is blunted (two points) so edge bevels never collapse
    into degenerate faces at the sharp tip."""
    pts = []
    x0, x1 = -W / 2.0, W / 2.0
    yb, yt = -H / 2.0, H / 2.0
    pts.append((x0 + r, yb))
    b0, b1 = tail_cb - tail_hw, tail_cb + tail_hw
    pts.append((b0, yb))
    ax, ay = tail_apex
    pts.append((ax - blunt, ay + blunt * 0.5))
    pts.append((ax + blunt, ay + blunt * 0.5))
    pts.append((b1, yb))
    pts.append((x1 - r, yb))
    for i in range(1, arc + 1):
        a = -math.pi / 2.0 + (math.pi / 2.0) * i / arc
        pts.append((x1 - r + r * math.cos(a), yb + r + r * math.sin(a)))
    pts.append((x1, yt - r))
    for i in range(1, arc + 1):
        a = (math.pi / 2.0) * i / arc
        pts.append((x1 - r + r * math.cos(a), yt - r + r * math.sin(a)))
    pts.append((x0 + r, yt))
    for i in range(1, arc + 1):
        a = math.pi / 2.0 + (math.pi / 2.0) * i / arc
        pts.append((x0 + r + r * math.cos(a), yt - r + r * math.sin(a)))
    pts.append((x0, yb + r))
    for i in range(1, arc):
        a = math.pi + (math.pi / 2.0) * i / arc
        pts.append((x0 + r + r * math.cos(a), yb + r + r * math.sin(a)))
    return pts


def bm_extrude_outline(bm, outline, center, thickness, bevel_offset, bevel_seg):
    """Extrude a 2D (right, up) outline into a slab mapped to (Y=right,
    Z=up), thickness along world X centred on `center`. Bevel: new geo only.
    Built with direct vert/face creation (no fragile extrude operators)."""
    v0 = set(bm.verts)
    e0 = set(bm.edges)
    f0 = set(bm.faces)
    n = len(outline)
    h = thickness / 2.0
    vb = [bm.verts.new(Vector((x, y, -h))) for x, y in outline]
    vt = [bm.verts.new(Vector((x, y, h))) for x, y in outline]
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new([vb[i], vb[j], vt[j], vt[i]])
    bm.faces.new(list(reversed(vb)))
    bm.faces.new(list(vt))
    R = Matrix(((0, 0, 1), (1, 0, 0), (0, 1, 0))).to_4x4()
    M = Matrix.Translation(Vector(center)) @ R
    bmesh.ops.transform(bm, matrix=M, verts=vb + vt)
    if bevel_offset > 0:
        bmesh.ops.bevel(
            bm,
            geom=list(set(bm.verts) - v0)
            + list(set(bm.edges) - e0)
            + list(set(bm.faces) - f0),
            offset=bevel_offset,
            segments=bevel_seg,
            affect="EDGES",
            clamp_overlap=True,
        )
        # weld bevel-coincident verts (clamp_overlap can double them)
        bmesh.ops.remove_doubles(bm, verts=list(set(bm.verts) - v0), dist=1e-6)


def arc_band_outline(R, w, a0, a1, seg):
    """Annular sector outline (CCW): outer arc a0->a1, inner arc back."""
    pts = []
    for i in range(seg + 1):
        a = a0 + (a1 - a0) * i / seg
        pts.append(((R + w / 2.0) * math.cos(a), (R + w / 2.0) * math.sin(a)))
    for i in range(seg + 1):
        a = a1 - (a1 - a0) * i / seg
        pts.append(((R - w / 2.0) * math.cos(a), (R - w / 2.0) * math.sin(a)))
    return pts


def bm_flat_ring(bm, center, R, w, t, seg):
    """Flat ring in the Y-Z plane (axis X), centred on `center`.

    Correct outward normals by construction (verified winding)."""
    cx, cy, cz = center
    h = t / 2.0
    Ro, Ri = R + w / 2.0, R - w / 2.0
    of, ob, inf, inb = [], [], [], []
    for i in range(seg):
        a = 2.0 * math.pi * i / seg
        y, z = math.cos(a), math.sin(a)
        of.append(bm.verts.new(Vector((cx + h, cy + Ro * y, cz + Ro * z))))
        ob.append(bm.verts.new(Vector((cx - h, cy + Ro * y, cz + Ro * z))))
        inf.append(bm.verts.new(Vector((cx + h, cy + Ri * y, cz + Ri * z))))
        inb.append(bm.verts.new(Vector((cx - h, cy + Ri * y, cz + Ri * z))))
    for i in range(seg):
        j = (i + 1) % seg
        bm.faces.new([of[i], of[j], inf[j], inf[i]])  # front (+X)
        bm.faces.new([ob[i], inb[i], inb[j], ob[j]])  # back (-X)
        bm.faces.new([of[i], ob[i], ob[j], of[j]])  # outer wall
        bm.faces.new([inf[i], inf[j], inb[j], inb[i]])  # inner wall


# ------------------------------------------------------------ model context ---
class Ctx:
    def __init__(self, lod):
        self.lod = lod
        self.acc = {}
        self.seg_main = {"lod0": 12, "lod1": 8, "lod2": 6}[lod]
        self.seg_small = {"lod0": 8, "lod1": 6, "lod2": 5}[lod]
        self.girth = {"lod0": 1.0, "lod1": 1.4, "lod2": 1.8}[lod]

    def bm(self, mat):
        if mat not in self.acc:
            self.acc[mat] = bmesh.new()
        return self.acc[mat]


# ==================================================================== models ==
def build_repeater(ctx):
    # Wireless signal sculpture: ochre sphere + concentric broadcast arcs
    # fanning upward, dark post, concrete drum. Crown of outer arc = 2.0 m.
    L = ctx.lod
    g = ctx.girth
    bm_cyl(ctx.bm("concrete"), (0, 0, 0), (0, 0, 0.30), 0.30, 0.26, ctx.seg_main)
    post_r = 0.07 * g
    bm_cyl(
        ctx.bm("darkmetal"), (0, 0, 0.28), (0, 0, 1.06), post_r, post_r, ctx.seg_small
    )
    ctx_collar = ctx.seg_small
    bm_cyl(
        ctx.bm("darkmetal"),
        (0, 0, 0.52),
        (0, 0, 0.58),
        post_r + 0.03,
        post_r + 0.03,
        ctx_collar,
    )
    # mounting spine: discreet vertical bar behind the arc plane joining
    # post, orb and every arc crown into one structure (same darkmetal mesh,
    # no extra draw call). Hidden behind the arcs from the front.
    bm_box(ctx.bm("darkmetal"), (-0.07, 0, 1.285), (0.08, 0.10, 1.37))
    bs = {"lod0": (9, 4), "lod1": (8, 4), "lod2": (7, 3)}[L]
    bm_ball(ctx.bm("ochre"), (0, 0, 1.20), 0.16, seg=bs[0], rings=bs[1])
    if L == "lod0":
        arcs = [(0.35, 0.10, "petrol"), (0.55, 0.10, "skyblue"), (0.75, 0.10, "petrol")]
        thick, bev, bev_seg, aseg = 0.14, 0.030, 2, 7
        arc_cz = 1.210  # +10 mm: the crown bevel shaves the outline apex
    elif L == "lod1":
        arcs = [(0.35, 0.12, "skyblue"), (0.74, 0.12, "petrol")]
        thick, bev, bev_seg, aseg = 0.16, 0.025, 1, 8
        arc_cz = 1.204
    else:
        arcs = [(0.73, 0.14, "petrol")]
        thick, bev, bev_seg, aseg = 0.18, 0.0, 1, 6
        arc_cz = 1.20
    a0, a1 = math.radians(25), math.radians(155)
    for R, w, mat in arcs:
        out = arc_band_outline(R, w, a0, a1, aseg)
        bm_extrude_outline(ctx.bm(mat), out, (0, 0, arc_cz), thick, bev, bev_seg)
    return dict(tip=(0, 0, 2.0), center=(0, 0, 1.20), label=(0, 0, 2.30))


def build_roomserver(ctx):
    # Conversation sculpture: two landscape speech bubbles (large sage
    # lower-left foreground + smaller ivory upper-right background), each a
    # single 2D outline with integral downward-outward tail, extruded thick
    # and soft-bevelled. Cream message dots on the large bubble's broad
    # faces (front row only below LOD0). Dark-teal blade + concrete plinth.
    # In LOD2 the blade shares the sage material (one primitive fewer).
    L = ctx.lod
    if L == "lod0":
        arc, bev, bev_seg = 4, 0.045, 1
        dot_seg, dot_rings, dots_back = 5, 2, True
    elif L == "lod1":
        arc, bev, bev_seg = 2, 0.035, 1
        dot_seg, dot_rings, dots_back = 5, 2, False
    else:
        arc, bev, bev_seg = 2, 0.0, 1
        dot_seg, dot_rings, dots_back = 4, 2, False
    if L == "lod0":
        bm_box(ctx.bm("concrete"), (0.0, -0.10, 0.04), (0.95, 1.55, 0.08))
    bm_box(ctx.bm("concrete"), (0.0, -0.10, 0.09), (0.80, 1.40, 0.18))
    blade_mat = "sage" if L == "lod2" else "support"
    bm_box(ctx.bm(blade_mat), (0.06, 0.08, 0.485), (0.10, 0.18, 0.62))
    out_a = bubble_outline(1.20, 0.74, 0.14, -0.15, 0.12, (-0.29, -0.51), arc)
    bm_extrude_outline(ctx.bm("sage"), out_a, (0.06, -0.40, 1.10), 0.22, bev, bev_seg)
    out_b = bubble_outline(0.95, 0.60, 0.12, 0.12, 0.10, (0.23, -0.41), arc)
    bm_extrude_outline(ctx.bm("ivory"), out_b, (-0.02, 0.36, 1.70), 0.18, bev, bev_seg)
    for dy in (-0.70, -0.42, -0.14):
        bm_ellipsoid(
            ctx.bm("cream"),
            (0.165, dy, 1.10),
            (0.030, 0.058, 0.058),
            dot_seg,
            dot_rings,
        )
    if dots_back:
        for dy in (-0.70, -0.42, -0.14):
            bm_ellipsoid(
                ctx.bm("cream"),
                (-0.045, dy, 1.10),
                (0.030, 0.058, 0.058),
                dot_seg,
                dot_rings,
            )
    return dict(tip=(0, 0, 2.0), center=(0, 0, 1.55), label=(0, 0, 2.30))


def build_companion(ctx):
    # Monumental vintage handheld radio: terracotta body, cream display
    # surround + recessed dark screen, ivory buttons, brown PTT + knob +
    # speaker slots, grey-green antenna, concrete plinth.
    L = ctx.lod
    g = ctx.girth
    bm_box(ctx.bm("concrete"), (0, 0, 0.11), (0.70, 0.55, 0.22))
    if L == "lod2":
        bm_box(ctx.bm("terracotta"), (0, 0, 0.77), (0.42, 0.62, 1.10))
    else:
        bm_roundbox(
            ctx.bm("terracotta"),
            (0, 0, 0.77),
            (0.42, 0.62, 1.10),
            0.06,
            2 if L == "lod0" else 1,
        )
    if L == "lod0":
        for sz in (1.08, 1.13, 1.18, 1.23):
            bm_box(ctx.bm("brown"), (0.208, 0, sz), (0.012, 0.30, 0.022))
    elif L == "lod1":
        bm_box(ctx.bm("brown"), (0.208, 0, 1.155), (0.012, 0.32, 0.20))
    bm_box(ctx.bm("surround"), (0.215, 0, 0.95), (0.030, 0.40, 0.30))
    bm_box(ctx.bm("screen"), (0.216, 0, 0.95), (0.032, 0.34, 0.24))
    if L == "lod0":
        rows = ((0.62, (-0.12, 0.0, 0.12)), (0.72, (-0.12, 0.0, 0.12)))
    elif L == "lod1":
        rows = ((0.63, (-0.09, 0.09)), (0.73, (-0.09, 0.09)))
    else:
        rows = ()
    for bz, ys in rows:
        for by in ys:
            bm_cyl(
                ctx.bm("button"),
                (0.20, by, bz),
                (0.24, by, bz),
                0.035,
                0.035,
                ctx.seg_small,
            )
    if L != "lod2":
        bm_box(ctx.bm("brown"), (0, 0.315, 0.85), (0.16, 0.03, 0.20))
        bm_cyl(
            ctx.bm("brown"),
            (-0.10, 0.16, 1.32),
            (-0.10, 0.16, 1.40),
            0.06,
            0.06,
            ctx.seg_small,
        )
    ant_r = 0.045 * g
    bm_cyl(
        ctx.bm("antgreen"),
        (0, 0, 1.30),
        (0, 0, 1.40),
        0.065 * g,
        0.065 * g,
        ctx.seg_small,
    )
    bm_cyl(ctx.bm("antgreen"), (0, 0, 1.38), (0, 0, 1.93), ant_r, ant_r, ctx.seg_small)
    bm_ball(ctx.bm("antgreen"), (0, 0, 1.945), 0.055, seg=ctx.seg_small, rings=3)
    return dict(tip=(0, 0, 2.0), center=(0, 0, 1.00), label=(0, 0, 2.30))


def build_observer(ctx):
    # Retro MQTT monitoring terminal (~1 m accessory): beige instrument
    # enclosure, dark-green CRT with phosphor "MQTT" stroke lettering
    # (LOD0), rotary knob, indicator lamps, vents, post + plinth.
    L = ctx.lod
    bm_box(ctx.bm("concrete"), (0, 0, 0.05), (0.50, 0.42, 0.10))
    bm_box(ctx.bm("darkacc"), (0, 0, 0.285), (0.10, 0.10, 0.37))
    if L == "lod2":
        bm_box(ctx.bm("beige"), (0, 0, 0.725), (0.30, 0.62, 0.55))
    else:
        bm_roundbox(
            ctx.bm("beige"),
            (0, 0, 0.725),
            (0.30, 0.62, 0.55),
            0.05,
            2 if L == "lod0" else 1,
        )
    panel_mat = "beige" if L == "lod2" else "beigelight"
    bm_box(ctx.bm(panel_mat), (0.152, 0, 0.725), (0.020, 0.56, 0.49))
    bm_box(ctx.bm("darkacc"), (0.160, 0, 0.740), (0.020, 0.52, 0.30))
    bm_box(ctx.bm("crt"), (0.161, 0, 0.740), (0.022, 0.48, 0.26))
    if L == "lod0":
        _mqtt_letters(ctx)
    if L != "lod2":
        bm_cyl(
            ctx.bm("darkacc"),
            (0.150, -0.19, 0.55),
            (0.180, -0.19, 0.55),
            0.035,
            0.035,
            ctx.seg_small,
        )
        bm_cyl(
            ctx.bm("amber"),
            (0.158, 0.15, 0.55),
            (0.175, 0.15, 0.55),
            0.018,
            0.018,
            ctx.seg_small,
        )
        if L == "lod0":
            bm_cyl(
                ctx.bm("lampgreen"),
                (0.158, 0.22, 0.55),
                (0.175, 0.22, 0.55),
                0.018,
                0.018,
                ctx.seg_small,
            )
    if L == "lod0":
        for vz in (0.55, 0.60, 0.65):
            bm_box(ctx.bm("darkacc"), (0, -0.312, vz), (0.20, 0.006, 0.020))
    return dict(tip=(0, 0, 1.0), center=(0, 0, 0.74), label=(0, 0, 1.20))


def _mqtt_letters(ctx):
    """Block-stroke 'MQTT' in phosphor green on the CRT face (x ~= 0.174)."""
    B = ctx.bm("phosphor")
    x0, th = 0.174, 0.012
    zb, h, w, adv = 0.675, 0.130, 0.085, 0.115
    zt = zb + h
    y0 = -0.5 * (3 * adv + w)

    def hbar(yc, zc, length, thick=0.018):
        bm_box(B, (x0, yc, zc), (th, length, thick))

    def vbar(yc, zc, length, thick=0.018):
        bm_box(B, (x0, yc, zc), (th, thick, length))

    def diag(y_a, z_a, y_b, z_b, thick=0.018):
        dy, dz = y_b - y_a, z_b - z_a
        bm_box(
            B,
            (x0, (y_a + y_b) / 2.0, (z_a + z_b) / 2.0),
            (th, math.hypot(dy, dz), thick),
            euler=(math.atan2(dz, dy), 0, 0),
        )

    # M
    vbar(y0, (zb + zt) / 2, h)
    vbar(y0 + w, (zb + zt) / 2, h)
    diag(y0, zt, y0 + w / 2, zb + 0.04)
    diag(y0 + w / 2, zb + 0.04, y0 + w, zt)
    # Q (manual flat ring + tail)
    bm_flat_ring(B, (x0, y0 + adv + w / 2, zb + h / 2), 0.034, 0.020, th, 10)
    diag(y0 + adv + 0.06, zb + 0.035, y0 + adv + 0.092, zb + 0.008, 0.016)
    # T T
    for k in (2, 3):
        yc = y0 + k * adv + w / 2
        hbar(yc, zt - 0.009, w)
        vbar(yc, (zb + zt) / 2, h)
    # (Q ring verts are shared-material merged; ring caps triangulate cleanly)


BUILDERS = {
    "repeater": build_repeater,
    "room_server": build_roomserver,
    "companion": build_companion,
    "observer": build_observer,
}
LODS = ("lod0", "lod1", "lod2")


# ------------------------------------------------------------------ assembly --
def clear_all():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for c in list(bpy.data.collections):
        if c.name != "Scene Collection":
            bpy.data.collections.remove(c)
    for m in list(bpy.data.meshes):
        bpy.data.meshes.remove(m)
    for m in list(bpy.data.materials):
        bpy.data.materials.remove(m)
    _created_mats.clear()


def finalize_lod(ctx, collection):
    objs, tris, verts, mats = [], 0, 0, []
    for mat_key, bm in ctx.acc.items():
        bmesh.ops.triangulate(bm, faces=list(bm.faces))
        # safety net: drop sub-visible slivers (area < (30 um)^2)
        tiny = [f for f in bm.faces if f.calc_area() < 1e-9]
        if tiny:
            bmesh.ops.delete(bm, geom=tiny, context="FACES")
        me = bpy.data.meshes.new("m")
        bm.to_mesh(me)
        bm.free()
        me.update()
        o = bpy.data.objects.new("part_" + mat_key, me)
        o.data.materials.append(get_mat(mat_key))
        o.matrix_world = Matrix.Identity(4)
        collection.objects.link(o)
        objs.append(o)
        tris += len(me.polygons)
        verts += len(me.vertices)
        mats.append("M_" + mat_key)
    return objs, tris, verts, sorted(mats)


def add_empties(ref):
    scene = bpy.context.scene
    empts = []
    for name, co in (
        ("mount_base", (0, 0, 0)),
        ("antenna_tip", ref["tip"]),
        ("antenna_center", ref["center"]),
        ("label_anchor", ref["label"]),
    ):
        e = bpy.data.objects.new(name, None)
        e.empty_display_type = "SPHERE"
        e.empty_display_size = max(ref["tip"][2] * 0.02, 0.01)
        e.location = co
        scene.collection.objects.link(e)
        empts.append(e)
    return empts


def export_lod(objs, empts, filepath):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs + empts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.context.view_layer.update()
    try:
        bpy.ops.export_scene.gltf(
            filepath=filepath,
            export_format="GLB",
            use_selection=True,
            export_yup=True,
            export_apply=True,
            export_cameras=False,
            export_lights=False,
        )
    except TypeError:
        bpy.ops.export_scene.gltf(
            filepath=filepath,
            export_format="GLB",
            use_selection=True,
            export_yup=True,
            export_apply=True,
        )


def main():
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    only = None
    if "--" in sys.argv:
        only = sys.argv[sys.argv.index("--") + 1 :]
    models = {k: v for k, v in BUILDERS.items() if (not only or k in only)}
    if only:
        try:
            with open(os.path.join(OUT_ROOT, "manifest.json")) as f:
                MANIFEST["models"].update(json.load(f).get("models", {}))
        except OSError:
            pass
    for model, builder in models.items():
        clear_all()
        scene = bpy.context.scene
        lod_objs, tri_counts, vert_counts = {}, {}, {}
        mat_lists, prim_counts, ref = {}, {}, None
        for lod in LODS:
            ctx = Ctx(lod)
            ref = builder(ctx)
            coll = bpy.data.collections.new(f"{model}_{lod}")
            scene.collection.children.link(coll)
            objs, tris, verts, mats = finalize_lod(ctx, coll)
            lod_objs[lod] = objs
            tri_counts[lod] = tris
            vert_counts[lod] = verts
            mat_lists[lod] = mats
            prim_counts[lod] = len(objs)
        empts = add_empties(ref)
        for lod in LODS:
            export_lod(
                lod_objs[lod], empts, os.path.join(GLB_DIR, f"{model}_{lod}.glb")
            )
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BLEND_DIR, f"{model}.blend"))
        MANIFEST["models"][model] = {
            "triangles": tri_counts,
            "vertices": vert_counts,
            "primitives": prim_counts,
            "materials": mat_lists,
            "reference_points": {
                "mount_base": [0, 0, 0],
                "antenna_tip": list(ref["tip"]),
                "antenna_center": list(ref["center"]),
                "label_anchor": list(ref["label"]),
            },
        }
        print(f"BUILT {model}: {tri_counts}")
    for model in BUILDERS:
        if model not in MANIFEST["models"]:
            continue
        for lod in LODS:
            p = os.path.join(GLB_DIR, f"{model}_{lod}.glb")
            if os.path.exists(p):
                MANIFEST["models"][model].setdefault("file_bytes", {})[lod] = (
                    os.path.getsize(p)
                )
    with open(os.path.join(OUT_ROOT, "manifest.json"), "w") as f:
        json.dump(MANIFEST, f, indent=2)
    print("MANIFEST WRITTEN")


if __name__ == "__main__":
    main()
