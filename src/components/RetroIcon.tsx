export type RetroGlyph =
  'labels' | 'settings' | 'regions' | 'play' | 'freeze' | 'close' | 'check' | 'all'

const paths: Record<RetroGlyph, string> = {
  labels: 'M3 4H21V16H11L6 21V16H3ZM7 8H17M7 12H14',
  regions: 'M3 5L9 2L15 5L21 2V19L15 22L9 19L3 22ZM9 2V19M15 5V22',
  settings:
    'M9 2H15L16 5L19 4L22 9L20 12L22 15L19 20L16 19L15 22H9L8 19L5 20L2 15L4 12L2 9L5 4L8 5ZM9 9H15V15H9Z',
  play: 'M7 3L21 12L7 21Z',
  freeze: 'M6 4H10V20H6ZM14 4H18V20H14Z',
  close: 'M5 5L19 19M19 5L5 19',
  check: 'M3 12L9 18L21 6',
  all: 'M3 3H9V9H3ZM15 3H21V9H15ZM3 15H9V21H3ZM15 15H21V21H15Z',
}
export function RetroIcon({name}: {name: RetroGlyph}) {
  return (
    <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true" focusable="false">
      <path
        d={paths[name]}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="miter"
        strokeLinecap="square"
      />
    </svg>
  )
}
