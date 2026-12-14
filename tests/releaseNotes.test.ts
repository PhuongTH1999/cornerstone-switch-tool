import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import ReleaseMarkdown from '../src/components/changelog/ReleaseMarkdown'
import { demoteHeadings, noActionTemplate, serviceActionTemplate, suggestedDocTitle, summaryTemplate } from '../src/lib/releaseNotesTemplates'
import { extractDocTitle } from '../src/lib/packageVersions'

/** Tài liệu tham chiếu của user cho cornerstone-native 1.0.4-cns.rc.16.1, tách theo hai trường của API */
const fixture = (part: 'summary' | 'service-action') =>
  readFileSync(new URL(`./fixtures/release-notes/cornerstone-native-1.0.4-cns.rc.16.1.${part}.md`, import.meta.url), 'utf8')
const reference = { summary: fixture('summary'), service_action: fixture('service-action') }

const render = (markdown: string) => renderToStaticMarkup(createElement(ReleaseMarkdown, { className: 'is-document' }, markdown))


const dom = new JSDOM('<!doctype html><html><body></body></html>')
const { window } = dom
// Node 22 has a read-only global navigator: replace it the way it is defined
Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true, writable: true })
Object.assign(globalThis, {
  window,
  document: window.document,
  Node: window.Node,
  HTMLElement: window.HTMLElement,
  MutationObserver: window.MutationObserver,
  CustomEvent: window.CustomEvent,
  Event: window.Event,
  getComputedStyle: window.getComputedStyle.bind(window),
  addEventListener: window.addEventListener.bind(window),
  removeEventListener: window.removeEventListener.bind(window),
  dispatchEvent: window.dispatchEvent.bind(window),
  requestAnimationFrame: (callback: () => void) => setTimeout(callback, 0),
  cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
})

/** Mở trình soạn thảo với đúng cấu hình markdown của tool rồi đọc lại markdown */
async function roundTrip(markdown: string) {
  const { Editor, defaultValueCtx, rootCtx } = await import('@milkdown/core')
  const { getMarkdown } = await import('@milkdown/utils')
  const { configureReleaseMarkdown, releaseMarkdownPlugins } = await import('../src/lib/richEditor')
  const root = document.createElement('div')
  document.body.appendChild(root)
  const editor = await Editor.make()
    .config(ctx => {
      ctx.set(rootCtx, root)
      ctx.set(defaultValueCtx, markdown)
      configureReleaseMarkdown(ctx)
    })
    .use(releaseMarkdownPlugins)
    .create()
  const output = editor.action(getMarkdown())
  const unsafe = root.querySelectorAll('script, [onerror], a[href^="javascript" i]').length
  await editor.destroy()
  root.remove()
  return { output, unsafe }
}

const doc = [
  '### Thay đổi chính',
  '',
  '- **Thêm** prop `heightInt` cho *CornerStoneWidget*, xem [docs](https://example.com/docs)',
  '- ~~Bỏ~~ prop cũ',
  '',
  '| Prop | Kiểu | Mặc định |',
  '| :--- | :--: | -------: |',
  '| `heightInt` | `number` | `0` |',
  '',
  '```kotlin',
  'CornerStone(zone = "home", params = CornerStoneParams(refId = "abc"))',
  '```',
  '',
  '```swift',
  'let view = CornerStoneView(refId: "abc")',
  '```',
  '',
  '1. Bước một',
  '2. Bước hai',
  '',
  '> Lưu ý: chỉ áp dụng từ v5.',
  '',
].join('\n')

test('editor round-trips GFM: tables with alignment, fenced code with language, lists, marks, links', async () => {
  const { output } = await roundTrip(doc)
  assert.match(output, /^### Thay đổi chính/m)
  assert.match(output, /^- \*\*Thêm\*\* prop `heightInt` cho \*CornerStoneWidget\*, xem \[docs\]\(https:\/\/example\.com\/docs\)$/m)
  assert.match(output, /^- ~~Bỏ~~ prop cũ$/m)
  assert.match(output, /^\| Prop +\| +Kiểu +\| +Mặc định \|$/m)
  assert.match(output, /^\| :-+ \| :-+: \| -+: \|$/m)
  assert.match(output, /^```kotlin\nCornerStone\(zone = "home", params = CornerStoneParams\(refId = "abc"\)\)\n```$/m)
  assert.match(output, /^```swift\n/m)
  assert.match(output, /^1\. Bước một\n2\. Bước hai$/m)
  assert.match(output, /^> Lưu ý: chỉ áp dụng từ v5\.$/m)
  const again = await roundTrip(output)
  assert.equal(again.output, output, 'second round trip must be stable')
})

test('editor keeps raw HTML as text and neutralizes javascript: links', async () => {
  const { unsafe, output } = await roundTrip('<img src=x onerror=alert(1)>\n\n<script>alert(1)</script>\n\n[bad](javascript:alert(1)) and <b>bold</b>\n')
  assert.equal(unsafe, 0, 'raw HTML and javascript: links must not become live elements in the editor')
  assert.match(output, /<img src=x onerror=alert\(1\)>/, 'raw HTML is kept as text, not silently dropped')
})

test('templates are stable through the editor', async () => {
  const pkg = '@momo-platform/native-widget'
  for (const template of [summaryTemplate('Native / KMM (native-widget)', '1.1.0'), summaryTemplate('Native / KMM (native-widget)', '1.1.0', '### Features\n\n- a'), serviceActionTemplate(pkg, '1.1.0'), noActionTemplate(pkg, '1.1.0')]) {
    const first = (await roundTrip(template)).output
    assert.equal((await roundTrip(first)).output, first)
  }
  const action = (await roundTrip(serviceActionTemplate(pkg, '1.1.0'))).output
  assert.match(action, /```json\n"@momo-platform\/native-widget": "1\.1\.0"\n```/)
  assert.match(action, /^- \[ \] Cập nhật `package\.json` lên đúng `1\.1\.0`$/m)
})

test('task lists round-trip through the editor and render as checkboxes', async () => {
  const { output } = await roundTrip('- [ ] Việc một\n- [x] Việc hai\n- Mục thường\n')
  assert.match(output, /^- \[ \] Việc một$/m)
  assert.match(output, /^- \[x\] Việc hai$/m)
  assert.match(output, /^- Mục thường$/m)
  const html = render(output)
  assert.match(html, /<ul class="contains-task-list">/)
  assert.match(html, /<li class="task-list-item"><input type="checkbox" title="[^"]+"\/> ?Việc một<\/li>/)
  assert.match(html, /<input type="checkbox" title="[^"]+" checked=""\/> ?Việc hai/)
  assert.ok(!html.includes('disabled'), 'reader can tick the checklist locally')
})

test('reference document (1.0.4-cns.rc.16.1) round-trips through the editor unchanged in meaning', async () => {
  for (const key of ['summary', 'service_action'] as const) {
    const first = (await roundTrip(reference[key])).output
    assert.equal((await roundTrip(first)).output, first, `${key}: stable after one pass`)
    assert.equal(render(first), render(reference[key]), `${key}: renders the same as the original`)
  }
})

test('reference document renders: author H1 as title, sections as h2, table, checklist, highlighted JSON, links', () => {
  const { title, body } = extractDocTitle(reference.summary)
  assert.equal(title, 'Cornerstone SDK 1.0.4-cns.rc.16.1 — Có gì mới & các team cần làm gì', 'the author-written H1 is the page title')
  const summary = render(body)
  assert.match(summary, /<h2>Tóm tắt<\/h2>/)
  assert.match(summary, /<h2>Thay đổi gì<\/h2>/)
  assert.ok(!/<h1[ >]/.test(summary), 'the title is not rendered a second time')
  assert.match(summary, /<li><strong>Ai bị ảnh hưởng:<\/strong>/)
  assert.match(summary, /<th>Hạng mục<\/th><th>Thay đổi<\/th>/)
  assert.match(summary, /<td>Code nội bộ<\/td><td>Tách <code>WidgetLoadTracker<\/code>/)
  assert.match(summary, /<a href="https:\/\/git\.example\.com\/[^"]+" target="_blank" rel="noopener noreferrer">rc\.16 → rc\.16\.1<\/a>/)
  const action = render(reference.service_action)
  assert.match(action, /<h2>Các team cần làm gì<\/h2>/)
  assert.match(action, /<h2>Lưu ý<\/h2>/)
  assert.ok(!/<h1[ >]/.test(action))
  assert.equal(action.match(/type="checkbox"/g)?.length, 5)
  assert.match(action, /<code class="hljs language-json"><span class="hljs-attr">&quot;@momo-platform\/cornerstone-native&quot;<\/span>/)
})

test('document helpers: template title and sections, heading demotion outside code', () => {
  const template = summaryTemplate('Native / KMM (native-widget)', '2.0.0')
  assert.equal(extractDocTitle(template).title, suggestedDocTitle('Native / KMM (native-widget)', '2.0.0'), 'template title is derived from the selected package and version')
  assert.match(template, /^# Native \/ KMM \(native-widget\) 2\.0\.0 — /)
  assert.match(template, /^## Tóm tắt$/m)
  assert.match(template, /^## Thay đổi gì$/m)
  assert.equal(demoteHeadings('# A\n## B\n### C\n#### D\n```bash\n# comment\n```'), '### A\n### B\n### C\n#### D\n```bash\n# comment\n```')
  const withLegacy = summaryTemplate('Pkg', '2.0.0', '# Release\n\n- fix')
  assert.match(withLegacy, /## Thay đổi gì[\s\S]*\| Hạng mục \| Thay đổi \|[\s\S]*### Release\n\n- fix/)
  assert.ok(!template.includes('Changelog tự động'))
  assert.equal(template.match(/^# /gm)?.length, 1, 'legacy changelog never adds a second H1')
})

test('isSafeLinkHref allows http(s), mailto and in-tool paths only', async () => {
  const { isSafeLinkHref } = await import('../src/lib/richEditor')
  for (const ok of ['https://momo.vn', 'http://localhost:5173/docs', 'mailto:a@b.c', '/docs?doc=changelog', '#cai-dat']) assert.ok(isSafeLinkHref(ok), ok)
  for (const bad of ['', 'javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', '//evil.com', 'https://', 'momo.vn', 'https://a b']) assert.ok(!isSafeLinkHref(bad), bad)
})


test('read view renders tables and highlights known languages without guessing others', () => {
  const html = render(doc + '\n```\nplain block\n```\n\n```cobol\nDISPLAY "x"\n```\n\n```gradle\nimplementation "a:b:1.0"\n```\n')
  assert.match(html, /<div class="changelog-table-wrap"><table>/)
  assert.match(html, /<th style="text-align:center">Kiểu<\/th>/)
  assert.match(html, /<code class="hljs language-kotlin">.*<span class="hljs-string">&quot;home&quot;<\/span>/s)
  assert.match(html, /<code class="hljs language-swift">.*<span class="hljs-keyword">let<\/span>/s)
  assert.match(html, /<code class="hljs language-gradle">/)
  assert.match(html, /<code>plain block\n<\/code>/)
  assert.match(html, /<code class="hljs language-cobol">DISPLAY &quot;x&quot;\n<\/code>/)
})

test('read view treats stored content as untrusted', () => {
  const html = render('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[bad](javascript:alert(1)) [ok](https://momo.vn) [in](/docs)\n')
  assert.ok(!html.includes('<script'))
  assert.ok(!html.includes('<img'))
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/, 'raw HTML shows as escaped text')
  assert.ok(!/href="javascript:/i.test(html))
  assert.match(html, /<a href="">bad<\/a>/)
  assert.match(html, /<a href="https:\/\/momo\.vn" target="_blank" rel="noopener noreferrer">ok<\/a>/)
  assert.match(html, /<a href="\/docs">in<\/a>/)
})
