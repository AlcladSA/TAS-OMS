// The app icon, in the style of the company's other app: three stacked sheets with soft rounded corners on a red
// gradient tile, and TAS printed in red across the top sheet. Shapes only, so it needs no font.
// The letters are the wide TAS of the company logo with its pointed T (redrawn by eye from the 83px letterhead
// copy; the oval ring is left out because it closes up at icon sizes).
// The tile itself (gradient, corner radius) belongs to whoever places the mark: LOGO_BG is that gradient.
export const LOGO_BG = 'linear-gradient(145deg, #F4505A 0%, #D70015 55%, #B00010 100%)'

// One sheet is a diamond seen from above; a round stroke of its own colour softens the corners.
// Plain <path>s on purpose: the icon generator (next/og) does not run components placed inside an <svg>.
const SHEET = 'M32 10.5L58 23.5 32 36.5 6 23.5z'

export default function LogoMark({ ink = '#D70015', ...props }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" {...props}>
      <path d={SHEET} transform="translate(0 17)" fill="#FF9AA2" stroke="#FF9AA2" strokeWidth="3" strokeLinejoin="round" />
      <path d={SHEET} transform="translate(0 8.5)" fill="#FFCDD1" stroke="#FFCDD1" strokeWidth="3" strokeLinejoin="round" />
      <path d={SHEET} fill="#fff" stroke="#fff" strokeWidth="3" strokeLinejoin="round" />
      {/* TAS laid flat on the top sheet: across runs up to the right, down runs down to the right */}
      <g transform="matrix(0.43 -0.215 0.56 0.28 5.14 21.25)" fill={ink}>
        <path d="M1 19h17v5h-3.5v13h-5V24H4.5z" />
        <path d="M19.5 37l5.2-18h4.6l5.2 18h-5l-.8-3.2h-3.4l-.8 3.2zM26.2 29.8h1.6l-.8-3.4z" fillRule="evenodd" />
        <path d="M51 21.5h-8.75a3.25 3.25 0 0 0 0 6.5h3a3.25 3.25 0 0 1 0 6.5H37" fill="none" stroke={ink} strokeWidth="5" />
      </g>
    </svg>
  )
}
