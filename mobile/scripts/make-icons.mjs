// Generates the Android app icons and launch-screen logo from assets/barflow-logo.png.
// Run `npm run icons` after replacing the logo, then `npm run apk`.
//
// The logo is a dark rounded tile on a white page, so the white corners are cut away and
// the tile is placed on a matching navy background. Phones crop icons to different shapes
// (circle, squircle, rounded square), so the tile is sized to stay whole inside any of them.
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const mobileDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const LOGO = path.join(mobileDir, 'assets', 'barflow-logo.png')
const RES = path.join(mobileDir, 'android', 'app', 'src', 'main', 'res')

const BACKGROUND = '#030919' // the logo's navy edge colour
const CORNER_RADIUS = 0.215 // the logo tile's corner radius, as a share of its width
const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 }

const svg = (size, shape) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">${shape}</svg>`)

/** The logo tile at `size` px with its white corners made transparent. */
async function tile(size) {
  const inset = Math.max(1, Math.round(size * 0.008)) // stay clear of the white edge
  const radius = Math.round(size * CORNER_RADIUS)
  const mask = svg(size, `<rect x="${inset}" y="${inset}" width="${size - 2 * inset}" height="${size - 2 * inset}" rx="${radius}" fill="#fff"/>`)
  return sharp(LOGO).resize(size, size).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer()
}

/** A `size` px square: optional navy circle, the tile centred at `tileSize`, optional circle crop. */
async function icon(size, tileSize, { circle = false } = {}) {
  const layers = []
  if (circle) layers.push({ input: svg(size, `<circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="${BACKGROUND}"/>`) })
  layers.push({ input: await tile(tileSize), gravity: 'centre' })
  let image = sharp({ create: { width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(layers)
  if (circle) {
    image = sharp(await image.png().toBuffer())
      .composite([{ input: svg(size, `<circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="#fff"/>`), blend: 'dest-in' }])
  }
  return image.png({ compressionLevel: 9 }).toBuffer()
}

async function write(dir, name, buffer) {
  mkdirSync(path.join(RES, dir), { recursive: true })
  writeFileSync(path.join(RES, dir, name), buffer)
}

for (const [density, scale] of Object.entries(DENSITIES)) {
  const px = (dp) => Math.round(dp * scale)
  // Adaptive icon (Android 8+): 108dp layer, 72dp visible; the tile (66dp) fits any mask.
  await write(`mipmap-${density}`, 'ic_launcher_foreground.png', await icon(px(108), px(66)))
  // Older launchers: square and round 48dp icons.
  await write(`mipmap-${density}`, 'ic_launcher.png', await icon(px(48), px(46)))
  await write(`mipmap-${density}`, 'ic_launcher_round.png', await icon(px(48), px(44), { circle: true }))
  // Launch screen (Android 12 style): 288dp canvas, shown inside a 192dp circle.
  await write(`drawable-${density}`, 'barflow_splash_icon.png', await icon(px(288), px(176)))
}

writeFileSync(path.join(RES, 'values', 'ic_launcher_background.xml'), `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">${BACKGROUND}</color>
</resources>
`)
for (const name of ['ic_launcher', 'ic_launcher_round']) {
  writeFileSync(path.join(RES, 'mipmap-anydpi-v26', `${name}.xml`), `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>
`)
}
console.log('Icons and launch screen generated from assets/barflow-logo.png')
