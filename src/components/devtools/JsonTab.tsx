import { useState } from 'react'
import JsonWorkbench from './JsonWorkbench'

/** Tab JSON: làm việc với JSON bất kỳ. Nội dung chỉ nằm trong trang, mất khi tải lại (có thể chứa session). */
export default function JsonTab() {
  const [text, setText] = useState('')
  return (
    <div className="json-tab">
      <JsonWorkbench text={text} onTextChange={setText} title="JSON" fileName="cornerstone.json" />
    </div>
  )
}
