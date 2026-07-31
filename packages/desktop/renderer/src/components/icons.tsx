import type { PropsWithChildren, SVGProps } from 'react'

export type IconProps = Omit<SVGProps<SVGSVGElement>, 'children'> & { size?: number }

const Ic = ({ children, size = 16, ...p }: PropsWithChildren<IconProps>) => (
  <svg
    viewBox="0 0 16 16"
    width={size}
    height={size}
    fill="none"
    stroke="currentColor"
    strokeLinecap="round"
    strokeLinejoin="round"
    xmlns="http://www.w3.org/2000/svg"
    {...p}
  >
    {children}
  </svg>
)

const Ic24 = ({ children, size = 16, ...p }: PropsWithChildren<IconProps>) => (
  <svg
    viewBox="0 0 24 24"
    width={size}
    height={size}
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    xmlns="http://www.w3.org/2000/svg"
    {...p}
  >
    {children}
  </svg>
)

export const IconSidebarLeft = (p: IconProps) => (
  <Ic {...p}>
    <rect x="1.75" y="1.75" width="12.5" height="12.5" rx="2.25" strokeWidth="1.35" />
    <line x1="5.75" y1="2.5" x2="5.75" y2="13.5" strokeWidth="1.35" />
  </Ic>
)

export const IconSearch = (p: IconProps) => (
  <Ic {...p}>
    <circle cx="7.2" cy="7.2" r="4.2" strokeWidth="1.35" />
    <line x1="10.4" y1="10.4" x2="13.8" y2="13.8" strokeWidth="1.35" />
  </Ic>
)

export const IconInfo = (p: IconProps) => (
  <Ic {...p}>
    <circle cx="8" cy="8" r="6" strokeWidth="1.35" />
    <circle cx="8" cy="5" r=".8" fill="currentColor" stroke="none" />
    <line x1="8" y1="7.6" x2="8" y2="11.2" strokeWidth="1.5" />
  </Ic>
)

export const IconPlus = (p: IconProps) => (
  <Ic {...p}>
    <line x1="8" y1="3" x2="8" y2="13" strokeWidth="1.4" />
    <line x1="3" y1="8" x2="13" y2="8" strokeWidth="1.4" />
  </Ic>
)

export const IconX = (p: IconProps) => (
  <Ic {...p}>
    <line x1="4.5" y1="4.5" x2="11.5" y2="11.5" strokeWidth="1.4" />
    <line x1="11.5" y1="4.5" x2="4.5" y2="11.5" strokeWidth="1.4" />
  </Ic>
)

export const IconTrash = (p: IconProps) => (
  <Ic {...p}>
    <path d="M3 4.5h10" strokeWidth="1.35" />
    <path d="M6.5 4.5V3a1 1 0 0 1 1-1h1a1 1 0 0 1 1 1v1.5" strokeWidth="1.35" />
    <path d="M4.5 4.5l.5 8.5a1.2 1.2 0 0 0 1.2 1h3.6a1.2 1.2 0 0 0 1.2-1l.5-8.5" strokeWidth="1.35" />
    <line x1="7" y1="7" x2="7" y2="11.5" strokeWidth="1.25" />
    <line x1="9" y1="7" x2="9" y2="11.5" strokeWidth="1.25" />
  </Ic>
)

export const IconMinus = (p: IconProps) => (
  <Ic {...p}>
    <line x1="3.5" y1="8" x2="12.5" y2="8" strokeWidth="1.4" />
  </Ic>
)

export const IconMaximize = (p: IconProps) => (
  <Ic {...p}>
    <rect x="3" y="3" width="10" height="10" rx="1.5" strokeWidth="1.35" />
  </Ic>
)

export const IconRestore = (p: IconProps) => (
  <Ic {...p}>
    <path d="M6.5 3.5h5a1 1 0 0 1 1 1v5" strokeWidth="1.35" />
    <rect x="3.5" y="6.5" width="6" height="6" rx="1" strokeWidth="1.35" />
  </Ic>
)

export const IconBook = (p: IconProps) => (
  <Ic {...p}>
    <path d="M3.5 2.5C3.5 2.5 5.2 2 8 2s4.5.5 4.5.5v11C12.5 13 10.8 12.5 8 12.5s-4.5.5-4.5.5V2.5Z" strokeWidth="1.35" />
    <line x1="8" y1="2.1" x2="8" y2="12.4" strokeWidth="1.35" />
  </Ic>
)

export const IconSettings = (p: IconProps) => (
  <Ic {...p}>
    <circle cx="8" cy="8" r="2.4" strokeWidth="1.35" />
    <path d="M8 1.5V3M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" strokeWidth="1.35" />
  </Ic>
)

export const IconCog = (p: IconProps) => (
  <Ic24 {...p}>
    <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.09a2 2 0 0 1 1 1.74v.5a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.38a2 2 0 0 0-.73-2.73l-.15-.09a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2Z" />
    <circle cx="12" cy="12" r="3" />
  </Ic24>
)

export const IconRoute = (p: IconProps) => (
  <Ic24 {...p}>
    <circle cx="6" cy="5" r="2" />
    <circle cx="18" cy="19" r="2" />
    <path d="M6 7v8a4 4 0 0 0 4 4h6M18 17V9a4 4 0 0 0-4-4h-2" />
  </Ic24>
)

export const IconSparkles = (p: IconProps) => (
  <Ic24 {...p}>
    <path d="m12 3 1.2 4.1L17 9l-3.8 1.9L12 15l-1.2-4.1L7 9l3.8-1.9L12 3Z" />
    <path d="m18.5 14 .7 2.3 2.3.7-2.3.7-.7 2.3-.7-2.3-2.3-.7 2.3-.7.7-2.3Z" />
  </Ic24>
)

export const IconTerminalSquare = (p: IconProps) => (
  <Ic24 {...p}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="m7 9 3 3-3 3M13 15h4" />
  </Ic24>
)

export const IconBookshelf = (p: IconProps) => (
  <Ic24 {...p}>
    <rect x="3" y="5" width="5" height="15" rx="1" />
    <rect x="9.5" y="3.5" width="5" height="16.5" rx="1" />
    <rect x="16" y="6" width="5" height="14" rx="1" />
  </Ic24>
)

export const IconChevronDown = (p: IconProps) => (
  <Ic {...p}>
    <polyline points="4,6.5 8,10.5 12,6.5" strokeWidth="1.4" />
  </Ic>
)

export const IconChevronRight = (p: IconProps) => (
  <Ic {...p}>
    <polyline points="6.5,4 10.5,8 6.5,12" strokeWidth="1.4" />
  </Ic>
)

export const IconFileText = (p: IconProps) => (
  <Ic {...p}>
    <path d="M4.5 1.5h5L12 4v10.5H4.5z" strokeWidth="1.35" />
    <polyline points="9.5,1.5 9.5,4 12,4" strokeWidth="1.35" />
    <line x1="6.2" y1="7" x2="10" y2="7" strokeWidth="1.35" />
    <line x1="6.2" y1="9.5" x2="10" y2="9.5" strokeWidth="1.35" />
    <line x1="6.2" y1="12" x2="8.2" y2="12" strokeWidth="1.35" />
  </Ic>
)

export const IconGitBranch = (p: IconProps) => (
  <Ic {...p}>
    <circle cx="4.5" cy="3.5" r="1.5" strokeWidth="1.35" />
    <circle cx="4.5" cy="12.5" r="1.5" strokeWidth="1.35" />
    <circle cx="11.5" cy="5.5" r="1.5" strokeWidth="1.35" />
    <line x1="4.5" y1="5" x2="4.5" y2="11" strokeWidth="1.35" />
    <path d="M4.5 5C4.5 3 11.5 3 11.5 5.5" strokeWidth="1.35" />
  </Ic>
)

export const IconExternalLink = (p: IconProps) => (
  <Ic {...p}>
    <path d="M7 3H3.5A1.5 1.5 0 0 0 2 4.5v8A1.5 1.5 0 0 0 3.5 14h8A1.5 1.5 0 0 0 13 12.5V9" strokeWidth="1.35" />
    <polyline points="9.5,2 14,2 14,6.5" strokeWidth="1.35" />
    <line x1="14" y1="2" x2="8.5" y2="7.5" strokeWidth="1.35" />
  </Ic>
)

export const IconSparkle = (p: IconProps) => (
  <Ic {...p}>
    <path d="M8 2l1.2 3.6L13 8l-3.8 2.4L8 14l-1.2-3.6L3 8l3.8-2.4Z" strokeWidth="1.35" />
  </Ic>
)

export const IconArrowUp = (p: IconProps) => (
  <Ic {...p}>
    <polyline points="4,7.5 8,3.5 12,7.5" strokeWidth="1.5" />
    <line x1="8" y1="3.5" x2="8" y2="13" strokeWidth="1.5" />
  </Ic>
)

export const IconArrowDown = (p: IconProps) => (
  <Ic {...p}>
    <polyline points="4,8.5 8,12.5 12,8.5" strokeWidth="1.5" />
    <line x1="8" y1="12.5" x2="8" y2="3" strokeWidth="1.5" />
  </Ic>
)

export const IconSquare = (p: IconProps) => (
  <Ic {...p}>
    <rect x="4" y="4" width="8" height="8" rx="1" fill="currentColor" stroke="none" />
  </Ic>
)

export const IconCheck = (p: IconProps) => (
  <Ic {...p}>
    <polyline points="3,8.5 6.5,12 13,4.5" strokeWidth="1.6" />
  </Ic>
)

// Undo / redo — curved arrow with a hooked tail (lucide-style, 16 viewBox).
export const IconUndo = (p: IconProps) => (
  <Ic {...p}>
    <polyline points="6,9.5 2.5,6 6,2.5" strokeWidth="1.3" />
    <path d="M2.5 6H9.5a3.7 3.7 0 0 1 0 7.4H7" strokeWidth="1.3" />
  </Ic>
)

export const IconRedo = (p: IconProps) => (
  <Ic {...p}>
    <polyline points="10,9.5 13.5,6 10,2.5" strokeWidth="1.3" />
    <path d="M13.5 6H6.5a3.7 3.7 0 0 0 0 7.4H9" strokeWidth="1.3" />
  </Ic>
)

// Revise glyph — the user's loop+pen mark (filled, 85 viewBox). Intentionally
// richer than the line set; lives on the solid Revise CTA where it reads well.
export const IconRevise = ({ size = 16, ...p }: IconProps) => (
  <svg
    viewBox="0 0 85 85"
    width={size}
    height={size}
    fill="currentColor"
    xmlns="http://www.w3.org/2000/svg"
    {...p}
  >
    <path d="m34.6 7.6c-2.7 0.3-4.8 0.8-6.3 1.3-6.9 2.1-13.9 6.5-18.7 12.6-1.2 1.6-2.4 3.3-3.3 5.1l-0.4 0.7c-0.6 1.3-1.2 2.6-1.7 3.9-0.3 1-0.7 2.1-1 3.2-0.4 1.2-0.6 2.5-0.9 4.7-0.5 3.4-0.6 7.3 0.1 11.3 0.3 1.8 0.6 3.4 1.2 5.1l0.8 2.6 1.2 2.9c0.6 1.2 1.3 2.4 2 3.6 3.2 5.1 7.9 10.1 15.5 14 1.5 0.7 3.1 1.3 4.7 1.9 5.7 1.7 11.6 2.4 18 1.4 1.8-0.3 4.4-0.9 6.1-1.4 1.9-0.7 3.7-1.3 5.4-2.2 5.9-2.9 11.3-7.5 15.1-14.2l1.1-2.2 1.1-2.8c0.4-1.2 0.8-2.4 1.1-3.6 0.6-2.3 1.2-4.6 1.4-7.8h1.2c1.5 0 2.2-1.4 1.2-2.5l-6.5-6.6c-0.6-0.6-0.9-0.7-1.3-0.6-0.4 0-0.6 0.1-1.1 0.6l-6.8 6.6c-0.8 0.9-0.3 2.4 1.1 2.4h1.1c-0.3 2.6-0.9 5.2-1.5 6.6-2.2 6.1-6.6 11.2-12 14.1-1.1 0.6-2.3 1.2-3.5 1.6l-1.8 0.6c-0.6 0.2-2.1 0.6-3.8 0.8-4 0.6-7.8 0.3-11-0.5-1-0.3-1.8-0.6-2.7-0.9-1.1-0.4-2.1-0.9-3.1-1.4-4.3-2.2-8.2-5.9-10.8-10.8l-0.9-2-0.8-1.9c-0.4-1.3-0.8-2.6-1-3.9-0.7-3.7-0.7-7.4 0.3-11.3 0.3-1 0.5-2 0.9-3.1l0.6-1.3c0.6-1.3 1.3-2.6 2.1-3.7 2.7-3.9 6.6-7.4 11.1-9.5 1.6-0.8 3.6-1.5 5.8-2.1l2.5-0.4c1.3-0.1 2.1-0.6 3-1.6 1.5-1.5 1.8-4.8 0.3-6.9-1.1-1.4-2.6-2.5-5.1-2.4z" />
    <path d="m66.9 9.1-30.6 30.5 9.8 9.7 30.9-30.4-10.1-9.8z" />
    <path d="m34.6 41.9-5.7 12.7c-0.5 1.3 0.7 2.6 2.2 2l12.6-5.5-9.1-9.2z" />
    <path d="m78.9 3c-2.5-1-5.4-0.6-7.2 1.1l-2.7 2.9 9.9 9.9 2.7-2.7c1.8-1.8 2.3-4.8 1.2-7.2-0.6-1.8-2.2-3.3-3.9-4z" />
  </svg>
)

// Eye glyph (lucide-style, 24 viewBox — audit layer toggle).
export const IconEye = ({ size = 16, ...p }: IconProps) => (
  <svg
    viewBox="0 0 24 24"
    width={size}
    height={size}
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    xmlns="http://www.w3.org/2000/svg"
    {...p}
  >
    <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
)

// Floppy-disk "save" glyph (lucide-style, 16 viewBox).
export const IconSave = (p: IconProps) => (
  <Ic {...p}>
    <path
      d="M12.67 14H3.33A1.33 1.33 0 0 1 2 12.67V3.33A1.33 1.33 0 0 1 3.33 2h7.34L14 5.33v7.34A1.33 1.33 0 0 1 12.67 14Z"
      strokeWidth="1.3"
    />
    <path d="M11.33 14V8.67H4.67V14" strokeWidth="1.3" />
    <path d="M4.67 2v3.33H10" strokeWidth="1.3" />
  </Ic>
)

export const IconSidebarRight = (p: IconProps) => (
  <Ic {...p}>
    <rect x="1.75" y="1.75" width="12.5" height="12.5" rx="2.25" strokeWidth="1.35" />
    <line x1="10.25" y1="2.5" x2="10.25" y2="13.5" strokeWidth="1.35" />
  </Ic>
)

export const IconFolder = (p: IconProps) => (
  <Ic {...p}>
    <path d="M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4.5z" strokeWidth="1.3" />
  </Ic>
)

export const IconHexagon = (p: IconProps) => (
  <Ic {...p}>
    <path d="M8 1.5l5.5 3.25v6.5L8 14.5l-5.5-3.25v-6.5z" strokeWidth="1.35" />
  </Ic>
)

export const IconTerminal = (p: IconProps) => (
  <Ic {...p}>
    <polyline points="3.5,5 6.5,8 3.5,11" strokeWidth="1.55" />
    <line x1="8" y1="11.5" x2="13" y2="11.5" strokeWidth="1.55" />
  </Ic>
)

export const IconWand = (p: IconProps) => (
  <Ic {...p}>
    <line x1="11" y1="3" x2="13" y2="5" strokeWidth="1.4" />
    <path d="M2 13l9-9 2 2-9 9z" strokeWidth="1.35" />
    <line x1="9.5" y1="2.2" x2="10" y2="2.8" strokeWidth="1.4" />
    <line x1="13.5" y1="6.5" x2="14" y2="7" strokeWidth="1.4" />
  </Ic>
)

export const IconImport = (p: IconProps) => (
  <Ic {...p}>
    <path d="M3 10v3a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-3" strokeWidth="1.35" />
    <polyline points="5,7.5 8,10.5 11,7.5" strokeWidth="1.35" />
    <line x1="8" y1="2" x2="8" y2="10.5" strokeWidth="1.35" />
  </Ic>
)

export const IconTrending = (p: IconProps) => (
  <Ic {...p}>
    <polyline points="2,12 5.5,8.5 8,10.5 11.5,5.5 14,3" strokeWidth="1.4" />
    <polyline points="10.5,3 14,3 14,6.5" strokeWidth="1.4" />
  </Ic>
)

export const IconActivity = (p: IconProps) => (
  <Ic {...p}>
    <polyline points="1.5,8.5 4,8.5 6,3 10,13 12,8.5 14.5,8.5" strokeWidth="1.4" />
  </Ic>
)

export const IconCopy = (p: IconProps) => (
  <Ic {...p}>
    <rect x="4.5" y="3" width="8.5" height="10" rx="1.2" strokeWidth="1.3" />
    <path d="M2.5 11.5V2.5a1 1 0 0 1 1-1H10" strokeWidth="1.3" />
  </Ic>
)

export const IconRetry = (p: IconProps) => (
  <Ic {...p}>
    <path d="M14 8a6 6 0 1 1-1.76-4.24" strokeWidth="1.35" />
    <polyline points="14,1.5 14,4.5 11,4.5" strokeWidth="1.35" />
  </Ic>
)

export const IconPlay = (p: IconProps) => (
  <Ic {...p}>
    <polygon points="5.5,3 12,8 5.5,13" strokeWidth="1.35" />
  </Ic>
)

// A ~270° arc loader. Rotate it with CSS (`.ow-spin`) to animate.
export const IconSpinner = (p: IconProps) => (
  <Ic {...p}>
    <path d="M8 1.75a6.25 6.25 0 1 1-6.13 5" strokeWidth="1.35" />
  </Ic>
)

export const IconEdit = (p: IconProps) => (
  <Ic {...p}>
    <path d="M11 2.5l2.5 2.5L5 13.5l-3 .5.5-3z" strokeWidth="1.3" />
  </Ic>
)

export const IconStar = ({ filled, ...p }: IconProps & { filled?: boolean }) => (
  <Ic {...p}>
    <path
      d="M8 1.7l1.78 3.6 3.97.58-2.87 2.8.68 3.96L8 11.95 4.46 12.7l.68-3.96L2.27 5.94l3.97-.58z"
      strokeWidth="1.3"
      fill={filled ? "currentColor" : "none"}
    />
  </Ic>
)

export const IconRewind = (p: IconProps) => (
  <Ic {...p}>
    <polygon points="13,2.5 6,8 13,13.5" strokeWidth="1.3" />
    <line x1="3" y1="2.5" x2="3" y2="13.5" strokeWidth="1.5" />
  </Ic>
)

export const IconSideChat = (p: IconProps) => (
  <Ic {...p}>
    <path d="M2 4a1 1 0 0 1 1-1h5.5a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5L2.5 11V4z" strokeWidth="1.3" />
    <path d="M10.5 7H13a1 1 0 0 1 1 1v3.5l-2-1.3h-1.5a1 1 0 0 1-1-1V9.5" strokeWidth="1.3" />
  </Ic>
)

export const IconShield = (p: IconProps) => (
  <Ic {...p}>
    <path d="M8 1.5L3 3.5v4.5c0 3 2 5 5 6.5 3-1.5 5-3.5 5-6.5V3.5l-5-2z" strokeWidth="1.3" />
  </Ic>
)

export const IconUser = (p: IconProps) => (
  <Ic {...p}>
    <circle cx="8" cy="5.5" r="2.5" strokeWidth="1.3" />
    <path d="M3 14c0-3 2.5-5 5-5s5 2 5 5" strokeWidth="1.3" />
  </Ic>
)

export const IconTool = (p: IconProps) => (
  <Ic {...p}>
    <path d="M10 1.5L14.5 6l-1.5 1.5-4.5-4.5 1.5-1.5z" strokeWidth="1.3" />
    <path d="M9 3L2 10v3.5h3.5L12.5 6.5" strokeWidth="1.3" />
  </Ic>
)

export const IconWorkflow = (p: IconProps) => (
  <Ic {...p}>
    <rect x="2" y="2" width="4" height="4" rx="0.8" strokeWidth="1.3" />
    <rect x="10" y="2" width="4" height="4" rx="0.8" strokeWidth="1.3" />
    <rect x="6" y="10" width="4" height="4" rx="0.8" strokeWidth="1.3" />
    <path d="M4 6v2a2 2 0 0 0 2 2M12 6v2a2 2 0 0 1-2 2" strokeWidth="1.3" />
  </Ic>
)

export const IconDiff = (p: IconProps) => (
  <Ic {...p}>
    <path d="M4.5 1.5h5L12 4v10.5H4.5z" strokeWidth="1.3" />
    <polyline points="9.5,1.5 9.5,4 12,4" strokeWidth="1.3" />
    <line x1="8" y1="6.5" x2="8" y2="10.5" strokeWidth="1.4" />
    <line x1="6" y1="8.5" x2="10" y2="8.5" strokeWidth="1.4" />
    <line x1="6" y1="12.5" x2="10" y2="12.5" strokeWidth="1.4" />
  </Ic>
)

export const IconQuote = (p: IconProps) => (
  <Ic {...p}>
    <path d="M3 9V6.5C3 5 4 4 5.5 4v1.5C5 5.5 4.5 6 4.5 6.5v.2H6V9H3z" fill="currentColor" stroke="none" />
    <path d="M8.5 9V6.5C8.5 5 9.5 4 11 4v1.5c-0.5 0-1 0.5-1 1v.2h1.5V9H8.5z" fill="currentColor" stroke="none" />
  </Ic>
)

export const IconPaperclip = (p: IconProps) => (
  <Ic {...p}>
    <path d="M11 4l-5.5 5.5a1.8 1.8 0 0 0 2.6 2.6L13 7a3 3 0 0 0-4.3-4.3L2.8 8.7" strokeWidth="1.35" />
  </Ic>
)

export const IconHistory = (p: IconProps) => (
  <Ic {...p}>
    <path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9" strokeWidth="1.35" />
    <polyline points="2,2 2,5 5,5" strokeWidth="1.35" />
    <polyline points="8,5 8,8 10.5,9.5" strokeWidth="1.35" />
  </Ic>
)

export const IconPin = (p: IconProps) => (
  <Ic {...p}>
    <line x1="8" y1="11" x2="8" y2="15" strokeWidth="1.35" />
    <path d="M4 11h8V9.5L10 6.5V3.5H6v3L4 9.5V11Z" strokeWidth="1.35" />
  </Ic>
)

export function IconChevron({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="6 4 10 8 6 12" />
    </svg>
  )
}

export const IconTarget = (p: IconProps) => (
  <Ic {...p}>
    <circle cx="8" cy="8" r="6" strokeWidth="1.35" />
    <circle cx="8" cy="8" r="3" strokeWidth="1.35" />
    <circle cx="8" cy="8" r="0.7" fill="currentColor" stroke="none" />
  </Ic>
)

export const IconLock = (p: IconProps) => (
  <Ic {...p}>
    <rect x="3" y="7" width="10" height="6.5" rx="1.6" strokeWidth="1.35" />
    <path d="M5.2 7V5.2a2.8 2.8 0 0 1 5.6 0V7" strokeWidth="1.35" />
  </Ic>
)

export const IconClock = (p: IconProps) => (
  <Ic {...p}>
    <circle cx="8" cy="8" r="6" strokeWidth="1.35" />
    <path d="M8 4.6V8l2.4 1.5" strokeWidth="1.35" />
  </Ic>
)

export const IconAlertTriangle = (p: IconProps) => (
  <Ic {...p}>
    <path d="M7 2.8 1.9 12a1.3 1.3 0 0 0 1.1 2h10a1.3 1.3 0 0 0 1.1-2L9 2.8a1.2 1.2 0 0 0-2 0z" strokeWidth="1.35" />
    <line x1="8" y1="6.3" x2="8" y2="9.4" strokeWidth="1.35" />
    <circle cx="8" cy="11.4" r="0.2" fill="currentColor" stroke="currentColor" strokeWidth="0.7" />
  </Ic>
)

export const IconSort = (p: IconProps) => (
  <Ic {...p}>
    <path d="M2 4h12M4 8h8M6 12h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </Ic>
)

export const IconLibrary = (p: IconProps) => (
  <Ic {...p}>
    <path d="M3.5 2.5h9v11h-8a1 1 0 0 0-1 1v-12Z" strokeWidth="1.35" />
    <path d="M5.5 2.5v11" strokeWidth="1.35" />
    <path d="M4.5 13.5h8" strokeWidth="1.35" />
  </Ic>
)
