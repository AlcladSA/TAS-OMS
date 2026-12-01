import { ImageResponse } from 'next/og'
import LogoMark, { LOGO_BG } from '../Logo'

// Home-screen icons for the installed app (app/manifest.js): /pwa-icon?s=192|512 (&v=N only breaks the year-long cache when the logo changes). Full-bleed red with the
// TAS mark inside the middle 60%, so Android's round/squircle masks never cut it.
export function GET(req) {
  const s = new URL(req.url).searchParams.get('s') === '512' ? 512 : 192
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundImage: LOGO_BG }}>
        <LogoMark width={s * 0.78} height={s * 0.78} />
      </div>
    ),
    { width: s, height: s, headers: { 'cache-control': 'public, max-age=31536000, immutable' } },
  )
}
