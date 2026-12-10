import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { usePackageVersions } from '../hooks/usePackageVersions'
import '../styles/introduction.scss'
import Icon, { type IconName } from '../components/Icon'

interface FormatItem {
  name: string
  desc: string
  /** Ảnh mẫu trong /assets/<folder>/<file>; không có thì chưa có ảnh xem trước */
  file?: string
  folder?: string
}

const METRICS_URL = 'https://app-graf.mservice.io/d/ff33e19b-572b-49bf-8b16-7c9f93acd844'

const TOOLS: { to: string, icon: IconName, title: string, desc: string }[] = [
  { to: '/cornerstone/docs?doc=integration-overview', icon: 'plug', title: 'Tích hợp', desc: 'Chọn cách tích hợp cho Mini App, màn hình native hoặc KMM: props, ví dụ, version tương thích.' },
  { to: '/cornerstone/tools', icon: 'flow', title: 'Flow rules', desc: 'Chọn native hay React Native theo platform, thiết bị, version. Có simulator để thử.' },
  { to: '/cornerstone/docs?doc=api', icon: 'json', title: 'API lấy layout', desc: 'Request mẫu và ý nghĩa từng trường khi lấy nội dung của một vị trí.' },
  { to: '/cornerstone/dev-tools', icon: 'devtools', title: 'Dev Tools', desc: 'Sinh snippet tích hợp và kiểm tra vì sao một layout có hoặc không render.' },
  { to: '/cornerstone/docs?doc=changelog', icon: 'history', title: 'ChangeLog', desc: 'Mỗi version thay đổi gì và service cần làm gì để nâng cấp.' },
  { to: '/cornerstone/tools?tab=plugin', icon: 'plugin', title: 'Figma plugin', desc: 'Đóng gói plugin theo platform flavor thành file ZIP.' },
]

const BENEFITS: { icon: IconName, title: string, desc: string }[] = [
  { icon: 'bolt', title: 'Tăng performance', desc: 'Render native components thay vì React Native.' },
  { icon: 'link', title: 'Truy cập trực tiếp API', desc: 'Kết nối thẳng đến hệ thống mà không cần lớp trung gian.' },
  { icon: 'shield', title: 'Ổn định và ít crash', desc: 'So với các giải pháp web-based.' },
  { icon: 'package', title: 'Giảm bundle JS', desc: 'Chuyển phần rendering sang native.' },
]

const WIDGET_TYPES: FormatItem[] = [
  { name: 'Collection Block', desc: 'Nhóm block', file: 'template_collection_block.png', folder: 'widget' },
  { name: 'Rating Widget', desc: 'Đánh giá sao', file: 'template_rating.png', folder: 'widget' },
  { name: 'Progress Widget', desc: 'Thanh tiến độ', file: 'template_progress.png', folder: 'widget' },
  { name: 'Image Widget', desc: 'Hiển thị ảnh', file: 'template_image.png', folder: 'widget' },
  { name: 'Engage Widget', desc: 'Tương tác người dùng', file: 'template_engage.png', folder: 'widget' },
  { name: 'Info Activation', desc: 'Lời nhắc hành động', file: 'template_info_activation.png', folder: 'widget' },
  { name: 'Insight Widget', desc: 'Hiển thị insight', file: 'template_insight.png', folder: 'widget' },
  { name: 'Group Widget', desc: 'Nhóm item', file: 'Template_Group_Widget.png', folder: 'widget' },
  { name: 'Service Group', desc: 'Nhóm dịch vụ', file: 'template_service_group.png', folder: 'widget' },
  { name: 'Info Widget', desc: 'Hiển thị thông tin' },
  { name: 'Server Driven', desc: 'SDUI tuỳ biến' },
]

const ADS_TEMPLATES: FormatItem[] = [
  { name: 'Carousel Banner', desc: 'Nội dung cuộn ngang', file: 'carousel_banner.png', folder: 'ads' },
  { name: 'Half Banner', desc: 'Rộng 50%', file: 'half_banner.png', folder: 'ads' },
  { name: 'Collection Block', desc: 'Lưới collection', file: 'template_collection_block.png', folder: 'widget' },
  { name: 'Masthead Banner', desc: 'Banner tràn chiều ngang' },
  { name: 'Thin Banner', desc: 'Chiều cao tối thiểu' },
  { name: 'Carousel Message', desc: 'Carousel tin nhắn' },
  { name: 'Floating Icon', desc: 'Icon vị trí cố định' },
  { name: 'Banner', desc: 'Banner chuẩn' },
]

const FORMAT_TABS = [
  { id: 'widget', label: 'Widget UI', items: WIDGET_TYPES },
  { id: 'ads', label: 'Ads templates', items: ADS_TEMPLATES },
] as const

const TEAM = [
  { role: 'App Team', people: ['tuan.pham1', 'phuong.tran18'] },
  { role: 'Product Owner', people: ['hien.nguyen14', 'linh.vu1'] },
  { role: 'Platform Support', people: ['huong.vu4', 'phuong.do2'] },
]

const imageOf = (item: FormatItem) => `/assets/${item.folder}/${item.file}`

function PreviewDialog({ item, onClose }: { item: FormatItem, onClose: () => void }) {
  const closeButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    closeButton.current?.focus()
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="format-preview-title" onClick={event => event.stopPropagation()}>
        <div className="dialog-head">
          <div>
            <h2 id="format-preview-title">{item.name}</h2>
            <p>{item.desc}</p>
          </div>
          <button ref={closeButton} type="button" className="icon-btn" onClick={onClose} aria-label="Đóng">×</button>
        </div>
        <div className="format-preview">
          <img src={imageOf(item)} alt={`Ảnh mẫu ${item.name}`} />
        </div>
      </div>
    </div>
  )
}

export default function IntroductionPage() {
  const { latest, loading: loadingVersion } = usePackageVersions()
  const [formatTab, setFormatTab] = useState<(typeof FORMAT_TABS)[number]['id']>('widget')
  const [selectedTemplate, setSelectedTemplate] = useState<FormatItem | null>(null)
  const closePreview = useCallback(() => setSelectedTemplate(null), [])

  const formats = FORMAT_TABS.find(tab => tab.id === formatTab)!.items
  const withImage = formats.filter(item => item.file)
  const withoutImage = formats.filter(item => !item.file)

  return (
    <main className="home">
      {/* Hero: brand band with real widgets on a phone */}
      <div className="home-container home-hero-wrap">
      <section className="home-hero" aria-labelledby="home-title">
        <div className="home-hero-text">
          <h1 id="home-title">Cornerstone</h1>
          <p className="home-lead">
            Nền tảng Server-Driven UI của MoMo. Cung cấp nội dung động và render widget native trên toàn bộ ứng dụng MoMo.
          </p>
          <div className="home-actions">
            <Link to="/cornerstone/docs" className="btn btn-lg btn-on-brand">Đọc tài liệu</Link>
            <a href={METRICS_URL} target="_blank" rel="noopener noreferrer" className="btn btn-lg btn-on-brand-outline">
              Xem metrics <Icon name="external" size={16} />
            </a>
          </div>
          <dl className="home-facts">
            <div>
              <dt>Phiên bản mới nhất</dt>
              <dd className={latest?.version ? 'mono' : undefined}>{loadingVersion ? '…' : latest?.version ?? 'Không rõ'}</dd>
            </div>
            <div>
              <dt>Hỗ trợ platform</dt>
              <dd>5.0+</dd>
            </div>
            <div>
              <dt>Loại widget</dt>
              <dd>{WIDGET_TYPES.length + ADS_TEMPLATES.length}</dd>
            </div>
          </dl>
        </div>

        <div className="home-phone" aria-hidden="true">
          <div className="home-phone-screen">
            <img src="/assets/widget/template_collection_block.png" alt="" />
            <img src="/assets/widget/template_insight.png" alt="" />
            <img src="/assets/widget/template_progress.png" alt="" />
          </div>
        </div>
      </section>
      </div>

      {/* Each big part is a full-width band; backgrounds alternate so parts read as separate. */}
      <section className="home-band" aria-labelledby="home-tools">
        <div className="home-container">
          <div className="home-band-head">
            <div>
              <h2 id="home-tools">Bắt đầu nhanh</h2>
              <p>Lối vào mọi công cụ của Cornerstone.</p>
            </div>
          </div>
          <ul className="tool-grid">
            {TOOLS.map(tool => (
              <li key={tool.title}>
                <Link to={tool.to} className="tool-card">
                  <span className="tool-icon"><Icon name={tool.icon} size={20} /></span>
                  <span className="tool-text">
                    <strong>{tool.title}</strong>
                    <span>{tool.desc}</span>
                  </span>
                  <Icon name="arrow" size={16} className="tool-arrow" />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* What it is */}
      <section className="home-band home-band-alt" aria-labelledby="home-what">
        <div className="home-container home-about">
          <div className="home-band-head home-about-head">
            <h2 id="home-what">Cornerstone là gì?</h2>
            <p className="home-about-text">
              <strong>Cornerstone Native view</strong> render các format quảng cáo và nội dung do hệ thống CNS build trực tiếp
              bằng native (Android Compose, iOS SwiftUI) thay vì React Native.
            </p>
          </div>
          <ul className="benefit-grid">
            {BENEFITS.map(item => (
              <li key={item.title}>
                <span className="benefit-icon"><Icon name={item.icon} size={18} /></span>
                <strong>{item.title}</strong>
                <span>{item.desc}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Supported formats as a visual gallery */}
      <section className="home-band" aria-labelledby="home-formats">
        <div className="home-container">
          <div className="home-band-head">
            <div>
              <h2 id="home-formats">Định dạng được hỗ trợ</h2>
              <p>Native view hỗ trợ các định dạng do CNS build. Widget do bên thứ ba tự build không được hỗ trợ. Bấm vào ảnh để xem lớn.</p>
            </div>
            <div className="segmented" role="group" aria-label="Loại định dạng">
              {FORMAT_TABS.map(tab => (
                <button key={tab.id} type="button" aria-pressed={formatTab === tab.id} onClick={() => setFormatTab(tab.id)}>
                  {tab.label} <span className="segmented-count">{tab.items.length}</span>
                </button>
              ))}
            </div>
          </div>

          <ul className="format-gallery">
            {withImage.map(item => (
              <li key={item.name}>
                <button type="button" className="format-card" onClick={() => setSelectedTemplate(item)} aria-label={`Xem mẫu ${item.name}`}>
                  <span className="format-thumb"><img src={imageOf(item)} alt="" /></span>
                  <span className="format-body">
                    <strong>{item.name}</strong>
                    <span>{item.desc}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {withoutImage.length > 0 && (
            <p className="format-rest">
              <span>Cũng hỗ trợ, chưa có ảnh mẫu:</span>
              {withoutImage.map(item => <span key={item.name} className="tag" title={item.desc}>{item.name}</span>)}
            </p>
          )}
        </div>
      </section>

      {/* Team */}
      <section className="home-band home-band-alt" aria-labelledby="home-team">
        <div className="home-container">
          <div className="home-band-head">
            <div>
              <h2 id="home-team">Hỗ trợ và team</h2>
              <p>Liên hệ đúng nhóm để được hỗ trợ nhanh.</p>
            </div>
          </div>
          <ul className="team-grid">
            {TEAM.map(group => (
              <li key={group.role}>
                <strong>{group.role}</strong>
                <ul>
                  {group.people.map(person => (
                    <li key={person}>
                      <span className="team-avatar" aria-hidden="true">{person.charAt(0).toUpperCase()}</span>
                      <span className="mono">{person}</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
          <p className="home-note">
            <strong>Lên kế hoạch tích hợp trước.</strong> Tạo mục trên bảng Cornerstone – Features trước khi bắt đầu để team sắp xếp resource.
          </p>
        </div>
      </section>

      {selectedTemplate && <PreviewDialog item={selectedTemplate} onClose={closePreview} />}
    </main>
  )
}
