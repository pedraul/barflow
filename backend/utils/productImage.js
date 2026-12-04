import http from 'http'
import https from 'https'
import dns from 'dns'
import net from 'net'
import { createHash } from 'crypto'

// Product pictures are kept in the database as data URLs, so every screen (website, app,
// customer QR menu) shows them without depending on another website. A picture given as a
// web link is downloaded once and stored the same way: copied links often stop working
// (search-result pages, expiring social-media links, sites that block other sites).

const MAX_DOWNLOAD_BYTES = 10 * 1024 * 1024
const MAX_STORED_BYTES = 2 * 1024 * 1024
const TIMEOUT_MS = 15000
const MAX_REDIRECTS = 5
const BROWSER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'

const USE_CHOOSE_IMAGE = 'Save the picture to your phone or computer and use "Choose image" instead.'
const MESSAGES = {
  notLink: `The picture must be a web link (starting with https://) or a chosen image. ${USE_CHOOSE_IMAGE}`,
  deviceOnly: `That picture link only works on the device it was copied from. ${USE_CHOOSE_IMAGE}`,
  notPicture: `That link opens a web page, not a picture. Open the picture itself and use "Copy image address", or ${USE_CHOOSE_IMAGE.charAt(0).toLowerCase()}${USE_CHOOSE_IMAGE.slice(1)}`,
  tooLarge: `That picture is too large to store (over 2 MB). ${USE_CHOOSE_IMAGE} It is made smaller automatically.`,
  heic: `That picture is in iPhone HEIC format, which browsers cannot show. ${USE_CHOOSE_IMAGE}`,
  notFound: `There is no picture at that link (the site says it was not found). Use another link, or ${USE_CHOOSE_IMAGE.charAt(0).toLowerCase()}${USE_CHOOSE_IMAGE.slice(1)}`,
  download: (reason) => `Could not download a picture from that link (${reason}). ${USE_CHOOSE_IMAGE}`,
}

// `soft`: the link could not be checked (the site refused the server, was slow, or the
// picture is big), but a browser may still show it, so the link is kept as given instead of
// stopping the item from being saved. Other errors mean the link can never show a picture.
export class ProductImageError extends Error {
  constructor(message, { soft = false } = {}) {
    super(message)
    this.statusCode = 400
    this.soft = soft
  }
}

function isPrivateAddress(address) {
  const value = String(address || '').toLowerCase()
  if (net.isIPv4(value)) {
    const [a, b] = value.split('.').map(Number)
    return a === 0 || a === 10 || a === 127 || a >= 224
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
  }
  if (value.startsWith('::ffff:')) return isPrivateAddress(value.slice(7))
  return value === '::' || value === '::1' || value.startsWith('fc') || value.startsWith('fd') || value.startsWith('fe80')
}

// DNS lookup that refuses private and local addresses, so a picture link cannot reach the
// server's own network. Used for every connection, including redirects.
function publicOnlyLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error)
    if (!addresses.length || addresses.some((item) => isPrivateAddress(item.address))) {
      return callback(new ProductImageError(MESSAGES.download('it points to a private address')))
    }
    if (options?.all) return callback(null, addresses)
    return callback(null, addresses[0].address, addresses[0].family)
  })
}

function download(link, redirectsLeft = MAX_REDIRECTS) {
  return new Promise((resolve, reject) => {
    let url
    try {
      url = new URL(link)
    } catch {
      return reject(new ProductImageError(MESSAGES.notLink))
    }
    if (!['http:', 'https:'].includes(url.protocol)) return reject(new ProductImageError(MESSAGES.notLink))
    const host = url.hostname.replace(/^\[|\]$/g, '')
    if (net.isIP(host) && isPrivateAddress(host)) {
      return reject(new ProductImageError(MESSAGES.download('it points to a private address')))
    }

    const client = url.protocol === 'https:' ? https : http
    const request = client.get(url, {
      lookup: publicOnlyLookup,
      timeout: TIMEOUT_MS,
      headers: {
        'User-Agent': BROWSER_AGENT,
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        'Accept-Language': 'en',
      },
    }, (response) => {
      const status = response.statusCode || 0
      if (status >= 300 && status < 400 && response.headers.location) {
        response.resume()
        if (!redirectsLeft) return reject(new ProductImageError(MESSAGES.download('too many redirects'), { soft: true }))
        return resolve(download(new URL(response.headers.location, url).href, redirectsLeft - 1))
      }
      if (status === 404 || status === 410) {
        response.resume()
        return reject(new ProductImageError(MESSAGES.notFound))
      }
      if (status !== 200) {
        response.resume()
        return reject(new ProductImageError(MESSAGES.download(`the site answered ${status}`), { soft: true }))
      }
      const chunks = []
      let size = 0
      response.on('data', (chunk) => {
        size += chunk.length
        if (size > MAX_DOWNLOAD_BYTES) {
          request.destroy(new ProductImageError(MESSAGES.tooLarge, { soft: true }))
          return
        }
        chunks.push(chunk)
      })
      response.on('end', () => resolve({
        buffer: Buffer.concat(chunks),
        type: String(response.headers['content-type'] || '').toLowerCase(),
        url: url.href,
      }))
      response.on('error', reject)
    })
    request.on('timeout', () => request.destroy(new ProductImageError(MESSAGES.download('the site took too long to answer'), { soft: true })))
    request.on('error', reject)
  })
}

// Google and Bing image-search links are pages around the picture; the picture's own address
// is inside the link.
function unwrapSearchLink(link) {
  try {
    const url = new URL(link)
    const host = url.hostname.toLowerCase()
    if (/(^|\.)google\.[a-z.]+$/.test(host)) {
      if (url.pathname === '/imgres' && url.searchParams.get('imgurl')) return url.searchParams.get('imgurl')
      if (url.pathname === '/url' && (url.searchParams.get('url') || url.searchParams.get('q'))) {
        return url.searchParams.get('url') || url.searchParams.get('q')
      }
    }
    if (/(^|\.)bing\.com$/.test(host) && url.searchParams.get('mediaurl')) return url.searchParams.get('mediaurl')
  } catch {
    // not a valid link: download() reports it
  }
  return link
}

// The picture a web page advertises for itself (shop and social-media pages set these).
function findPagePicture(html, pageUrl) {
  const patterns = [
    /<meta[^>]+(?:property|name)=["'](?:og:image(?::secure_url|:url)?|twitter:image(?::src)?)["'][^>]*content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:image(?::secure_url|:url)?|twitter:image(?::src)?)["']/i,
    /<link[^>]+rel=["']image_src["'][^>]*href=["']([^"']+)["']/i,
  ]
  for (const pattern of patterns) {
    const match = html.match(pattern)
    if (match) {
      try {
        return new URL(match[1].replace(/&amp;/g, '&'), pageUrl).href
      } catch {
        // ignore a broken address
      }
    }
  }
  return null
}

// The picture format, read from the file's first bytes rather than trusting the site.
function pictureType(buffer, declaredType) {
  const b = buffer
  if (b.length < 12) return null
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (b.subarray(0, 6).toString('latin1') === 'GIF87a' || b.subarray(0, 6).toString('latin1') === 'GIF89a') return 'image/gif'
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp'
  if (b.subarray(4, 8).toString('latin1') === 'ftyp') {
    const brand = b.subarray(8, 12).toString('latin1')
    if (brand === 'avif' || brand === 'avis') return 'image/avif'
    if (['heic', 'heix', 'hevc', 'mif1', 'msf1'].includes(brand)) return 'image/heic'
  }
  if (b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp'
  if (b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0) return 'image/x-icon'
  const start = b.subarray(0, 1024).toString('utf8').trimStart().toLowerCase()
  if ((declaredType.includes('svg') || start.startsWith('<?xml') || start.startsWith('<svg')) && b.toString('utf8').toLowerCase().includes('<svg')) {
    return 'image/svg+xml'
  }
  return null
}

function toDataUrl(file) {
  const type = pictureType(file.buffer, file.type)
  if (!type) return null
  if (type === 'image/heic') throw new ProductImageError(MESSAGES.heic)
  if (file.buffer.length > MAX_STORED_BYTES) throw new ProductImageError(MESSAGES.tooLarge, { soft: true })
  return `data:${type};base64,${file.buffer.toString('base64')}`
}

// Turns what the manager gave as a product picture into what is stored: '' for none, a
// chosen image (data URL) as it is, and a web link as a downloaded copy of the picture. A
// link that cannot be checked is kept as it is. Throws ProductImageError (status 400) with a
// message the manager can act on only for links that can never show a picture.
export async function storeProductImage(value) {
  const text = String(value ?? '').trim()
  if (!text) return ''
  if (/^data:image\//i.test(text)) return text
  if (/^(blob|file|content|filesystem):/i.test(text)) throw new ProductImageError(MESSAGES.deviceOnly)
  // "www.site.com/picture.jpg" typed without https://
  const link = /^www\.[^\s/]+\.[a-z]{2,}/i.test(text) ? `https://${text}` : text
  if (!/^https?:\/\/[^\s]+$/i.test(link)) throw new ProductImageError(MESSAGES.notLink)
  const direct = unwrapSearchLink(link)

  try {
    let file = await download(direct)
    let stored = toDataUrl(file)
    if (!stored && file.type.includes('html')) {
      const picture = findPagePicture(file.buffer.subarray(0, 1024 * 1024).toString('utf8'), file.url)
      if (picture) {
        file = await download(picture)
        stored = toDataUrl(file)
      }
    }
    if (!stored) throw new ProductImageError(MESSAGES.notPicture)
    return stored
  } catch (error) {
    if (error instanceof ProductImageError && !error.soft) throw error
    if (error?.code === 'ENOTFOUND') throw new ProductImageError(MESSAGES.download('the site was not found'))
    // Could not check it from the server (refused, slow, unreachable or big): keep the link.
    return direct
  }
}

// Fingerprint of a stored picture, kept in products.image_version (null for a web link or
// no picture). Same value as substr(md5(image_url), 1, 12) in SQL.
export function pictureVersion(image) {
  const text = String(image || '')
  return text.startsWith('data:') ? createHash('md5').update(text).digest('hex').slice(0, 12) : null
}

// SQL for a product's picture in lists and menus. A stored picture can be up to 2 MB and
// lists are reloaded every few seconds, so they carry a short reference to it instead
// ('stored:<product id>:<fingerprint>', turned into an address by pictureAddress). A web
// link is sent as it is. `alias` is the products table's alias in the query ('' for none).
export function productPictureSql(alias = 'p') {
  const p = alias ? `${alias}.` : ''
  return `CASE WHEN ${p}image_version IS NOT NULL THEN 'stored:' || ${p}id || ':' || ${p}image_version ELSE ${p}image_url END`
}

const STORED_REFERENCE = /^stored:([0-9a-f-]{36}):([0-9a-f]+)$/i

// What a screen puts in <img src>: the stored picture's address on this server
// (GET /api/products/:id/image, cached by browsers), or the web link as given.
export function pictureAddress(req, value) {
  const text = String(value || '')
  const match = STORED_REFERENCE.exec(text)
  if (!match) return text
  const protocol = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim()
  return `${protocol}://${req.get('host')}/api/products/${match[1]}/image?v=${match[2]}`
}

// The product whose picture a value points to, when it is one of this server's picture
// addresses (an edited item sends back the address of the picture it already has).
export function ownPictureProductId(value) {
  try {
    const match = /^\/api\/products\/([0-9a-f-]{36})\/image$/i.exec(new URL(String(value || '').trim()).pathname)
    return match ? match[1] : null
  } catch {
    return null
  }
}

// The picture file inside a stored picture (data URL), or null.
export function readStoredPicture(image) {
  const text = String(image || '')
  const match = /^data:(image\/[\w.+-]+)((?:;[^;,]*)*),/i.exec(text)
  if (!match) return null
  const body = text.slice(match[0].length)
  try {
    const buffer = /;base64$/i.test(match[2]) ? Buffer.from(body, 'base64') : Buffer.from(decodeURIComponent(body))
    return { type: match[1].toLowerCase(), buffer }
  } catch {
    return null
  }
}

// Runs in the background at server start:
// 1. every stored picture gets its fingerprint (pictures copied in from another database
//    arrive without one), so lists send its address instead of the picture;
// 2. items saved earlier with a web link get a stored copy, so their pictures show again.
//    Links that cannot be downloaded are left as they are.
export async function repairProductImages(runQuery) {
  const fingerprint = `CASE WHEN image_url LIKE 'data:%' THEN substr(md5(image_url), 1, 12) END`
  const { rowCount } = await runQuery(
    `UPDATE products SET image_version = ${fingerprint} WHERE image_version IS DISTINCT FROM ${fingerprint}`
  )
  if (rowCount) console.log(`Product pictures: updated the fingerprint of ${rowCount} item(s).`)

  const { rows } = await runQuery(`SELECT id, image_url FROM products WHERE image_url ~* '^https?://'`)
  if (!rows.length) return
  const results = new Map()
  let stored = 0
  for (const row of rows) {
    if (!results.has(row.image_url)) {
      results.set(row.image_url, await storeProductImage(row.image_url).catch(() => null))
    }
    const copy = results.get(row.image_url)
    if (!copy || !copy.startsWith('data:')) continue
    await runQuery(
      'UPDATE products SET image_url = $1, image_version = $2 WHERE id = $3 AND image_url = $4',
      [copy, pictureVersion(copy), row.id, row.image_url]
    )
    stored += 1
  }
  console.log(`Product pictures: stored a copy for ${stored} of ${rows.length} item(s) saved with a web link.`)
}
