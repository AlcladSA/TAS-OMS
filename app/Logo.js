// The company logo, redrawn by eye from the 83px letterhead copy: wide TAS letters with a pointed T, inside an oval
// ring that is thick on one side and thin on the other. Shapes only, so it needs no font.
// shortcut: an approximation, replace these paths with the official vector artwork when the company supplies it.
// One drawing for the sidebar, the sign-in page and the generated home-screen icons; app/icon.svg (the browser tab)
// shows the ring with only the T, because three letters in an oval are unreadable at 16px.
// color: the logo. bg: what it sits on (used to break the ring behind the letters).
export const LOGO_RED = '#D8231B'

const LETTERS = (
  <>
    <path d="M1 19h17v5h-3.5v13h-5V24H4.5z" />
    <path d="M19.5 37l5.2-18h4.6l5.2 18h-5l-.8-3.2h-3.4l-.8 3.2zM26.2 29.8h1.6l-.8-3.4z" fillRule="evenodd" />
    <path d="M51 21.5h-8.75a3.25 3.25 0 0 0 0 6.5h3a3.25 3.25 0 0 1 0 6.5H37" fill="none" strokeWidth="5" />
  </>
)

export default function LogoMark({ color = LOGO_RED, bg = '#fff', ...props }) {
  return (
    <svg viewBox="8 4 84 50" aria-hidden="true" {...props}>
      <path fill={color} fillRule="evenodd" d="M50 6a40 23 0 1 0 0 46a40 23 0 1 0 0-46zM53 10.5a36 19.5 0 1 1 0 39a36 19.5 0 1 1 0-39z" />
      <g transform="translate(9 1) scale(1.45 1.04)">
        <g fill={bg} stroke={bg} strokeWidth="2.4" strokeLinejoin="round">{LETTERS}</g>
        <g fill={color} stroke={color} strokeWidth="0">{LETTERS}</g>
        <path d="M51 21.5h-8.75a3.25 3.25 0 0 0 0 6.5h3a3.25 3.25 0 0 1 0 6.5H37" fill="none" stroke={bg} strokeWidth="7.4" />
        <path d="M51 21.5h-8.75a3.25 3.25 0 0 0 0 6.5h3a3.25 3.25 0 0 1 0 6.5H37" fill="none" stroke={color} strokeWidth="5" />
      </g>
    </svg>
  )
}
