import {useQuery, useQueryClient} from '@tanstack/react-query'
import {ClientOnly, createFileRoute} from '@tanstack/react-router'
import {lazy, Suspense, useEffect, useMemo, useRef, useState} from 'react'
import {z} from 'zod'
import {FocusCard, resolveFocus} from '../components/FocusCard'
import {applySnapshotDelta, parseSnapshot, trafficMessageSchema} from '../shared/api'
import {mergeTrafficMessages, trafficView, type TrafficBatch} from '../shared/liveTraffic'
import {mapConfigSchema} from '../shared/mapConfig'
import {effectiveTerrain, qualitySchema} from '../shared/quality'
import {themeSchema, weatherSchema, seasonSchema} from '../shared/appearance'
import type {Snapshot} from '../shared/types'
import {QUALITY_COLORS, QUALITY_LABELS} from '../shared/linkQuality'

const Scene = lazy(() => import('../engine/Scene').then((m) => ({default: m.Scene})))
const MiniatureScene = lazy(() =>
  import('../engine/miniature/MiniatureScene').then((m) => ({default: m.MiniatureScene})),
)
const search = z.object({
  kiosk: z.boolean().catch(false),
  labels: z.boolean().catch(true),
  traffic: z.boolean().catch(true),
  packetDisplay: z.enum(['auto', 'pulse', 'off']).catch('auto'),
  packetSize: z.number().min(3).max(12).catch(6),
  linkMode: z.enum(['traffic', 'quality']).catch('traffic'),
  orbit: z.boolean().catch(false),
  quality: qualitySchema.optional().catch(undefined),
  engine: z.enum(['native', 'miniature']).catch('native'),
  terrain: z.boolean().optional().catch(undefined),
  theme: themeSchema.catch('day'),
  weather: weatherSchema.catch('clear'),
  season: seasonSchema.catch('auto'),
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
  const [idle, setIdle] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [activityOpen, setActivityOpen] = useState(false)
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
      terrainEnabled: effectiveTerrain(mapSettings.data.terrainEnabled, quality, prefs.terrain),
    }
  }, [mapSettings.data, prefs.quality, prefs.terrain])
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
    () => (data ? trafficView(data, trafficBatch, prefs.linkMode) : data),
    [data, trafficBatch, prefs.linkMode],
  )
  const toggle = (name: 'kiosk' | 'labels' | 'traffic' | 'orbit') =>
    void navigate({search: (old) => ({...old, [name]: !old[name]}), replace: true})
  const select = (id: string | null) =>
    void navigate({search: (old) => ({...old, selected: id ?? undefined}), replace: true})
  const exitKiosk = () => void navigate({search: (old) => ({...old, kiosk: false}), replace: true})
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      const current = prefsRef.current
      if (current.selected) select(null)
      else if (current.kiosk) exitKiosk()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  // Kiosk burn-in/idle: hide the cursor and control buttons after 5 s
  // without interaction. Any pointer, touch or key activity wakes them.
  useEffect(() => {
    if (!prefs.kiosk) {
      setIdle(false)
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const wake = () => {
      setIdle(false)
      clearTimeout(timer)
      timer = setTimeout(() => setIdle(true), 5000)
    }
    timer = setTimeout(() => setIdle(true), 5000)
    window.addEventListener('pointermove', wake)
    window.addEventListener('pointerdown', wake)
    window.addEventListener('keydown', wake)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pointermove', wake)
      window.removeEventListener('pointerdown', wake)
      window.removeEventListener('keydown', wake)
    }
  }, [prefs.kiosk])
  if (!data)
    return (
      <main className="loading">
        {query.isError ? 'Waiting for the local server. Retrying…' : 'Loading network…'}
      </main>
    )
  const MapScene = prefs.engine === 'miniature' ? MiniatureScene : Scene
  const active = data.siteStats.liveObservers
  const labels: Record<number, string> = {
    0: 'Request',
    1: 'Response',
    2: 'Text',
    3: 'ACK',
    4: 'Advert',
    5: 'Group text',
    6: 'Group data',
    7: 'Anon req',
    8: 'Path',
    9: 'Trace',
    10: 'Multipart',
    11: 'Control',
    15: 'Custom',
  }
  return (
    <main
      className={
        'display ' +
        (effectiveMapConfig?.quality ?? 'performance') +
        (prefs.kiosk ? ' kiosk' : '') +
        (idle && prefs.kiosk ? ' idle' : '')
      }
    >
      <div className="scene">
        <Suspense fallback={<div className="loading">Loading 3D scene…</div>}>
          {effectiveMapConfig ? (
            <MapScene
              data={mapData ?? data}
              creditsHost={creditsHost}
              fullscreenHost={fullscreenHost}
              mapConfig={effectiveMapConfig}
              appearance={{theme: prefs.theme, weather: prefs.weather, season: prefs.season}}
              labels={prefs.labels}
              traffic={prefs.traffic}
              packetDisplay={prefs.packetDisplay}
              packetSize={prefs.packetSize}
              orbit={prefs.orbit && !prefs.selected}
              selectedId={prefs.selected}
              onSelect={select}
            />
          ) : (
            <div className="loading">Waiting for map configuration…</div>
          )}
        </Suspense>
      </div>
      <header className="header">
        <div>
          <div className="eyebrow">MESHCORE / LIVE</div>
          <h1>{data.site.name}</h1>
          <div className="muted">{data.site.radiusKm} km radius</div>
        </div>
        <div className="metrics">
          <div>
            <strong>{data.siteStats.nodes}</strong>
            <span>Nodes*</span>
          </div>
          <div>
            <strong>{active}</strong>
            <span>Observers*</span>
          </div>
          <div>
            <strong>{data.siteStats.receptionsPerMinute}</strong>
            <span>Rx/min*</span>
          </div>
        </div>
        <div
          className="connection"
          data-online={data.source === 'connected' && live && !query.isError}
        >
          {query.isError ? 'SERVER OFFLINE' : !live ? 'RECONNECTING' : data.source.toUpperCase()}
        </div>
      </header>
      {!prefs.kiosk && activityOpen && (
        <aside className="activity" aria-label="Radio activity">
          <div className="panel-heading">
            <h2>Radio activity</h2>
            <button
              type="button"
              aria-label="Close radio activity"
              onClick={() => setActivityOpen(false)}
            >
              ×
            </button>
          </div>
          <p className="muted">Upstream feed · all subscribed observers</p>
          {data.recent.length ? (
            data.recent.slice(0, 7).map((p) => (
              <div className="event" key={p.id}>
                <span>
                  {labels[p.kind] ?? 'Type ' + p.kind} · {p.route} · {p.hops} hops
                </span>
                <small>
                  {p.snr === null ? 'SNR —' : p.snr + ' dB'} /{' '}
                  {p.rssi === null ? 'RSSI —' : p.rssi + ' dBm'}
                </small>
              </div>
            ))
          ) : (
            <p className="muted">Waiting for observer traffic</p>
          )}
        </aside>
      )}
      {(() => {
        const focus = resolveFocus(
          data.nodes,
          data.observers,
          data.recent,
          prefs.selected,
          data.site,
        )
        return focus ? (
          <FocusCard
            focus={focus}
            now={data.generatedAt}
            onClose={() => select(null)}
            links={data.qualityLinks ?? data.links}
            nodes={data.nodes}
          />
        ) : null
      })()}
      {!data.nodes.length && (
        <div className="empty">
          No mapped infrastructure yet.
          <br />
          <small>Waiting for signed adverts or configured observer locations.</small>
        </div>
      )}
      <footer>
        <div className="legend">
          <div className="quality-legend" aria-label="Link SNR quality">
            {QUALITY_COLORS.map((color, i) => (
              <span key={color} style={{color}}>
                ■ {QUALITY_LABELS[i]}
              </span>
            ))}
            <span style={{color: '#fff1ca'}}>■ Packet</span>
          </div>
          <small>
            {prefs.linkMode === 'quality' ? 'Network quality' : 'Live traffic'} · SNR (dB), 24h
            received-packet mean or last reported neighbor SNR · Gray = unknown
          </small>
          <small>
            * Site-local · Upstream {data.receptionsPerMinute}/min · {data.observers.length}{' '}
            observers · Illustrative links
          </small>
        </div>
        <div className="controls">
          {!prefs.kiosk &&
            (['labels', 'traffic', 'orbit'] as const).map((n) => (
              <button type="button" key={n} onClick={() => toggle(n)} aria-pressed={prefs[n]}>
                {n}
              </button>
            ))}
          {!prefs.kiosk && (
            <>
              <button
                type="button"
                aria-expanded={activityOpen}
                onClick={() => setActivityOpen((open) => !open)}
              >
                Activity
              </button>
              <button
                type="button"
                aria-expanded={settingsOpen}
                onClick={() => setSettingsOpen((open) => !open)}
              >
                Settings
              </button>
            </>
          )}
          {!prefs.kiosk && settingsOpen && (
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
              <label>Map engine</label>
              <select
                aria-label="Map engine"
                value={prefs.engine}
                onChange={(event) =>
                  void navigate({
                    search: (old) => ({
                      ...old,
                      engine: event.target.value === 'miniature' ? 'miniature' : 'native',
                    }),
                    replace: true,
                  })
                }
              >
                <option value="native">MapLibre</option>
                <option value="miniature">Miniature (experimental)</option>
              </select>
              <label>Link display</label>
              <select
                aria-label="Link display"
                value={prefs.linkMode}
                onChange={(event) =>
                  void navigate({
                    search: (old) => ({
                      ...old,
                      linkMode: event.target.value === 'quality' ? 'quality' : 'traffic',
                    }),
                    replace: true,
                  })
                }
              >
                <option value="traffic">Live traffic</option>
                <option value="quality">Network quality (24h)</option>
              </select>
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
              <label>Packet size</label>
              <select
                aria-label="Packet size"
                value={prefs.packetSize}
                onChange={(event) =>
                  void navigate({
                    search: (old) => ({...old, packetSize: Number(event.target.value)}),
                    replace: true,
                  })
                }
              >
                <option value={3}>Small (40 px peak)</option>
                <option value={6}>Normal (64 px peak)</option>
                <option value={12}>Large (96 px peak)</option>
              </select>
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
              <label>Terrain</label>
              <select
                aria-label="Terrain detail"
                disabled={!mapSettings.data?.terrainEnabled}
                value={prefs.terrain === undefined ? 'auto' : String(prefs.terrain)}
                onChange={(event) =>
                  void navigate({
                    search: (old) => ({
                      ...old,
                      terrain:
                        event.target.value === 'auto' ? undefined : event.target.value === 'true',
                    }),
                    replace: true,
                  })
                }
              >
                <option value="auto">Profile default</option>
                <option value="false">Flat map</option>
                <option value="true">Real 3D terrain</option>
              </select>
              <label>Lighting</label>
              <select
                aria-label="Lighting theme"
                value={prefs.theme}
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
              <label>Illustrative weather</label>
              <select
                aria-label="Illustrative weather"
                disabled={
                  prefs.engine === 'miniature' || effectiveMapConfig?.quality === 'performance'
                }
                value={
                  prefs.engine === 'miniature' || effectiveMapConfig?.quality === 'performance'
                    ? 'clear'
                    : prefs.weather
                }
                onChange={(event) =>
                  void navigate({
                    search: (old) => ({...old, weather: weatherSchema.parse(event.target.value)}),
                    replace: true,
                  })
                }
              >
                {weatherSchema.options.map((weather) => (
                  <option key={weather}>{weather}</option>
                ))}
              </select>
              <label>Season</label>
              <select
                aria-label="Vegetation season"
                value={prefs.season}
                onChange={(event) =>
                  void navigate({
                    search: (old) => ({...old, season: seasonSchema.parse(event.target.value)}),
                    replace: true,
                  })
                }
              >
                {seasonSchema.options.map((season) => (
                  <option key={season}>{season}</option>
                ))}
              </select>
            </section>
          )}
          {!prefs.kiosk && data.nodes.length > 0 && (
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
          <button type="button" onClick={() => toggle('kiosk')}>
            {prefs.kiosk ? 'Exit kiosk' : 'Kiosk'}
          </button>
          <div className="native-fullscreen" ref={setFullscreenHost} />
        </div>
        <div className="map-meta" ref={setCreditsHost} />
      </footer>
    </main>
  )
}
