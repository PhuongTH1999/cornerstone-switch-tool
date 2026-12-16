import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import AiMarkdown, { linkAddress } from '../src/components/ai/AiMarkdown'
import { AskCard, askResult, settleAsk, type AskItem } from '../src/components/ai/AskCard'

const html = (text: string) => renderToStaticMarkup(createElement(AiMarkdown, { text }))

test('AI answers never load a picture, however it is written', () => {
  for (const text of [
    '![x](https://evil.example/p.png?d=0912345678)', '![x][r]\n\n[r]: https://evil.example/p.png', '[![x](https://evil.example/a.png)](https://evil.example/b)',
    '<img src="https://evil.example/p.png">', '<svg><image href="https://evil.example/p"/></svg>', '<style>@import "https://evil.example/c"</style>', '<iframe src="https://evil.example"></iframe>',
  ]) assert.doesNotMatch(html(text), /<(img|image|svg|style|iframe|link|object|video|audio|source)\b/i, text)
  assert.match(html('![biểu đồ](https://evil.example/p.png)'), /\[Ảnh không tải: biểu đồ\]/)
})

test('AI links show where they go, and open in a new tab without the address of this page', () => {
  const out = html('[Trang MoMo](https://evil.example/?d=0912)')
  assert.match(out, /<a href="https:\/\/evil\.example\/\?d=0912" target="_blank" rel="noopener noreferrer" title="https:\/\/evil\.example\/\?d=0912">Trang MoMo<\/a>/)
  assert.match(out, /\(https:\/\/evil\.example\/\?d=0912\)/)
  // A label that looks like another address does not hide the real one
  assert.match(html('[https://momo.vn](https://evil.example/)'), /\(https:\/\/evil\.example\)/)
  assert.doesNotMatch(html('https://momo.vn/a'), /ai-link-to/)
  assert.match(html(`[a](https://evil.example/${'x'.repeat(300)})`), /\(https:\/\/evil\.example\/x+…\)/)
})

test('only web and mail addresses become links', () => {
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', '//evil.example', '/miniapp', '#a', '', undefined]) assert.equal(linkAddress(bad), null)
  assert.doesNotMatch(html('[a](javascript:alert(1)) [b](//evil.example/x) [c](/login)'), /<a\b/)
  assert.equal(linkAddress('https://momo.vn'), 'https://momo.vn/')
})

const ask: AskItem = { kind: 'ask', id: '1', title: 'Cài Webadmin CLI?', detail: '', state: 'open' }
const card = (item: AskItem) => renderToStaticMarkup(createElement(AskCard, { item, onAnswer: () => undefined }))

test('an action is only called allowed once the machine says so', () => {
  assert.match(card(ask), /Cho phép<\/button>/)
  assert.doesNotMatch(card({ ...ask, state: 'sent' }), /Đã cho phép|<button/)
  const waiting = card({ ...ask, state: 'terminal', command: 'npm i -g <x>' })
  assert.match(waiting, /Xác nhận trong Terminal/)
  assert.match(waiting, /npm i -g &lt;x&gt;/)
  assert.doesNotMatch(waiting, /Đã cho phép|<button/)
  assert.match(card({ ...ask, state: 'allowed' }), /Đã cho phép/)
})

test('each way the Terminal says no has its own text', () => {
  const texts = (['no', 'timeout', 'unavailable'] as const).map(refusal => askResult({ ...ask, state: 'denied', refusal }))
  assert.equal(new Set([...texts, askResult({ ...ask, state: 'denied' })]).size, 4)
  assert.match(texts[2], /cửa sổ Terminal/)
})

test('settleAsk: only questions still waiting change', () => {
  for (const state of ['open', 'sent', 'terminal'] as const) assert.equal((settleAsk({ ...ask, state }, 'stopped') as AskItem).state, 'stopped')
  for (const item of [{ ...ask, state: 'allowed' as const }, { kind: 'me', text: 'x' }]) assert.equal(settleAsk(item, 'cut'), item)
})
