import { useSearchParams } from 'react-router-dom'
import SnippetGenerator from '../components/devtools/SnippetGenerator'
import Inspector from '../components/devtools/Inspector'
import '../styles/dev-tools.scss'

interface Tab {
  id: string
  label: string
  render: () => JSX.Element
}

const tabs: Tab[] = [
  { id: 'snippets', label: 'Snippet', render: () => <SnippetGenerator /> },
  { id: 'inspector', label: 'Inspector', render: () => <Inspector /> },
]

export default function DevToolsPage() {
  const [params, setParams] = useSearchParams()
  const active = tabs.find(t => t.id === params.get('tab')) ?? tabs[0]

  return (
    <div className="dev-page">
      <header className="dev-header">
        <h1>Dev Tools</h1>
        <p>Công cụ cho developer, QC và maintainer của Cornerstone Native.</p>
      </header>
      <div className="dev-tabs dev-tabs-main" role="tablist">
        {tabs.map(tab => (
          <button key={tab.id} role="tab" aria-selected={tab.id === active.id} className={`dev-tab${tab.id === active.id ? ' active' : ''}`} onClick={() => setParams({ tab: tab.id })}>{tab.label}</button>
        ))}
      </div>
      {active.render()}
    </div>
  )
}
