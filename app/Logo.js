// The TAS mark: three bold letters drawn as shapes (no font needed), cut by three thin stripes.
// One drawing for the sidebar, the sign-in page and the generated home-screen icons; app/icon.svg (the browser
// tab) repeats the letter paths without stripes, which would only blur at 16px.
// fill: the letters. cut: the stripe colour, i.e. whatever is behind the mark; omit it for plain letters.
export default function LogoMark({ fill = '#fff', cut, ...props }) {
  return (
    <svg viewBox="4.5 17.5 47.5 21" aria-hidden="true" {...props}>
      <path d="M6 19h12v5h-3.5v13h-5V24H6z" fill={fill} />
      <path d="M19.5 37l5.2-18h4.6l5.2 18h-5l-.8-3.2h-3.4l-.8 3.2zM26.2 29.8h1.6l-.8-3.4z" fillRule="evenodd" fill={fill} />
      <path d="M48.5 21.5h-6.25a3.25 3.25 0 0 0 0 6.5h3a3.25 3.25 0 0 1 0 6.5H37" fill="none" stroke={fill} strokeWidth="5" />
      {cut && (
        <>
          <rect x="4" y="24.9" width="48" height="1.3" fill={cut} />
          <rect x="4" y="28.35" width="48" height="1.3" fill={cut} />
          <rect x="4" y="31.8" width="48" height="1.3" fill={cut} />
        </>
      )}
    </svg>
  )
}
