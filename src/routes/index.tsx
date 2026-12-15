import {useQuery, useQueryClient} from '@tanstack/react-query'
import {ClientOnly, createFileRoute} from '@tanstack/react-router'
import {lazy, Suspense, useCallback, useEffect, useMemo, useState} from 'react'
import {z} from 'zod'
import {applySnapshotDelta, parseSnapshot, trafficMessageSchema} from '../shared/api'
import {mergeTrafficMessages, trafficView, type TrafficBatch} from '../shared/liveTraffic'
import {mapConfigSchema} from '../shared/mapConfig'
import {qualitySchema} from '../shared/quality'
import {PRESENTATION_IDLE_MS, worldTextScale} from '../shared/displayDefaults'
import {themeSchema} from '../shared/appearance'
import type {Snapshot} from '../shared/types'
import {normalizeIatas, regionCatalogSchema} from '../shared/regions'
import {RetroIcon} from '../components/RetroIcon'
import {RegionPicker} from '../components/RegionPicker'

const MiniatureScene = lazy(() =>
  import('../engine/miniature/MiniatureScene').then((m) => ({default: m.MiniatureScene})),
)
const search = z.object({
  labels: z.boolean().catch(true),
  packetNames: z.boolean().catch(true),
  publicChat: z.boolean().catch(true),
  iata: z.unknown().optional().transform(normalizeIatas),
  nodeReactions: z.boolean().catch(true),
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
function Display() {
  const prefs = Route.useSearch(),
    navigate = Route.useNavigate(),
    client = useQueryClient()
  const [live, setLive] = useState(false)
  const [trafficBatch, setTrafficBatch] = useState<
    {scope: string; batch: TrafficBatch} | undefined
  >(undefined)
  const [creditsHost, setCreditsHost] = useState<HTMLDivElement | null>(null)
  const [mode, setMode] = useState<'explore' | 'presentation' | 'frozen'>(
    prefs.selected ? 'explore' : 'presentation',
  )
  const presenting = mode === 'presentation'
  const frozen = mode === 'frozen'
  const hidden = mode !== 'explore'
  const theme = prefs.theme ?? 'auto'
  const [textScale, setTextScale] = useState(() =>
    worldTextScale(window.innerWidth, window.innerHeight),
  )
  useEffect(() => {
    const resize = () => setTextScale(worldTextScale(window.innerWidth, window.innerHeight))
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [regionsOpen, setRegionsOpen] = useState(false)
  const [localScope, setLocalScope] = useState<string | undefined>(() => {
    try {
      return normalizeIatas(localStorage.getItem('meshdisplay.regions'))
    } catch {
      return undefined
    }
  })
  const catalog = useQuery({
    queryKey: ['regions'],
    queryFn: async ({signal}) => {
      const response = await fetch('/api/regions', {signal})
      if (!response.ok) throw Error('Region catalogue unavailable')
      return regionCatalogSchema.parse(await response.json())
    },
    refetchInterval: (query) => (query.state.data?.ready ? 60000 : 5000),
    staleTime: 10000,
  })
  const lockedScope = prefs.iata
  const scope = lockedScope ?? localScope ?? catalog.data?.defaultSelection ?? ''
  const scopeQuery = scope ? '?iata=' + encodeURIComponent(scope) : ''
  const key = useMemo(() => ['snapshot', scope] as const, [scope])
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
    enabled: Boolean(scope),
    queryFn: async ({signal, queryKey}) => {
      const r = await fetch('/api/snapshot?iata=' + encodeURIComponent(queryKey[1]), {signal})
      if (!r.ok) throw new Error('Snapshot unavailable')
      const next = parseSnapshot(await r.json()) as Snapshot
      const current = client.getQueryData<Snapshot>(queryKey)
      return current && current.generatedAt > next.generatedAt ? current : next
    },
    refetchInterval: live ? 15000 : 5000,
    staleTime: 1000,
  })
  useEffect(() => {
    setTrafficBatch(undefined)
    setLive(false)
    if (!scope) return
    let socket: WebSocket | undefined,
      timer: ReturnType<typeof setTimeout> | undefined,
      stopped = false
    let refresh: ReturnType<typeof setTimeout> | undefined
    const connect = () => {
      if (stopped) return
      socket = new WebSocket(
        (location.protocol === 'https:' ? 'wss:' : 'ws:') +
          '//' +
          location.host +
          '/live' +
          scopeQuery,
      )
      socket.onopen = () => {
        if (!stopped) setLive(true)
      }
      socket.onmessage = (event) => {
        if (stopped) return
        if (typeof event.data === 'string' && event.data !== 'changed') {
          try {
            const payload: unknown = JSON.parse(event.data)
            const traffic = trafficMessageSchema.safeParse(payload)
            if (traffic.success) {
              setTrafficBatch((previous) => ({
                scope,
                batch: mergeTrafficMessages(
                  previous?.scope === scope ? previous.batch : undefined,
                  traffic.data,
                ),
              }))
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
        if (!stopped) setLive(false)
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
  }, [client, key, scopeQuery, scope])
  const data = scope ? query.data : undefined
  const mapData = useMemo(
    () =>
      data
        ? trafficView(
            data,
            trafficBatch?.scope === scope ? trafficBatch.batch : undefined,
            'traffic',
          )
        : data,
    [data, trafficBatch, scope],
  )
  const toggle = (name: 'labels' | 'packetNames' | 'publicChat' | 'nodeReactions') =>
    void navigate({search: (old) => ({...old, [name]: !old[name]}), replace: true})
  const select = (id: string | null) => {
    setMode('explore')
    void navigate({search: (old) => ({...old, selected: id ?? undefined}), replace: true})
  }
  const resumePresentation = useCallback(() => {
    setSettingsOpen(false)
    setRegionsOpen(false)
    setMode('presentation')
    void navigate({search: (old) => ({...old, selected: undefined}), replace: true})
  }, [navigate])
  const freezeView = () => {
    setSettingsOpen(false)
    setRegionsOpen(false)
    setMode('frozen')
    void navigate({search: (old) => ({...old, selected: undefined}), replace: true})
  }
  useEffect(() => {
    if (frozen) return
    if (presenting) {
      const wake = () => setMode('explore')
      window.addEventListener('pointerdown', wake)
      return () => window.removeEventListener('pointerdown', wake)
    }
    // Always return after inactivity, including an open settings panel or
    // selected station. Hover alone must not hold a public screen awake.
    let timer: ReturnType<typeof setTimeout>
    const restartIdle = () => {
      clearTimeout(timer)
      timer = setTimeout(resumePresentation, PRESENTATION_IDLE_MS)
    }
    restartIdle()
    window.addEventListener('pointerdown', restartIdle)
    window.addEventListener('wheel', restartIdle, {passive: true})
    window.addEventListener('keydown', restartIdle)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pointerdown', restartIdle)
      window.removeEventListener('wheel', restartIdle)
      window.removeEventListener('keydown', restartIdle)
    }
  }, [frozen, presenting, resumePresentation])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || presenting) return
      e.preventDefault()
      if (frozen) setMode('explore')
      else if (regionsOpen) setRegionsOpen(false)
      else if (settingsOpen) setSettingsOpen(false)
      else if (prefs.selected) select(null)
      else resumePresentation()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [regionsOpen, settingsOpen, prefs.selected, presenting, frozen, resumePresentation])
  const applyRegions = (selection: string) => {
    if (lockedScope) return
    try {
      localStorage.setItem('meshdisplay.regions', selection)
    } catch {
      /* optional persistence */
    }
    setLocalScope(selection)
    setRegionsOpen(false)
    setSettingsOpen(false)
    setMode('presentation')
    void navigate({search: (old) => ({...old, selected: undefined}), hash: '', replace: true})
  }
  if (!data)
    return (
      <main className="loading">
        {query.isError ? 'Waiting for the local server. Retrying…' : 'Loading network…'}
      </main>
    )
  return (
    <main
      className={
        'display ' +
        (effectiveMapConfig?.quality ?? 'performance') +
        ' kiosk' +
        (frozen ? ' frozen idle' : presenting ? ' presenting idle' : ' explore')
      }
    >
      <div className="scene">
        <Suspense fallback={<div className="loading">Loading 3D scene…</div>}>
          {effectiveMapConfig ? (
            <MiniatureScene
              key={scope}
              data={mapData ?? data}
              creditsHost={creditsHost}
              mapConfig={effectiveMapConfig}
              appearance={{theme}}
              labels={!frozen && (presenting || prefs.labels)}
              presentationLocked={hidden}
              frozen={frozen}
              textScale={textScale}
              traffic={true}
              packetDisplay="auto"
              packetSize={6}
              packetNames={prefs.packetNames}
              nodeReactions={prefs.nodeReactions}
              publicChat={prefs.publicChat && mapSettings.data?.publicChatEnabled === true}
              orbit={false}
              tour={presenting}
              selectedId={
                hidden || !data.nodes.some((node) => node.id === prefs.selected)
                  ? undefined
                  : prefs.selected
              }
              onSelect={select}
              onOrbitInterrupt={() => setMode('explore')}
            />
          ) : (
            <div className="loading">Waiting for map configuration…</div>
          )}
        </Suspense>
      </div>
      {!hidden && (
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
      {!hidden && !data.nodes.length && (
        <div className="empty">
          No mapped infrastructure yet.
          <br />
          <small>Waiting for signed adverts or configured observer locations.</small>
        </div>
      )}
      {!hidden && (
        <footer>
          <div className="controls">
            <button
              type="button"
              className="retro-button"
              title="Station labels"
              aria-label="labels"
              onClick={() => toggle('labels')}
              aria-pressed={prefs.labels}
            >
              <RetroIcon name="labels" />
            </button>
            {!lockedScope && (
              <button
                type="button"
                className="retro-button"
                title="Select regions"
                aria-label="Select regions"
                aria-expanded={regionsOpen}
                onClick={() => {
                  setSettingsOpen(false)
                  setRegionsOpen(true)
                }}
              >
                <RetroIcon name="regions" />
              </button>
            )}
            <button
              type="button"
              className="retro-button"
              title="Settings"
              aria-label="Settings"
              aria-expanded={settingsOpen}
              onClick={() => setSettingsOpen((open) => !open)}
            >
              <RetroIcon name="settings" />
            </button>
            {settingsOpen && (
              <section className="settings-panel" aria-label="Map settings">
                <div className="panel-heading">
                  <h2>Map settings</h2>
                  <button
                    type="button"
                    className="retro-button"
                    title="Close map settings"
                    aria-label="Close map settings"
                    onClick={() => setSettingsOpen(false)}
                  >
                    <RetroIcon name="close" />
                  </button>
                </div>
                <label>
                  <input
                    type="checkbox"
                    checked={prefs.packetNames}
                    onChange={() => toggle('packetNames')}
                  />
                  Packet names and addresses
                </label>
                {mapSettings.data?.publicChatEnabled && (
                  <label>
                    <input
                      type="checkbox"
                      checked={prefs.publicChat}
                      onChange={() => toggle('publicChat')}
                    />
                    Public channel text (reported sender)
                  </label>
                )}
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
            <button
              type="button"
              className="retro-button"
              aria-label="Freeze view"
              title="Freeze view (tap anywhere to explore)"
              onClick={freezeView}
            >
              <RetroIcon name="freeze" />
            </button>
            <button
              type="button"
              className="retro-button"
              aria-label="Resume presentation"
              title="Resume presentation"
              onClick={resumePresentation}
            >
              <RetroIcon name="play" />
            </button>
          </div>
        </footer>
      )}
      {!hidden && regionsOpen && !lockedScope && (
        <RegionPicker
          items={catalog.data?.items ?? []}
          selection={scope || catalog.data?.defaultSelection || 'all'}
          ready={catalog.data?.ready ?? false}
          onApply={applyRegions}
          onClose={() => setRegionsOpen(false)}
        />
      )}
      <div className="map-meta" ref={setCreditsHost} />
      {frozen && (
        <button
          type="button"
          className="frozen-wake"
          aria-label="Return to explore"
          onClick={() => setMode('explore')}
        />
      )}
    </main>
  )
}
