import { createContext, useContext, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import { Link } from 'react-router-dom'
import remarkGfm from 'remark-gfm'
import { appPath } from '../../lib/ai/appLinks'

/**
 * An AI's answer. What it read (feedback, logs, pasted text) can steer what it writes, and an address can carry
 * that data out: so pictures are never loaded, and a link shows where it really goes before anyone clicks it.
 * Links to App Hub's own pages open inside the app, without a reload.
 */
const MAX_SHOWN = 90

/** The address a link opens; null when it is not a web or mail address. */
export function linkAddress(href: string | undefined): string | null {
  if (!href || !/^(https?:\/\/|mailto:)/i.test(href)) return null
  try { return new URL(href).href } catch { return null }
}

const plain = (node: ReactNode): string => (typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(plain).join('') : '')
const bare = (address: string): string => address.replace(/^mailto:/i, '').replace(/\/$/, '')

/** App Hub's own pages, from appPages; none unless the panel gives them. */
export const AppPages = createContext<string[]>([])

function AnswerLink({ href, children }: { href?: string, children?: ReactNode }) {
  const path = appPath(href, useContext(AppPages))
  if (path) return <Link to={path} className="ai-app-link">{children}</Link>
  const address = linkAddress(href)
  if (!address) return <>{children}</>
  const shown = bare(address)
  return (
    <>
      <a href={address} target="_blank" rel="noopener noreferrer" title={address}>{children}</a>
      {bare(plain(children).trim()) !== shown && <span className="ai-link-to"> ({shown.length > MAX_SHOWN ? `${shown.slice(0, MAX_SHOWN)}…` : shown})</span>}
    </>
  )
}

const COMPONENTS: Components = {
  img: ({ alt, src }) => <span className="ai-no-img">[Ảnh không tải{alt ? `: ${alt}` : ''}]{typeof src === 'string' && src && <code>{src.length > MAX_SHOWN ? `${src.slice(0, MAX_SHOWN)}…` : src}</code>}</span>,
  a: ({ href, children }) => <AnswerLink href={href}>{children}</AnswerLink>,
}
const REMARK = [remarkGfm]

export default function AiMarkdown({ text }: { text: string }) {
  return <ReactMarkdown remarkPlugins={REMARK} components={COMPONENTS}>{text}</ReactMarkdown>
}
