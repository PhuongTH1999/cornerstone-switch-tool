import { useState } from 'react'
import { Link } from 'react-router-dom'
import Icon from '../components/Icon'
import ModuleEntryLink from '../components/ModuleEntryLink'
import SetupRow from '../components/setup/SetupRow'
import { displayName, useAuth } from '../context/AuthContext'
import { LEVEL_LABEL, ROLE_LABEL } from '../lib/hubApi'
import { STATUS_LABEL, useHubModules, type HubModuleView } from '../modules/registry'
import '../styles/home-hub.scss'

type Filter = 'all' | 'open' | 'soon'

function greeting(date = new Date()) {
  const hour = date.getHours()
  if (hour < 11) return 'Chào buổi sáng'
  if (hour < 14) return 'Chào buổi trưa'
  if (hour < 18) return 'Chào buổi chiều'
  return 'Chào buổi tối'
}

/** Name for the greeting: drops the " - Dept - Title" suffix of company accounts and calms ALL-CAPS names. */
function greetingName(name: string) {
  const person = name.split(' - ')[0].trim()
  if (person !== person.toLocaleUpperCase('vi') || !/\p{L}/u.test(person)) return person
  return person.toLocaleLowerCase('vi').replace(/(^|\s)(\p{L})/gu, (_, space: string, letter: string) => space + letter.toLocaleUpperCase('vi'))
}

function statusTag(module: HubModuleView) {
  if (module.availability === 'soon') return <span className="tag">{STATUS_LABEL.planned}</span>
  if (module.availability === 'locked') return <span className="tag tag-warning"><Icon name="lock" size={12} /> Chưa có quyền</span>
  if (module.preview) return <span className="tag tag-warning" title="Domain chưa mở cho mọi người; chỉ owner và admin xem trước được">Xem trước</span>
  return <span className={`tag ${module.status === 'beta' ? 'tag-info' : 'tag-success'}`}>{STATUS_LABEL[module.status]}</span>
}

function ModuleCard({ module }: { module: HubModuleView }) {
  const open = module.availability === 'open'
  // Tabs into another module show even when this module has no pages yet (Promotion → Benchmark)
  const links = module.tabs.filter(tab => !tab.end && (open || tab.opensModule))
  return (
    <article className={`hub-module hub-module-${module.availability}`}>
      <div className="hub-module-head">
        <span className="hub-module-icon"><Icon name={module.icon} size={20} /></span>
        <h3>{open ? <Link to={module.basePath!} className="hub-module-link">{module.name}</Link> : module.name}</h3>
        {statusTag(module)}
      </div>
      <p className="hub-module-desc">{module.description || 'Đang cập nhật mô tả.'}</p>

      {links.length > 0 && (
        <div className="hub-module-tabs">
          {links.map(tab => tab.opensModule
            ? <ModuleEntryLink key={tab.to} tab={tab} from={module.id} />
            : <Link key={tab.to} to={tab.to}>{tab.label}</Link>)}
        </div>
      )}

      <div className="hub-module-foot">
        {module.availability === 'soon' && <span>Domain đang được chuẩn bị.</span>}
        {module.availability === 'locked' && <span>Nhờ owner hoặc Manager của domain cấp quyền.</span>}
        {open && <>
          <span>Quyền của bạn: <strong>{LEVEL_LABEL[module.level]}</strong></span>
          <Link to={module.basePath!} className="hub-module-cta" tabIndex={-1} aria-hidden="true">Vào domain <Icon name="arrow" size={14} /></Link>
        </>}
      </div>
    </article>
  )
}

export default function HomePage() {
  const { user, canManageMembers } = useAuth()
  const modules = useHubModules()
  const [filter, setFilter] = useState<Filter>('all')

  const counts = {
    all: modules.length,
    open: modules.filter(module => module.availability === 'open').length,
    soon: modules.filter(module => module.availability === 'soon').length,
  }
  const visible = modules.filter(module => filter === 'all' || module.availability === filter)
  const filters: { id: Filter, label: string }[] = [
    { id: 'all', label: 'Tất cả' },
    { id: 'open', label: 'Có quyền' },
    { id: 'soon', label: 'Sắp ra mắt' },
  ]

  return (
    <main className="hub-home">
      <section className="hub-hero" aria-labelledby="hub-title">
        <div className="hub-container hub-hero-inner">
          <div className="hub-hero-text">
            <p className="hub-hero-greeting">{greeting()}, {greetingName(displayName(user))}</p>
            <h1 id="hub-title">Nền tảng công cụ nội bộ của App Team</h1>
            <p className="hub-hero-lead">Mỗi domain có workspace riêng: tool, docs và metrics. Chọn một domain để bắt đầu.</p>
          </div>

          <aside className="hub-access-card" aria-labelledby="hub-access-title">
            <div className="hub-access-head">
              <h2 id="hub-access-title">Phân quyền</h2>
              {user && <span className={`badge badge-${user.hub_role === 'member' ? 'guest' : user.hub_role}`}>{ROLE_LABEL[user.hub_role]}</span>}
            </div>
            <ul className="hub-access-list">
              {modules.map(module => (
                <li key={module.id}>
                  <span className="hub-access-name"><Icon name={module.icon} size={16} />{module.name}</span>
                  <span className={`hub-level hub-level-${module.availability === 'soon' ? 'soon' : module.level}`}>
                    {module.availability === 'soon' ? 'Chưa mở' : LEVEL_LABEL[module.level]}
                  </span>
                </li>
              ))}
            </ul>
            <div className="hub-access-links">
              <Link to="/profile">Xem chi tiết</Link>
              {canManageMembers && <Link to="/members">Thành viên & quyền</Link>}
            </div>
          </aside>
        </div>
      </section>

      <SetupRow />

      <section className="hub-container hub-modules" aria-labelledby="hub-modules-title">
        <div className="hub-modules-head">
          <div>
            <h2 id="hub-modules-title">Domains</h2>
            <p>Chọn một domain để mở workspace của domain đó.</p>
          </div>
          <div className="hub-filter" role="group" aria-label="Lọc domain">
            {filters.map(item => (
              <button key={item.id} type="button" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>
                {item.label} <span className="hub-filter-count">{counts[item.id]}</span>
              </button>
            ))}
          </div>
        </div>

        {visible.length > 0
          ? <div className="hub-module-grid">{visible.map(module => <ModuleCard key={module.id} module={module} />)}</div>
          : <p className="hub-empty">{filter === 'open' ? 'Bạn chưa vào được domain nào. Nhờ owner hoặc Manager của domain cấp quyền.' : 'Không có domain nào.'}</p>}
      </section>
    </main>
  )
}
