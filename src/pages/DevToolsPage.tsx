import { useEffect, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import SnippetGenerator from '../components/devtools/SnippetGenerator'
import Inspector from '../components/devtools/Inspector'
import JsonTab from '../components/devtools/JsonTab'
import MetricsTab from '../components/metrics/MetricsTab'
import '../styles/dev-tools.scss'

interface Tab {
  id: string
  label: string
  /** Một câu nói tab này giúp làm gì, hiện ngay dưới thanh tab */
  lead: string
  render: () => JSX.Element
}

const tabs: Tab[] = [
  { id: 'snippets', label: 'Tạo code tích hợp', lead: 'Chọn nơi tích hợp, điền tham số, rồi copy đoạn code. Tool cảnh báo những tham số sai hoặc không có tác dụng trên nền tảng đó.', render: () => <SnippetGenerator /> },
  { id: 'inspector', label: 'Kiểm tra layout', lead: 'Gọi API layout hoặc dán response, rồi xem widget có hiển thị không và vì sao.', render: () => <Inspector /> },
  { id: 'json', label: 'JSON', lead: 'Xem và xử lý JSON bất kỳ: dạng văn bản, cây hoặc bảng; format, thu gọn, sắp xếp key, bỏ escape, truy vấn. Dữ liệu không được lưu.', render: () => <JsonTab /> },
  { id: 'metrics', label: 'Số liệu', lead: 'Vẽ biểu đồ từ file CSV hoặc JSON xuất ở panel Grafana: so sánh nhiều refId, block, version trên cùng một trục. Dữ liệu không được lưu.', render: () => <MetricsTab /> },
]

export default function DevToolsPage() {
  const [params, setParams] = useSearchParams()
  const active = tabs.find(t => t.id === params.get('tab')) ?? tabs[0]
  const tablist = useRef<HTMLDivElement>(null)

  // Màn hình hẹp: thanh tab cuộn ngang, kéo tab đang chọn vào tầm nhìn
  useEffect(() => {
    tablist.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [active.id])

  return (
    <main className="page dev-page">
      <header className="page-header">
        <h1 className="page-title">Dev Tools</h1>
        <p className="page-lead">Tạo code tích hợp Cornerstone, tìm nguyên nhân khi widget không hiện, xử lý JSON và xem số liệu Grafana. Dành cho dev và QA.</p>
      </header>
      <div ref={tablist} className="tabs" role="tablist" aria-label="Dev Tools">
        {tabs.map(tab => (
          <button key={tab.id} type="button" role="tab" aria-selected={tab.id === active.id} className={tab.id === active.id ? 'active' : ''} onClick={() => setParams({ tab: tab.id })}>{tab.label}</button>
        ))}
      </div>
      <p className="dev-tab-lead">{active.lead}</p>
      {/* Giữ mọi tab trong trang để chuyển tab không mất dữ liệu đang làm */}
      {tabs.map(tab => <div key={tab.id} role="tabpanel" hidden={tab.id !== active.id}>{tab.render()}</div>)}
    </main>
  )
}
