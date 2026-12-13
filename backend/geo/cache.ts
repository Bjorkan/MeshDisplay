import {mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'

/**
 * Bounded on-disk cache for upstream geographic tiles.
 *
 * Layout: <dir>/<host>/<z>/<x>/<y>.png plus a sibling .meta.json with the
 * upstream ETag and fetch time. Negative entries (upstream 404) are cached
 * briefly so missing tiles do not hammer the provider. Eviction is oldest
 * first whenever the byte budget is exceeded; negative entries store only a
 * small meta file but carry a weight so a flood of dead tiles triggers a
 * sweep too. Size is tracked as a running estimate and the recursive walk
 * runs only when the estimate exceeds the budget, keeping tile serving off
 * the event-loop hot path.
 */
export type TileCache = {
  get(key: string): {data: Buffer; etag: string | null; negative: boolean} | null
  put(key: string, data: Buffer | null, etag: string | null): void
}

const META_SUFFIX = '.meta.json'
const NEGATIVE_WEIGHT = 512

type Meta = {etag: string | null; fetchedAt: number; negative: boolean}

export function createTileCache(dir: string, maxBytes: number, negativeTtlMs = 3600000): TileCache {
  mkdirSync(dir, {recursive: true})
  const pathFor = (key: string) => join(dir, key + '.png')
  const metaFor = (key: string) => join(dir, key + META_SUFFIX)

  function readMeta(key: string): Meta | null {
    try {
      return JSON.parse(readFileSync(metaFor(key), 'utf8')) as Meta
    } catch {
      return null
    }
  }

  function measure(): number {
    let total = 0
    const walk = (d: string) => {
      for (const name of readdirSync(d, {withFileTypes: true})) {
        const p = join(d, name.name)
        if (name.isDirectory()) walk(p)
        else if (!name.isFile()) continue
        else if (p.endsWith(META_SUFFIX)) total += NEGATIVE_WEIGHT
        else {
          try {
            total += statSync(p).size
          } catch {
            // Raced deletion; ignore.
          }
        }
      }
    }
    try {
      walk(dir)
    } catch {
      // Unreadable cache; treat as empty and let puts rebuild the estimate.
    }
    return total
  }

  // Running estimate; reset to the measured total on every eviction walk.
  let approxBytes = measure()

  function evict() {
    if (approxBytes <= maxBytes) return
    try {
      const tiles: {path: string; mtime: number; size: number}[] = []
      const negatives: {path: string; mtime: number}[] = []
      const walk = (d: string) => {
        for (const name of readdirSync(d, {withFileTypes: true})) {
          const p = join(d, name.name)
          if (name.isDirectory()) walk(p)
          else if (!name.isFile()) continue
          else if (p.endsWith(META_SUFFIX)) {
            try {
              const meta = JSON.parse(readFileSync(p, 'utf8')) as {negative?: boolean}
              if (meta.negative) negatives.push({path: p, mtime: statSync(p).mtimeMs})
            } catch {
              // Unreadable meta; ignore.
            }
          } else {
            try {
              const st = statSync(p)
              tiles.push({path: p, mtime: st.mtimeMs, size: st.size})
            } catch {
              // Raced deletion; ignore.
            }
          }
        }
      }
      walk(dir)
      const total = tiles.reduce((n, e) => n + e.size, 0)
      if (total <= maxBytes) {
        approxBytes = total + negatives.length * NEGATIVE_WEIGHT
        return
      }
      tiles.sort((a, b) => a.mtime - b.mtime)
      let freed = 0
      for (const e of tiles) {
        try {
          rmSync(e.path)
          rmSync(e.path.slice(0, -'.png'.length) + META_SUFFIX, {force: true})
        } catch {
          // Already gone; continue evicting the rest.
        }
        freed += e.size
        if (total - freed <= maxBytes) break
      }
      if (total - freed > maxBytes) {
        negatives.sort((a, b) => a.mtime - b.mtime)
        for (const e of negatives.slice(0, Math.ceil(negatives.length / 2))) {
          try {
            rmSync(e.path)
          } catch {
            // Already gone.
          }
        }
      }
      approxBytes = measure()
    } catch {
      // Cache maintenance must never break tile serving.
    }
  }

  return {
    get(key: string) {
      const meta = readMeta(key)
      if (!meta) return null
      if (meta.negative && Date.now() - meta.fetchedAt > negativeTtlMs) return null
      if (meta.negative) return {data: Buffer.alloc(0), etag: meta.etag, negative: true}
      try {
        return {data: readFileSync(pathFor(key)), etag: meta.etag, negative: false}
      } catch {
        return null
      }
    },
    put(key: string, data: Buffer | null, etag: string | null) {
      try {
        mkdirSync(join(dir, ...key.split('/').slice(0, -1)), {recursive: true})
        if (data) writeFileSync(pathFor(key), data)
        writeFileSync(
          metaFor(key),
          JSON.stringify({etag, fetchedAt: Date.now(), negative: data === null}),
        )
        approxBytes += data ? data.length : NEGATIVE_WEIGHT
        evict()
      } catch {
        // A broken cache degrades to refetching, not to failed requests.
      }
    },
  }
}
