import {expect, test} from 'bun:test'
import {
  packetAssetName,
  packetModelPresentation,
  packetPeakPx,
  packetPopScale,
  packetSizeM,
} from '../src/shared/packetModels'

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

test('popcorn envelope peaks mid-hop and remains symmetric', () => {
  expect([3, 6, 12].map(packetPeakPx)).toEqual([40, 64, 96])
  expect(packetPopScale(0)).toBeCloseTo(0.22)
  expect(packetPopScale(0.25)).toBeCloseTo(packetPopScale(0.75))
  expect(packetPopScale(0.5)).toBe(1)
  expect(packetPopScale(1)).toBeCloseTo(0.22)
  expect(packetPopScale(0.25)).toBeGreaterThan(packetPopScale(0))
})

test('camera-relative size keeps models readable without mid-hop LOD changes', () => {
  expect(packetModelPresentation(12, 4, 0.5)?.extentPx).toBe(96)
  expect(packetModelPresentation(12, 0.1, 0.5)?.extentPx).toBe(96)
  expect(packetModelPresentation(12, 0.1, 0)?.useModel).toBe(true)
  expect(packetModelPresentation(12, 0.01, 0.5)?.useModel).toBe(true)
  expect(packetModelPresentation(12, 0.0001, 0.5)?.extentPx).toBeCloseTo(96)
  expect(packetModelPresentation(12, 0, 0.5)).toBeNull()
})
