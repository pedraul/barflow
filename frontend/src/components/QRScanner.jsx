import React, { useCallback, useEffect, useRef, useState } from 'react'
import jsQR from 'jsqr'
import { usePreferences } from '../context/PreferencesContext'

/**
 * Reads a table's QR code with the camera ({ table, businessId, branchId } from its link).
 * Uses the browser's own barcode reader when it has one, otherwise jsQR. When live camera
 * access is not possible (no camera, permission refused, or a page not served securely),
 * the waiter can take a photo of the code instead.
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
    onResultRef.current?.(text)
  }, [stopCamera])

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

  return (
    <div className="qr-scanner" role="dialog" aria-modal="true" aria-label={title || t('Scan table QR code')}>
      <div className="qr-scanner-panel">
        <div className="qr-scanner-head">
          <strong>{title || t('Scan table QR code')}</strong>
          <button type="button" className="qr-scanner-close" onClick={() => { stopCamera(); onClose?.() }} aria-label={t('Close')}>✕</button>
        </div>
        {!cameraError && (
          <div className="qr-scanner-view">
            <video ref={videoRef} playsInline muted />
            <span className="qr-scanner-frame" aria-hidden="true" />
            {starting && <span className="qr-scanner-status">{t('Opening the camera…')}</span>}
          </div>
        )}
        {cameraError && <p className="qr-scanner-note">{cameraError}</p>}
        <p className="qr-scanner-hint">{t('Point the camera at the QR code on the table.')}</p>
        <label className="qr-scanner-photo">
          <input type="file" accept="image/*" capture="environment" onChange={readPhoto} />
          {t('Take a photo of the QR code')}
        </label>
        {photoError && <p className="qr-scanner-error" role="alert">{photoError}</p>}
        <canvas ref={canvasRef} hidden />
      </div>
    </div>
  )
}
