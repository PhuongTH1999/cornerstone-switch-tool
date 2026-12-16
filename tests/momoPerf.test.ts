import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { loadMomoPerf } from '../src/lib/helper/momoPerf'

const bytes = Buffer.from('a package')
const good = { name: 'momo-perf-cli-0.3.1.tgz', sha256: createHash('sha256').update(bytes).digest('hex'), data: bytes.toString('base64') }
const real = globalThis.fetch
afterEach(() => { globalThis.fetch = real })
let asked: [string, RequestInit | undefined] | null = null
const answer = (status: number, body: unknown) => {
  globalThis.fetch = (async (url: string, init?: RequestInit) => { asked = [url, init]; return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }) }) as typeof fetch
}

test('momo-perf is asked for with the App Hub session and checked before it is saved', async () => {
  answer(200, good)
  const file = await loadMomoPerf('https://api.example/api', 'tok')
  assert.equal(asked![0], 'https://api.example/api/automation/cli')
  assert.deepEqual(asked![1]?.headers, { Authorization: 'Bearer tok' })
  assert.equal(file.name, good.name)
  assert.deepEqual(Buffer.from(file.bytes), bytes)
  assert.equal(file.sha256, good.sha256)
})

test('a broken or oddly named file is never saved', async () => {
  for (const patch of [{ sha256: '00' }, { data: '%%' }, { data: 'AAAA' }, { name: '../x.tgz' }, { name: 'momo-perf-cli-1;rm.tgz' }, { name: 'other-1.0.0.tgz' }, { name: undefined }]) {
    answer(200, { ...good, ...patch })
    await assert.rejects(loadMomoPerf('', null), /bị hỏng/, JSON.stringify(patch))
  }
  answer(200, '<html>'); await assert.rejects(loadMomoPerf('', null), /bị hỏng/)
})

test('each refusal has its own line', async () => {
  for (const [status, text] of [[401, /đăng nhập lại/], [403, /chưa có quyền vào Automation/], [404, /chưa có file/], [503, /chưa có file/], [500, /thử lại sau/]] as const) {
    answer(status, { error: 'x' })
    await assert.rejects(loadMomoPerf('', null), text)
  }
  globalThis.fetch = (async () => { throw new TypeError('offline') }) as typeof fetch
  await assert.rejects(loadMomoPerf('', null), /Không kết nối được/)
})
