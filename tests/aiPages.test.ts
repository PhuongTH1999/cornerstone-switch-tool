import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import AiMarkdown, { AppPages } from '../src/components/ai/AiMarkdown'
import { appPages, appPath } from '../src/lib/ai/appLinks'
import { pickTopics } from '../src/lib/ai/knowledge'
import { suggestions, type Reads } from '../src/lib/ai/suggestions'

const HERE = 'http://localhost:5173'
const source = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
// Read as text: the registry needs the browser build's settings
const TABS = [...source('modules/registry.ts').matchAll(/\bto: '([^']+)'/g)].map(m => m[1])
const PAGES = appPages([{ tabs: TABS.map(to => ({ to })) }])
const MEASURED = appPages([{ tabs: ['/cornerstone', '/cornerstone/docs', '/miniapp/debug', '/automation', '/automation/runs', '/automation/guide'].map(to => ({ to })) }])
const open = (href: string | undefined, pages = MEASURED) => appPath(href, pages, HERE)
const html = (text: string) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(AppPages.Provider, { value: MEASURED }, createElement(AiMarkdown, { text }))))

test('known App Hub pages open inside the app, by path or by full address', () => {
  for (const path of ['/', '/setup', '/profile', '/members', '/cornerstone/docs', '/miniapp/debug', '/miniapp/feedback/log', '/automation/runs/ab12-3']) assert.equal(open(path), path)
  assert.equal(open('/setup/'), '/setup')
  assert.equal(open('https://momo-app-hub.vercel.app/cornerstone'), '/cornerstone')
  assert.equal(open(`${HERE}/cornerstone`), '/cornerstone')
  assert.equal(open('/setup#setup-iphone'), '/setup#setup-iphone')
  assert.ok(TABS.length > 6)
  for (const tab of TABS) assert.equal(open(tab, PAGES), tab)
})

test('anything else is not an App Hub page', () => {
  for (const bad of [undefined, '', '#a', 'setup', '//evil.example/setup', '/\\evil.example/setup', 'https://evil.example/setup', 'http://momo-app-hub.vercel.app/setup', 'https://momo-app-hub.vercel.app.evil.example/setup',
    'https://a:b@momo-app-hub.vercel.app/setup', 'javascript:alert(1)', '/login', '/api/hub/auth/me', '/nope', '/setup/../login', '/miniapp/ai?setup=1', '/automation/runs/a/b', '/automation/runs/a%2fb', '/setup/%2e%2e/login']) assert.equal(open(bad), null, String(bad))
})

test('Automation links work only once that module is registered', () => {
  const without = appPages([{ tabs: [{ to: '/cornerstone' }] }])
  for (const path of ['/automation', '/automation/runs/ab12', '/automation/guide?plat=ios']) { assert.equal(open(path), path); assert.equal(open(path, without), null) }
})

test('a link only keeps what chooses the view', () => {
  assert.equal(open('/miniapp/debug?start=new'), '/miniapp/debug')
  assert.equal(open('/miniapp/feedback/log?from=1&to=2'), '/miniapp/feedback/log')
  assert.equal(open('/cornerstone/docs?doc=changelog&pkg=@momo-platform/native-widget&x=0912345678'), '/cornerstone/docs?doc=changelog&pkg=%40momo-platform%2Fnative-widget')
  assert.equal(open('/cornerstone/docs?doc=%3Cscript%3E'), '/cornerstone/docs')
})

test('every page the AI may link to has a route', () => {
  const app = source('App.tsx')
  for (const path of PAGES) {
    const [, base, rest] = /^(\/[^/]*)\/?(.*)$/.exec(path)!
    const block = app.slice(app.indexOf(`path="${base}"`))
    assert.ok(app.includes(`path="${base}"`), path)
    if (rest) assert.ok(block.slice(0, block.indexOf('\n      </Route>')).includes(`path="${rest}"`), path)
  }
})

test('in an answer: inside links stay in this tab, outside links are as before', () => {
  assert.match(html('[Hướng dẫn](/setup)'), /<a class="ai-app-link" href="\/setup"[^>]*>Hướng dẫn<\/a>/)
  assert.doesNotMatch(html('[a](/setup)'), /_blank|ai-link-to/)
  assert.match(html('[a](https://evil.example/setup)'), /target="_blank" rel="noopener noreferrer"[^>]*>a<\/a><span class="ai-link-to">/)
  assert.doesNotMatch(html('[a](/login) [b](/nope)'), /<a\b/)
})

const can = () => true
const NO: Reads = { webadmin: false, userText: true, docs: true, can }
const YES: Reads = { ...NO, webadmin: true }
const SHOWN = ['/', '/setup', '/members', '/profile', '/cornerstone/docs', '/automation/guide', '/miniapp', '/miniapp/feedback', '/nope']
test('suggestions follow the page, three each, whatever the AI can do', () => {
  for (const path of SHOWN) for (const webadmin of [true, false]) for (const docs of [true, false]) for (const allowed of [true, false]) {
    const list = suggestions(path, { webadmin, userText: true, docs, can: () => allowed })
    assert.equal(new Set(list).size, 3, path)
    assert.ok(list.every(q => q.length <= 64), path)
  }
  assert.match(suggestions('/cornerstone/tools', NO).join(), /Tích hợp.*refId.*SDUI/)
  assert.match(suggestions('/automation', YES).join(), /Android.*iPhone/)
  assert.deepEqual(suggestions('/', NO), ['App Hub có những công cụ gì?', 'Tích hợp Cornerstone Native bắt đầu từ đâu?', 'Đo hiệu năng app trên Android thế nào?'])
  assert.deepEqual(suggestions('/miniapp-x', NO), suggestions('/', NO))
})

test('feedback is only suggested to an AI that can read it', () => {
  const asksData = /Hôm nay team|Tóm tắt feedback|bao nhiêu feedback|7 ngày qua/
  for (const path of SHOWN) assert.doesNotMatch(suggestions(path, NO).join(), asksData, path)
  assert.match(suggestions('/miniapp', YES).join(), /Tóm tắt feedback người dùng viết/)
  assert.doesNotMatch(suggestions('/miniapp', { ...YES, userText: false }).join(), /người dùng viết/)
})

test('Cornerstone documents and locked modules are not asked about when there is no answer', () => {
  const noDocs = suggestions('/cornerstone', { ...NO, docs: false })
  assert.match(noDocs.join(), /Flow Tools.*Widget không hiện.*version mới/)
  assert.doesNotMatch(suggestions('/', { ...NO, docs: false }).join(), /Tích hợp/)
  assert.deepEqual(suggestions('/automation', { ...NO, can: id => id !== 'automation' }).filter(q => /^(Đo|Gửi)/.test(q)), [])
})

test('App Hub has text for every question about itself', () => {
  const ALL = [...MEASURED, '/automation/upload', '/cornerstone/tools', '/cornerstone/dev-tools', '/miniapp', '/miniapp/feedback', '/miniapp/scan']
  const modules = [...new Set(ALL.map(p => p.split('/')[1]))].map(id => ({ id, name: id, description: '', tabs: ALL.filter(p => p.startsWith(`/${id}`)).map(to => ({ to, label: to })) }))
  // The first is answered by the list that is always sent; the rest is about what the person pastes
  const free = /công cụ gì|dán vào|Viết giúp tôi/
  for (const path of SHOWN) for (const docs of [true, false]) for (const question of suggestions(path, { ...NO, docs })) {
    if (!free.test(question)) assert.ok(pickTopics({ question, pathname: path }, modules).length, question)
  }
})
