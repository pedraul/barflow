import React, { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import jsQR from 'jsqr'
import { CameraOff, Flashlight, FlashlightOff, ImageUp, X } from 'lucide-react'
import { usePreferences } from '../context/PreferencesContext'

/**
 * Reads a table's QR code with the camera ({ table, businessId, branchId } from its link).
 * Uses the browser's own barcode reader when it has one, otherwise jsQR. When live camera
 * access is not possible (no camera, permission refused, or a page not served securely),
 * the waiter can take a photo of the code instead.
 *
 * Shown full screen like a phone's scanner app: the camera fills the screen with a square
 * viewfinder in the middle, the title and Close at the top, and the photo option (plus the
 * flashlight, on phones that have one) at the bottom. It is drawn straight on the page body:
 * inside a page, the page's opening animation would pin it to the page instead of the screen.
 */

/** The table details in a scanned table QR link, or null when it is not one. */
export function parseTableCode(text) {
  try {
    const url = new URL(String(text || '').trim())
    const table = url.searchParams.get('table')
    if (!table || !/^\d+$/.test(table)) return null
    return {
      table,
      businessId: url.searchParams.get('businessId') || '',
      branchId: url.searchParams.get('branchId') || '',
    }
  } catch {
    return null
  }
}

let nativeDetector = null
async function getNativeDetector() {
  if (nativeDetector !== null) return nativeDetector
  try {
    if ('BarcodeDetector' in window) {
      const formats = await window.BarcodeDetector.getSupportedFormats?.()
      if (!formats || formats.includes('qr_code')) {
        nativeDetector = new window.BarcodeDetector({ formats: ['qr_code'] })
        return nativeDetector
      }
    }
  } catch {
    // fall back to jsQR
  }
  nativeDetector = false
  return nativeDetector
}

/** Reads a QR code from a video frame or an image (canvas is reused). */
async function decode(source, width, height, canvas) {
  const detector = await getNativeDetector()
  if (detector) {
    try {
      const codes = await detector.detect(source)
      if (codes?.length) return codes[0].rawValue
    } catch {
      // try jsQR below
    }
  }
  if (!width || !height) return null
  const scale = Math.min(1, 1024 / Math.max(width, height))
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  context.drawImage(source, 0, 0, canvas.width, canvas.height)
  const image = context.getImageData(0, 0, canvas.width, canvas.height)
  return jsQR(image.data, image.width, image.height, { inversionAttempts: 'attemptBoth' })?.data || null
}

export default function QRScanner({ onResult, onClose, title }) {
  const { t } = usePreferences()
  const videoRef = useRef(null)
  const canvasRef = useRef(null)
  const streamRef = useRef(null)
  const doneRef = useRef(false)
  const [cameraError, setCameraError] = useState('')
  const [starting, setStarting] = useState(true)
  const [photoError, setPhotoError] = useState('')
  const [torchAvailable, setTorchAvailable] = useState(false)
  const [torchOn, setTorchOn] = useState(false)

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
  }, [])

  // Kept in a ref so a new onResult from the parent does not restart the camera.
  const onResultRef = useRef(onResult)
  onResultRef.current = onResult
  const finish = useCallback((text) => {
    if (doneRef.current) return
    doneRef.current = true
    stopCamera()
    try { navigator.vibrate?.(60) } catch { /* no vibration */ }
    onResultRef.current?.(text)
  }, [stopCamera])

  const close = useCallback(() => { stopCamera(); onClose?.() }, [stopCamera, onClose])

  // Full screen: the page behind does not scroll, and Escape closes (computers).
  useEffect(() => {
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (event) => { if (event.key === 'Escape') close() }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = previous
      window.removeEventListener('keydown', onKey)
    }
  }, [close])

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks?.()[0]
    if (!track) return
    try {
      await track.applyConstraints({ advanced: [{ torch: !torchOn }] })
      setTorchOn((on) => !on)
    } catch {
      setTorchAvailable(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    let timer = null
    doneRef.current = false

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError(t('This screen cannot open the camera directly. Take a photo of the QR code instead.'))
        setStarting(false)
        return
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        })
        if (cancelled) { stream.getTracks().forEach((track) => track.stop()); return }
        streamRef.current = stream
        // Flashlight button only on cameras that have one.
        try {
          const capabilities = stream.getVideoTracks()[0]?.getCapabilities?.()
          if (capabilities?.torch) setTorchAvailable(true)
        } catch { /* no flashlight */ }
        const video = videoRef.current
        video.srcObject = stream
        await video.play().catch(() => {})
        setStarting(false)
        const tick = async () => {
          if (cancelled || doneRef.current) return
          if (video.readyState >= 2) {
            const text = await decode(video, video.videoWidth, video.videoHeight, canvasRef.current).catch(() => null)
            if (text && !cancelled) { finish(text); return }
          }
          timer = window.setTimeout(tick, 250)
        }
        tick()
      } catch (error) {
        if (cancelled) return
        setStarting(false)
        setCameraError(error?.name === 'NotAllowedError'
          ? t('Camera access was refused. Allow the camera for this app, or take a photo of the QR code instead.')
          : t('The camera could not be opened. Take a photo of the QR code instead.'))
      }
    }
    start()
    return () => {
      cancelled = true
      if (timer) window.clearTimeout(timer)
      stopCamera()
    }
  }, [finish, stopCamera, t])

  const readPhoto = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setPhotoError('')
    const url = URL.createObjectURL(file)
    try {
      const image = new Image()
      image.src = url
      await image.decode()
      const text = await decode(image, image.naturalWidth, image.naturalHeight, canvasRef.current)
      if (text) finish(text)
      else setPhotoError(t('No QR code was found in that photo. Hold the phone closer and try again.'))
    } catch {
      setPhotoError(t('That photo could not be read. Try again.'))
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  const heading = title || t('Scan table QR code')

  return createPortal(
    <div className="qr-scanner" role="dialog" aria-modal="true" aria-label={heading}>
      <div className="qr-scanner-panel">
        {!cameraError && <video ref={videoRef} className="qr-scanner-video" playsInline muted />}

        <div className="qr-scanner-head">
          <button type="button" className="qr-scanner-round" onClick={close} aria-label={t('Close')} title={t('Close')}>
            <X size={22} aria-hidden="true" />
          </button>
          <strong className="qr-scanner-title">{heading}</strong>
          {torchAvailable ? (
            <button
              type="button"
              className={`qr-scanner-round${torchOn ? ' is-on' : ''}`}
              onClick={toggleTorch}
              aria-pressed={torchOn}
              aria-label={torchOn ? t('Turn the flashlight off') : t('Turn the flashlight on')}
              title={torchOn ? t('Turn the flashlight off') : t('Turn the flashlight on')}
            >
              {torchOn ? <FlashlightOff size={20} aria-hidden="true" /> : <Flashlight size={20} aria-hidden="true" />}
            </button>
          ) : (
            <span className="qr-scanner-round-spacer" aria-hidden="true" />
          )}
        </div>

        <div className="qr-scanner-center">
          {cameraError ? (
            <div className="qr-scanner-nocam">
              <CameraOff size={40} aria-hidden="true" />
              <p>{cameraError}</p>
            </div>
          ) : (
            <div className={`qr-scanner-frame${starting ? ' is-starting' : ''}`} aria-hidden="true">
              <i className="qr-corner qr-corner-tl" />
              <i className="qr-corner qr-corner-tr" />
              <i className="qr-corner qr-corner-bl" />
              <i className="qr-corner qr-corner-br" />
              {!starting && <span className="qr-scanner-line" />}
            </div>
          )}
          {!cameraError && (
            <p className="qr-scanner-hint" aria-live="polite">
              {starting ? t('Opening the camera…') : t('Point the camera at the QR code on the table.')}
            </p>
          )}
          {photoError && <p className="qr-scanner-error" role="alert">{photoError}</p>}
        </div>

        <div className="qr-scanner-foot">
          <label className="qr-scanner-photo">
            <input type="file" accept="image/*" capture="environment" onChange={readPhoto} />
            <ImageUp size={20} aria-hidden="true" />
            <span>{t('Take a photo of the QR code')}</span>
          </label>
        </div>
        <canvas ref={canvasRef} hidden />
      </div>
    </div>,
    document.body
  )
}
