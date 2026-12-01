// The app icon: three stacked sheets (a panel is skin, core, skin) in white on the red tile, with the company's
// oval TAS logo printed on the top sheet. Shapes only, so it needs no font.
// detail: draw the TAS logo on the top sheet. Leave it off below about 64px (sidebar, sign-in, browser tab),
// where the lettering would only smudge; the three sheets carry the icon there.
// shortcut: the oval logo is redrawn by eye from the 83px letterhead copy, replace the paths with the official
// vector artwork when the company supplies it.
export const LOGO_RED = '#D70015'

const S_PATH = 'M51 21.5h-8.75a3.25 3.25 0 0 0 0 6.5h3a3.25 3.25 0 0 1 0 6.5H37'

export default function LogoMark({ detail, red = LOGO_RED, ...props }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" {...props}>
      <path d="M8 38.5l24 12 24-12v5l-24 12-24-12z" fill="#fff" opacity="0.5" />
      <path d="M8 30l24 12 24-12v5L32 47 8 35z" fill="#fff" opacity="0.75" />
      <path d="M32 12l24 12-24 12L8 24z" fill="#fff" />
      {detail && (
        // The flat logo (84 x 50) laid onto the top sheet: across runs up to the right, down runs down to the right.
        <g transform="matrix(0.195 -0.097 0.306 0.153 13.38 24.41)">
          <path fill={red} fillRule="evenodd" d="M50 6a40 23 0 1 0 0 46a40 23 0 1 0 0-46zM53 10.5a36 19.5 0 1 1 0 39a36 19.5 0 1 1 0-39z" />
          <g transform="translate(9 1) scale(1.45 1.04)">
            <g fill="#fff" stroke="#fff" strokeWidth="2.4" strokeLinejoin="round">
              <path d="M1 19h17v5h-3.5v13h-5V24H4.5z" />
              <path d="M19.5 37l5.2-18h4.6l5.2 18h-5l-.8-3.2h-3.4l-.8 3.2z" />
            </g>
            <path d={S_PATH} fill="none" stroke="#fff" strokeWidth="7.4" />
            <path d="M1 19h17v5h-3.5v13h-5V24H4.5z" fill={red} />
            <path d="M19.5 37l5.2-18h4.6l5.2 18h-5l-.8-3.2h-3.4l-.8 3.2zM26.2 29.8h1.6l-.8-3.4z" fillRule="evenodd" fill={red} />
            <path d={S_PATH} fill="none" stroke={red} strokeWidth="5" />
          </g>
        </g>
      )}
    </svg>
  )
}
