import { ImageResponse } from 'next/og'
import LogoMark from './Logo'

// iPhone / iPad home-screen icon: the favicon (app/icon.svg) drawn at 180px. iOS rounds the corners itself.
export const size = { width: 180, height: 180 }
export const contentType = 'image/png'

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#D70015' }}>
        <LogoMark width="136" height="60" cut="#D70015" />
      </div>
    ),
    size,
  )
}
