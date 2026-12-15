import {useQuery, useQueryClient} from '@tanstack/react-query'
import {ClientOnly, createFileRoute} from '@tanstack/react-router'
import {lazy, Suspense, useEffect, useMemo, useState} from 'react'
import {z} from 'zod'
import {FocusCard, resolveFocus} from '../components/FocusCard'
import {applySnapshotDelta, parseSnapshot, trafficMessageSchema} from '../shared/api'
import {mergeTrafficMessages, trafficView, type TrafficBatch} from '../shared/liveTraffic'
import {mapConfigSchema} from '../shared/mapConfig'
import {qualitySchema} from '../shared/quality'
import {worldTextScale} from '../shared/displayDefaults'
import {themeSchema} from '../shared/appearance'
import type {Snapshot} from '../shared/types'

const MiniatureScene = lazy(() =>
  import('../engine/miniature/MiniatureScene').then((m) => ({default: m.MiniatureScene})),
)
const search = z.object({
  kiosk: z.boolean().catch(false),
  labels: z.boolean().catch(true),
  traffic: z.boolean().catch(true),
  packetDisplay: z.enum(['auto', 'pulse', 'off']).catch('auto'),
  packetNames: z.boolean().catch(true),
  publicChat: z.boolean().catch(false),
  nodeReactions: z.boolean().catch(true),
  orbit: z.boolean().catch(false),
  tour: z.boolean().optional().catch(undefined),
  autoResume: z.boolean().catch(true),
  quality: qualitySchema.optional().catch(undefined),
  theme: themeSchema.optional().catch(undefined),
  selected: z
    .string()
    .regex(/^[0-9a-f]{64}$/i)
    .optional()
    .catch(undefined),
})
export const Route = createFileRoute('/')({
  validateSearch: (s: Record<string, unknown>) => search.parse(s),
  component: () => (
    <ClientOnly fallback={<main className="loading">Starting MeshDisplay…</main>}>
      <Display />
    </ClientOnly>
  ),
})
const key = ['snapshot'] as const
function Display() {
  const prefs = Route.useSearch(),
    navigate = Route.useNavigate(),
    client = useQueryClient()
  const [live, setLive] = useState(false)
  const [trafficBatch, setTrafficBatch] = useState<TrafficBatch | undefined>(undefined)
  const [creditsHost, setCreditsHost] = useState<HTMLDivElement | null>(null)
  const [fullscreenHost, setFullscreenHost] = useState<HTMLDivElement | null>(null)
  const [awake, setAwake] = useState(Boolean(prefs.selected))
  const [detailsOpen, setDetailsOpen] = useState(false)
  const presenting = prefs.kiosk && !awake
  const autoTour = prefs.tour ?? (prefs.kiosk && !prefs.orbit)
  const theme = prefs.theme ?? (prefs.kiosk ? 'auto' : 'day')
  const [textScale, setTextScale] = useState(() =>
    worldTextScale(window.innerWidth, window.innerHeight),
  )
  useEffect(() => {
    const resize = () => setTextScale(worldTextScale(window.innerWidth, window.innerHeight))
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  const [settingsOpen, setSettingsOpen] = useState(false)
  const mapSettings = useQuery({
    queryKey: ['map-config'],
    queryFn: async ({signal}) => {
      const response = await fetch('/api/map/config', {signal})
      if (!response.ok) throw new Error('Map configuration unavailable')
      return mapConfigSchema.parse(await response.json())
    },
    staleTime: Infinity,
    refetchInterval: (query) => (query.state.status === 'error' ? 10000 : false),
  })
  const effectiveMapConfig = useMemo(() => {
    if (!mapSettings.data) return undefined
    const quality = prefs.quality ?? mapSettings.data.quality
    return {
      ...mapSettings.data,
      quality,
      terrainEnabled: true,
    }
  }, [mapSettings.data, prefs.quality])
  const query = useQuery({
    queryKey: key,
    queryFn: async ({signal}) => {
      const r = await fetch('/api/snapshot', {signal})
      if (!r.ok) throw new Error('Snapshot unavailable')
      const next = parseSnapshot(await r.json()) as Snapshot
      const current = client.getQueryData<Snapshot>(key)
      return current && current.generatedAt > next.generatedAt ? current : next
    },
    refetchInterval: live ? 15000 : 5000,
    staleTime: 1000,
  })
  useEffect(() => {
    let socket: WebSocket | undefined,
      timer: ReturnType<typeof setTimeout> | undefined,
      stopped = false
    let refresh: ReturnType<typeof setTimeout> | undefined
    const connect = () => {
      if (stopped) return
      socket = new WebSocket(
        (location.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + location.host + '/live',
      )
      socket.onopen = () => setLive(true)
      socket.onmessage = (event) => {
        if (typeof event.data === 'string' && event.data !== 'changed') {
          try {
            const payload: unknown = JSON.parse(event.data)
            const traffic = trafficMessageSchema.safeParse(payload)
            if (traffic.success) {
              setTrafficBatch((previous) => mergeTrafficMessages(previous, traffic.data))
              return
            }
            const next = applySnapshotDelta(client.getQueryData<Snapshot>(key), payload)
            if (next) {
              client.setQueryData<Snapshot>(key, next)
              return
            }
          } catch {
            // Malformed or out-of-sequence messages recover via the full HTTP snapshot.
          }
        }
        if (refresh !== undefined) return
        refresh = setTimeout(() => {
          refresh = undefined
          void client.invalidateQueries({queryKey: key}, {cancelRefetch: false})
        }, 100)
      }
      socket.onclose = () => {
        setLive(false)
        if (!stopped) timer = setTimeout(connect, 3000)
      }
      socket.onerror = () => socket?.close()
    }
    connect()
    return () => {
      stopped = true
      clearTimeout(timer)
      clearTimeout(refresh)
      socket?.close()
    }
  }, [client])
  const data = query.data
  const mapData = useMemo(
    () => (data ? trafficView(data, trafficBatch, 'traffic') : data),
    [data, trafficBatch],
  )
  const toggle = (
    name:
      | 'labels'
      | 'traffic'
      | 'orbit'
      | 'tour'
      | 'autoResume'
      | 'packetNames'
      | 'publicChat'
      | 'nodeReactions',
  ) =>
    void navigate({
      search: (old) => ({
        ...old,
        [name]: name === 'tour' ? !autoTour : !old[name],
        ...(name === 'tour' && !autoTour ? {orbit: false, selected: undefined} : {}),
        ...(name === 'orbit' && !old.orbit ? {tour: false} : {}),
      }),
      replace: true,
    })
  const select = (id: string | null) => {
    setDetailsOpen(false)
    if (prefs.kiosk) setAwake(true)
    void navigate({
      search: (old) => ({
        ...old,
        selected: id ?? undefined,
        ...(id && !old.kiosk ? {orbit: false, tour: false} : {}),
      }),
      replace: true,
    })
  }
  const interruptOrbit = () => {
    if (prefs.kiosk) setAwake(true)
    else void navigate({search: (old) => ({...old, orbit: false, tour: false}), replace: true})
  }
  const resumePresentation = () => {
    setSettingsOpen(false)
    setDetailsOpen(false)
    setAwake(false)
    void navigate({search: (old) => ({...old, selected: undefined, kiosk: true}), replace: true})
  }
  const exitKiosk = () => {
    setAwake(false)
    void navigate({
      search: (old) => ({...old, kiosk: false, tour: false, orbit: false}),
      replace: true,
    })
  }
  useEffect(() => {
    if (!prefs.kiosk) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const restartIdle = () => {
      clearTimeout(timer)
      if (prefs.autoResume && !settingsOpen && !detailsOpen && !prefs.selected)
        timer = setTimeout(() => setAwake(false), 120000)
    }
    const wake = () => {
      setAwake(true)
      restartIdle()
    }
    // A real press is the only wake gesture. Hover, wheel and keyboard
    // events merely extend the idle timer after Explore is already open.
    const activity = () => {
      if (awake) restartIdle()
    }
    if (awake) restartIdle()
    window.addEventListener('pointerdown', wake)
    window.addEventListener('pointermove', activity)
    window.addEventListener('wheel', activity, {passive: true})
    window.addEventListener('keydown', activity)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pointerdown', wake)
      window.removeEventListener('pointermove', activity)
      window.removeEventListener('wheel', activity)
      window.removeEventListener('keydown', activity)
    }
  }, [prefs.kiosk, prefs.autoResume, awake, settingsOpen, detailsOpen, prefs.selected])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || presenting) return
      e.preventDefault()
      if (settingsOpen) setSettingsOpen(false)
      else if (detailsOpen) setDetailsOpen(false)
      else if (prefs.selected) select(null)
      else if (prefs.kiosk) exitKiosk()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [settingsOpen, detailsOpen, prefs.selected, prefs.kiosk, presenting])
  if (!data)
    return (
      <main className="loading">
        {query.isError ? 'Waiting for the local server. Retrying…' : 'Loading network…'}
      </main>
    )
  const focus = detailsOpen
    ? resolveFocus(data.nodes, data.observers, data.recent, prefs.selected, data.site)
    : null
  return (
    <main
      className={
        'display ' +
        (effectiveMapConfig?.quality ?? 'performance') +
        (prefs.kiosk ? ' kiosk' : '') +
        (presenting ? ' presenting idle' : ' explore')
      }
    >
      <div className="scene">
        <Suspense fallback={<div className="loading">Loading 3D scene…</div>}>
          {effectiveMapConfig ? (
            <MiniatureScene
              data={mapData ?? data}
              creditsHost={creditsHost}
              fullscreenHost={fullscreenHost}
              mapConfig={effectiveMapConfig}
              appearance={{theme}}
              labels={prefs.labels && !presenting}
              presentationLocked={presenting}
              textScale={textScale}
              traffic={prefs.traffic}
              packetDisplay={prefs.packetDisplay}
              packetSize={6}
              packetNames={prefs.packetNames}
              nodeReactions={prefs.nodeReactions}
              publicChat={prefs.publicChat && mapSettings.data?.publicChatEnabled === true}
              orbit={prefs.orbit && !prefs.selected && !autoTour && (!prefs.kiosk || presenting)}
              tour={autoTour && !prefs.selected && (!prefs.kiosk || presenting)}
              selectedId={presenting ? undefined : prefs.selected}
              onSelect={select}
              onOrbitInterrupt={interruptOrbit}
            />
          ) : (
            <div className="loading">Waiting for map configuration…</div>
          )}
        </Suspense>
      </div>
      {!presenting && (
        <header className="header">
          <h1>{data.site.name}</h1>
          <div
            className="connection"
            data-online={data.source === 'connected' && live && !query.isError}
          >
            {query.isError ? 'SERVER OFFLINE' : !live ? 'RECONNECTING' : data.source.toUpperCase()}
          </div>
        </header>
      )}
      {!presenting && focus && (
        <FocusCard
          focus={focus}
          now={data.generatedAt}
          onClose={() => setDetailsOpen(false)}
          links={data.qualityLinks ?? data.links}
          nodes={data.nodes}
        />
      )}
      {!presenting && !data.nodes.length && (
        <div className="empty">
          No mapped infrastructure yet.
          <br />
          <small>Waiting for signed adverts or configured observer locations.</small>
        </div>
      )}
      {!presenting && (
        <footer>
          <div className="controls">
            {(['labels', 'traffic', 'orbit'] as const).map((n) => (
              <button type="button" key={n} onClick={() => toggle(n)} aria-pressed={prefs[n]}>
                {n}
              </button>
            ))}
            <button type="button" aria-pressed={autoTour} onClick={() => toggle('tour')}>
              Autopilot
            </button>
            <button
              type="button"
              aria-expanded={settingsOpen}
              onClick={() => {
                setDetailsOpen(false)
                setSettingsOpen((open) => !open)
              }}
            >
              Settings
            </button>
            {settingsOpen && (
              <section className="settings-panel" aria-label="Map settings">
                <div className="panel-heading">
                  <h2>Map settings</h2>
                  <button
                    type="button"
                    aria-label="Close map settings"
                    onClick={() => setSettingsOpen(false)}
                  >
                    ×
                  </button>
                </div>
                <label>
                  <input
                    type="checkbox"
                    checked={prefs.autoResume}
                    onChange={() => toggle('autoResume')}
                  />
                  Resume presentation after 2 minutes
                </label>
                <label>Packet animation</label>
                <select
                  aria-label="Packet animation"
                  value={prefs.packetDisplay}
                  onChange={(event) =>
                    void navigate({
                      search: (old) => ({
                        ...old,
                        packetDisplay: z.enum(['auto', 'pulse', 'off']).parse(event.target.value),
                      }),
                      replace: true,
                    })
                  }
                >
                  <option value="auto">3D models / outlined pulses</option>
                  <option value="pulse">Outlined pulses only</option>
                  <option value="off">Off (keep links)</option>
                </select>
                <label>
                  <input
                    type="checkbox"
                    checked={prefs.packetNames}
                    onChange={() => toggle('packetNames')}
                  />
                  Packet names and addresses
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={prefs.publicChat && mapSettings.data?.publicChatEnabled === true}
                    disabled={!mapSettings.data?.publicChatEnabled}
                    onChange={() => toggle('publicChat')}
                  />
                  Public channel text (reported sender)
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={prefs.nodeReactions}
                    onChange={() => toggle('nodeReactions')}
                  />
                  Station activity lights
                </label>
                <label>Graphics quality</label>
                <select
                  aria-label="Graphics quality"
                  value={effectiveMapConfig?.quality ?? 'performance'}
                  onChange={(event) =>
                    void navigate({
                      search: (old) => ({...old, quality: qualitySchema.parse(event.target.value)}),
                      replace: true,
                    })
                  }
                >
                  {qualitySchema.options.map((quality) => (
                    <option key={quality}>{quality}</option>
                  ))}
                </select>
                <label>Lighting</label>
                <select
                  aria-label="Lighting theme"
                  value={theme}
                  onChange={(event) =>
                    void navigate({
                      search: (old) => ({...old, theme: themeSchema.parse(event.target.value)}),
                      replace: true,
                    })
                  }
                >
                  {themeSchema.options.map((theme) => (
                    <option key={theme}>{theme}</option>
                  ))}
                </select>
              </section>
            )}
            {data.nodes.length > 0 && (
              <select
                aria-label="Select station"
                value={prefs.selected ?? ''}
                onChange={(event) => select(event.target.value || null)}
              >
                <option value="">Select station…</option>
                {data.nodes
                  .filter((node) => node.lat != null && node.lon != null)
                  .map((node) => (
                    <option key={node.id} value={node.id}>
                      {node.name}
                    </option>
                  ))}
              </select>
            )}
            {prefs.selected && (
              <button
                type="button"
                aria-expanded={detailsOpen}
                onClick={() => {
                  setSettingsOpen(false)
                  setDetailsOpen((open) => !open)
                }}
              >
                Station details
              </button>
            )}
            <button type="button" onClick={resumePresentation}>
              {prefs.kiosk ? 'Resume presentation' : 'Presentation'}
            </button>
            {prefs.kiosk && (
              <button type="button" onClick={exitKiosk}>
                Exit presentation
              </button>
            )}
            <div className="map-fullscreen" ref={setFullscreenHost} />
          </div>
        </footer>
      )}
      <div className="map-meta" ref={setCreditsHost} />
    </main>
  )
}
