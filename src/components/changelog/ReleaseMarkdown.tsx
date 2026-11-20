import ReactMarkdown from 'react-markdown'
import type { Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import type { Options as HighlightOptions } from 'rehype-highlight'
import { HIGHLIGHT_ALIASES, HIGHLIGHT_LANGUAGES } from '../../lib/codeHighlight'

/** Ngôn ngữ lạ hoặc không ghi ngôn ngữ thì hiện code thường, không đoán */
const highlightOptions: HighlightOptions = { languages: HIGHLIGHT_LANGUAGES, aliases: HIGHLIGHT_ALIASES, detect: false }

type HeadingTag = 'h2' | 'h3' | 'h4' | 'h5' | 'h6'

/** `#`/`##` trong nội dung thành `h<base>`, `###` thấp hơn một bậc... để nằm dưới tiêu đề tài liệu */
const headingFor = (depth: number, base: number): HeadingTag =>
  `h${Math.min(6, Math.max(base, depth + base - 2))}` as HeadingTag

const buildComponents = (headingBase: number): Components => {
  const heading = (depth: number): Components['h1'] =>
    function Heading({ node: _node, ...props }) {
      const Tag = headingFor(depth, headingBase)
      return <Tag {...props} />
    }
  return {
    h1: heading(1),
    h2: heading(2),
    h3: heading(3),
    h4: heading(4),
    h5: heading(5),
    h6: heading(6),
    // Nội dung do ai cũng sửa được: link ngoài mở tab mới, không gửi referrer
    a({ node: _node, href, children, ...props }) {
      const external = href ? /^https?:\/\//i.test(href) : false
      return (
        <a href={href} {...props} {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
          {children}
        </a>
      )
    },
    table({ node: _node, children, ...props }) {
      return <div className="changelog-table-wrap"><table {...props}>{children}</table></div>
    },
    // Checklist cho người đọc tự đánh dấu khi làm theo; chỉ trên trang đang mở, không lưu lên server
    input({ node: _node, type, checked, disabled: _disabled, ...props }) {
      if (type !== 'checkbox') return <input type={type} {...props} />
      return <input type="checkbox" defaultChecked={checked} title="Đánh dấu để theo dõi khi làm, không được lưu" {...props} />
    },
  }
}

const componentsByBase = new Map<number, Components>()
const componentsFor = (base: number) => {
  if (!componentsByBase.has(base)) componentsByBase.set(base, buildComponents(base))
  return componentsByBase.get(base)!
}

interface Props {
  children: string
  className?: string
  /** Cấp HTML của heading `##` trong nội dung (mặc định 2 = giữ nguyên) */
  headingBase?: number
}

/**
 * Hiển thị release notes dạng GFM (bảng, checklist, code block có tô màu).
 * Không bật raw HTML: thẻ HTML trong nội dung hiện dạng chữ, link đi qua urlTransform mặc định của react-markdown.
 */
export default function ReleaseMarkdown({ children, className = '', headingBase = 2 }: Props) {
  return (
    <div className={`markdown-body changelog-md ${className}`.trim()}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[[rehypeHighlight, highlightOptions]]} components={componentsFor(headingBase)}>
        {children}
      </ReactMarkdown>
    </div>
  )
}
