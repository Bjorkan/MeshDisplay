import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import {join, relative} from 'node:path'

export type TileCache = {
  get(key: string): {data: Buffer; etag: string | null; negative: boolean} | null
  put(key: string, data: Buffer | null, etag: string | null): void
}

const META_SUFFIX = '.meta.json'
type Meta = {etag: string | null; fetchedAt: number; negative: boolean}
type Entry = {bytes: number; touched: number}

/** Disk-backed LRU; budget includes both payload and metadata bytes. */
export function createTileCache(dir: string, maxBytes: number, negativeTtlMs = 3600000): TileCache {
  mkdirSync(dir, {recursive: true})
  const pathFor = (key: string) => join(dir, key + '.png')
  const metaFor = (key: string) => join(dir, key + META_SUFFIX)
  const entries = new Map<string, Entry>()
  let total = 0

  function remove(key: string) {
    rmSync(pathFor(key), {force: true})
    rmSync(metaFor(key), {force: true})
    total -= entries.get(key)?.bytes ?? 0
    entries.delete(key)
  }

  function register(key: string) {
    const meta = statSync(metaFor(key))
    const bytes = meta.size + (statSync(pathFor(key), {throwIfNoEntry: false})?.size ?? 0)
    total -= entries.get(key)?.bytes ?? 0
    entries.delete(key)
    entries.set(key, {bytes, touched: meta.mtimeMs})
    total += bytes
  }

  function scan(d: string) {
    for (const entry of readdirSync(d, {withFileTypes: true})) {
      const p = join(d, entry.name)
      if (entry.isDirectory()) scan(p)
      else if (entry.isFile() && p.endsWith(META_SUFFIX)) {
        register(relative(dir, p).slice(0, -META_SUFFIX.length))
      } else if (entry.isFile() && p.endsWith('.png')) {
        const key = relative(dir, p).slice(0, -4)
        if (!statSync(metaFor(key), {throwIfNoEntry: false})) rmSync(p, {force: true})
      }
    }
  }

  function evict() {
    for (const key of entries.keys()) {
      if (total <= maxBytes) break
      remove(key)
    }
  }

  try {
    scan(dir)
    const sorted = [...entries].sort((a, b) => a[1].touched - b[1].touched)
    entries.clear()
    for (const [key, entry] of sorted) entries.set(key, entry)
    evict()
  } catch {
    // An unavailable cache must not prevent rendering.
  }

  return {
    get(key) {
      try {
        const meta = JSON.parse(readFileSync(metaFor(key), 'utf8')) as Meta
        if (meta.negative && Date.now() - meta.fetchedAt >= negativeTtlMs) {
          remove(key)
          return null
        }
        const data = meta.negative ? Buffer.alloc(0) : readFileSync(pathFor(key))
        const now = new Date()
        utimesSync(metaFor(key), now, now)
        register(key)
        return {data, etag: meta.etag, negative: meta.negative}
      } catch {
        return null
      }
    },
    put(key, data, etag) {
      try {
        remove(key)
        mkdirSync(join(dir, ...key.split('/').slice(0, -1)), {recursive: true})
        if (data) writeFileSync(pathFor(key), data)
        writeFileSync(
          metaFor(key),
          JSON.stringify({etag, fetchedAt: Date.now(), negative: data === null}),
        )
        register(key)
        evict()
      } catch {
        // Cache failures degrade to refetching.
      }
    },
  }
}
