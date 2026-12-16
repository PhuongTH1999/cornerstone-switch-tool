import type { ReactNode } from 'react'

const svg = (size: number, body: ReactNode, className?: string, strokeWidth = 1.8) => (
  <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{body}</svg>
)

export const LaptopIcon = () => svg(18, <><rect x="4" y="5" width="16" height="11" rx="1.5" /><path d="M2 19.5h20" /></>, 'navbar-icon')
export const RefreshIcon = () => svg(16, <path d="M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6" />)
export const DoneIcon = () => svg(14, <path d="m5 12 5 5L20 7" />, undefined, 2.6)
