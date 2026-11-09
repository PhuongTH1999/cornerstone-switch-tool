import { useState } from 'react'
import { getSDUITemplateVersionSchema, type TemplateHistory } from '../hooks/useSDUITemplates'
import { diffSchemas, type SchemaChange } from '../lib/schemaDiff'
import type { TemplateVersion } from '../lib/templateHistory'

type Details = { changes: SchemaChange[]; total: number } | { message: string } | 'loading'

/** Changes of a server version: its JSON against the previous version's, fetched when the entry is opened. */
async function serverChanges(templateId: string, version: number): Promise<Details> {
  if (version <= 1) return { message: 'First version — nothing earlier to compare with.' }
  try {
    const [before, after] = await Promise.all([getSDUITemplateVersionSchema(templateId, version - 1), getSDUITemplateVersionSchema(templateId, version)])
    const changes = diffSchemas(before, after)
    return { changes, total: changes.length }
  } catch (error) { return { message: error instanceof Error ? error.message : 'Could not load this version.' } }
}

function localChanges(entry: TemplateVersion): Details {
  if (!entry.changes) return { message: 'Details were not recorded for this save (saved before change details existed, or a new template).' }
  return { changes: entry.changes, total: entry.changeCount ?? entry.changes.length }
}

function ChangeRow({ change }: { change: SchemaChange }) {
  if (!change.field) return <li className={`is-${change.kind}`}><strong>{change.layer}</strong> <span>{change.kind === 'added' ? `${change.after} layer added` : `${change.before} layer removed`}</span></li>
  return <li className={`is-${change.kind}`}>
    <strong>{change.layer}</strong> <code>{change.field}</code>{' '}
    {change.before !== undefined && <del>{change.before}</del>}
    {change.kind === 'changed' && <span aria-label="changed to"> → </span>}
    {change.after !== undefined && <ins>{change.after}</ins>}
  </li>
}

export default function TemplateHistoryDialog({ templateId, title, history, onClose }: { templateId: string; title: string; history: TemplateHistory | null; onClose: () => void }) {
  // Server details by version number, loaded once per open entry.
  const [server, setServer] = useState<Record<number, Details>>({})
  const open = (entry: TemplateVersion) => {
    const version = entry.version
    if (entry.origin !== 'server' || version == null || server[version]) return
    setServer(current => ({ ...current, [version]: 'loading' }))
    void serverChanges(templateId, version).then(details => setServer(current => ({ ...current, [version]: details })))
  }
  const details = (entry: TemplateVersion): Details => entry.origin === 'server' && entry.version != null ? server[entry.version] ?? 'loading' : localChanges(entry)

  return <div className="sdui-modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <section className="sdui-qr-modal sdui-history-modal" role="dialog" aria-modal="true" aria-labelledby="sdui-history-title">
      <button className="sdui-modal-close" aria-label="Close history" onClick={onClose}>×</button>
      <div><span className="sdui-kicker">Version history</span><h2 id="sdui-history-title">{title}</h2>
        <p>{!history ? 'Loading versions…' : history.source === 'server' ? 'Every save of this template, newest first. Open a save to see what changed.' : history.source === 'local' ? 'The server does not keep history yet — showing saves made in this browser.' : `Could not load server history (${history.error}). Showing saves made in this browser.`}</p></div>
      {history && (history.versions.length ? <ol className="sdui-history-list">{history.versions.map((entry, index) => {
        const shown = details(entry)
        return <li key={`${entry.origin}-${entry.version ?? entry.savedAt}-${index}`}>
          <details onToggle={event => { if (event.currentTarget.open) open(entry) }}>
            <summary>
              <div className="sdui-history-row"><strong>{entry.version != null ? `v${entry.version}` : 'Saved'}{index === 0 && <span className="sdui-history-current">Latest</span>}</strong><time dateTime={entry.savedAt ? new Date(entry.savedAt).toISOString() : undefined}>{entry.savedAt ? new Date(entry.savedAt).toLocaleString() : 'Unknown time'}</time></div>
              <span>{entry.summary || 'No summary'}</span>
              <small>{entry.name}{entry.author ? ` · ${entry.author}` : ''}{entry.origin === 'local' && history.source === 'server' ? ' · this browser' : ''}</small>
            </summary>
            {shown === 'loading' ? <p className="sdui-history-note">Loading changes…</p>
              : 'message' in shown ? <p className="sdui-history-note">{shown.message}</p>
              : !shown.changes.length ? <p className="sdui-history-note">No JSON changes in this save.</p>
              : <>
                <ul className="sdui-history-changes">{shown.changes.map((change, row) => <ChangeRow key={row} change={change} />)}</ul>
                {shown.total > shown.changes.length && <p className="sdui-history-note">+{shown.total - shown.changes.length} more changes not kept.</p>}
              </>}
          </details>
        </li>
      })}</ol> : <p className="sdui-empty">No saved versions yet. Each Save adds one here.</p>)}
    </section>
  </div>
}
