import { ParnassusLogo } from '@muses/desktop'

// Logo SVGs carry only a viewBox (no intrinsic w/h); headless chromium can't
// derive a size, so set BOTH dimensions (viewBox 150:122.5 ≈ 1.22 aspect).
// The running app derives this from the viewBox automatically.
export const Default = () => (
  <>
    <style>{`.parnassus-logo{width:54px;height:44px}`}</style>
    <ParnassusLogo />
  </>
)
export const Large = () => (
  <>
    <style>{`.parnassus-logo{width:88px;height:72px}`}</style>
    <ParnassusLogo />
  </>
)
