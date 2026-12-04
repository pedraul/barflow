// The BarFlow mobile app (the mobile/ folder) runs this same website inside an Android
// WebView. Capacitor injects window.Capacitor there; a normal browser never has it, so
// everything below is a no-op on the website.
//
// A WebView lacks a few browser features the website uses, so the app routes them to
// native Android code (mobile/android/.../BarFlowNativePlugin.java):
//   - window.print()            -> Android print dialog (then fires 'afterprint')
//   - <a download> / jsPDF / XLSX downloads -> saved to the phone's Downloads folder
//   - window.open(...)          -> opens in the app (same site) or the phone's browser

const cap = typeof window !== 'undefined' ? window.Capacitor : undefined

/** True inside the BarFlow Android/iOS app, false in a browser. */
export const isNativeApp = Boolean(cap?.isNativePlatform?.())

/** Platform admins (not business staff). They use the platform admin area, not a business layout. */
export const isPlatformAdminUser = (user) => user?.isPlatformAdmin === true
  || ['platform_admin', 'super_admin'].includes(String(user?.role || '').toLowerCase())

const callNative = (method, options = {}) => cap.nativePromise('BarFlowNative', method, options)

const MIME_TYPES = {
  pdf: 'application/pdf',
  csv: 'text/csv',
  txt: 'text/plain',
  json: 'application/json',
  png: 'image/png',
  jpg: 'image/jpeg',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
}

// Blobs behind object URLs, so a download still works after the page revokes the URL.
const blobsByUrl = new Map()

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '')
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

async function saveDownload(href, fileName) {
  try {
    const blob = blobsByUrl.get(href) || await fetch(href).then((response) => response.blob())
    const name = String(fileName || href.split('/').pop() || 'download').replace(/[\\/:*?"<>|]+/g, '_')
    const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : ''
    const mimeType = blob.type && blob.type !== 'application/octet-stream' ? blob.type : (MIME_TYPES[ext] || 'application/octet-stream')
    await callNative('saveFile', { name, mimeType, data: await blobToBase64(blob) })
  } catch (error) {
    window.alert(`Could not save the file: ${error?.message || error}`)
  }
}

const downloadOf = (anchor) => {
  if (!(anchor instanceof HTMLAnchorElement) || !anchor.hasAttribute('download')) return null
  const href = anchor.href || anchor.getAttribute('href')
  return href ? { href, name: anchor.getAttribute('download') } : null
}

let installed = false

/** Call once at startup. Does nothing outside the mobile app. */
export function setupNativeApp() {
  if (!isNativeApp || installed) return
  installed = true
  document.documentElement.classList.add('is-native-app')

  // Printing: the WebView has no print dialog of its own.
  window.print = () => {
    window.dispatchEvent(new Event('beforeprint'))
    callNative('print', { title: document.title || 'BarFlow' })
      .catch((error) => window.alert(`Could not print: ${error?.message || error}`))
      .finally(() => window.dispatchEvent(new Event('afterprint')))
  }

  // Downloads: remember blobs, and keep object URLs alive long enough to read them.
  const createObjectURL = URL.createObjectURL.bind(URL)
  const revokeObjectURL = URL.revokeObjectURL.bind(URL)
  URL.createObjectURL = (object) => {
    const url = createObjectURL(object)
    if (object instanceof Blob) blobsByUrl.set(url, object)
    return url
  }
  URL.revokeObjectURL = (url) => {
    window.setTimeout(() => {
      blobsByUrl.delete(url)
      revokeObjectURL(url)
    }, 120000)
  }

  // Scripts trigger downloads with a.click() (XLSX, most pages) or
  // a.dispatchEvent(new MouseEvent('click')) (jsPDF), often on a detached link.
  const anchorClick = HTMLAnchorElement.prototype.click
  HTMLAnchorElement.prototype.click = function click() {
    const download = downloadOf(this)
    if (download) return void saveDownload(download.href, download.name)
    return anchorClick.call(this)
  }
  HTMLAnchorElement.prototype.dispatchEvent = function dispatchEvent(event) {
    const download = event?.type === 'click' ? downloadOf(this) : null
    if (download) {
      saveDownload(download.href, download.name)
      return false
    }
    return EventTarget.prototype.dispatchEvent.call(this, event)
  }
  // Download links the user taps directly.
  document.addEventListener('click', (event) => {
    const anchor = event.target instanceof Element ? event.target.closest('a[download]') : null
    const download = downloadOf(anchor)
    if (!download) return
    event.preventDefault()
    event.stopPropagation()
    saveDownload(download.href, download.name)
  }, true)

  // New windows: the app has a single window.
  window.open = (url) => {
    if (!url) return null
    let destination
    try { destination = new URL(String(url), window.location.href) } catch { return null }
    // Same site: open the page in the app. Other sites: the phone's browser.
    window.location.assign(destination.href)
    return null
  }
}
