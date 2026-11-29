import { useEffect, useState } from 'react'
import QRCode from 'qrcode'

interface QrCodeProps {
  value: string
  size?: number
  className?: string
  darkColor?: string
  lightColor?: string
}

interface QrState {
  key: string
  dataUrl: string | null
  failed: boolean
}

export default function QrCode({
  value,
  size = 180,
  className = '',
  darkColor = '#0B0B0A',
  lightColor = '#F2E9D7',
}: QrCodeProps) {
  const trimmed = value.trim()
  const requestKey = `${trimmed}|${size}|${darkColor}|${lightColor}`
  const [qrState, setQrState] = useState<QrState>({
    key: '',
    dataUrl: null,
    failed: false,
  })

  useEffect(() => {
    if (!trimmed) return

    let cancelled = false

    QRCode.toDataURL(trimmed, {
      width: size * 2,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {
        dark: darkColor,
        light: lightColor,
      },
    })
      .then((url) => {
        if (!cancelled) {
          setQrState({ key: requestKey, dataUrl: url, failed: false })
        }
      })
      .catch(() => {
        if (!cancelled) {
          setQrState({ key: requestKey, dataUrl: null, failed: true })
        }
      })

    return () => {
      cancelled = true
    }
  }, [trimmed, size, darkColor, lightColor, requestKey])

  if (!trimmed || (qrState.key === requestKey && qrState.failed)) {
    return (
      <div
        className={`flex items-center justify-center border border-[#C5A15A]/40 bg-[#0B0B0A] text-center text-[10px] font-mono uppercase tracking-wider text-[#A7A095] ${className}`}
        style={{ width: size, height: size }}
      >
        QR Unavailable
      </div>
    )
  }

  if (qrState.key !== requestKey || !qrState.dataUrl) {
    return (
      <div
        className={`animate-pulse border border-[#C5A15A]/30 bg-[#191816] ${className}`}
        style={{ width: size, height: size }}
        aria-label="Generating QR code"
      />
    )
  }

  return (
    <img
      src={qrState.dataUrl}
      alt={`QR code for ticket ${trimmed}`}
      width={size}
      height={size}
      className={`block select-none ${className}`}
      style={{ width: size, height: size }}
      draggable={false}
    />
  )
}
