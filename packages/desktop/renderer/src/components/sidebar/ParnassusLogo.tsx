export function ParnassusLogo() {
  return (
    <picture className="parnassus-logo-pic">
      <img
        src="/logo.png"
        alt="Parnassus"
        className="parnassus-logo parnassus-logo-light"
        draggable={false}
      />
      <img
        src="/logo-dark.png"
        alt=""
        className="parnassus-logo parnassus-logo-dark"
        draggable={false}
        aria-hidden="true"
      />
    </picture>
  )
}
