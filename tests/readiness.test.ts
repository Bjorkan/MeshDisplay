import {expect, test} from 'bun:test'
import {
  collectLabelStates,
  describeReadinessKind,
  evaluateLabelsReady,
  evaluateProbeReport,
  evaluateTerrainReady,
  evaluateVectorReady,
  isLayerReady,
  isSyntheticSiteName,
  isVisualTestBuild,
  QA_FIXTURE_VERSION,
  updateCameraTracker,
  visualTestSiteName,
} from '../src/shared/readiness'
import {geographyFixture} from '../scripts/geography-fixture'

test('readiness contract is single-sourced with the fixture generator', () => {
  expect(QA_FIXTURE_VERSION).toBe('qa-neighborhood-v1')
  expect(geographyFixture.version).toBe(QA_FIXTURE_VERSION)
  expect(visualTestSiteName()).toBe('Synthetic geography · qa-neighborhood-v1')
  expect(isSyntheticSiteName(visualTestSiteName())).toBe(true)
  expect(isSyntheticSiteName('Jönköping live')).toBe(false)
  expect(isVisualTestBuild('visual-test')).toBe(true)
  expect(isVisualTestBuild('production')).toBe(false)
  expect(isVisualTestBuild(undefined)).toBe(false)
})

test('terrain is ready only when every cached tile is loaded', () => {
  expect(evaluateTerrainReady(9, 9)).toBe(true)
  expect(evaluateTerrainReady(0, 9)).toBe(false)
  expect(evaluateTerrainReady(8, 9)).toBe(false)
  expect(evaluateTerrainReady(0, 0)).toBe(false)
})

test('a layer needs both decoded features and drawn meshes', () => {
  expect(isLayerReady({features: 3, meshes: 2})).toBe(true)
  // Features without meshes: decoded but never drawn.
  expect(isLayerReady({features: 3, meshes: 0})).toBe(false)
  // Meshes without features: stale or foreign geometry.
  expect(isLayerReady({features: 0, meshes: 2})).toBe(false)
  expect(isLayerReady({features: 0, meshes: 0})).toBe(false)
})

test('vector readiness reports every required layer, missing layers fail', () => {
  const full = {
    water: {features: 1, meshes: 1},
    buildings: {features: 3, meshes: 2},
    roads: {features: 5, meshes: 4},
    vegetation: {features: 10, meshes: 6},
  }
  const ok = evaluateVectorReady(full)
  expect(ok.vectorReady).toBe(true)
  expect(ok.perLayer.water).toEqual({features: 1, meshes: 1, ready: true})

  const missing = evaluateVectorReady({
    ...full,
    vegetation: {features: 4, meshes: 0},
  })
  expect(missing.vectorReady).toBe(false)
  expect(missing.perLayer.vegetation.ready).toBe(false)

  const absent = evaluateVectorReady({water: {features: 1, meshes: 1}})
  expect(absent.vectorReady).toBe(false)
  expect(absent.perLayer.buildings).toEqual({features: 0, meshes: 0, ready: false})
})

test('labels are ready only when every visible label is placed', () => {
  expect(evaluateLabelsReady([])).toBe(false)
  expect(evaluateLabelsReady([{hidden: true, placed: false}])).toBe(true)
  expect(
    evaluateLabelsReady([
      {hidden: true, placed: false},
      {hidden: false, placed: true},
    ]),
  ).toBe(true)
  expect(evaluateLabelsReady([{hidden: false, placed: false}])).toBe(false)
  expect(
    collectLabelStates([
      {style: {visibility: 'visible', transform: 'translate(1px, 2px)'}},
      {style: {visibility: 'hidden', transform: ''}},
    ]),
  ).toEqual([
    {hidden: false, placed: true},
    {hidden: true, placed: false},
  ])
})

test('camera settles after three advancing frames with an identical matrix', () => {
  const camera = [1, 0, 0, 0, 1, 0]
  let tracker = null
  let settled: boolean
  ;({settled, tracker} = updateCameraTracker(tracker, {frame: 1, camera}))
  expect(settled).toBe(false)
  ;({settled, tracker} = updateCameraTracker(tracker, {frame: 2, camera}))
  expect(settled).toBe(false)
  ;({settled, tracker} = updateCameraTracker(tracker, {frame: 3, camera}))
  expect(settled).toBe(true)
  // Re-sampling within the same frame (wait poll + fresh evaluate before
  // the next render) preserves the streak instead of resetting it.
  const restated = updateCameraTracker(tracker, {frame: 3, camera})
  expect(restated.settled).toBe(true)
  expect(restated.tracker.stableFrames).toBe(3)
  expect(restated.tracker).toBe(tracker)
  // Any camera motion on an advancing frame restarts the streak.
  const moved = updateCameraTracker(tracker, {frame: 4, camera: [2, 0, 0, 0, 1, 0]})
  expect(moved.settled).toBe(false)
  expect(moved.tracker.stableFrames).toBe(1)
})

test('lifecycle kind separates loading, partial, degraded and error', () => {
  expect(
    describeReadinessKind({
      hasMap: false,
      terrainReady: false,
      terrainTiles: 0,
      vectorReady: false,
      error: null,
    }),
  ).toBe('disabled')
  expect(
    describeReadinessKind({
      hasMap: true,
      terrainReady: false,
      terrainTiles: 0,
      vectorReady: false,
      error: null,
    }),
  ).toBe('loading')
  expect(
    describeReadinessKind({
      hasMap: true,
      terrainReady: false,
      terrainTiles: 4,
      vectorReady: false,
      error: null,
    }),
  ).toBe('partial')
  expect(
    describeReadinessKind({
      hasMap: true,
      terrainReady: true,
      terrainTiles: 9,
      vectorReady: true,
      error: null,
    }),
  ).toBe('ready')
  expect(
    describeReadinessKind({
      hasMap: true,
      terrainReady: false,
      terrainTiles: 4,
      vectorReady: false,
      error: 'boom',
    }),
  ).toBe('degraded')
  expect(
    describeReadinessKind({
      hasMap: true,
      terrainReady: false,
      terrainTiles: 0,
      vectorReady: false,
      error: 'boom',
    }),
  ).toBe('error')
})

test('probe report is ready only when every clause holds', () => {
  const layers = {
    water: {features: 1, meshes: 1},
    buildings: {features: 3, meshes: 2},
    roads: {features: 5, meshes: 4},
    vegetation: {features: 10, meshes: 6},
  }
  const base = {
    frame: 3,
    camera: [1],
    terrainTiles: 9,
    totalTiles: 9,
    layers,
    labelStates: [{hidden: false, placed: true}],
    cameraSettled: true,
    error: null,
    hasMap: true,
  }
  const ready = evaluateProbeReport(base)
  expect(ready.ready).toBe(true)
  expect(ready.kind).toBe('ready')
  expect(ready.fallbackActive).toBe(false)
  expect(evaluateProbeReport({...base, cameraSettled: false}).ready).toBe(false)
  expect(evaluateProbeReport({...base, labelStates: [{hidden: false, placed: false}]}).ready).toBe(
    false,
  )
  const failedLayer = evaluateProbeReport({
    ...base,
    layers: {...layers, water: {features: 1, meshes: 0}},
  })
  expect(failedLayer.ready).toBe(false)
  expect(failedLayer.kind).toBe('partial')
  expect(failedLayer.perLayer.water.ready).toBe(false)
})
