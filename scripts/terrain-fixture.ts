import {
  fixtureTerrainTile,
  fixtureTileJson,
  fixtureVectorTile,
  geographyFixture,
} from './geography-fixture'

export function serveFixture(request: Request) {
  const url = new URL(request.url)
  if (url.pathname === '/tilejson.json') return Response.json(fixtureTileJson(url.origin))
  if (url.pathname === '/fixture.json') return Response.json(geographyFixture)
  const png = /^\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(url.pathname)
  const pbf = /^\/vectors\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(url.pathname)
  const match = png ?? pbf
  if (match) {
    const [z, x, y] = match.slice(1).map(Number)
    const maxZoom = png ? geographyFixture.terrainMaxZoom : geographyFixture.vectorMaxZoom
    if (z <= maxZoom && x < 2 ** z && y < 2 ** z) {
      const data = png ? fixtureTerrainTile(z, x, y) : fixtureVectorTile(z, x, y)
      return new Response(new Uint8Array(data), {
        headers: {'Content-Type': png ? 'image/png' : 'application/vnd.mapbox-vector-tile'},
      })
    }
  }
  return new Response('Unknown fixture resource', {status: 404})
}

if (import.meta.main) {
  Bun.serve({
    hostname: '127.0.0.1',
    port: Number(process.env.FIXTURE_PORT ?? 3001),
    fetch: serveFixture,
  })
}
