import {useQuery, useQueryClient} from '@tanstack/react-query'
import {ClientOnly, createFileRoute} from '@tanstack/react-router'
import {lazy, Suspense, useEffect, useRef, useState} from 'react'
import {z} from 'zod'
import {FocusCard, resolveFocus} from '../components/FocusCard'
import {parseSnapshot} from '../shared/api'
import {useTerrainInfo} from '../engine/terrain/useTerrain'
import type {Snapshot} from '../shared/types'

const Scene = lazy(() => import('../engine/Scene').then((m) => ({default: m.Scene})))
const search = z.object({
  kiosk: z.boolean().catch(false),
  labels: z.boolean().catch(true),
  traffic: z.boolean().catch(true),
  orbit: z.boolean().catch(true),
  sky: z.enum(['day', 'dusk']).catch('day'),
  quality: z.enum(['low', 'medium', 'high']).catch('medium'),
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
  const [idle, setIdle] = useState(false)
  const terrainInfo = useTerrainInfo()
  const query = useQuery({
    queryKey: key,
    queryFn: async ({signal}) => {
      const r = await fetch('/api/snapshot', {signal})
      if (!r.ok) throw new Error('Snapshot unavailable')
      return parseSnapshot(await r.json()) as Snapshot
    },
    refetchInterval: 5000,
    staleTime: 500,
  })
  useEffect(() => {
    let socket: WebSocket | undefined,
      timer: ReturnType<typeof setTimeout> | undefined,
      stopped = false
    const connect = () => {
      if (stopped) return
      socket = new WebSocket(
        (location.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + location.host + '/live',
      )
      socket.onopen = () => setLive(true)
      socket.onmessage = () => void client.invalidateQueries({queryKey: key})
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
      socket?.close()
    }
  }, [client])
  const data = query.data
  const toggle = (name: keyof typeof prefs) =>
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
  const full = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    else void document.documentElement.requestFullscreen?.().catch(() => {})
  }
  if (!data)
    return (
      <main className="loading">
        {query.isError ? 'Waiting for the local server. Retrying…' : 'Loading network…'}
      </main>
    )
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
    <main className={'display' + (idle && prefs.kiosk ? ' idle' : '')}>
      <div className="scene">
        <Suspense fallback={<div className="loading">Loading 3D scene…</div>}>
          <Scene
            data={data}
            labels={prefs.labels}
            traffic={prefs.traffic}
            orbit={prefs.orbit && !prefs.selected}
            sky={prefs.sky}
            quality={prefs.quality}
            selectedId={prefs.selected}
            onSelect={select}
          />
        </Suspense>
      </div>
      <header className="header">
        <div>
          <div className="eyebrow">MESHCORE NETWORK / LIVE</div>
          <h1>{data.site.name}</h1>
          <div className="muted">{data.site.radiusKm} km radius · geographic view</div>
        </div>
        <div className="metrics">
          <div>
            <strong>{data.siteStats.nodes}</strong>
            <span>Mapped nodes*</span>
          </div>
          <div>
            <strong>{active}</strong>
            <span>Live observers*</span>
          </div>
          <div>
            <strong>{data.siteStats.receptionsPerMinute}</strong>
            <span>Receptions/min*</span>
          </div>
        </div>
        <div
          className="connection"
          data-online={data.source === 'connected' && live && !query.isError}
        >
          {query.isError ? 'SERVER OFFLINE' : !live ? 'RECONNECTING' : data.source.toUpperCase()}
        </div>
      </header>
      <aside className="activity">
        <h2>Radio activity</h2>
        <p className="muted">Upstream feed · all subscribed observers</p>
        {data.recent.length ? (
          data.recent.slice(0, 7).map((p) => (
            <div className="event" key={p.id}>
              <span>
                {labels[p.kind] ?? 'Type ' + p.kind} · {p.route} ·{' '}
                {p.hopsKnown === false ? 'unknown hop count' : `${p.hops} hops`}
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
      {(() => {
        const focus = resolveFocus(
          data.nodes,
          data.observers,
          data.recent,
          prefs.selected,
          data.site,
        )
        return focus ? (
          <FocusCard focus={focus} now={data.generatedAt} onClose={() => select(null)} />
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
          <span>● Direct advert</span>
          <span>◇ Inferred source relationship</span>
          <span>— Neighbor report</span>
          <small>
            * Site-local within {data.site.radiusKm} km. Upstream: {data.receptionsPerMinute}
            /min across {data.observers.length} observers. Excludes single-byte paths. Animation is
            illustrative.
          </small>
          {terrainInfo.data?.enabled && (
            <small title={terrainInfo.data.attribution ?? undefined}>
              {terrainInfo.data.attribution}
              {terrainInfo.data.vectorEnabled && terrainInfo.data.vectorAttribution
                ? ` · Vectors: ${terrainInfo.data.vectorAttribution}`
                : null}
            </small>
          )}
        </div>
        <div className="controls">
          {!prefs.kiosk &&
            (['labels', 'traffic', 'orbit'] as const).map((n) => (
              <button type="button" key={n} onClick={() => toggle(n)} aria-pressed={prefs[n]}>
                {n}
              </button>
            ))}
          {!prefs.kiosk && (
            <button
              type="button"
              onClick={() =>
                void navigate({
                  search: (old) => ({...old, sky: old.sky === 'day' ? 'dusk' : 'day'}),
                  replace: true,
                })
              }
              aria-pressed={prefs.sky === 'dusk'}
              title="Toggle daylight / dusk lighting"
            >
              {prefs.sky === 'day' ? 'dusk' : 'day'}
            </button>
          )}
          <button type="button" onClick={() => toggle('kiosk')}>
            {prefs.kiosk ? 'Exit kiosk' : 'Kiosk'}
          </button>
          <button type="button" onClick={full}>
            Fullscreen
          </button>
        </div>
      </footer>
    </main>
  )
}
