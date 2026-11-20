import { Suspense, lazy, useState } from 'react'
import { useAuth } from '../../context/AuthContext'
import { RELEASE_TYPES, buildNotesPatch, draftFromVersion, friendlySaveError, realChangelog, validateDraft } from '../../lib/packageVersions'
import type { PackageVersion, ReleaseNotesDraft, ReleaseNotesPatch } from '../../lib/packageVersions'
import { RELEASE_TYPE_HINTS, RELEASE_TYPE_LABELS, noActionTemplate, serviceActionTemplate, summaryTemplate } from '../../lib/releaseNotesTemplates'

/** Trình soạn thảo nặng (ProseMirror) chỉ tải khi có người bấm Chỉnh sửa */
const RichMarkdownEditor = lazy(() => import('./RichMarkdownEditor'))

const EDITOR_NAME_KEY = 'cornerstone_changelog_editor'
/** User tự đăng nhập giả trong AuthContext, không phải người thật */
const MOCK_USER_ID = 'admin-user'

const readStoredName = () => {
  try {
    return localStorage.getItem(EDITOR_NAME_KEY) ?? ''
  } catch {
    return ''
  }
}

const storeName = (name: string) => {
  try {
    if (name) localStorage.setItem(EDITOR_NAME_KEY, name)
    else localStorage.removeItem(EDITOR_NAME_KEY)
  } catch {
    // Trình duyệt chặn storage: chỉ mất phần ghi nhớ tên
  }
}

/** Trường còn trống thì mở sẵn khung tài liệu chuẩn; chỉ được lưu khi người dùng sửa */
const initialDraft = (item: PackageVersion, packageName: string, packageLabel: string): ReleaseNotesDraft => {
  const draft = draftFromVersion(item)
  return {
    ...draft,
    summary: draft.summary.trim() ? draft.summary : summaryTemplate(packageLabel, item.version, realChangelog(item)),
    service_action: draft.service_action.trim() ? draft.service_action : serviceActionTemplate(packageName, item.version),
  }
}

interface Props {
  item: PackageVersion
  packageName: string
  /** Nhãn package (CHANGELOG_PACKAGES) cho tiêu đề gợi ý của khung mẫu */
  packageLabel: string
  onSave: (patch: ReleaseNotesPatch) => Promise<unknown>
  onClose: () => void
}

export default function ReleaseNotesForm({ item, packageName, packageLabel, onSave, onClose }: Props) {
  const { user } = useAuth()
  const realUser = user && user.id !== MOCK_USER_ID ? user.username || user.email : ''
  const [baseline] = useState(() => initialDraft(item, packageName, packageLabel))
  const [draft, setDraft] = useState<ReleaseNotesDraft>(baseline)
  const [editorName, setEditorName] = useState(() => readStoredName() || realUser)
  /** Đổi key để nạp lại nội dung editor khi chèn mẫu */
  const [revision, setRevision] = useState({ summary: 0, service_action: 0 })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const patch = buildNotesPatch(item, draft, editorName, baseline)
  const dirty = patch !== null
  const startedFromTemplate = {
    summary: baseline.summary !== (item.summary ?? ''),
    service_action: baseline.service_action !== (item.service_action ?? ''),
  }

  const replaceField = (key: 'summary' | 'service_action', value: string) => {
    if (draft[key] !== baseline[key] && draft[key].trim() && !window.confirm('Thay nội dung đang soạn bằng mẫu?')) return
    setDraft(current => ({ ...current, [key]: value }))
    setRevision(current => ({ ...current, [key]: current[key] + 1 }))
  }

  const save = async () => {
    const invalid = validateDraft(draft)
    if (invalid) {
      setError(invalid)
      return
    }
    if (!patch) {
      onClose()
      return
    }
    setSaving(true)
    setError('')
    try {
      storeName(editorName.trim())
      await onSave(patch)
      onClose()
    } catch (err) {
      setError(friendlySaveError(err instanceof Error ? err.message : 'Không lưu được release notes'))
    } finally {
      setSaving(false)
    }
  }

  const cancel = () => {
    if (dirty && !window.confirm('Bỏ các thay đổi chưa lưu?')) return
    onClose()
  }

  const editorFallback = <div className="rich-editor rich-editor-loading">Đang tải trình soạn thảo...</div>
  const templateNote = <p className="release-form-template">📋 Đang mở sẵn khung tài liệu chuẩn. Khung chỉ được lưu khi bạn sửa nội dung.</p>

  return (
    <form
      className="release-form"
      onSubmit={event => { event.preventDefault(); save() }}
      aria-busy={saving}
    >
      <fieldset className="release-form-type" disabled={saving}>
        <legend>Loại release</legend>
        <div className="release-type-options">
          <label className={`release-type-option ${draft.release_type === null ? 'active' : ''}`}>
            <input
              type="radio"
              name="release_type"
              checked={draft.release_type === null}
              onChange={() => setDraft(current => ({ ...current, release_type: null }))}
            />
            <span className="release-type-name">Chưa phân loại</span>
          </label>
          {RELEASE_TYPES.map(type => (
            <label key={type} className={`release-type-option is-${type} ${draft.release_type === type ? 'active' : ''}`}>
              <input
                type="radio"
                name="release_type"
                checked={draft.release_type === type}
                onChange={() => setDraft(current => ({ ...current, release_type: type }))}
              />
              <span className="release-type-name">{RELEASE_TYPE_LABELS[type]}</span>
              <span className="release-type-hint">{RELEASE_TYPE_HINTS[type]}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <section className="release-form-field">
        <div className="release-form-label">
          <h3>📄 Phần đầu tài liệu</h3>
          <div className="release-form-actions">
            <button type="button" className="changelog-refresh" disabled={saving} onClick={() => replaceField('summary', summaryTemplate(packageLabel, item.version, realChangelog(item)))}>
              Chèn khung mẫu
            </button>
          </div>
        </div>
        <p className="release-form-help">Dòng <code># …</code> đầu tiên là tiêu đề tài liệu. Các mục <code>## …</code> (mặc định Tóm tắt, Thay đổi gì) đổi tên, bỏ hay thêm tuỳ ý. Có thể chèn bảng, checklist và code.</p>
        {startedFromTemplate.summary && templateNote}
        <Suspense fallback={editorFallback}>
          <RichMarkdownEditor
            key={`summary-${revision.summary}`}
            label="Phần đầu tài liệu"
            placeholder="# Tiêu đề tài liệu"
            value={draft.summary}
            onChange={summary => setDraft(current => ({ ...current, summary }))}
          />
        </Suspense>
      </section>

      <section className="release-form-field is-action">
        <div className="release-form-label">
          <h3>🛠️ Phần các team cần làm</h3>
          <div className="release-form-actions">
            <button type="button" className="changelog-refresh" disabled={saving} onClick={() => replaceField('service_action', serviceActionTemplate(packageName, item.version))}>
              Chèn khung mẫu
            </button>
            <button type="button" className="changelog-refresh" disabled={saving} onClick={() => replaceField('service_action', noActionTemplate(packageName, item.version))}>
              Không cần sửa code
            </button>
          </div>
        </div>
        <p className="release-form-help">Mặc định gồm Các team cần làm gì (checklist các bước nâng cấp, breaking changes, cấu hình cần đổi) và Lưu ý. Nếu không phải sửa code, ghi rõ điều đó.</p>
        {startedFromTemplate.service_action && templateNote}
        <Suspense fallback={editorFallback}>
          <RichMarkdownEditor
            key={`service_action-${revision.service_action}`}
            label="Phần các team cần làm"
            placeholder="## Các team cần làm gì …"
            value={draft.service_action}
            onChange={service_action => setDraft(current => ({ ...current, service_action }))}
          />
        </Suspense>
      </section>

      <div className="release-form-footer">
        <label className="release-form-editor">
          Tên người sửa
          <input
            type="text"
            value={editorName}
            maxLength={200}
            placeholder="Tên hoặc email (không bắt buộc)"
            disabled={saving}
            onChange={event => setEditorName(event.target.value)}
          />
        </label>
        {error && <p className="release-form-error" role="alert">❌ {error}</p>}
        <div className="release-form-buttons">
          <button type="button" className="changelog-refresh" onClick={cancel} disabled={saving}>Huỷ</button>
          <button type="submit" className="release-form-save" disabled={saving || !dirty}>
            {saving ? 'Đang lưu...' : 'Lưu release notes'}
          </button>
        </div>
      </div>
    </form>
  )
}
