import {expect, test} from 'bun:test'
import {
  STATION_MODEL_ANCHORS,
  STATION_MODEL_FAMILIES,
  STATION_REFERENCE_HEIGHT_M,
  STATION_WORLD_HEIGHT_M,
} from '../src/engine/map/stationModelCatalogue'

const PUBLIC = new URL('../public/models/', import.meta.url)
const ASSETS = new URL('../assets/models/', import.meta.url)

async function readJson(dir: URL, name: string) {
  return (await Bun.file(new URL(name, dir)).json()) as {
    models: Record<
      string,
      {
        reference_points: {
          mount_base: number[]
          antenna_tip: number[]
          antenna_center: number[]
          label_anchor: number[]
        }
        file_bytes: Record<string, number>
        exported: Record<string, {triangles: number; file_bytes: number}>
      }
    >
  }
}

test('Runtime GLBs are present and stay within budget', async () => {
  for (const family of STATION_MODEL_FAMILIES) {
    for (const lod of [0, 1, 2]) {
      const file = Bun.file(new URL(`${family}_lod${lod}.glb`, PUBLIC))
      expect(await file.exists()).toBe(true)
      expect(file.size).toBeGreaterThan(0)
      expect(file.size).toBeLessThan(100 * 1024)
    }
  }
})

test('Runtime manifest matches the canonical build manifest', async () => {
  const runtime = await readJson(PUBLIC, 'manifest.json')
  const canonical = await readJson(ASSETS, 'manifest.json')
  expect(runtime).toEqual(canonical)
  for (const family of STATION_MODEL_FAMILIES) {
    const entry = runtime.models[family]
    expect(entry).toBeDefined()
    const anchors = STATION_MODEL_ANCHORS[family]
    expect(entry.reference_points.mount_base[2]).toBe(anchors.mountBase)
    expect(entry.reference_points.antenna_tip[2]).toBe(anchors.antennaTip)
    expect(entry.reference_points.antenna_center[2]).toBe(anchors.antennaCenter)
    expect(entry.reference_points.label_anchor[2]).toBe(anchors.labelAnchor)
    for (const lod of ['lod0', 'lod1', 'lod2']) {
      const runtimeBytes = Bun.file(new URL(`${family}_${lod}.glb`, PUBLIC)).size
      expect(entry.file_bytes[lod]).toBe(runtimeBytes)
      expect(entry.exported[lod].file_bytes).toBe(runtimeBytes)
      expect(entry.exported[lod].triangles).toBeGreaterThan(0)
    }
  }
})

test('Catalogue heights match the manifest reference heights', async () => {
  const manifest = await readJson(ASSETS, 'manifest.json')
  expect(Object.keys(manifest.models).sort()).toEqual([...STATION_MODEL_FAMILIES].sort())
  expect(STATION_REFERENCE_HEIGHT_M.repeater).toBe(2.0)
  expect(STATION_REFERENCE_HEIGHT_M.room_server).toBe(2.0)
  expect(STATION_REFERENCE_HEIGHT_M.companion).toBe(2.0)
  expect(STATION_REFERENCE_HEIGHT_M.observer).toBe(1.0)
})

test('World heights are fixed monuments, uniform scale 30', () => {
  expect(STATION_WORLD_HEIGHT_M.repeater).toBe(60)
  expect(STATION_WORLD_HEIGHT_M.room_server).toBe(60)
  expect(STATION_WORLD_HEIGHT_M.companion).toBe(60)
  expect(STATION_WORLD_HEIGHT_M.observer).toBe(30)
})

test('Blender sources and build scripts are versioned with the repo', async () => {
  for (const family of STATION_MODEL_FAMILIES) {
    expect(await Bun.file(new URL(`blend/${family}.blend`, ASSETS)).exists()).toBe(true)
  }
  for (const script of ['build_models.py', 'verify.py', 'render_previews.py']) {
    expect(await Bun.file(new URL(`src/${script}`, ASSETS)).exists()).toBe(true)
  }
  expect(await Bun.file(new URL('verification.json', ASSETS)).exists()).toBe(true)
})

type GlbNode = {name?: string; translation?: number[]; children?: number[]}
type GlbDocument = {
  nodes?: GlbNode[]
  meshes?: {primitives: {attributes: {POSITION: number}; indices?: number}[]}[]
  accessors?: {min?: number[]; max?: number[]; count: number}[]
}

async function readGlb(family: string, lod: number): Promise<GlbDocument> {
  const buffer = await Bun.file(new URL(`${family}_lod${lod}.glb`, PUBLIC)).arrayBuffer()
  const view = new DataView(buffer)
  const jsonLength = view.getUint32(12, true)
  const json = new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength))
  return JSON.parse(json) as GlbDocument
}

const ANCHOR_NAMES = ['mount_base', 'antenna_tip', 'antenna_center', 'label_anchor'] as const

test('Every LOD carries the four named anchors with identical placement', async () => {
  for (const family of STATION_MODEL_FAMILIES) {
    const seen = new Map<string, number[]>()
    for (const lod of [0, 1, 2]) {
      const glb = await readGlb(family, lod)
      const byName = new Map((glb.nodes ?? []).map((n) => [n.name, n]))
      for (const name of ANCHOR_NAMES) {
        const node = byName.get(name)
        expect(node, `${family} lod${lod} anchor ${name}`).toBeDefined()
        const translation = node?.translation ?? [0, 0, 0]
        const first = seen.get(name)
        if (first) expect(translation).toEqual(first)
        else seen.set(name, [...translation])
      }
    }
  }
})

test('Exported dimensions match the reference heights in every LOD', async () => {
  const reference: Record<string, number> = {
    repeater: 2.0,
    room_server: 2.0,
    companion: 2.0,
    observer: 1.0,
  }
  for (const family of STATION_MODEL_FAMILIES) {
    for (const lod of [0, 1, 2]) {
      const glb = await readGlb(family, lod)
      let minY = Number.POSITIVE_INFINITY
      let maxY = Number.NEGATIVE_INFINITY
      for (const mesh of glb.meshes ?? []) {
        for (const primitive of mesh.primitives) {
          const accessor = glb.accessors?.[primitive.attributes.POSITION]
          if (accessor?.min && accessor?.max) {
            minY = Math.min(minY, accessor.min[1])
            maxY = Math.max(maxY, accessor.max[1])
          }
        }
      }
      expect(Number.isFinite(minY), `${family} lod${lod} has positions`).toBe(true)
      expect(Math.abs(minY), `${family} lod${lod} base at zero`).toBeLessThan(0.05)
      expect(Math.abs(maxY - minY - reference[family]), `${family} lod${lod} height`).toBeLessThan(
        0.05,
      )
    }
  }
})
