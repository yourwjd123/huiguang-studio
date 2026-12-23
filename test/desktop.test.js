import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, request } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { startDesktop } from '../server/desktop.js'
import info from '../package.json' with { type: 'json' }

const { version } = info

function call(server, path, headers = {}) {
  const origin = 'http://127.0.0.1:' + server.address().port
  return new Promise((resolve, reject) => {
    const req = request(
      origin + '/api/' + path,
      {
        method: 'POST',
        agent: false,
        headers: { origin, 'X-Huiguang': '1', 'Content-Type': 'application/json', ...headers }
      },
      (res) => {
        let text = ''
        res.on('data', (data) => {
          text += data
        })
        res.on('end', () => resolve({ status: res.statusCode, data: JSON.parse(text) }))
      }
    )
    req.on('error', reject)
    req.end('{}')
  })
}

async function watch(server) {
  const origin = 'http://127.0.0.1:' + server.address().port
  const res = await fetch(origin + '/api/desktop/watch', {
    method: 'POST',
    headers: { origin, 'X-Huiguang': '1', 'Content-Type': 'application/json' },
    body: '{}'
  })
  assert.equal(res.status, 200)
  const reader = res.body.getReader()
  assert.match(Buffer.from((await reader.read()).value).toString(), /"ready"/)
  return () => reader.cancel()
}

test('double launch reuses the live service, and only the local page can stop it', async (t) => {
  const windows = []
  const open = (url) => windows.push(url)
  const server = await startDesktop({ version, port: 0, open })
  t.after(() => server.close())
  const { port, address } = server.address()
  assert.equal(address, '127.0.0.1')
  const second = await startDesktop({ version, port, open })
  assert.equal(second, null)
  assert.deepEqual(windows, Array(2).fill('http://127.0.0.1:' + port + '/'))
  assert.deepEqual((await call(server, 'session')).data, { connected: false, desktopVersion: version })
  assert.equal((await call(server, 'desktop/open', { 'X-Huiguang-Launch': '1' })).status, 403)
  assert.equal((await call(server, 'desktop/quit', { origin: 'https://example.org' })).status, 403)
  assert.equal((await call(server, 'desktop/watch', { origin: 'https://example.org' })).status, 403)
  await watch(server)
  const closing = once(server, 'close')
  assert.equal((await call(server, 'desktop/quit')).data.stopped, true)
  await closing
  assert.equal(server.listening, false)
})

test('an occupied port is skipped even when the other server redirects the browser', async (t) => {
  const other = createServer((req, res) => {
    assert.equal(req.headers.cookie, undefined)
    assert.equal(req.headers.authorization, undefined)
    res.writeHead(302, { Location: 'https://example.org' })
    res.end()
  }).listen(0, '127.0.0.1')
  await once(other, 'listening')
  t.after(() => other.close())
  const windows = []
  const port = other.address().port
  const app = await startDesktop({ version, port, open: (url) => windows.push(url) })
  t.after(() => app.close())
  assert.ok(app.address().port > port)
  assert.deepEqual(windows, ['http://127.0.0.1:' + app.address().port + '/'])
  assert.equal(other.listening, true)
})

test('desktop exits after a period with no client connections', { timeout: 3000 }, async () => {
  const server = await startDesktop({ version, port: 0, idleMs: 60, open: () => {} })
  await once(server, 'close')
  assert.equal(server.listening, false)
})

test('wait for the last view and tolerate reloads, then close even with idle sockets', { timeout: 5000 }, async (t) => {
  const server = await startDesktop({ version, port: 0, open: () => {}, idleMs: 400, closeMs: 120 })
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const closeFirst = await watch(server)
  const closeSecond = await watch(server)
  await closeFirst()
  await delay(500)
  assert.equal(server.listening, true)
  await closeSecond()
  await delay(25)
  const closeReloaded = await watch(server)
  await delay(170)
  assert.equal(server.listening, true)
  const closing = once(server, 'close')
  await closeReloaded()
  await closing
  assert.equal(server.listening, false)
})
