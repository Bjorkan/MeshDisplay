import {Database} from 'bun:sqlite'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import type {Link, Node, Observer, Reception, Snapshot} from '../src/shared/types'
import {SNAPSHOT_VERSION} from '../src/shared/api'
import {withinRadius} from '../src/shared/geo'
import {config, observerPositions, site} from './config'
import {noteFlushed} from './diagnostics'
import type {ParsedMessage} from './protocol'

mkdirSync(config.DATA_DIR, {recursive: true})
const db = new Database(join(config.DATA_DIR, 'meshdisplay.db'), {create: true})
db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS nodes(id TEXT PRIMARY KEY,name TEXT NOT NULL,kind TEXT NOT NULL,lat REAL,lon REAL,lastSeen INTEGER NOT NULL,advertTs INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS observers(id TEXT PRIMARY KEY,name TEXT NOT NULL,region TEXT NOT NULL,lastSeen INTEGER NOT NULL,status TEXT NOT NULL,firmware TEXT,batteryMv REAL);
CREATE TABLE IF NOT EXISTS receptions(id INTEGER PRIMARY KEY,observerId TEXT NOT NULL,time INTEGER NOT NULL,kind INTEGER NOT NULL,route TEXT NOT NULL,hops INTEGER NOT NULL,rssi REAL,snr REAL,senderId TEXT,lastHop TEXT,fingerprint TEXT NOT NULL,packetHash TEXT);
CREATE INDEX IF NOT EXISTS receptions_time ON receptions(time);
CREATE INDEX IF NOT EXISTS receptions_dedup ON receptions(observerId,fingerprint,time);
CREATE TABLE IF NOT EXISTS neighbors(observerId TEXT NOT NULL,peerId TEXT NOT NULL,time INTEGER NOT NULL,snr REAL,PRIMARY KEY(observerId,peerId));
CREATE INDEX IF NOT EXISTS neighbors_time ON neighbors(time);`)
const upObserver = db.query(
  `INSERT INTO observers VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,region=excluded.region,lastSeen=max(observers.lastSeen,excluded.lastSeen),status=CASE WHEN excluded.lastSeen>=observers.lastSeen THEN excluded.status ELSE observers.status END,firmware=coalesce(excluded.firmware,observers.firmware),batteryMv=coalesce(excluded.batteryMv,observers.batteryMv)`,
)
const upNode = db.query(
  `INSERT INTO nodes VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=CASE WHEN excluded.advertTs>=nodes.advertTs THEN excluded.name ELSE nodes.name END,kind=CASE WHEN excluded.advertTs>=nodes.advertTs THEN excluded.kind ELSE nodes.kind END,lat=CASE WHEN excluded.advertTs>=nodes.advertTs THEN excluded.lat ELSE nodes.lat END,lon=CASE WHEN excluded.advertTs>=nodes.advertTs THEN excluded.lon ELSE nodes.lon END,lastSeen=max(nodes.lastSeen,excluded.lastSeen),advertTs=max(nodes.advertTs,excluded.advertTs)`,
)
const duplicate = db.query(
  'SELECT id FROM receptions WHERE observerId=? AND fingerprint=? AND time>=? LIMIT 1',
)
const reception = db.query(
  'INSERT INTO receptions(observerId,time,kind,route,hops,rssi,snr,senderId,lastHop,fingerprint,packetHash) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
)
const upNeighbor = db.query(
  'INSERT INTO neighbors VALUES(?,?,?,?) ON CONFLICT(observerId,peerId) DO UPDATE SET time=excluded.time,snr=excluded.snr WHERE excluded.time>=neighbors.time',
)
export type IngestItem = {
  m: ParsedMessage
  now: number
  retained: boolean
}
function ingestOne({m, now, retained}: IngestItem) {
  // Retained reports may be old; they cannot establish recent activity without
  // a timestamp. Event time is the reported time when sane, receive time for
  // live traffic, and zero when a retained report carries no timestamp.
  const time =
    Number.isFinite(m.reportedAt) && m.reportedAt <= now + 60000
      ? Math.min(m.reportedAt, now)
      : retained
        ? 0
        : now
  upObserver.run(
    m.id,
    m.name,
    m.region,
    time,
    m.type === 'status' ? m.status : 'online',
    m.type === 'status' ? m.firmware : null,
    m.type === 'status' ? m.batteryMv : null,
  )
  if (m.type === 'status') return
  if (m.type === 'neighbors') {
    if (!time) return
    for (const n of m.neighbors) {
      if (n.heard_secs_ago == null || n.heard_secs_ago < 0 || n.heard_secs_ago > 3600) continue
      upNeighbor.run(m.id, n.pubkey.toLowerCase(), time - n.heard_secs_ago * 1000, n.snr ?? null)
    }
    return
  }
  if (m.advert && (m.advert.kind === 'repeater' || m.advert.kind === 'room')) {
    const a = m.advert
    upNode.run(a.id, a.name, a.kind, a.lat, a.lon, time, a.timestamp)
  }
  if (duplicate.get(m.id, m.frame.fingerprint, now - 2000)) return
  reception.run(
    m.id,
    time,
    m.frame.kind,
    m.frame.route,
    m.frame.path.length,
    m.rssi,
    m.snr,
    m.advert && (m.advert.kind === 'repeater' || m.advert.kind === 'room') ? m.advert.id : null,
    m.frame.route === 'F' ? (m.frame.path.at(-1) ?? null) : null,
    m.frame.fingerprint,
    m.hash,
  )
}
/** Single validated report. Prefer ingestBatch on the hot path. */
export const ingest = db.transaction((m: ParsedMessage, now: number, retained: boolean) => {
  const start = performance.now()
  ingestOne({m, now, retained})
  noteFlushed(1, performance.now() - start, Date.now())
})
/** Bounded batch write: one transaction per flush, never one per packet. */
export const ingestBatch = db.transaction((items: IngestItem[]) => {
  const start = performance.now()
  for (const item of items) ingestOne(item)
  noteFlushed(items.length, performance.now() - start, Date.now())
})
export function prune() {
  const now = Date.now()
  db.query('DELETE FROM receptions WHERE time<?').run(now - config.RETENTION_DAYS * 86400000)
  db.query('DELETE FROM neighbors WHERE time<?').run(now - 86400000)
  db.query('DELETE FROM nodes WHERE lastSeen<?').run(now - 30 * 86400000)
  db.query('DELETE FROM observers WHERE lastSeen<?').run(now - 30 * 86400000)
}
export function snapshot(broker: Snapshot['broker']): Snapshot {
  const now = Date.now(),
    all = db.query<Node, []>('SELECT id,name,kind,lat,lon,lastSeen FROM nodes').all()
  const observers = db
    .query<Observer, []>('SELECT * FROM observers ORDER BY lastSeen DESC LIMIT 1000')
    .all()
  const byId = new Map(all.map((n) => [n.id, n]))
  for (const o of observers) {
    const p = observerPositions.get(o.id)
    if (p) {
      byId.set(o.id, {
        id: o.id,
        name: o.name,
        kind: 'observer',
        lat: p.lat,
        lon: p.lon,
        lastSeen: o.lastSeen,
      })
    } else if (byId.has(o.id)) {
      const n = byId.get(o.id)!
      byId.set(o.id, {...n, lastSeen: Math.max(n.lastSeen, o.lastSeen)})
    }
  }
  const nodes = [...byId.values()]
      .filter((n) => withinRadius(n, site))
      .sort((a, b) => b.lastSeen - a.lastSeen)
      .slice(0, 500),
    ids = new Set(nodes.map((n) => n.id))
  const recent = db
    .query<Reception, [number]>(
      'SELECT id,observerId,time,kind,route,hops,rssi,snr,senderId,lastHop FROM receptions WHERE time>=? ORDER BY time DESC,id DESC LIMIT 100',
    )
    .all(now - 60000)
  const links: Link[] = []
  for (const p of recent) {
    if (!ids.has(p.observerId) || now - p.time > 15000) continue
    const candidates = p.lastHop
      ? all.filter((n) => n.kind === 'repeater' && n.id.startsWith(p.lastHop!))
      : []
    const from =
      p.route === 'F' && p.hops > 0
        ? candidates.length === 1
          ? candidates[0]!.id
          : null
        : p.hops === 0
          ? p.senderId
          : null
    if (from && from !== p.observerId && ids.has(from))
      links.push({
        id: String(p.id),
        from,
        to: p.observerId,
        time: p.time,
        confidence: p.hops === 0 ? 'direct-advert' : 'inferred',
      })
  }
  for (const n of db
    .query<{observerId: string; peerId: string; time: number}, [number]>(
      'SELECT observerId,peerId,time FROM neighbors WHERE time>=? ORDER BY time DESC LIMIT 200',
    )
    .all(now - 300000)) {
    if (n.observerId !== n.peerId && ids.has(n.observerId) && ids.has(n.peerId))
      links.push({
        id: 'nb:' + n.observerId + ':' + n.peerId,
        from: n.peerId,
        to: n.observerId,
        time: n.time,
        confidence: 'neighbor-report',
      })
  }
  const count =
    db
      .query<{n: number}, [number]>('SELECT count(*) AS n FROM receptions WHERE time>=?')
      .get(now - 60000)?.n ?? 0
  const last =
    db.query<{time: number}, []>('SELECT time FROM receptions ORDER BY time DESC LIMIT 1').get()
      ?.time ?? null
  return {
    version: SNAPSHOT_VERSION,
    site,
    broker,
    nodes,
    observers,
    recent,
    links,
    receptionsPerMinute: count,
    lastPacket: last,
    generatedAt: now,
  }
}
export function closeDatabase() {
  db.close()
}
