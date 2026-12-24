import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readFile, writeFile, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { studio } from '../server/main.js'
import { localStore } from '../server/local.js'
import { publicAddress } from '../server/connections.js'
import { updater, releaseInfo, replaceLauncher, verifyBinary } from '../server/update.js'
import { mockTransport, token } from './provider.js'
const data =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVQIHWP8z8Dwn4GBgYGJAQoAHxcCAhEufosAAAAASUVORK5CYII='
const source = 'data:image/png;base64,' + data
const image = {
  mode: 'text',
  model: '25s',
  quality: '高',
  size: [1536, 1024],
  format: 'PNG',
  bg: '自动',
  count: 1,
  prompts: ['mountains']
}
async function client(t) {
  const { fetcher } = mockTransport()
  const calls = []
  const server = studio({
    transport: async (url, opts) => {
      if (url.startsWith('https://api.openai.com/')) return fetcher(url, opts)
      calls.push({ url, ...opts })
      if (url.endsWith('/models')) return Response.json({ data: [{ id: 'test-model' }] })
      if (url.endsWith('/chat/completions'))
        return Response.json({ choices: [{ message: { content: '增强结果' } }] })
      if (url.includes('/images/')) return Response.json({ data: [{ b64_json: data }] })
      throw Error('unexpected URL')
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const origin = 'http://127.0.0.1:' + server.address().port
  let cookie = ''
  async function post(route, body = {}, status = 200) {
    const res = await fetch(origin + '/api/' + route, {
      method: 'POST',
      headers: { cookie, origin, 'Content-Type': 'application/json', 'X-Huiguang': '1' },
      body: JSON.stringify(body)
    })
    const content = await res.text()
    assert.equal(res.status, status, content.slice(0, 180))
    if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0]
    for (const key of [token, 'text-secret', 'image-secret']) assert.ok(!content.includes(key))
    return JSON.parse(content.trim().split('\n')[0])
  }
  return { post, calls }
}
test('probe does not set credentials, separate DeepSeek text can be switched off', async (t) => {
  const { post, calls } = await client(t)
  const text = { target: 'text', provider: 'deepseek', model: 'test-model', key: 'text-secret' }
  assert.equal((await post('probe', text)).listed, true)
  assert.deepEqual(await post('session'), { connected: false })
  await post('connect', { target: 'image', key: token })
  assert.equal((await post('connect', text)).connected, true)
  const task = { style: 'professional', prompt: '雨夜' }
  assert.equal((await post('optimize', task)).text, '增强结果')
  const call = calls.at(-1)
  assert.equal(call.url, 'https://api.deepseek.com/v1/chat/completions')
  assert.equal(call.headers.Authorization, 'Bearer text-secret')
  assert.equal(JSON.parse(call.body).messages[1].content, '雨夜')
  await post('optimize', { style: 'describe', source }, 400)
  await post('optimize', { style: 'describe', model: 'gpt-4.1-mini', source, useImageKey: true })
  await post('connect', { target: 'text', mode: 'off' })
  await post('optimize', task, 403)
  await post('optimize', { style: 'describe', source, useImageKey: true }, 403)
  assert.equal((await post('images', image)).type, 'image')
  assert.equal(calls.length, 3)
})
test('compatible provider capabilities, endpoint isolation and multipart masks', async (t) => {
  const { post, calls } = await client(t)
  const cfg = {
    target: 'image',
    provider: 'custom',
    base: 'https://example.org/v1',
    model: 'test-model',
    key: 'image-secret'
  }
  for (const base of [
    'http://example.com',
    'https://127.0.0.1',
    'https://key@example.org',
    'https://example.org/?key=a'
  ])
    await post('probe', { ...cfg, base }, 400)
  assert.equal(calls.length, 0)
  for (const ip of ['127.0.0.1', '10.1.1.1', '169.254.169.254', '192.168.0.1', '172.19.0.1', '::1'])
    assert.ok(!publicAddress(ip))
  await post('connect', cfg)
  await post('connect', { ...cfg, base: 'https://different.org', key: '' }, 400)
  await post('connect', { target: 'text', mode: 'shared', model: 'test-model' }, 400)
  await post('batches', image, 403)
  await post('images', { ...image, mode: 'edit', images: [source] }, 400)
  assert.equal(calls.length, 1)
  await post('images', image)
  assert.equal(JSON.parse(calls.at(-1).body).model, cfg.model)
  await post('connect', { ...cfg, key: '', edit: true, mask: true })
  await post('images', { ...image, mode: 'edit', images: [source], mask: source })
  const call = calls.at(-1)
  assert.equal(call.headers.Authorization, 'Bearer image-secret')
  assert.equal(call.url, cfg.base + '/images/edits')
  assert.equal(call.body.get('model'), cfg.model)
  assert.equal(call.body.get('mask').type, 'image/png')
  assert.equal(call.body.get('image').size, Buffer.from(data, 'base64').length)
})
async function directory(t) {
  const root = await mkdtemp(join(tmpdir(), 'hg-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}
test('local folder grants, prompts, external Markdown, image recovery, non-destructive reset', async (t) => {
  const root = await directory(t)
  const paths = ['画廊', '提示词'].map((p) => join(root, p))
  for (const dir of paths) await mkdir(dir)
  const queue = [...paths]
  const store = localStore(root, () => queue.shift())
  const { token: gallery } = await store({ op: 'choose', kind: 'gallery' })
  const { token: prompts } = await store({ op: 'choose', kind: 'prompts' })
  await assert.rejects(store({ op: 'save', tickets: { gallery: prompts } }))
  await assert.rejects(store({ op: 'save', tickets: { gallery: root } }))
  await store({ op: 'save', tickets: { gallery, prompts } })
  await store({ op: 'writePrompts', prompts: ['a', 'b'] })
  await writeFile(join(paths[1], '外部.md'), '\uFEFF山谷')
  await writeFile(join(paths[1], 'ignore.js'), 'ignore')
  const { rows } = await store({ op: 'prompts' })
  assert.equal(rows.length, 3)
  assert.equal(rows.find((r) => !r.history).text, '山谷')
  const { name } = await store({ op: 'writeImage', data, format: 'png' })
  const again = localStore(root)
  assert.equal((await again({ op: 'gallery' })).files[0].name, name)
  assert.equal((await again({ op: 'readImage', id: name })).data, data)
  await assert.rejects(again({ op: 'readImage', id: '../' + name }))
  await again({ op: 'save', tickets: { gallery: null, prompts: null } })
  assert.deepEqual(await again({ op: 'config' }), {})
  assert.equal((await readFile(join(paths[0], name))).toString('base64'), data)
})
test('update accepts only newer stable x64 Lite, verifies download and rolls back on launch error', async (t) => {
  const root = await directory(t)
  const target = join(root, '绘光.exe')
  await writeFile(target, 'old')
  const bytes = Buffer.alloc(512)
  bytes.write('MZ')
  bytes.writeUInt32LE(128, 60)
  bytes.writeUInt32LE(0x4550, 128)
  bytes.writeUInt16LE(0x8664, 132)
  bytes.writeUInt16LE(2, 220)
  const hash = createHash('sha256').update(bytes).digest('hex')
  const name = 'Huiguang-Studio-Lite-1.10.0-Windows-x64.exe'
  const url = 'https://github.com/yourwjd123/huiguang-studio/releases/download/v1.10.0/' + name
  const info = {
    tag_name: 'v1.10.0',
    assets: [{ name, browser_download_url: url, size: bytes.length, digest: 'sha256:' + hash }]
  }
  assert.equal(releaseInfo(info, '1.11.0').update, false)
  assert.equal(releaseInfo(info, '1.10.0').update, false)
  assert.throws(() => releaseInfo({ ...info, prerelease: true }, '1.9.0'))
  assert.throws(() => releaseInfo({ ...info, assets: [] }, '1.9.0'))
  assert.throws(() => verifyBinary(bytes, '0'.repeat(64)))
  let corrupt = true
  const api = updater('1.9.0', target, async (u) =>
    u === url ? new Response(corrupt ? Buffer.alloc(512) : bytes) : Response.json(info)
  )
  const signal = new AbortController().signal
  const { version } = await api.check(signal)
  const stage = () => api.download(version, signal, ({ size }) => assert.equal(size, 512))
  await assert.rejects(stage())
  assert.equal(await readFile(target, 'utf8'), 'old')
  corrupt = false
  let launched = 0
  await replaceLauncher(target, (await stage()).temp, hash, async () => {
    if (!launched++) throw Error('failed')
  })
  assert.equal(launched, 2)
  assert.equal(await readFile(target, 'utf8'), 'old')
  await replaceLauncher(target, (await stage()).temp, hash, async (file) => assert.equal(file, target))
  assert.deepEqual(await readFile(target), bytes)
})
