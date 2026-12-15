import {boundaryGeometrySchema} from '../../src/shared/regionBoundaries'
import {z} from 'zod'
import {regionSchema} from '../../src/shared/regions'
import {
  beaconInfoSchema,
  beaconChannelSchema,
  beaconChannelMessagesSchema,
  beaconNodeSchema,
  beaconObserverSchema,
  beaconPacketDetailSchema,
  beaconPacketSummarySchema,
  neighborSchema,
  nodePageSchema,
  observerDirectoryPageSchema,
  observerPageSchema,
  packetPageSchema,
  type BeaconInfo,
  type BeaconNeighbor,
  type BeaconNode,
  type BeaconNodePage,
  type BeaconObserver,
  type BeaconObserverDirectoryItem,
  type BeaconObserverDirectoryPage,
  type BeaconObserverPage,
  type BeaconPacketDetail,
  type BeaconPacketPage,
  type BeaconPacketSummary,
} from './types'

/** Minimal fetch surface; the global fetch satisfies it and tests stub it. */
export type FetchFn = (
  url: string,
  init?: {signal?: AbortSignal; headers?: Record<string, string>},
) => Promise<Response>

export type BeaconClientConfig = {
  baseUrl: string
  apiKey?: string
  timeoutMs: number
  maxBodyBytes?: number
  fetchFn?: FetchFn
}

export class BeaconHttpError extends Error {
  constructor(
    public status: number,
    public retryAfterSec: number | null,
    message: string,
  ) {
    super(message)
    this.name = 'BeaconHttpError'
  }
}

export class BeaconBodyTooLargeError extends Error {
  constructor(public limit: number) {
    super(`Beacon response exceeded ${limit} bytes`)
    this.name = 'BeaconBodyTooLargeError'
  }
}

const DEFAULT_MAX_BODY = 8 * 1024 * 1024

export type IataFilter = {iatas?: string}

export function createBeaconClient(config: BeaconClientConfig) {
  const base = config.baseUrl.replace(/\/+$/, '')
  const maxBody = config.maxBodyBytes ?? DEFAULT_MAX_BODY
  const fetchFn = config.fetchFn ?? (fetch as FetchFn)
  // Coalesce concurrent identical GETs so overlapping poll loops and the UI
  // never multiply upstream load.
  const inflight = new Map<string, Promise<unknown>>()
  let retryNotBefore = 0

  function url(path: string, params: Record<string, string | number | undefined>): string {
    const query = new URLSearchParams()
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined) query.set(k, String(v))
    }
    const suffix = query.toString()
    return `${base}/api/v1${path}${suffix ? `?${suffix}` : ''}`
  }

  async function readCapped(response: Response): Promise<Buffer> {
    const chunks: Uint8Array[] = []
    let total = 0
    const reader = response.body?.getReader()
    if (!reader) {
      const buf = Buffer.from(await response.arrayBuffer())
      if (buf.length > maxBody) throw new BeaconBodyTooLargeError(maxBody)
      return buf
    }
    for (;;) {
      const {done, value} = await reader.read()
      if (done) break
      total += value.length
      if (total > maxBody) {
        await reader.cancel().catch(() => {})
        throw new BeaconBodyTooLargeError(maxBody)
      }
      chunks.push(value)
    }
    return Buffer.concat(chunks)
  }

  async function get<T>(
    path: string,
    params: Record<string, string | number | undefined>,
    schema: z.ZodType<T>,
  ): Promise<T> {
    const key = `GET ${url(path, params)}`
    const existing = inflight.get(key)
    if (existing) return existing as Promise<T>
    const task = (async () => {
      if (Date.now() < retryNotBefore) {
        throw new BeaconHttpError(
          429,
          Math.ceil((retryNotBefore - Date.now()) / 1000),
          'Beacon rate limit cooldown',
        )
      }
      let response: Response
      try {
        response = await fetchFn(url(path, params), {
          signal: AbortSignal.timeout(config.timeoutMs),
          headers: {
            Accept: 'application/json',
            ...(config.apiKey ? {Authorization: `Bearer ${config.apiKey}`} : {}),
          },
        })
      } catch (e) {
        if (e instanceof DOMException && e.name === 'TimeoutError') {
          throw new BeaconHttpError(0, null, `Beacon request timed out: ${path}`)
        }
        throw e
      }
      if (response.status === 429) {
        const raw = response.headers.get('Retry-After')
        const seconds = raw === null ? NaN : Number(raw)
        const retryAfter = Number.isFinite(seconds)
          ? Math.max(0, seconds)
          : raw
            ? Math.max(0, (Date.parse(raw) - Date.now()) / 1000)
            : NaN
        retryNotBefore = Date.now() + (Number.isFinite(retryAfter) ? retryAfter : 5) * 1000
        throw new BeaconHttpError(
          429,
          Number.isFinite(retryAfter) ? retryAfter : null,
          `Beacon rate limited: ${path}`,
        )
      }
      if (!response.ok) {
        throw new BeaconHttpError(
          response.status,
          null,
          `Beacon request failed: ${path} (${response.status})`,
        )
      }
      if (response.status === 204) return schema.parse(null)
      const body = await readCapped(response)
      return schema.parse(JSON.parse(body.toString('utf8')))
    })()
    inflight.set(key, task)
    try {
      return await task
    } finally {
      inflight.delete(key)
    }
  }

  return {
    getInfo: (): Promise<BeaconInfo> => get('/info', {}, beaconInfoSchema),
    listIatas: () => get('/iatas', {}, z.array(regionSchema).max(256)),
    getIataBorder: (iata: string) =>
      get(
        '/iatas/' + encodeURIComponent(iata) + '/border',
        {},
        z.object({type: z.literal('Feature'), geometry: boundaryGeometrySchema}).nullable(),
      ),
    listPublicChannels: () =>
      get(
        '/channels',
        {hash: '11', keyKnown: 'true', limit: 50},
        z
          .object({
            items: z.array(beaconChannelSchema).max(50),
            hasMore: z.boolean().optional(),
            pagination: z.object({hasMore: z.boolean()}).optional(),
          })
          .transform((page) => ({
            items: page.items,
            hasMore: page.pagination?.hasMore ?? page.hasMore ?? false,
          })),
      ),

    listNodes: (opts: {
      iatas?: string
      neighbors?: boolean
      limit?: number
      pageCursor?: string
      sort?: string
      order?: string
    }): Promise<BeaconNodePage> =>
      get(
        '/nodes',
        {
          iatas: opts.iatas,
          neighbors: opts.neighbors ? 'true' : undefined,
          limit: opts.limit ?? 200,
          pageCursor: opts.pageCursor,
          sort: opts.sort,
          order: opts.order,
        },
        nodePageSchema,
      ),

    /** All node pages up to maxPages; stops early when the server says done. */
    async collectNodes(opts: {
      iatas?: string
      neighbors?: boolean
      maxPages?: number
    }): Promise<BeaconNode[]> {
      const out: BeaconNode[] = []
      let cursor: string | undefined
      const maxPages = opts.maxPages ?? 25
      for (let page = 0; page < maxPages; page++) {
        const res = await this.listNodes({...opts, limit: 500, pageCursor: cursor})
        out.push(...res.items)
        if (!res.hasMore || !res.nextPageCursor) break
        cursor = res.nextPageCursor
      }
      return out
    },

    getNode: (id: string, neighbors = false): Promise<BeaconNode> =>
      get(
        `/nodes/${encodeURIComponent(id)}`,
        neighbors ? {neighbors: 'true'} : {},
        beaconNodeSchema,
      ),

    getNodeNeighbors: (id: string): Promise<BeaconNeighbor[]> =>
      get(
        `/nodes/${encodeURIComponent(id)}/neighbors`,
        {limit: 200},
        z.array(neighborSchema),
      ) as Promise<BeaconNeighbor[]>,

    listPackets: (opts: {
      iatas?: string
      since?: number
      until?: number
      limit?: number
      pageCursor?: string
    }): Promise<BeaconPacketPage> =>
      get(
        '/packets',
        {
          iatas: opts.iatas,
          since: opts.since,
          until: opts.until,
          limit: opts.limit ?? 100,
          pageCursor: opts.pageCursor,
        },
        packetPageSchema,
      ),

    backfill: (
      afterObservationId: number,
      opts: {iatas?: string; limit?: number} = {},
    ): Promise<BeaconPacketSummary[]> =>
      get(
        '/packets/backfill',
        {afterObservationId, iatas: opts.iatas, limit: opts.limit ?? 100},
        z.array(beaconPacketSummarySchema),
      ),

    listObservers: (opts: {
      iatas?: string
      limit?: number
      pageCursor?: string
    }): Promise<BeaconObserverPage> =>
      get(
        '/observers',
        {iatas: opts.iatas, limit: opts.limit ?? 200, pageCursor: opts.pageCursor},
        observerPageSchema,
      ),

    async collectObservers(opts: {iatas?: string; maxPages?: number}): Promise<BeaconObserver[]> {
      const out: BeaconObserver[] = []
      let cursor: string | undefined
      const maxPages = opts.maxPages ?? 10
      for (let page = 0; page < maxPages; page++) {
        const res = await this.listObservers({iatas: opts.iatas, limit: 200, pageCursor: cursor})
        out.push(...res.items)
        if (!res.hasMore || !res.nextPageCursor) break
        cursor = res.nextPageCursor
      }
      return out
    },

    getObserver: (id: string): Promise<BeaconObserver> =>
      get(`/observers/${encodeURIComponent(id)}`, {}, beaconObserverSchema),

    listObserverDirectory: (opts: {iatas?: string; limit?: number; pageCursor?: string}) => {
      const params: Record<string, string | number | undefined> = {
        iatas: opts.iatas,
        limit: opts.limit ?? 200,
        pageCursor: opts.pageCursor,
      }
      return get('/observers/directory', params, observerDirectoryPageSchema)
    },

    async collectObserverDirectory(opts: {
      iatas?: string
      maxPages?: number
    }): Promise<BeaconObserverDirectoryItem[]> {
      const out: BeaconObserverDirectoryItem[] = []
      let cursor: string | undefined
      const maxPages = opts.maxPages ?? 10
      for (let page = 0; page < maxPages; page++) {
        const res: BeaconObserverDirectoryPage = await this.listObserverDirectory({
          iatas: opts.iatas,
          pageCursor: cursor,
        })
        out.push(...res.items)
        if (!res.hasMore || !res.nextPageCursor) break
        cursor = res.nextPageCursor
      }
      return out
    },

    listTopNodes: (iatas: string, since: number) =>
      get(
        '/stats/top-nodes',
        {iatas, since, limit: 20},
        z.object({
          items: z
            .array(
              z.object({
                publicKey: z.string().nullable().optional(),
                nodeId: z.string().nullable().optional(),
                observationCount: z.number().int().nonnegative(),
              }),
            )
            .max(50),
        }),
      ),
    listTopObservers: (iatas: string, since: number) =>
      get(
        '/stats/top-observers',
        {iatas, since, limit: 20},
        z.object({
          items: z
            .array(
              z.object({
                observerId: z.string(),
                observationCount: z.number().int().nonnegative(),
              }),
            )
            .max(50),
        }),
      ),

    getChannel: (id: number) => get('/channels/' + id, {}, beaconChannelSchema),
    listChannelMessages: (id: number, iatas?: string) =>
      get('/channels/' + id + '/messages', {iatas, limit: 50}, beaconChannelMessagesSchema),

    getPacketDetail: (hash: string): Promise<BeaconPacketDetail> =>
      get(`/packets/${encodeURIComponent(hash)}`, {}, beaconPacketDetailSchema),
  }
}

export type BeaconClient = ReturnType<typeof createBeaconClient>
