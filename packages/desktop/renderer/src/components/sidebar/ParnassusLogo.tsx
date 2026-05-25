export function ParnassusLogo() {
  return (
    <picture className="parnassus-logo-pic">
      <img
        src="/logo.svg"
        alt="Parnassus"
        className="parnassus-logo parnassus-logo-light"
        draggable={false}
      />
      <img
        src="/logo-dark.svg"
        alt=""
        className="parnassus-logo parnassus-logo-dark"
        draggable={false}
        aria-hidden="true"
      />
    </picture>
  )
}
