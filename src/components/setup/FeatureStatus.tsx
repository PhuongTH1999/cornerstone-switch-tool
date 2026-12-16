import type { FeatureView } from '../../lib/helper/setup'

const MARK: Partial<Record<FeatureView['tone'], string>> = { ok: '✅', half: '⚠️' }

export default function FeatureStatus({ view }: { view: FeatureView }) {
  return <span className={`setup-status is-${view.tone}`}><span>{view.text}{MARK[view.tone] && <span aria-hidden="true"> {MARK[view.tone]}</span>}</span></span>
}
