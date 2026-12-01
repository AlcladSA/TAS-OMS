import { ImageResponse } from 'next/og'
import LogoMark, { LOGO_BG } from './Logo'

// iPhone / iPad home-screen icon: the favicon (app/icon.svg) drawn at 180px. iOS rounds the corners itself.
export const size = { width: 180, height: 180 }
export const contentType = 'image/png'

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundImage: LOGO_BG }}>
        <LogoMark width="172" height="172" />
      </div>
    ),
    size,
  )
}
