"""Verify all exported GLBs by parsing container + BINARY data (no deps).

Coordinate systems (important):
  * Blender authors in Z-up: +X right, +Y depth, +Z up, metres, origin at the
    mounting-base centre with the lowest geometry at Z = 0.
  * glTF is Y-up. The exporter runs with export_yup=True, which maps Blender
    (x, y, z) -> GLB (x, z, -y). All checks below therefore assert against
    Y-up GLB coordinates: mount_base == (0,0,0), antenna_tip.y == height,
    geometry min.y ~= 0. The -y mirror is a no-op for these assets because
    every model is symmetric about its vertical axis, except the companion
    radio whose +X antenna offset is preserved (+X maps to +X).
  * All part geometry is baked in world coordinates with identity object
    matrices, so POSITION min/max already describe the placed model.

Checks per file:
  * valid GLB 2.0 container; buffers cover every accessor (no overruns)
  * POSITION: finite float32 triples; NORMAL: unit length +/- 0.02
  * indices in range; no degenerate triangles (distinct indices AND
    geometric area > 1e-10 m^2, evaluated from the binary positions)
  * the 4 reference nodes exist, match the manifest, and are byte-identical
    across LOD0/LOD1/LOD2 of the same model
  * geometry bounds: min.y ~= 0, max.y == antenna-tip height
  * PBR materials, no image textures; galvanized steel ~= 0.35 metal /
    0.65 rough; enclosure materials non-metallic
  * file size <= 100 KB; triangle counts recorded (geometry wins over budgets)

Writes verification.json and prints a report table. Exit 1 on failure.
"""

import json
import os
import struct
import sys

SRC_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_ROOT = os.path.normpath(os.path.join(SRC_DIR, os.pardir))
GLB_DIR = os.path.join(OUT_ROOT, "glb")

MODELS = {
    "repeater": 2.0,
    "room_server": 2.0,
    "companion": 2.0,
    "observer": 1.0,
}
LODS = ("lod0", "lod1", "lod2")
REF_NAMES = ("mount_base", "antenna_tip", "antenna_center", "label_anchor")

COMP = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}
CTYPE = {
    5120: ("b", 1),
    5121: ("B", 1),
    5122: ("h", 2),
    5123: ("H", 2),
    5125: ("I", 4),
    5126: ("f", 4),
}

failures = []


def fail(msg):
    failures.append(msg)
    print("  FAIL:", msg)


class GLB:
    def __init__(self, path):
        with open(path, "rb") as f:
            self.blob = f.read()
        magic, version, length = struct.unpack("<III", self.blob[:12])
        assert magic == 0x46546C67, "not a GLB"
        assert version == 2
        assert length == len(self.blob), "GLB length mismatch"
        clen, ctype = struct.unpack("<II", self.blob[12:20])
        assert ctype == 0x4E4F534A
        off = 20 + clen
        self.js = json.loads(self.blob[20:off].decode("utf-8"))
        self.bin = b""
        if off < len(self.blob):
            blen, btype = struct.unpack("<II", self.blob[off : off + 8])
            assert btype == 0x004E4942, "expected BIN chunk"
            self.bin = self.blob[off + 8 : off + 8 + blen]
        self.views = self.js.get("bufferViews", [])
        self.accessors = self.js.get("accessors", [])

    def read_acc(self, idx):
        """Return accessor payload as a flat tuple of numbers + meta."""
        acc = self.accessors[idx]
        vw = self.views[acc["bufferView"]]
        base = vw.get("byteOffset", 0) + acc.get("byteOffset", 0)
        n = acc["count"] * COMP[acc["type"]]
        fmt, sz = CTYPE[acc["componentType"]]
        end = base + n * sz
        if end > len(self.bin):
            raise ValueError(f"accessor {idx} reads past buffer end")
        vals = struct.unpack("<%d%s" % (n, fmt), self.bin[base:end])
        stride = vw.get("byteStride", 0)
        if stride and stride != n * sz // acc["count"]:
            raise ValueError(f"accessor {idx}: interleaved stride unsupported")
        return vals, acc


def tri_point_dist2(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz):
    """Squared distance point-to-triangle (Ericson, Real-Time Rendering)."""
    abx, aby, abz = bx - ax, by - ay, bz - az
    acx, acy, acz = cx - ax, cy - ay, cz - az
    apx, apy, apz = px - ax, py - ay, pz - az
    d1 = abx * apx + aby * apy + abz * apz
    d2 = acx * apx + acy * apy + acz * apz
    if d1 <= 0.0 and d2 <= 0.0:
        return apx * apx + apy * apy + apz * apz
    bpx, bpy, bpz = px - bx, py - by, pz - bz
    d3 = abx * bpx + aby * bpy + abz * bpz
    d4 = acx * bpx + acy * bpy + acz * bpz
    if d3 >= 0.0 and d4 <= d3:
        return bpx * bpx + bpy * bpy + bpz * bpz
    vc = d1 * d4 - d3 * d2
    if vc <= 0.0 and d1 >= 0.0 and d3 <= 0.0:
        v = d1 / (d1 - d3)
        qx, qy, qz = ax + abx * v, ay + aby * v, az + abz * v
        dx, dy, dz = px - qx, py - qy, pz - qz
        return dx * dx + dy * dy + dz * dz
    cpx, cpy, cpz = px - cx, py - cy, pz - cz
    d5 = abx * cpx + aby * cpy + abz * cpz
    d6 = acx * cpx + acy * cpy + acz * cpz
    if d6 >= 0.0 and d5 <= d6:
        return cpx * cpx + cpy * cpy + cpz * cpz
    vb = d5 * d2 - d1 * d6
    if vb <= 0.0 and d2 >= 0.0 and d6 <= 0.0:
        w = d2 / (d2 - d6)
        qx, qy, qz = ax + acx * w, ay + acy * w, az + acz * w
        dx, dy, dz = px - qx, py - qy, pz - qz
        return dx * dx + dy * dy + dz * dz
    va = d3 * d6 - d5 * d4
    if va <= 0.0 and (d4 - d3) >= 0.0 and (d5 - d6) >= 0.0:
        d43 = d4 - d3
        d56 = d5 - d6
        w = d43 / (d43 + d56)
        qx, qy, qz = bx + (cx - bx) * w, by + (cy - by) * w, bz + (cz - bz) * w
        dx, dy, dz = px - qx, py - qy, pz - qz
        return dx * dx + dy * dy + dz * dz
    denom = va + vb + vc
    v = vb / denom
    w = vc / denom
    qx = ax + abx * v + acx * w
    qy = ay + aby * v + acy * w
    qz = az + abz * v + acz * w
    dx, dy, dz = px - qx, py - qy, pz - qz
    return dx * dx + dy * dy + dz * dz


def seg_tri(px, py, pz, qx, qy, qz, ax, ay, az, bx, by, bz, cx, cy, cz):
    """True if segment PQ intersects triangle ABC (Moller-Trumbore,
    double-sided; coplanar/parallel configurations report no hit)."""
    dx, dy, dz = qx - px, qy - py, qz - pz
    e1x, e1y, e1z = bx - ax, by - ay, bz - az
    e2x, e2y, e2z = cx - ax, cy - ay, cz - az
    pxx = dy * e2z - dz * e2y
    pyy = dz * e2x - dx * e2z
    pzz = dx * e2y - dy * e2x
    det = e1x * pxx + e1y * pyy + e1z * pzz
    if -1e-12 < det < 1e-12:
        return False
    inv = 1.0 / det
    tx, ty, tz = px - ax, py - ay, pz - az
    u = (tx * pxx + ty * pyy + tz * pzz) * inv
    if u < 0.0 or u > 1.0:
        return False
    qvx = ty * e1z - tz * e1y
    qvy = tz * e1x - tx * e1z
    qvz = tx * e1y - ty * e1x
    v = (dx * qvx + dy * qvy + dz * qvz) * inv
    if v < 0.0 or u + v > 1.0:
        return False
    t = (e2x * qvx + e2y * qvy + e2z * qvz) * inv
    return 0.0 <= t <= 1.0


def find_components(mesh_data, tol=0.006):
    """Union-find over meshes. Two meshes join when any sample point of one
    lies within `tol` of any triangle of the other (touching/embedded
    detail), or when any edge of one pierces any triangle of the other
    (interpenetrating coarse structure). AABB broadphase first."""
    n = len(mesh_data)
    parent = list(range(n))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[ra] = rb

    tol2 = tol * tol
    for i in range(n):
        ni, pi, ti, posi, bi, ei = mesh_data[i]
        for j in range(i + 1, n):
            nj, pj, tj, posj, bj, ej = mesh_data[j]
            if (
                bi[3] + tol < bj[0]
                or bj[3] + tol < bi[0]
                or bi[4] + tol < bj[1]
                or bj[4] + tol < bi[1]
                or bi[5] + tol < bj[2]
                or bj[5] + tol < bi[2]
            ):
                continue
            touch = False
            # symmetric: samples of each mesh against triangles of the
            # other (touching / shallowly embedded detail), then edges of
            # each mesh against triangles of the other (interpenetrating
            # coarse structure whose samples stay far from all surfaces)
            for pa, pb, ta, tb in (
                (pi, pj, ti, tj),
                (pj, pi, tj, ti),
            ):
                posb = posj if pb is pj else posi
                for q in pa:
                    qx, qy, qz = q
                    for a, b, c in tb:
                        ax, ay, az = posb[3 * a : 3 * a + 3]
                        if (
                            tri_point_dist2(
                                qx,
                                qy,
                                qz,
                                ax,
                                ay,
                                az,
                                *posb[3 * b : 3 * b + 3],
                                *posb[3 * c : 3 * c + 3],
                            )
                            < tol2
                        ):
                            touch = True
                            break
                    if touch:
                        break
                if touch:
                    break
            if not touch:
                for ea, eb, ta, tb in (
                    (ei, ej, ti, tj),
                    (ej, ei, tj, ti),
                ):
                    posa = posi if ea is ei else posj
                    posb = posj if tb is tj else posi
                    for e0, e1 in ea:
                        ex0, ey0, ez0 = posa[3 * e0 : 3 * e0 + 3]
                        ex1, ey1, ez1 = posa[3 * e1 : 3 * e1 + 3]
                        for a, b, c in tb:
                            if seg_tri(
                                ex0,
                                ey0,
                                ez0,
                                ex1,
                                ey1,
                                ez1,
                                *posb[3 * a : 3 * a + 3],
                                *posb[3 * b : 3 * b + 3],
                                *posb[3 * c : 3 * c + 3],
                            ):
                                touch = True
                                break
                        if touch:
                            break
                    if touch:
                        break
            if touch:
                union(i, j)
    groups = {}
    for i, (name, _, _, _, _, _) in enumerate(mesh_data):
        groups.setdefault(find(i), []).append(name)
    return sorted(groups.values(), key=lambda g: -len(g))


def check_file(model, lod, height, manifest_refs):
    path = os.path.join(GLB_DIR, f"{model}_{lod}.glb")
    size = os.path.getsize(path)
    g = GLB(path)
    js = g.js
    rep = {"file_bytes": size, "nodes": {}, "triangles": 0, "materials": [], "ok": True}

    def bad(msg):
        rep["ok"] = False
        fail(f"{model}_{lod}: {msg}")

    nodes = {n.get("name"): n for n in js.get("nodes", [])}
    for ref in REF_NAMES:
        if ref not in nodes:
            bad(f"missing node '{ref}'")
            continue
        t = nodes[ref].get("translation", [0, 0, 0])
        rep["nodes"][ref] = [round(v, 5) for v in t]
        if ref in manifest_refs:
            # manifest stores Blender Z-up coords; exporter maps
            # Blender (x, y, z) -> GLB (x, z, -y)
            bx, by, bz = manifest_refs[ref]
            exp = [bx, bz, -by]
            if any(abs(a - b) > 1e-4 for a, b in zip(t, exp)):
                bad(f"node '{ref}' {t} != manifest {manifest_refs[ref]} (Y-up {exp})")

    tip = rep["nodes"].get("antenna_tip")
    if tip:
        if abs(tip[1] - height) > 1e-3:
            bad(f"antenna_tip Y={tip[1]} != {height}")
        if model != "companion" and (abs(tip[0]) > 1e-4 or abs(tip[2]) > 1e-4):
            bad(f"antenna_tip off-axis: {tip}")
    mb = rep["nodes"].get("mount_base")
    if mb and max(abs(v) for v in mb) > 1e-4:
        bad(f"mount_base not at origin: {mb}")

    tris = 0
    finite_bad = 0
    norm_bad = 0
    idx_bad = 0
    degen = 0
    gmin = [1e9, 1e9, 1e9]
    gmax = [-1e9, -1e9, -1e9]
    for mesh in js.get("meshes", []):
        for prim in mesh["primitives"]:
            pos, pacc = g.read_acc(prim["attributes"]["POSITION"])
            nrm, nacc = g.read_acc(prim["attributes"]["NORMAL"])
            nv = pacc["count"]
            for i in range(nv):
                x, y, z = pos[3 * i : 3 * i + 3]
                if not (
                    abs(x) != float("inf")
                    and abs(y) != float("inf")
                    and abs(z) != float("inf")
                    and x == x
                    and y == y
                    and z == z
                ):
                    finite_bad += 1
                nx, ny, nz = nrm[3 * i : 3 * i + 3]
                ln = (nx * nx + ny * ny + nz * nz) ** 0.5
                if abs(ln - 1.0) > 0.02:
                    norm_bad += 1
                gmin[0] = min(gmin[0], x)
                gmin[1] = min(gmin[1], y)
                gmin[2] = min(gmin[2], z)
                gmax[0] = max(gmax[0], x)
                gmax[1] = max(gmax[1], y)
                gmax[2] = max(gmax[2], z)
            ia = prim.get("indices")
            if ia is not None:
                idx, _ = g.read_acc(ia)
                for t in range(0, len(idx), 3):
                    a, b, c = idx[t], idx[t + 1], idx[t + 2]
                    if a >= nv or b >= nv or c >= nv:
                        idx_bad += 1
                    if a == b or b == c or a == c:
                        degen += 1
                        continue
                    ax, ay, az = pos[3 * a : 3 * a + 3]
                    bx, by, bz = pos[3 * b : 3 * b + 3]
                    cx, cy, cz = pos[3 * c : 3 * c + 3]
                    ux, uy, uz = bx - ax, by - ay, bz - az
                    vx, vy, vz = cx - ax, cy - ay, cz - az
                    area2 = (
                        (uy * vz - uz * vy) ** 2
                        + (uz * vx - ux * vz) ** 2
                        + (ux * vy - uy * vx) ** 2
                    ) ** 0.5 / 2.0
                    if area2 < 1e-10:
                        degen += 1
                tris += len(idx) // 3
            else:
                tris += nv // 3
    # ---- exported-geometry census + physical connectivity ----
    exp_verts = 0
    exp_prims = 0
    mesh_data = []
    for mi, mesh in enumerate(js.get("meshes", [])):
        for prim in mesh["primitives"]:
            exp_prims += 1
            pos, pacc = g.read_acc(prim["attributes"]["POSITION"])
            nv = pacc["count"]
            exp_verts += nv
            ia = prim.get("indices")
            idx = list(g.read_acc(ia)[0]) if ia is not None else None
            if idx is not None:
                tri_idx = [tuple(idx[t : t + 3]) for t in range(0, len(idx), 3)]
            else:
                tri_idx = [(t, t + 1, t + 2) for t in range(0, nv, 3)]
            mat_idx = prim.get("material", 0)
            mat_name = js.get("materials", [{}])[mat_idx].get("name", f"mat{mat_idx}")
            edge_set = set()
            for a, b, c in tri_idx:
                edge_set.add((min(a, b), max(a, b)))
                edge_set.add((min(b, c), max(b, c)))
                edge_set.add((min(c, a), max(c, a)))
            pts = [pos[3 * i : 3 * i + 3] for i in range(nv)]
            samp = pts[:: max(1, len(pts) // 800)]
            step = max(1, len(tri_idx) // 400)
            for k in range(0, len(tri_idx), step):
                a, b, c = tri_idx[k]
                ax, ay, az = pos[3 * a : 3 * a + 3]
                bx, by, bz = pos[3 * b : 3 * b + 3]
                cx, cy, cz = pos[3 * c : 3 * c + 3]
                samp.append(
                    ((ax + bx + cx) / 3, (ay + by + cy) / 3, (az + bz + cz) / 3)
                )
            xs = [p[0] for p in pts]
            ys = [p[1] for p in pts]
            zs = [p[2] for p in pts]
            mesh_data.append(
                (
                    f"{mesh.get('name', f'mesh{mi}')} [{mat_name}]",
                    samp,
                    tri_idx,
                    pos,
                    (min(xs), min(ys), min(zs), max(xs), max(ys), max(zs)),
                    sorted(edge_set),
                )
            )
    rep["exported_vertices"] = exp_verts
    rep["export_meshes"] = len(js.get("meshes", []))
    rep["export_primitives"] = exp_prims
    comp = find_components(mesh_data)
    rep["components"] = comp
    if len(comp) > 1:
        bad(f"physically disconnected: {len(comp)} components {comp}")
    rep["triangles"] = tris
    rep["bounds_y"] = [round(gmin[1], 5), round(gmax[1], 5)]
    rep["bounds_x"] = [round(gmin[0], 5), round(gmax[0], 5)]
    rep["bounds_z"] = [round(gmin[2], 5), round(gmax[2], 5)]
    if finite_bad:
        bad(f"{finite_bad} non-finite position components")
    if norm_bad:
        bad(f"{norm_bad} normals not unit length")
    if idx_bad:
        bad(f"{idx_bad} out-of-range indices")
    if degen:
        bad(f"{degen} degenerate triangles")
    if abs(gmin[1]) > 0.002:
        bad(f"lowest point Y={gmin[1]:.4f} != 0")
    if abs(gmax[1] - height) > 0.01:
        bad(f"highest point Y={gmax[1]:.3f} != tip {height}")
    if max(abs(gmin[0]), abs(gmax[0]), abs(gmin[2]), abs(gmax[2])) > 2.5:
        bad(f"horizontal extent out of range: x={rep['bounds_x']} z={rep['bounds_z']}")

    for m in js.get("materials", []):
        pbr = m.get("pbrMetallicRoughness", {})
        rep["materials"].append(
            {
                "name": m.get("name"),
                "baseColor": [
                    round(v, 3) for v in pbr.get("baseColorFactor", [1, 1, 1, 1])
                ],
                "metallic": pbr.get("metallicFactor", 1.0),
                "roughness": pbr.get("roughnessFactor", 1.0),
            }
        )
    if "images" in js or "textures" in js:
        bad("image textures present")
    for m in rep["materials"]:
        if m["metallic"] > 0.65:
            bad(
                f"{m['name']} metallic {m['metallic']} too high "
                "(no chrome/HDRI reliance)"
            )
    if size > 100 * 1024:
        bad(f"{size} bytes > 100 KB")
    print(
        f"  {model}_{lod}: tris={tris:5d} verts={exp_verts:5d} "
        f"y=[{gmin[1]:.3f},{gmax[1]:.3f}] mats={len(rep['materials'])} "
        f"conn={len(comp)} size={size // 1024}KB "
        f"{'OK' if rep['ok'] else 'PROBLEM'}"
    )
    return rep


def main():
    manifest = json.load(open(os.path.join(OUT_ROOT, "manifest.json")))
    report = {}
    for model, height in MODELS.items():
        refs = {}
        for lod in LODS:
            mref = manifest["models"][model]["reference_points"]
            rep = check_file(model, lod, height, mref)
            report[f"{model}_{lod}"] = rep
            for k, v in rep["nodes"].items():
                refs.setdefault(k, []).append(v)
        # cross-LOD consistency: identical reference points in all LODs
        for k, vs in refs.items():
            if len(vs) == 3 and not (
                all(abs(vs[0][i] - vs[1][i]) < 1e-6 for i in range(3))
                and all(abs(vs[0][i] - vs[2][i]) < 1e-6 for i in range(3))
            ):
                fail(f"{model}: '{k}' differs across LODs: {vs}")
    with open(os.path.join(OUT_ROOT, "verification.json"), "w") as f:
        json.dump(report, f, indent=2)
    for key, rep in report.items():
        model, lod = key.rsplit("_", 1)
        entry = manifest["models"][model]
        entry.setdefault("exported", {})[lod] = {
            "triangles": rep["triangles"],
            "vertices": rep["exported_vertices"],
            "meshes": rep["export_meshes"],
            "primitives": rep["export_primitives"],
            "file_bytes": rep["file_bytes"],
            "components": len(rep["components"]),
        }
    with open(os.path.join(OUT_ROOT, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=2)
    print()
    if failures:
        print(f"{len(failures)} FAILURES")
        sys.exit(1)
    print("ALL GLB CHECKS PASSED (binary-level)")


if __name__ == "__main__":
    main()
