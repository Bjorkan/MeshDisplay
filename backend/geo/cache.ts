import {mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'

/**
 * Bounded on-disk cache for upstream geographic tiles.
 *
 * Layout: <dir>/<host>/<z>/<x>/<y>.png plus a sibling .meta.json with the
 * upstream ETag and fetch time. Negative entries (upstream 404) are cached
 * briefly so missing tiles do not hammer the provider. Eviction is oldest
 * first by file mtime whenever the byte budget is exceeded. All operations
 * are synchronous and small; decoding and mesh work stay off this path.
 */
export type TileCache = {
  get(key: string): {data: Buffer; etag: string | null; negative: boolean} | null
  put(key: string, data: Buffer | null, etag: string | null): void
}

const META_SUFFIX = '.meta.json'

export function createTileCache(dir: string, maxBytes: number, negativeTtlMs = 3600000): TileCache {
  mkdirSync(dir, {recursive: true})
  const pathFor = (key: string) => join(dir, key + '.png')
  const metaFor = (key: string) => join(dir, key + META_SUFFIX)

  function readMeta(
    key: string,
  ): {etag: string | null; fetchedAt: number; negative: boolean} | null {
    try {
      return JSON.parse(readFileSync(metaFor(key), 'utf8')) as {
        etag: string | null
        fetchedAt: number
        negative: boolean
      }
    } catch {
      return null
    }
  }

  function evict() {
    try {
      const entries: {path: string; mtime: number; size: number}[] = []
      const walk = (d: string) => {
        for (const name of readdirSync(d, {withFileTypes: true})) {
          const p = join(d, name.name)
          if (name.isDirectory()) walk(p)
          else if (name.isFile() && !p.endsWith(META_SUFFIX)) {
            try {
              const st = statSync(p)
              entries.push({path: p, mtime: st.mtimeMs, size: st.size})
            } catch {
              // Raced deletion; ignore.
            }
          }
        }
      }
      walk(dir)
      const total = entries.reduce((n, e) => n + e.size, 0)
      if (total <= maxBytes) return
      entries.sort((a, b) => a.mtime - b.mtime)
      let freed = 0
      for (const e of entries) {
        try {
          rmSync(e.path)
          rmSync(e.path.slice(0, -'.png'.length) + META_SUFFIX, {force: true})
        } catch {
          // Already gone; continue evicting the rest.
        }
        freed += e.size
        if (total - freed <= maxBytes) break
      }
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
        evict()
      } catch {
        // A broken cache degrades to refetching, not to failed requests.
      }
    },
  }
}
