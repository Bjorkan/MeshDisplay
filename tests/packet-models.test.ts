import {expect, test} from 'bun:test'
import {packetAssetName, packetSizeM} from '../src/shared/packetModels'

test('packet asset mapping follows every approved protocol code and unknown fallback', async () => {
  const manifest = (await Bun.file(
    new URL('../assets/models/retro/packet_manifest.json', import.meta.url),
  ).json()) as {models: Record<string, {payload: string}>}
  for (const [name, data] of Object.entries(manifest.models)) {
    expect(packetAssetName(data.payload === 'fallback' ? undefined : Number(data.payload))).toBe(
      name,
    )
  }
  for (const bad of [12, 13, 14, 16, -1, 0.2, NaN, null, undefined])
    expect(packetAssetName(bad)).toBe('packet_unknown')
  expect(packetSizeM(undefined)).toBe(6)
  expect(packetSizeM(100)).toBe(12)
  expect(packetSizeM(0)).toBe(3)
})
