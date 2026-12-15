import {useEffect, useLayoutEffect, useRef, useState} from 'react'
import {MiniatureSky} from './sky'
import {createPortal} from 'react-dom'
import * as THREE from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import type {MapConfig} from '../../shared/mapConfig'
import {daylightAt, localHour, type Appearance} from '../../shared/appearance'
import type {PacketHighlight, Snapshot} from '../../shared/types'
import type {PacketPresentation} from '../../shared/packetModels'
import {stationGeometrySignature} from '../map/performance'
import {StationPresentation} from './stationPresentation'
import {
  CameraController,
  CameraFlight,
  cameraPosition,
  flightClearance,
  MAX_CAMERA_PITCH,
  MAX_CAMERA_PITCH_DEG,
  terrainSafePitch,
  TOUR_PITCH,
  type CameraPose,
} from './cameraController'
import {CameraDirector} from './cameraDirector'
import {chooseStationView, stationVisible} from './stationSight'
import {neighborBearing, REPEATER_FOCUS_RANGE} from './repeaterNeighbors'
import {flyoverPlan} from './neighborhood'
import {replayFrame, replayRange} from './historicalReplay'
import {chooseFollow, PacketFollow} from './packetFollow'
import {
  STATION_WORLD_HEIGHT_M,
  STATION_FOCUS_SCALE,
  familyForKind,
  tipHeightM,
} from '../map/stationModelCatalogue'
import {
  clamp,
  frameAt,
  geographic,
  local,
  terrainDrapeSize,
  cameraClipRange,
  GRID,
} from './geometry'
import {MiniatureChunks} from './chunks'
import {RegionBorder} from './regionBorder'
import {MiniatureNetwork} from './network'

type Props = PacketPresentation & {
  data: Snapshot
  mapConfig: MapConfig
  appearance: Appearance
  creditsHost: HTMLDivElement | null
  labels: boolean
  presentationLocked: boolean
  frozen: boolean
  textScale: number
  traffic: boolean
  orbit: boolean
  tour: boolean
  selectedId?: string
  onSelect: (id: string | null) => void
  onOrbitInterrupt: () => void
}
type Status = 'loading' | 'ready' | 'disabled' | 'degraded' | 'fallback'

/** Stable geographic camera bookmark syntax. */
function bookmark(site: Snapshot['site']) {
  const match = location.hash.match(/^#map=([^/]+)\/([^/]+)\/([^/]+)(?:\/([^/]+))?(?:\/([^/]+))?$/)
  if (match) {
    const [zoom, lat, lon, bearing = -25, pitch = 40] = match.slice(1).map(Number)
    if ([zoom, lat, lon].every(Number.isFinite) && Math.abs(lat) < 85 && Math.abs(lon) <= 180) {
      return {
        zoom: clamp(zoom, 5, 20),
        lat,
        lon,
        bearing: Number.isFinite(bearing) ? bearing : -25,
        pitch: Number.isFinite(pitch) ? clamp(pitch, 5, MAX_CAMERA_PITCH_DEG) : 40,
      }
    }
  }
  return {
    zoom: clamp(Math.log2(32000 / Math.max(1, site.radiusKm)), 5, 15),
    lat: site.lat,
    lon: site.lon,
    bearing: -25,
    pitch: 40,
  }
}

function Credits({config}: {config: MapConfig}) {
  const parts = [
    config.terrainEnabled ? config.demAttribution : '',
    config.vectorEnabled ? config.vectorAttribution : '',
  ].filter(Boolean)
  const nodes = parts.flatMap((part, i) => {
    const parsed = new DOMParser().parseFromString(part, 'text/html')
    return [...parsed.body.childNodes]
      .map((node, j) => {
        if (node instanceof HTMLAnchorElement && /^https?:\/\//i.test(node.href)) {
          return (
            <a key={i + ':' + j} href={node.href} target="_blank" rel="noreferrer">
              {node.textContent}
            </a>
          )
        }
        return <span key={i + ':' + j}>{node.textContent}</span>
      })
      .concat(<span key={i + ':space'}> · </span>)
  })
  return parts.length ? <div className="map-credits miniature-credits">{nodes}</div> : null
}

export function MiniatureScene(props: Props) {
  const host = useRef<HTMLDivElement>(null)
  const latest = useRef(props)
  latest.current = props
  const update = useRef<(() => void) | null>(null)
  const [status, setStatus] = useState<Status>('loading')
  const {lat, lon, radiusKm} = props.data.site
  const config = props.mapConfig

  useEffect(() => {
    const element = host.current
    if (!element) return
    setStatus('loading')
    const frame = frameAt(lon, lat)
    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#a4b0b8')
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({antialias: false, powerPreference: 'high-performance'})
    } catch {
      setStatus('fallback')
      return
    }
    renderer.localClippingEnabled = true
    renderer.setPixelRatio(Math.min(1, window.devicePixelRatio || 1))
    renderer.setSize(element.clientWidth, element.clientHeight)
    element.append(renderer.domElement)
    const camera = new THREE.PerspectiveCamera(
      40,
      element.clientWidth / Math.max(1, element.clientHeight),
      1,
      5000000,
    )
    const sky = new MiniatureSky(scene)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = false
    controls.enablePan = true
    controls.screenSpacePanning = false
    controls.minPolarAngle = 0.01
    controls.maxPolarAngle = MAX_CAMERA_PITCH
    controls.mouseButtons.LEFT = THREE.MOUSE.PAN
    controls.mouseButtons.RIGHT = THREE.MOUSE.ROTATE
    controls.touches.ONE = THREE.TOUCH.PAN
    controls.touches.TWO = THREE.TOUCH.DOLLY_ROTATE
    controls.zoomSpeed = 1.5
    const hemisphere = new THREE.HemisphereLight('#ffffff', '#b0b0b0', 1.4)
    const sun = new THREE.DirectionalLight('#ffffff', 1.7)
    sun.position.set(-1, 2, -1)
    scene.add(hemisphere, sun)
    let disposed = false
    let contextLost = false
    let raf = 0
    let settle: ReturnType<typeof setTimeout> | undefined
    let moving = false
    let gesture = false
    let adjusting = false
    let wheelGoal: number | undefined
    let lastFrame = 0
    let renderedFrames = 0
    let lastPrefetch = -Infinity
    let targetHeight: number | undefined
    let pointer: {id: number; x: number; y: number; dragged: boolean} | undefined
    let selected: string | undefined
    let signature = ''
    let lastTraffic: Snapshot['links'] | undefined
    let lastLabels: boolean | undefined
    let lastTrafficEnabled: boolean | undefined
    let lastPacketSettings = ''
    let lastTheme: Appearance['theme'] | undefined
    let daylight = 1
    let daylightGoal = 1
    const dayHaze = new THREE.Color('#a4b0b8')
    const nightHaze = new THREE.Color('#233438')
    const haze = new THREE.Color()
    let needsNetwork = true
    const presentation = new StationPresentation()
    const cameraController = new CameraController()
    const director = new CameraDirector()
    const orbitOffset = new THREE.Vector3()
    const orbitAxis = new THREE.Vector3(0, 1, 0)
    const motionPreference = matchMedia('(prefers-reduced-motion: reduce)')
    let lastOrbit = latest.current.orbit
    let lastTour = latest.current.tour
    let lastFrozen = false
    let tourBlocked = false
    let orbitBlocked = false
    let orbiting = false
    let flight: CameraFlight | undefined
    let following: PacketFollow | undefined
    let replay: PacketHighlight | undefined
    let replayReady = false
    let replayWait = 0
    let glideActive = false
    let areaGlide: {x: number; z: number; range: number; durationMs: number} | undefined
    let flightKind: 'manual' | 'tour' = 'manual'
    let lastFlightRequest = -Infinity
    let lastPresentationFrame = -Infinity
    let stationFocus: {id: string; keepBearing: boolean} | undefined
    let sightCheckedAt = -Infinity
    let sightState: 'off' | 'clear' | 'blocked' = 'off'

    function rangeFor(zoom: number) {
      return (
        ((element!.clientHeight / (2 * Math.tan((camera.fov * Math.PI) / 360))) * frame.metres) /
        (512 * 2 ** zoom)
      )
    }
    function zoom(distance = camera.position.distanceTo(controls.target)) {
      return Math.log2(
        ((element!.clientHeight / (2 * Math.tan((camera.fov * Math.PI) / 360))) * frame.metres) /
          (512 * Math.max(1, distance)),
      )
    }
    function limits() {
      controls.minDistance = Math.max(8, rangeFor(20))
      controls.maxDistance = rangeFor(5)
    }
    function placeCamera(
      x: number,
      z: number,
      level: number,
      bearing: number,
      pitch: number,
      height = 0,
    ) {
      const p = (pitch * Math.PI) / 180
      const b = (bearing * Math.PI) / 180
      const distance = rangeFor(level)
      controls.target.set(x, height, z)
      camera.position.set(
        x - Math.sin(b) * Math.sin(p) * distance,
        height + Math.cos(p) * distance,
        z + Math.cos(b) * Math.sin(p) * distance,
      )
      controls.update()
      camera.updateMatrixWorld()
    }
    function readPose(): CameraPose {
      return {
        x: controls.target.x,
        y: controls.target.y,
        z: controls.target.z,
        range: camera.position.distanceTo(controls.target),
        bearing: controls.getAzimuthalAngle(),
        pitch: controls.getPolarAngle(),
      }
    }
    function applyPose(pose: CameraPose) {
      const position = cameraPosition(pose)
      adjusting = true
      controls.target.set(pose.x, pose.y, pose.z)
      camera.position.set(position.x, position.y, position.z)
      controls.update()
      adjusting = false
    }
    limits()
    const start = bookmark(latest.current.data.site)
    const [startX, startZ] = local(frame, start.lon, start.lat)
    placeCamera(startX, startZ, start.zoom, start.bearing, start.pitch)

    const invalidate = () => {
      if (!disposed && !contextLost && !raf) raf = requestAnimationFrame(render)
    }
    const chunks = new MiniatureChunks(
      frame,
      {
        demUrl: config.terrainEnabled ? config.demUrl : null,
        vectorUrl: config.vectorEnabled ? config.vectorUrl : null,
        exaggeration: config.exaggeration,
      },
      scene,
      () => {
        const y = chunks.height(controls.target.x, controls.target.z)
        if (y !== null && !flight && !following && !latest.current.frozen) {
          targetHeight = y
        }
        needsNetwork = true
        reconcile()
        invalidate()
      },
      invalidate,
      (next) => {
        if (!disposed && !contextLost)
          setStatus(config.terrainEnabled ? next : next === 'ready' ? 'disabled' : next)
      },
    )
    const border = new RegionBorder(scene, frame, (x, z) => chunks.height(x, z))
    const network = new MiniatureNetwork(
      frame,
      (x, z) => chunks.height(x, z),
      (x, z) => chunks.trafficHeight(x, z),
      () => chunks.height(controls.target.x, controls.target.z),
      camera,
      element,
      scene,
      invalidate,
      () => {
        needsNetwork = true
        if (!moving) reconcile()
      },
    )

    function diagnostics() {
      const d = element!.dataset
      const s = chunks.stats()
      const n = network.stats()
      d.engine = 'miniature'
      d.quality = config.quality
      d.textScale = String(latest.current.textScale)
      d.theme = latest.current.appearance.theme
      d.daylight = daylight.toFixed(3)
      d.sky = 'gradient'
      d.fog = scene.fog ? 'enabled' : 'disabled'
      d.labelMode = latest.current.labels ? 'names' : 'dots'
      d.cameraTour = latest.current.tour && !tourBlocked ? director.state : 'off'
      d.cameraSubject = director.subject ?? ''
      d.cameraTrafficPriority = director.busy ? 'overview' : 'normal'
      d.cameraTrafficPackets = String(director.trafficPackets)
      d.cameraTrafficLegs = String(director.trafficLegs)
      d.cameraNeighbor = director.neighborSubject ?? ''
      d.horizonChunks = String(s.horizonChunks)
      d.horizonLevels = s.horizonLevels
      d.cameraFollowing = String(!!following)
      d.cameraReplay = replayReady ? (replay?.kind ?? 'off') : 'off'
      d.cameraFlyover = areaGlide ? 'approach' : flight && glideActive ? 'glide' : 'off'
      d.cameraFlight = flight?.phase ?? 'idle'
      d.cameraFrozen = String(latest.current.frozen)
      d.stationSight = sightState
      d.cameraPosition = camera.position.toArray().join(',')
      d.cameraTarget = controls.target.toArray().join(',')
      d.cameraOrbit = String(orbiting)
      d.cameraBearing = ((controls.getAzimuthalAngle() * 180) / Math.PI).toFixed(4)
      d.cameraPitch = ((controls.getPolarAngle() * 180) / Math.PI).toFixed(2)
      d.cameraZoom = zoom().toFixed(3)
      d.cameraRange = camera.position.distanceTo(controls.target).toFixed(2)
      d.centerElevation = String(
        chunks.height(controls.target.x, controls.target.z) ?? 'unavailable',
      )
      d.terrainExaggeration = String(config.terrainEnabled ? config.exaggeration : 0)
      d.terrainMeshSize = String(GRID)
      d.terrainDrapeSize = String(terrainDrapeSize(s.level))
      d.pixelRatio = String(renderer.getPixelRatio())
      d.miniatureChunks = String(s.chunks)
      d.miniatureTransitions = String(s.transitions)
      d.miniatureFading = String(s.fading)
      d.miniatureStaged = String(s.staged)
      d.miniatureCached = String(s.cached)
      d.miniatureLevel = String(s.level)
      d.miniatureTriangles = String(s.triangles)
      d.miniatureSeamMismatches = String(s.seamMismatches)
      d.miniatureSeamFallbacks = String(s.seamFallbacks)
      d.miniatureBuildings = String(s.buildings)
      d.miniatureGabledBuildings = String(s.gabledBuildings)
      d.miniatureBuildingBatches = String(s.buildingBatches)
      d.miniatureStyle = 'retro'
      d.miniatureVectorTiles = String(s.vectorTiles)
      d.stationCount = String(n.stationCount)
      d.stationAccessory = String(n.stationAccessory)
      d.stationCables = String(n.stationCables)
      d.stationLod = n.stationLod
      d.stationAssetSet = 'retro-v2'
      d.stationWorldHeight = String(STATION_WORLD_HEIGHT_M.repeater)
      d.stationDisplaced = String(n.stationDisplaced)
      d.stationCloseCount = String(n.stationCloseCount)
      d.stationScaleMode = presentation.close ? 'close' : 'regional'
      d.stationScaleTransition = String(presentation.active)
      d.stationMarkers = String(n.stationMarkers)
      d.stationMarkerSize = String(n.stationMarkerSize)
      d.linkCount = String(n.linkCount)
      d.linkGrowing = String(n.linkGrowing)
      d.linkReveal = String(n.linkReveal)
      d.packetModels = String(n.packetModels)
      d.packetLabels = String(n.packetLabels)
      d.nodeReactions = String(n.nodeReactions)
      d.packetAssetNames = n.packetAssetNames
      d.packetPulses = String(n.packetPulses)
      d.linkTriangles = String(n.linkTriangles)
      d.linkStyle = 'retro-beam'
      d.drawCalls = String(renderer.info.render.calls)
      d.renderedFrames = String(renderedFrames)
      d.gpuGeometries = String(renderer.info.memory.geometries)
      d.gpuTextures = String(renderer.info.memory.textures)
    }
    function render(now: number) {
      raf = 0
      if (disposed || contextLost) return
      const elapsed = lastFrame ? now - lastFrame : 0
      const dt = lastFrame ? Math.min(50, Math.max(1, elapsed)) : 16
      const tourDt = elapsed <= 250 ? Math.min(100, Math.max(0, elapsed)) : 0
      lastFrame = now
      const blend = 1 - Math.exp(-dt / 65)
      if (Math.abs(daylight - daylightGoal) > 0.0001) {
        daylight += (daylightGoal - daylight) * (1 - Math.exp(-dt / 700))
        applyLighting()
        invalidate()
      } else if (daylight !== daylightGoal) {
        daylight = daylightGoal
        applyLighting()
      }
      if (wheelGoal !== undefined) {
        const offset = camera.position.clone().sub(controls.target)
        const distance = offset.length()
        const done = Math.abs(distance - wheelGoal) <= Math.max(0.01, wheelGoal * 0.002)
        offset.setLength(done ? wheelGoal : distance + (wheelGoal - distance) * blend)
        adjusting = true
        camera.position.copy(controls.target).add(offset)
        controls.update()
        adjusting = false
        if (done) {
          wheelGoal = undefined
          settled()
        } else invalidate()
      }
      if (targetHeight !== undefined) {
        const delta = targetHeight - controls.target.y
        const done = Math.abs(delta) < 0.05
        const step = done ? delta : delta * blend
        camera.position.y += step
        controls.target.y += step
        adjusting = true
        controls.update()
        adjusting = false
        if (done) targetHeight = undefined
        else invalidate()
      }
      const touring =
        latest.current.tour &&
        !tourBlocked &&
        !latest.current.selectedId &&
        !motionPreference.matches &&
        !document.hidden
      if (
        following &&
        (!touring ||
          !latest.current.traffic ||
          latest.current.packetDisplay === 'off' ||
          moving ||
          gesture)
      )
        finishFollow()
      if (replay && !touring) {
        if (flight) cancelFlight()
        finishReplay()
      }
      if (touring) {
        director.observeTraffic(latest.current.data)
        if (director.deferForTraffic()) {
          // The director has preserved the interrupted subject. Cancel only
          // automatic motion; the next stop starts at the current camera pose.
          finishFollow()
          finishReplay()
          if (flight && flightKind === 'tour') cancelFlight()
          stationFocus = undefined
          sightState = 'off'
          cameraController.interrupt()
          orbiting = false
        }
      }
      if (touring && !flight && !following && !replay && !moving && !gesture) {
        const view = latest.current
        const packet =
          director.canChoosePacket &&
          view.traffic &&
          view.packetDisplay !== 'off' &&
          now - network.followSampledAt <= 250
            ? chooseFollow(network.followSamples, view.data.trafficEvents ?? [], readPose())
            : undefined
        const stop = director.advance(tourDt, view.data, packet, true)
        if (stop?.kind === 'station') {
          const [x, z] = local(frame, stop.lon, stop.lat)
          const repeater =
            view.data.nodes.find((node) => node.id === stop.nodeId)?.kind === 'repeater'
          startFlight(x, z, repeater ? REPEATER_FOCUS_RANGE : 650, 'tour', TOUR_PITCH.station)
          stationFocus = {id: stop.nodeId, keepBearing: false}
        } else if (stop?.kind === 'neighbor') {
          const neighbor = view.data.nodes.find((node) => node.id === stop.neighborId)
          if (!neighbor || neighbor.lon == null || neighbor.lat == null) director.complete(false)
          else {
            const [x, z] = local(frame, stop.lon, stop.lat)
            const [nx, nz] = local(frame, neighbor.lon, neighbor.lat)
            startFlight(x, z, readPose().range, 'tour', 76, neighborBearing(nx - x, nz - z))
            stationFocus = {id: stop.nodeId, keepBearing: true}
          }
        } else if (stop?.kind === 'neighborhood') {
          const [x, z] = local(frame, stop.lon, stop.lat)
          const plan = flyoverPlan(stop.radiusM, camera.fov, camera.aspect)
          startFlight(x, z + plan.offsetM, plan.range, 'tour', TOUR_PITCH.flyover, 0)
          areaGlide = {x, z, range: plan.range, durationMs: plan.durationMs}
        } else if (stop?.kind === 'replay') {
          const bounds = replayFrame(stop.highlight, view.data.nodes, frame)
          const range = bounds && replayRange(bounds, camera.fov, camera.aspect)
          if (!bounds || !range || range > controls.maxDistance) director.complete(false)
          else {
            startFlight(bounds.x, bounds.z, range, 'tour', TOUR_PITCH.replay, 0)
            replay = stop.highlight
            replayReady = false
            replayWait = 0
          }
        } else if (stop?.kind === 'packet') {
          targetHeight = undefined
          cameraController.interrupt()
          following = new PacketFollow(stop.subject, now)
        } else if (stop?.kind === 'overview') {
          const level = clamp(Math.log2(32000 / Math.max(1, radiusKm)), 5, 15)
          startFlight(0, 0, rangeFor(level), 'tour', TOUR_PITCH.overview)
        }
        // The same render clock drives both shots and their hold periods.
        invalidate()
      }
      if (following) {
        const previous = readPose()
        const next = following.advance(
          now,
          tourDt,
          previous,
          network.followSamples,
          network.followSampledAt,
        )
        // Follow only within the committed terrain cover. Do not request
        // new tiles or descend towards an unverified surface for a short shot.
        if (!next || !chunks.cameraReady(next.x, next.z, zoom(next.range))) finishFollow()
        else {
          const ground = chunks.cameraHeight(next.x, next.z)
          const position = cameraPosition(next)
          const prior = cameraPosition(previous)
          let safe = ground !== null && next.y >= ground - 10
          for (let i = 1; safe && i <= 4; i++) {
            const t = i / 4
            const altitude = chunks.cameraHeight(
              prior.x + (position.x - prior.x) * t,
              prior.z + (position.z - prior.z) * t,
            )
            safe = altitude !== null && prior.y + (position.y - prior.y) * t >= altitude + 220
          }
          if (safe) applyPose(next)
          else finishFollow()
        }
        invalidate()
      }
      if (flight && !document.hidden) {
        const previous = readPose()
        const destination = flight.approachTarget
        if (destination && stationFocus) {
          const aim = stationView(destination)
          if (aim) flight.aimApproach(aim)
        }
        const pose = flight.advance(now, (candidate, phase) => {
          // Camera moves are not manual gestures: allow the chunk worker to
          // commit covers during a flight, and leave the old cover until ready.
          if (now - lastFlightRequest >= 120) {
            lastFlightRequest = now
            chunks.request(candidate.x, candidate.z, zoom(candidate.range))
          }
          // LOD is visual only: keep flying over verified resident DEM while
          // the next cover loads. Unknown terrain still blocks unsafe motion.
          const ground = chunks.cameraHeight(candidate.x, candidate.z)
          if (ground === null) return null
          // A modest vertical blend at overview altitude; lift immediately
          // when needed for clearance rather than flying below new terrain.
          const y =
            phase === 'approach'
              ? ground
              : Math.max(ground, previous.y + (ground - previous.y) * blend)
          const priorPosition = cameraPosition(previous)
          const priorGround = chunks.cameraHeight(priorPosition.x, priorPosition.z)
          const clearance = flightClearance(
            phase,
            priorGround === null
              ? previous.range * Math.cos(previous.pitch)
              : priorPosition.y - priorGround,
          )
          const next = {...candidate, y}
          if (phase === 'approach') {
            const pitch = terrainSafePitch(
              next,
              (x, z) => chunks.cameraHeight(x, z),
              clearance,
              true,
            )
            if (pitch === null) return null
            next.pitch = pitch
          }
          const position = cameraPosition(next)
          // Sample the short swept camera segment. This is a conservative DEM
          // and model-height margin, not collision detection against every mesh.
          for (let i = 1; i <= 4; i++) {
            const t = i / 4
            const x = priorPosition.x + (position.x - priorPosition.x) * t
            const z = priorPosition.z + (position.z - priorPosition.z) * t
            const altitude = chunks.cameraHeight(x, z)
            if (altitude === null) return null
            const cameraY = priorPosition.y + (position.y - priorPosition.y) * t
            if (cameraY < altitude + clearance) return null
          }
          return next
        })
        applyPose(pose)
        if (flight.outcome) {
          const arrived = flight.outcome === 'arrived'
          if (!arrived) stationFocus = undefined
          flight = undefined
          chunks.request(controls.target.x, controls.target.z, zoom())
          needsNetwork = true
          reconcile()
          if (flightKind === 'tour') {
            if (replay) {
              if (!arrived) finishReplay()
            } else if (areaGlide && arrived) {
              const glide = areaGlide
              areaGlide = undefined
              startFlight(
                glide.x,
                glide.z,
                glide.range,
                'tour',
                TOUR_PITCH.flyover,
                0,
                glide.durationMs,
              )
            } else {
              areaGlide = undefined
              glideActive = false
              director.complete(arrived)
            }
          } else if (arrived) saveBookmark()
          if (touring) invalidate()
        } else invalidate()
      }
      if (replay && !flight) {
        if (!replayReady) {
          replayWait += tourDt
          if (
            chunks.cameraReady(controls.target.x, controls.target.z, zoom()) &&
            network.startReplay(replay, latest.current.data, config.timeZone)
          ) {
            replayReady = true
            director.replayStarted()
          } else if (replayWait > 5000) finishReplay()
        } else if (!network.replay.advance(tourDt, camera, element!.clientHeight)) finishReplay()
        invalidate()
      }
      // Recheck the rendered subject after arriving and as finer terrain or
      // building meshes load. Do not change the manually panned/frozen camera.
      if (
        stationFocus &&
        !flight &&
        !following &&
        !replay &&
        !moving &&
        !gesture &&
        !latest.current.frozen &&
        now - sightCheckedAt >= 500
      ) {
        sightCheckedAt = now
        const pose = readPose()
        const target = sightTarget(pose)
        if (
          target &&
          stationVisible(pose, target, sightHeight, sightBuildings) &&
          Math.hypot(target.x - pose.x, target.z - pose.z) < 30
        ) {
          sightState = 'clear'
        } else {
          sightState = 'blocked'
          const aim = stationView(pose)
          if (aim) {
            if (motionPreference.matches) {
              applyPose(aim)
              sightState = 'clear'
            } else {
              // No new director stop: this is a local correction of the
              // current station shot, with the usual swept terrain gate.
              const focus = stationFocus
              startFlight(
                aim.x,
                aim.z,
                aim.range,
                touring ? 'tour' : 'manual',
                (aim.pitch * 180) / Math.PI,
                aim.bearing,
                1800,
              )
              stationFocus = focus
            }
          }
        }
      }
      // Pure rotation keeps the target, range and tile cover unchanged. Do
      // not route this programmatic update through the manual gesture handler.
      if (
        flight ||
        following ||
        replay ||
        moving ||
        gesture ||
        wheelGoal !== undefined ||
        (stationFocus !== undefined && sightState !== 'clear') ||
        document.hidden ||
        motionPreference.matches
      ) {
        cameraController.interrupt()
        orbiting = false
      } else {
        const sample = cameraController.orbit(
          now,
          touring
            ? (director.state === 'showcase' && !director.neighborSubject) ||
                director.state === 'overview'
            : latest.current.orbit && !orbitBlocked,
        )
        orbiting = sample.needsFrame
        if (sample.radians) {
          orbitOffset
            .copy(camera.position)
            .sub(controls.target)
            .applyAxisAngle(orbitAxis, sample.radians)
          const pose = readPose()
          const target = stationFocus ? sightTarget(pose) : undefined
          const rotated = {...pose, bearing: pose.bearing + sample.radians}
          if (
            stationFocus &&
            (!target || !stationVisible(rotated, target, sightHeight, sightBuildings))
          ) {
            cameraController.interrupt()
            orbiting = false
          } else {
            adjusting = true
            camera.position.copy(controls.target).add(orbitOffset)
            controls.update()
            adjusting = false
          }
        }
        if (sample.needsFrame) invalidate()
      }
      if (moving && now - lastPrefetch >= 120) {
        lastPrefetch = now
        chunks.request(controls.target.x, controls.target.z, zoom())
      }
      if (chunks.advance(now)) invalidate()
      // Low manual views and stationary/orbiting shots must also respect
      // newly committed terrain. Do not modify a flight's accepted pose.
      if (!flight && !following && !latest.current.frozen) {
        const pose = readPose()
        const pitch = terrainSafePitch(
          pose,
          (x, z) => chunks.cameraHeight(x, z),
          Math.min(pose.range * 0.2, Math.max(2, pose.range / 200)),
        )
        if (pitch !== null && pitch < pose.pitch - 1e-5) applyPose({...pose, pitch})
        else if (pitch === null) {
          const eye = cameraPosition(pose)
          const ground = chunks.cameraHeight(eye.x, eye.z)
          if (ground !== null && eye.y < ground + 2) {
            // Recover from a terrain load underneath the eye. A later
            // target-height update can restore the normal ground anchor.
            applyPose({...pose, y: pose.y + ground + 2 - eye.y})
          }
        }
      }
      const range = camera.position.distanceTo(controls.target)
      const clip = cameraClipRange(range)
      camera.near = clip.near
      camera.far = clip.far
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld()
      sky.update(camera)
      const view = latest.current
      // Update instance matrices during a short mode transition, at most
      // 30 Hz. The collision layout is only solved when membership changes.
      if (now - lastPresentationFrame >= 33) {
        const layout = presentation.update(
          view.data.nodes,
          frame,
          controls.target.x,
          controls.target.z,
          range,
          now,
          matchMedia('(prefers-reduced-motion: reduce)').matches,
        )
        if (layout) {
          network.setPresentation(layout, presentation.active)
          network.update(view.data, view.selectedId, view.labels, view.traffic, true)
          lastPresentationFrame = now
        }
      }
      if (presentation.active) invalidate()
      network.prepareFrame(
        element!.clientHeight,
        view.data,
        view.traffic,
        view,
        config.quality,
        view.selectedId ?? director.subject,
        view.textScale,
        touring ? director.neighborSubject : undefined,
        replayReady ? replay : undefined,
      )
      border.update(view.data.boundaries ?? [], readPose().range)
      renderer.render(scene, camera)
      renderedFrames++
      network.positionLabels(
        element!.clientWidth,
        element!.clientHeight,
        view.data,
        view.selectedId ?? (touring ? director.subject : undefined),
        view.textScale,
        touring ? director.neighborSubject : undefined,
        touring,
        view.publicChat &&
          !view.frozen &&
          !flight &&
          !following &&
          !replay &&
          (!touring || director.state === 'overview' || director.state === 'neighborhood'),
      )
      diagnostics()
      // Fixed city views still need a monotonic presentation clock.
      if (touring) invalidate()
    }
    function reconcile() {
      if (disposed || contextLost) return
      const p = latest.current
      if (moving) {
        if (p.data.links !== lastTraffic || p.traffic !== lastTrafficEnabled) {
          network.updateLinks(p.data, p.traffic)
          lastTraffic = p.data.links
          lastTrafficEnabled = p.traffic
        }
        return
      }
      const next = stationGeometrySignature(p.data.nodes)
      const packetSettings = String(p.packetDisplay) + ':' + String(p.packetSize)
      if (
        needsNetwork ||
        next !== signature ||
        p.selectedId !== selected ||
        p.labels !== lastLabels ||
        p.traffic !== lastTrafficEnabled ||
        packetSettings !== lastPacketSettings ||
        p.data.links !== lastTraffic
      ) {
        network.update(
          p.data,
          p.selectedId,
          p.labels,
          p.traffic,
          needsNetwork ||
            next !== signature ||
            p.selectedId !== selected ||
            p.labels !== lastLabels,
        )
        lastPacketSettings = packetSettings
        signature = next
        lastTraffic = p.data.links
        lastLabels = p.labels
        lastTrafficEnabled = p.traffic
        needsNetwork = false
      }
    }
    function saveBookmark() {
      const [lng, latitude] = geographic(
        frame.x + controls.target.x / frame.metres,
        frame.y + controls.target.z / frame.metres,
      )
      const delta = camera.position.clone().sub(controls.target)
      const bearing = (Math.atan2(-delta.x, delta.z) * 180) / Math.PI
      const pitch = (controls.getPolarAngle() * 180) / Math.PI
      const hash =
        '#map=' +
        [
          zoom().toFixed(2),
          latitude.toFixed(5),
          lng.toFixed(5),
          bearing.toFixed(1),
          pitch.toFixed(1),
        ].join('/')
      history.replaceState(history.state, '', location.pathname + location.search + hash)
    }
    function settled() {
      if (disposed || contextLost || latest.current.frozen) return
      moving = false
      // This regional view cannot be panned outside the finite Mercator world.
      const x = clamp(controls.target.x, -frame.x * frame.metres, (1 - frame.x) * frame.metres)
      const z = clamp(controls.target.z, -frame.y * frame.metres, (1 - frame.y) * frame.metres)
      camera.position.x += x - controls.target.x
      camera.position.z += z - controls.target.z
      controls.target.x = x
      controls.target.z = z
      const pose = readPose()
      const pitch = terrainSafePitch(
        pose,
        (px, pz) => chunks.cameraHeight(px, pz),
        Math.min(pose.range * 0.2, Math.max(2, pose.range / 200)),
      )
      if (pitch !== null && pitch < pose.pitch - 1e-5) applyPose({...pose, pitch})
      chunks.setMoving(false)
      chunks.request(controls.target.x, controls.target.z, zoom())
      needsNetwork = true
      reconcile()
      saveBookmark()
      invalidate()
    }
    const changed = () => {
      // OrbitControls emits end for each wheel event. Debounce the expensive
      // network commit across the whole scroll gesture; terrain can advance.
      if (adjusting || latest.current.frozen) return
      moving = true
      chunks.setMoving(true)
      clearTimeout(settle)
      if (!gesture && wheelGoal === undefined) settle = setTimeout(settled, 180)
      invalidate()
    }
    function finishFollow() {
      if (!following) return
      following = undefined
      director.complete(true)
      invalidate()
    }
    function finishReplay() {
      if (!replay) return
      replay = undefined
      replayReady = false
      network.replay.stop()
      director.complete(false)
      invalidate()
    }
    function cancelFlight() {
      areaGlide = undefined
      glideActive = false
      if (!flight) return
      if (flightKind === 'tour') {
        if (replay) finishReplay()
        else director.complete(false)
      }
      flight = undefined
      chunks.request(controls.target.x, controls.target.z, zoom())
      needsNetwork = true
      invalidate()
    }
    const sightHeight = (x: number, z: number) => chunks.cameraHeight(x, z)
    const sightBuildings = (
      from: {x: number; y: number; z: number},
      to: {x: number; y: number; z: number},
    ) => chunks.buildingBlocksSight(from, to)

    function sightTarget(pose: CameraPose) {
      if (!stationFocus) return undefined
      const data = latest.current.data
      const selectedNode = data.nodes.find((node) => node.id === stationFocus?.id)
      const node = selectedNode?.assoc
        ? data.nodes.find((entry) => entry.id === selectedNode.assoc)
        : selectedNode
      if (!node || node.lon == null || node.lat == null) return undefined
      const actual = network.stationSightTarget(node.id)
      if (actual) return actual
      const [x, z] = local(frame, node.lon, node.lat)
      const ground = sightHeight(x, z)
      if (ground === null) return undefined
      const factor = pose.range <= 1000 ? 0.5 : 1
      return {x, y: ground + tipHeightM(familyForKind(node.kind)) * factor * 0.3, z}
    }

    function stationView(pose: CameraPose) {
      const target = sightTarget(pose)
      if (!target || !stationFocus) return undefined
      const ground = sightHeight(target.x, target.z)
      if (ground === null) return undefined
      return chooseStationView(
        {...pose, x: target.x, y: ground, z: target.z},
        target,
        sightHeight,
        sightBuildings,
        stationFocus.keepBearing,
      )
    }

    function startFlight(
      x: number,
      z: number,
      range: number,
      kind: 'manual' | 'tour',
      pitchDeg?: number,
      bearing?: number,
      glideMs?: number,
    ) {
      cancelFlight()
      stationFocus = undefined
      sightState = 'off'
      clearTimeout(settle)
      moving = false
      chunks.setMoving(false)
      wheelGoal = undefined
      targetHeight = undefined
      cameraController.interrupt()
      const from = readPose()
      const to = {
        x,
        z,
        y: chunks.cameraHeight(x, z) ?? from.y,
        range: clamp(range, controls.minDistance, controls.maxDistance),
        bearing: bearing ?? from.bearing,
        pitch: pitchDeg === undefined ? from.pitch : (pitchDeg * Math.PI) / 180,
      }
      flightKind = kind
      lastFlightRequest = -Infinity
      glideActive = glideMs !== undefined
      flight = new CameraFlight(from, to, controls.maxDistance, glideMs, kind === 'tour' ? 1.65 : 1)
      invalidate()
    }
    function interruptOrbit() {
      stationFocus = undefined
      sightState = 'off'
      finishReplay()
      finishFollow()
      cancelFlight()
      cameraController.interrupt()
      orbiting = false
      if ((latest.current.orbit && !orbitBlocked) || (latest.current.tour && !tourBlocked)) {
        orbitBlocked = true
        tourBlocked = true
        director.reset()
        latest.current.onOrbitInterrupt()
      }
      invalidate()
    }
    function resetMotionClock() {
      if (replay) cancelFlight()
      finishReplay()
      finishFollow()
      flight?.suspend()
      lastFrame = 0
      if (motionPreference.matches) cancelFlight()
      cameraController.interrupt()
      orbiting = false
      invalidate()
    }
    controls.addEventListener('change', changed)
    controls.addEventListener('start', () => {
      interruptOrbit()
      wheelGoal = undefined
      gesture = true
      changed()
    })
    controls.addEventListener('end', () => {
      gesture = false
      changed()
    })
    const fontsChanged = () => {
      if (!disposed) network.invalidateTypography()
    }
    document.fonts.addEventListener('loadingdone', fontsChanged)
    const resize = new ResizeObserver(() => {
      if (disposed) return
      const width = Math.max(1, element.clientWidth)
      const height = Math.max(1, element.clientHeight)
      camera.aspect = width / height
      limits()
      renderer.setSize(width, height)
      if (flight || latest.current.frozen) invalidate()
      else changed()
    })
    resize.observe(element)
    const canvas = renderer.domElement
    const wheel = (event: WheelEvent) => {
      if (latest.current.presentationLocked) {
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
      interruptOrbit()
      if (gesture || event.ctrlKey) return
      event.preventDefault()
      event.stopImmediatePropagation()
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1
      const distance = wheelGoal ?? camera.position.distanceTo(controls.target)
      wheelGoal = clamp(
        distance * Math.exp(event.deltaY * unit * 0.00077),
        controls.minDistance,
        controls.maxDistance,
      )
      changed()
    }
    canvas.addEventListener('wheel', wheel, {capture: true, passive: false})
    const down = (e: PointerEvent) => {
      interruptOrbit()
      if (pointer && pointer.id !== e.pointerId) {
        pointer.dragged = true
        return
      }
      pointer = {id: e.pointerId, x: e.clientX, y: e.clientY, dragged: e.button !== 0}
    }
    const move = (e: PointerEvent) => {
      if (
        pointer?.id === e.pointerId &&
        Math.hypot(e.clientX - pointer.x, e.clientY - pointer.y) > 5
      )
        pointer.dragged = true
    }
    const cancelPointer = () => {
      pointer = undefined
    }
    const up = (e: PointerEvent) => {
      if (!pointer || pointer.id !== e.pointerId) return
      move(e)
      const dragged = pointer.dragged
      pointer = undefined
      if (dragged || e.button !== 0 || latest.current.frozen) return
      const rect = canvas.getBoundingClientRect()
      const id = network.pick(e.clientX - rect.left, e.clientY - rect.top, rect.width, rect.height)
      if (id && id === latest.current.selectedId) focusStation(id)
      else if (id !== (latest.current.selectedId ?? null)) latest.current.onSelect(id)
    }
    canvas.addEventListener('pointerdown', down, true)
    canvas.addEventListener('pointermove', move, true)
    canvas.addEventListener('pointercancel', cancelPointer)
    canvas.addEventListener('pointerup', up)
    const lost = (event: Event) => {
      event.preventDefault()
      contextLost = true
      finishFollow()
      flight?.suspend()
      cameraController.interrupt()
      orbiting = false
      setStatus('fallback')
    }
    const restored = () => {
      contextLost = false
      setStatus(config.terrainEnabled ? 'ready' : 'disabled')
      if (flight || latest.current.frozen) invalidate()
      else settled()
    }
    canvas.addEventListener('webglcontextlost', lost)
    canvas.addEventListener('webglcontextrestored', restored)
    document.addEventListener('visibilitychange', resetMotionClock)
    motionPreference.addEventListener('change', resetMotionClock)
    function focusStation(id: string) {
      const p = latest.current
      const chosen = p.data.nodes.find((n) => n.id === id)
      const node = chosen?.assoc ? p.data.nodes.find((n) => n.id === chosen.assoc) : chosen
      if (!p.frozen && node?.lon != null && node.lat != null) {
        const anchor = network.stationSightTarget(node.id)
        const [x, z] = anchor ? [anchor.x, anchor.z] : local(frame, node.lon, node.lat)
        wheelGoal = undefined
        targetHeight = undefined
        if (motionPreference.matches) {
          cancelFlight()
          placeCamera(
            x,
            z,
            node.kind === 'repeater'
              ? zoom(REPEATER_FOCUS_RANGE)
              : 17.5 - Math.log2(STATION_FOCUS_SCALE),
            start.bearing,
            (controls.getPolarAngle() * 180) / Math.PI,
            chunks.height(x, z) ?? 0,
          )
          changed()
        } else {
          startFlight(x, z, node.kind === 'repeater' ? REPEATER_FOCUS_RANGE : 650, 'manual')
        }
        stationFocus = {id: node.id, keepBearing: false}
        sightCheckedAt = -Infinity
      }
    }
    function sync() {
      const p = latest.current
      element!.style.setProperty('--world-text-scale', String(p.textScale))
      if (lastFrozen !== p.frozen) {
        lastFrozen = p.frozen
        controls.enabled = !p.frozen
        if (p.frozen) {
          stationFocus = undefined
          sightState = 'off'
          // Cancel all automatic motion, including unfinished manual focus,
          // wheel easing and DEM height settling, without changing the pose.
          clearTimeout(settle)
          finishReplay()
          finishFollow()
          cancelFlight()
          wheelGoal = undefined
          targetHeight = undefined
          moving = false
          gesture = false
          orbiting = false
          cameraController.interrupt()
          director.reset()
          chunks.setMoving(false)
          chunks.request(controls.target.x, controls.target.z, zoom())
          needsNetwork = true
        }
      }
      if (lastTour !== p.tour) {
        stationFocus = undefined
        sightState = 'off'
        finishReplay()
        finishFollow()
        lastTour = p.tour
        tourBlocked = false
        if (!p.tour && flightKind === 'tour') cancelFlight()
        director.reset()
      }
      if (lastOrbit !== p.orbit) {
        lastOrbit = p.orbit
        orbitBlocked = false
      }
      updateLighting()
      if (selected !== p.selectedId) {
        stationFocus = undefined
        sightState = 'off'
        cancelFlight()
        selected = p.selectedId
        needsNetwork = true
        if (selected) focusStation(selected)
      }
      reconcile()
      invalidate()
    }
    function applyLighting() {
      hemisphere.intensity = 0.55 + 0.85 * daylight
      sun.intensity = 0.25 + 1.45 * daylight
      haze.copy(nightHaze).lerp(dayHaze, daylight)
      if (scene.background instanceof THREE.Color) scene.background.copy(haze)
      sky.lighting(haze, daylight)
    }
    function updateLighting() {
      const theme = latest.current.appearance.theme
      const next = daylightAt(theme, theme === 'auto' ? localHour(Date.now(), config.timeZone) : 0)
      if (next === daylightGoal && lastTheme === theme) return
      daylightGoal = next
      // Initial frame and explicit reduced-motion changes are immediate.
      if (lastTheme === undefined || motionPreference.matches) {
        daylight = daylightGoal
        applyLighting()
      }
      lastTheme = theme
      invalidate()
    }
    const lightingTimer = setInterval(() => {
      if (!document.hidden && latest.current.appearance.theme === 'auto') updateLighting()
    }, 30000)
    const lightingVisible = () => {
      if (!document.hidden) updateLighting()
    }
    document.addEventListener('visibilitychange', lightingVisible)
    update.current = sync
    chunks.request(controls.target.x, controls.target.z, zoom())
    sync()
    invalidate()
    return () => {
      disposed = true
      update.current = null
      cancelAnimationFrame(raf)
      clearTimeout(settle)
      clearInterval(lightingTimer)
      document.removeEventListener('visibilitychange', lightingVisible)
      document.removeEventListener('visibilitychange', resetMotionClock)
      motionPreference.removeEventListener('change', resetMotionClock)
      resize.disconnect()
      document.fonts.removeEventListener('loadingdone', fontsChanged)
      controls.dispose()
      canvas.removeEventListener('wheel', wheel, true)
      canvas.removeEventListener('pointerdown', down, true)
      canvas.removeEventListener('pointermove', move, true)
      canvas.removeEventListener('pointercancel', cancelPointer)
      canvas.removeEventListener('pointerup', up)
      canvas.removeEventListener('webglcontextlost', lost)
      canvas.removeEventListener('webglcontextrestored', restored)
      border.dispose()
      network.dispose()
      sky.dispose()
      chunks.dispose()
      renderer.dispose()
      canvas.remove()
    }
  }, [lat, lon, radiusKm, config])

  useLayoutEffect(() => {
    update.current?.()
  }, [
    props.data,
    props.selectedId,
    props.labels,
    props.presentationLocked,
    props.frozen,
    props.textScale,
    props.traffic,
    props.appearance.theme,
    props.packetDisplay,
    props.packetSize,
    props.packetNames,
    props.publicChat,
    props.nodeReactions,
    props.orbit,
    props.tour,
  ])
  return (
    <div className="world" data-terrain={status}>
      <div className="map-host miniature-host" ref={host} data-engine="miniature" />
      {status === 'fallback' && (
        <div className="loading">Miniature terrain unavailable. Retrying…</div>
      )}
      {props.creditsHost && createPortal(<Credits config={config} />, props.creditsHost)}
    </div>
  )
}
