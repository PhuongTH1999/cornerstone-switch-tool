import { useMemo } from 'react'
import { useAuth } from '../context/AuthContext'
import type { IconName } from '../components/Icon'
import type { HubModule, Level } from '../lib/hubApi'

// What the frontend knows about each module: where it lives and how it looks.
// The server (hub_modules) owns the list, status and order; a module the server returns but this
// file does not know yet still shows on Home, as "Sắp ra mắt", with a generic icon.

export interface ModuleTab {
  to: string
  label: string
  icon: IconName
  end?: boolean
  /** Set when the tab opens a page of another module; its lock follows that module's access. */
  opensModule?: string
}

export interface ModuleDef {
  id: string
  name: string
  icon: IconName
  description: string
  /** Route prefix; only modules with pages have one. */
  basePath?: string
  /** Second navbar row inside the module. */
  tabs: ModuleTab[]
}

export const MODULE_DEFS: ModuleDef[] = [
  {
    id: 'cornerstone',
    name: 'Cornerstone',
    icon: 'layers',
    description: 'Server-Driven UI: render widget và format quảng cáo bằng native trên app MoMo.',
    basePath: '/cornerstone',
    tabs: [
      { to: '/cornerstone', label: 'Tổng quan', icon: 'home', end: true },
      { to: '/cornerstone/tools', label: 'Flow Tools', icon: 'flow' },
      { to: '/cornerstone/docs', label: 'Docs', icon: 'docs' },
      { to: '/cornerstone/dev-tools', label: 'Dev Tools', icon: 'devtools' },
      { to: '/automation?pkg=native-widget', label: 'Benchmark', icon: 'chart', opensModule: 'automation' },
    ],
  },
  {
    id: 'promotion',
    name: 'Promotion',
    icon: 'gift',
    description: 'Cấu hình, xem trước và kiểm tra chương trình khuyến mãi, voucher.',
    tabs: [
      { to: '/automation?pkg=promotion-hub', label: 'Benchmark', icon: 'chart', opensModule: 'automation' },
    ],
  },
  {
    id: 'automation',
    name: 'Automation',
    icon: 'bot',
    description: 'Chạy test UI tự động trên thiết bị, xem kết quả theo từng build.',
    basePath: '/automation',
    tabs: [
      { to: '/automation', label: 'Tổng quan', icon: 'home', end: true },
      { to: '/automation/runs', label: 'Lần chạy', icon: 'history' },
      { to: '/automation/upload', label: 'Gửi kết quả', icon: 'plus' },
      { to: '/automation/guide', label: 'Hướng dẫn', icon: 'docs' },
    ],
  },
  {
    id: 'miniapp',
    name: 'Miniapp',
    icon: 'phone',
    description: 'Đọc log feedback của người dùng và xem sự kiện debug trực tiếp từ mini app đang chạy.',
    basePath: '/miniapp',
    tabs: [
      { to: '/miniapp', label: 'Tổng quan', icon: 'home', end: true },
      { to: '/miniapp/debug', label: 'Debug log', icon: 'bolt' },
      { to: '/miniapp/feedback', label: 'Log feedback', icon: 'docs' },
      { to: '/miniapp/scan', label: 'Quét log', icon: 'search' },
    ],
  },
]

export const findModuleDef = (id: string) => MODULE_DEFS.find(def => def.id === id)

export type ModuleAvailability = 'open' | 'locked' | 'soon'

export interface HubModuleView extends ModuleDef {
  status: HubModule['status']
  level: Level
  /** open: has pages and the user may view; locked: has pages, no access; soon: no pages yet or planned. */
  availability: ModuleAvailability
  /** Planned on the server but already has pages: only hub owners and admins can open it, to try it before launch. */
  preview: boolean
}

export const STATUS_LABEL: Record<HubModule['status'], string> = { live: 'Live', beta: 'Thử nghiệm', planned: 'Sắp ra mắt' }

/** Server modules merged with the local definitions, in server order. */
export function useHubModules(): HubModuleView[] {
  const { session, can, user } = useAuth()
  const isHubAdmin = user?.hub_role === 'owner' || user?.hub_role === 'admin'
  return useMemo(() => {
    const serverModules = session?.modules ?? []
    return [...serverModules]
      .sort((a, b) => a.sort_order - b.sort_order)
      .map(module => {
        const def = findModuleDef(module.id) ?? { id: module.id, name: module.name, icon: 'apps' as IconName, description: '', tabs: [] }
        const level = session?.access[module.id] ?? 'none'
        const preview = Boolean(def.basePath) && module.status === 'planned' && isHubAdmin
        const hasPages = Boolean(def.basePath) && (module.status !== 'planned' || preview)
        const availability: ModuleAvailability = !hasPages ? 'soon' : can(module.id, 'view') ? 'open' : 'locked'
        return { ...def, name: module.name || def.name, status: module.status, level, availability, preview }
      })
  }, [session, can, isHubAdmin])
}
