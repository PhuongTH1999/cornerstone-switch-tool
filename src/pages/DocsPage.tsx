import { request } from '../lib/http'
import { Suspense, lazy, useState, useEffect, isValidElement } from 'react'
import type { ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import ReactMarkdown from 'react-markdown'
import type { Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { docFiles, type DocFile } from '../lib/docsList'
import SDUIDocExample from '../components/SDUIDocExample'
import '../styles/docs.scss'
import '../styles/sdui-preview.scss'

/** Tab ChangeLog kèm bộ tô màu code chỉ tải khi mở tab */
const ChangelogView = lazy(() => import('../components/ChangelogView'))

const textOf = (node: ReactNode): string =>
  Array.isArray(node) ? node.map(textOf).join('') : isValidElement(node) ? textOf((node.props as { children?: ReactNode }).children) : typeof node === 'string' || typeof node === 'number' ? String(node) : ''

/** Slug giống GitHub để link mục lục dạng #1-native--native nhảy đúng heading */
const slugify = (text: string) => text.toLowerCase().trim().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s/g, '-')

const heading = (Tag: 'h2' | 'h3' | 'h4'): Components['h2'] =>
  function Heading({ node: _node, children, ...props }) {
    return <Tag id={slugify(textOf(children))} {...props}>{children}</Tag>
  }

/** Khối ```sdui trong markdown được vẽ thành preview SDUI thay vì hiện JSON */
const markdownComponents: Components = {
  // Tiêu đề trang đã hiện ở thanh trên (theo tên trong mục lục), bỏ H1 của file để không lặp
  h1: () => null,
  h2: heading('h2'),
  h3: heading('h3'),
  h4: heading('h4'),
  // Link tương đối kiểu ../android/... trỏ vào repo nguồn, không mở được trong tool: hiện dạng code
  a({ node: _node, href, children, ...props }) {
    if (href?.startsWith('../')) return <code>{children}</code>
    return <a href={href} {...props}>{children}</a>
  },
  pre({ node, children, ...props }) {
    const code = node?.children[0]
    if (code?.type === 'element' && code.tagName === 'code' && String(code.properties.className ?? '').split(/[\s,]+/).includes('language-sdui')) {
      return <SDUIDocExample source={code.children.map(child => child.type === 'text' ? child.value : '').join('')} />
    }
    return <pre {...props}>{children}</pre>
  },
}

export default function DocsPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [content, setContent] = useState('')
  const [loading, setLoading] = useState(false)
  // Tài liệu đang mở nằm trên địa chỉ, nên link từ chỗ khác (vd. câu trả lời của AI) đổi được khi trang đang mở
  const linkedDoc = searchParams.get('doc')
  const selectedDoc = docFiles.some(d => d.name === linkedDoc) ? linkedDoc! : 'introduction'
  const setSelectedDoc = (doc: string) => { if (doc !== selectedDoc) setSearchParams({ doc }) }
  const [sidebarOpen, setSidebarOpen] = useState(false)

  useEffect(() => {
    let left = false
    const loadDoc = async () => {
      const doc = docFiles.find(d => d.name === selectedDoc)
      if (doc?.remote) {
        // Nội dung do component riêng tự fetch từ API
        setContent('')
        setLoading(false)
        return
      }

      setLoading(true)
      try {
        if (doc?.path) {
          const response = await request(`/docs/${doc.path}`)
          const text = await response.text()
          if (!left) setContent(text)
        }
      } catch (error) {
        if (left) return
        setContent('# Error loading document\n\nFailed to load the documentation file.')
        console.error(error)
      } finally {
        if (!left) setLoading(false)
      }
    }

    loadDoc()
    return () => { left = true }
  }, [selectedDoc])

  const currentDoc = docFiles.find(d => d.name === selectedDoc)
  const groupedDocs = docFiles.reduce((acc, doc) => {
    if (!acc[doc.category]) acc[doc.category] = []
    acc[doc.category].push(doc)
    return acc
  }, {} as Record<string, DocFile[]>)

  return (
    <div className="docs-container">

      <div className="docs-body">
        <aside className={`docs-sidebar ${sidebarOpen ? 'open' : ''}`} aria-label="Mục lục tài liệu">
          <div className="docs-sidebar-header">
            <h3>Tài liệu</h3>
            <button type="button" className="icon-btn sidebar-close-btn" onClick={() => setSidebarOpen(false)} aria-label="Đóng mục lục">×</button>
          </div>

          <div className="docs-nav">
            {Object.entries(groupedDocs).map(([category, docs]) => (
              <div key={category} className="docs-category">
                <div className="docs-category-title">{category}</div>
                <div className="docs-links">
                  {docs.map(doc => (
                    <button
                      key={doc.name}
                      className={`docs-link ${selectedDoc === doc.name ? 'active' : ''}`}
                      aria-current={selectedDoc === doc.name ? 'page' : undefined}
                      onClick={() => {
                        // Bấm lại tab đang mở (vd. đang xem chi tiết một version) thì về trang đầu của tab
                        if (doc.remote && doc.name === selectedDoc) setSearchParams({ doc: doc.name })
                        setSelectedDoc(doc.name)
                        setSidebarOpen(false)
                      }}
                    >
                      {doc.title}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </aside>

        {sidebarOpen && <div className="docs-sidebar-backdrop" onClick={() => setSidebarOpen(false)} />}

        <main className="docs-main">
          <div className="docs-header">
            <button type="button" className="icon-btn docs-menu-btn" onClick={() => setSidebarOpen(!sidebarOpen)} aria-label="Mở mục lục" aria-expanded={sidebarOpen}>☰</button>
            <div className="docs-heading">
              <h1>{currentDoc?.title}</h1>
              {currentDoc && <p className="docs-audience">Dành cho: {currentDoc.audience}</p>}
            </div>
          </div>

          <div className="docs-content">
            {currentDoc?.remote ? (
              <Suspense fallback={<div className="docs-loading">Đang tải changelog...</div>}>
                <ChangelogView />
              </Suspense>
            ) : loading ? (
              <div className="docs-loading" role="status">Đang tải…</div>
            ) : (
              <div className="markdown-body">
                <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{content}</ReactMarkdown>
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  )
}
