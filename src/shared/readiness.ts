/**
 * QA-01 readiness contract (single source of truth).
 *
 * Product code owns the definition of geographic readiness. The Playwright
 * harness (`scripts/ui-screenshots.mjs`) must consume the probe report
 * (`window.meshDisplayVisualSample()`) instead of re-implementing thresholds.
 *
 * A scenario is READY only when every clause below holds; the probe reports
 * actual feature/mesh counts per layer, never bare booleans.
 */

/** Deterministic fixture served by `scripts/terrain-fixture.ts`. */
export const QA_FIXTURE_VERSION = 'qa-neighborhood-v1'

/** Site-name prefix that marks a synthetic scenario. Never a live site. */
export const SYNTHETIC_SITE_PREFIX = 'Synthetic geography · '

export function visualTestSiteName(version: string = QA_FIXTURE_VERSION): string {
  return `${SYNTHETIC_SITE_PREFIX}${version}`
}

export function isSyntheticSiteName(name: string): boolean {
  return name.startsWith(SYNTHETIC_SITE_PREFIX)
}

/** Vite build mode that mounts the visual-test probe (`Scene.tsx`). */
export function isVisualTestBuild(mode: string | undefined): boolean {
  return mode === 'visual-test'
}

/** Vector layers that must all produce geometry in a READY scenario. */
export const REQUIRED_VECTOR_LAYERS = ['water', 'buildings', 'roads', 'vegetation'] as const

export type VectorLayerName = (typeof REQUIRED_VECTOR_LAYERS)[number]

export type LayerCounts = {features: number; meshes: number}

export type LayerReadiness = LayerCounts & {ready: boolean}

/**
 * A layer is ready only when the decoder saw features AND the renderer
 * produced at least one non-empty mesh. Either count alone is insufficient:
 * features without meshes means nothing was drawn, meshes without features
 * means stale or foreign geometry.
 */
export function isLayerReady(counts: LayerCounts): boolean {
  return counts.features > 0 && counts.meshes > 0
}

export function evaluateVectorReady(layers: Record<string, LayerCounts>): {
  vectorReady: boolean
  perLayer: Record<VectorLayerName, LayerReadiness>
} {
  const perLayer = {} as Record<VectorLayerName, LayerReadiness>
  for (const name of REQUIRED_VECTOR_LAYERS) {
    const counts = layers[name] ?? {features: 0, meshes: 0}
    perLayer[name] = {...counts, ready: isLayerReady(counts)}
  }
  return {vectorReady: REQUIRED_VECTOR_LAYERS.every((name) => perLayer[name].ready), perLayer}
}

/** Terrain is ready only when at least one tile loaded and none are pending. */
export function evaluateTerrainReady(terrainTiles: number, totalTiles: number): boolean {
  return terrainTiles > 0 && terrainTiles === totalTiles
}

export type LabelState = {hidden: boolean; placed: boolean}

/**
 * Labels are ready when at least one label exists and every label is either
 * hidden (culled) or visibly placed (has a transform). A visible label
 * without a transform is an unprojected overlay and blocks readiness.
 */
export function evaluateLabelsReady(labels: LabelState[]): boolean {
  return labels.length > 0 && labels.every((label) => label.hidden || label.placed)
}

/** Read DOM label elements into contract states (browser only). */
export function collectLabelStates(
  labels: {style: {visibility: string; transform: string}}[],
): LabelState[] {
  return labels.map((el) => ({
    hidden: el.style.visibility === 'hidden',
    placed: el.style.visibility === 'visible' && el.style.transform !== '',
  }))
}

export type CameraSample = {frame: number; camera: readonly number[]}

export type CameraTracker = {stableFrames: number; frame: number; camera: readonly number[]} | null

const CAMERA_EPSILON = 1e-8
const CAMERA_STABLE_FRAMES = 3

/**
 * Camera is settled after {@link CAMERA_STABLE_FRAMES} consecutive rendered
 * frames with a bit-identical (within epsilon) camera matrix. Only an
 * advancing frame counts: the streak builds from frame-to-frame motion
 * (or stillness), never from repeated polls.
 * Re-sampling within the same frame (e.g. a wait poll followed by a fresh
 * evaluate before the next render) preserves the streak instead of
 * resetting it; only an advancing frame with a moved camera restarts it.
 */
export function updateCameraTracker(
  previous: CameraTracker,
  sample: CameraSample,
): {settled: boolean; tracker: NonNullable<CameraTracker>} {
  if (previous !== null && sample.frame === previous.frame) {
    return {settled: previous.stableFrames >= CAMERA_STABLE_FRAMES, tracker: previous}
  }
  const same =
    previous !== null &&
    sample.frame !== previous.frame &&
    sample.camera.length === previous.camera.length &&
    sample.camera.every((v, i) => Math.abs(v - (previous.camera[i] ?? NaN)) < CAMERA_EPSILON)
  const tracker: NonNullable<CameraTracker> = {
    frame: sample.frame,
    camera: [...sample.camera],
    stableFrames: same ? (previous?.stableFrames ?? 0) + 1 : 1,
  }
  return {settled: tracker.stableFrames >= CAMERA_STABLE_FRAMES, tracker}
}

export type ReadinessKind = 'disabled' | 'loading' | 'partial' | 'ready' | 'degraded' | 'error'

/**
 * Lifecycle kind for the geography stack. Kept separate from the legacy
 * `data-terrain` (`ready`/`fallback`) and `data-geo`
 * (`disabled`/`loading`/`ready`) DOM attributes in `Scene.tsx`, which stay
 * unchanged so existing regression waits keep working:
 *
 * - `disabled`: no tile engine (`map === null`).
 * - `loading`: engine exists but no terrain tile has loaded yet.
 * - `partial`: some terrain tiles loaded, or terrain complete but at least
 *   one vector layer has no drawn geometry.
 * - `ready`: terrain complete, all vector layers drawn, no error.
 * - `degraded`: an error is recorded but last-good tiles are still shown.
 * - `error`: an error is recorded and nothing is shown.
 */
export function describeReadinessKind(input: {
  hasMap: boolean
  terrainReady: boolean
  terrainTiles: number
  vectorReady: boolean
  error: string | null
}): ReadinessKind {
  if (input.error) return input.terrainTiles > 0 ? 'degraded' : 'error'
  if (!input.hasMap) return 'disabled'
  if (input.terrainTiles === 0) return 'loading'
  if (input.terrainReady && input.vectorReady) return 'ready'
  return 'partial'
}

export type ProbeReport = {
  frame: number
  camera: number[]
  terrainTiles: number
  totalTiles: number
  terrainReady: boolean
  layers: Record<string, LayerCounts>
  perLayer: Record<VectorLayerName, LayerReadiness>
  vectorReady: boolean
  labelCount: number
  labelsReady: boolean
  cameraSettled: boolean
  error: string | null
  kind: ReadinessKind
  /** Flat fallback (legacy grid or empty plane) is what the viewer sees. */
  fallbackActive: boolean
  /** True only when every readiness clause holds. */
  ready: boolean
}

export function evaluateProbeReport(input: {
  frame: number
  camera: number[]
  terrainTiles: number
  totalTiles: number
  layers: Record<string, LayerCounts>
  labelStates: LabelState[]
  cameraSettled: boolean
  error: string | null
  hasMap: boolean
}): ProbeReport {
  const terrainReady = evaluateTerrainReady(input.terrainTiles, input.totalTiles)
  const {vectorReady, perLayer} = evaluateVectorReady(input.layers)
  const labelsReady = evaluateLabelsReady(input.labelStates)
  const kind = describeReadinessKind({
    hasMap: input.hasMap,
    terrainReady,
    terrainTiles: input.terrainTiles,
    vectorReady,
    error: input.error,
  })
  const ready =
    terrainReady && vectorReady && labelsReady && input.cameraSettled && input.error === null
  return {
    frame: input.frame,
    camera: input.camera,
    terrainTiles: input.terrainTiles,
    totalTiles: input.totalTiles,
    terrainReady,
    layers: input.layers,
    perLayer,
    vectorReady,
    labelCount: input.labelStates.length,
    labelsReady,
    cameraSettled: input.cameraSettled,
    error: input.error,
    kind,
    fallbackActive: !terrainReady,
    ready,
  }
}
