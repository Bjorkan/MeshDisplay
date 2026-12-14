import {PNG} from 'pngjs'

const size = 512
const png = new PNG({width: size, height: size})
for (let y = 0; y < size; y++) {
  for (let x = 0; x < size; x++) {
    const height =
      150 + 125 * Math.sin((x / size) * Math.PI * 2) * Math.cos((y / size) * Math.PI * 2)
    const value = height + 32768
    const i = (y * size + x) * 4
    png.data[i] = Math.floor(value / 256)
    png.data[i + 1] = Math.floor(value % 256)
    png.data[i + 2] = Math.floor((value % 1) * 256)
    png.data[i + 3] = 255
  }
}
const tile = new Uint8Array(PNG.sync.write(png))
Bun.serve({
  hostname: '127.0.0.1',
  port: 3001,
  fetch: () => new Response(tile, {headers: {'Content-Type': 'image/png'}}),
})
