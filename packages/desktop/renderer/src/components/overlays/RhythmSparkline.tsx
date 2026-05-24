const RHYTHM_PATH =
  'M0,50 C30,50 50,45 70,38 S110,22 130,18 S170,8 200,6 S240,18 270,34 S300,46 320,50'

export function RhythmSparkline() {
  return (
    <svg
      viewBox="0 0 320 60"
      preserveAspectRatio="none"
      className="rhythm-svg"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="rhythm-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--brand)" stopOpacity="0.28" />
          <stop offset="100%" stopColor="var(--brand)" stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <path d={`${RHYTHM_PATH} L320,60 L0,60 Z`} fill="url(#rhythm-fill)" />
      <path
        d={RHYTHM_PATH}
        stroke="var(--brand)"
        strokeWidth="1.6"
        fill="none"
        strokeLinecap="round"
      />
      <circle cx="200" cy="6" r="6" fill="var(--brand)" opacity="0.22" />
      <circle cx="200" cy="6" r="3" fill="var(--brand)" />
    </svg>
  )
}
