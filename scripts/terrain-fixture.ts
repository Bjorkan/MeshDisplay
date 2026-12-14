import {terrainTile, vectorTile, WORLD, type Tile} from './visual-world'

const vectorMax = 14
const port = 3001
const host = '127.0.0.1'

function parseTile(path: string): (Tile & {ext: string}) | null {
  const m = path.match(/^\/(\d{1,2})\/(\d{1,5})\/(\d{1,5})\.(png|pbf)$/)
  if (!m) return null
  const [, zs, xs, ys, ext] = m
  const [z, x, y] = [zs, xs, ys].map(Number)
  return z <= (ext === 'pbf' ? vectorMax : 15) && x < 2 ** z && y < 2 ** z ? {z, x, y, ext} : null
}

Bun.serve({
  hostname: host,
  port,
  fetch(req) {
    const {pathname} = new URL(req.url)
    if (pathname === '/tilejson')
      return Response.json({
        tilejson: '3.0.0',
        name: WORLD.id,
        attribution: 'Original synthetic MeshDisplay fixture, not real geography',
        minzoom: 0,
        maxzoom: vectorMax,
        tiles: ['http://' + host + ':' + port + '/{z}/{x}/{y}.pbf'],
      })
    const tile = parseTile(pathname)
    if (!tile) return new Response('Unknown fixture tile', {status: 404})
    return tile.ext === 'png'
      ? new Response(new Uint8Array(terrainTile(tile)), {headers: {'Content-Type': 'image/png'}})
      : new Response(new Uint8Array(vectorTile(tile)), {
          headers: {'Content-Type': 'application/x-protobuf'},
        })
  },
})
