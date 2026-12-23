import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { studio } from '../server/main.js'
import { mockTransport, token } from './provider.js'

async function open(t, transport) {
  let time = 100
  const { fetcher } = mockTransport()
  const server = studio({
    transport: transport || fetcher,
    now: () => time,
    publicOrigin: 'https://example.org'
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const root = 'http://127.0.0.1:' + server.address().port
  function post(path, data = {}, headers = {}) {
    return fetch(root + '/api/' + path, {
      method: 'POST',
      headers: { origin: root, 'Content-Type': 'application/json', 'X-Huiguang': '1', ...headers },
      body: JSON.stringify(data)
    })
  }
  return {
    root,
    post,
    expire: () => {
      time += 3600001
    }
  }
}

test('local-only session, expiry and same-origin enforcement', async (t) => {
  const { root, post, expire } = await open(t)
  const home = await fetch(root)
  assert.ok(home.headers.get('content-security-policy').includes("script-src 'self'"))
  assert.equal((await fetch(root + '/server/main.js')).status, 404)
  assert.equal((await post('connect', { key: token }, { origin: 'https://untrusted.example' })).status, 403)
  assert.equal((await post('connect', { key: token }, { 'X-Huiguang': '' })).status, 403)
  const auth = await post('connect', { key: token })
  assert.equal(auth.status, 200)
  assert.ok(!(await auth.text()).includes(token))
  const set = auth.headers.get('set-cookie')
  assert.match(set, /HttpOnly; SameSite=Strict/)
  const cookie = set.split(';')[0]
  assert.equal((await post('images')).status, 401)
  assert.equal((await (await post('session', {}, { cookie })).json()).connected, true)
  expire()
  assert.equal((await post('images', {}, { cookie })).status, 401)
})

test('HTTPS cookie, disconnect, redaction, and no credential leakage into client results', async (t) => {
  const { post } = await open(t)
  const origin = 'https://example.org'
  const auth = await post('connect', { key: token }, { origin })
  const set = auth.headers.get('set-cookie')
  assert.match(set, /^__Host-hg=.*; Secure$/)
  const headers = { origin, cookie: set.split(';')[0] }
  const payload = {
    mode: 'text',
    model: '25s',
    quality: '高',
    size: [1536, 1024],
    format: 'PNG',
    bg: '自动',
    count: 1,
    prompts: ['fail']
  }
  const bad = await post('images', payload, headers)
  assert.equal(bad.status, 429)
  assert.ok(!(await bad.text()).includes(token))
  const ok = await post('images', { ...payload, prompts: ['rain'], stream: true }, headers)
  assert.deepEqual(
    (await ok.text())
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line).type),
    ['preview', 'image', 'end']
  )
  assert.equal((await post('disconnect', {}, headers)).status, 200)
  assert.equal((await post('batches', {}, headers)).status, 401)
})

test('restricted connections require explicit opt-in, and cannot override a failed credential check', async (t) => {
  let status = 403
  const { post } = await open(t, async () => Response.json({ error: { message: token } }, { status }))
  const denied = await post('connect', { key: token })
  assert.equal(denied.status, 403)
  assert.equal(denied.headers.get('set-cookie'), null)
  const restricted = await post('connect', { key: token, restricted: true })
  assert.deepEqual(await restricted.json(), { connected: true, models: null })
  status = 401
  const invalid = await post('connect', { key: token, restricted: true })
  assert.equal(invalid.status, 401)
  assert.equal(invalid.headers.get('set-cookie'), null)
  assert.equal((await post('connect', { key: 'sk-admin-' + token })).status, 400)
})

test('changing credentials rotates the session and revokes its previous cookie', async (t) => {
  const { post } = await open(t)
  const first = await post('connect', { key: token })
  const cookie = first.headers.get('set-cookie').split(';')[0]
  const second = await post('connect', { key: token }, { cookie })
  const nextCookie = second.headers.get('set-cookie').split(';')[0]
  assert.notEqual(cookie, nextCookie)
  assert.equal((await (await post('session', {}, { cookie })).json()).connected, false)
  assert.equal((await (await post('session', {}, { cookie: nextCookie })).json()).connected, true)
})

test('only published assets are served, and JSON size and type are enforced', async (t) => {
  const { root, post } = await open(t)
  for (const url of ['/test/provider.js', '/.git/config', '/package.json', '/art/8.webp']) {
    assert.equal((await fetch(root + url)).status, 404)
  }
  assert.equal((await post('connect', { key: 'a'.repeat(10240) })).status, 413)
  assert.equal((await post('session', {}, { 'Content-Type': 'text/plain' })).status, 415)
})
