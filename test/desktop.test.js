import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, request } from 'node:http'
import { startDesktop, browserCommand } from '../server/desktop.js'

const version = '1.1.1'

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

test('desktop browser commands take one fixed URL with no shell interpolation', () => {
  const url = 'http://127.0.0.1:37671/'
  assert.deepEqual(browserCommand(url, 'linux'), ['/usr/bin/xdg-open', [url]])
  assert.deepEqual(browserCommand(url, 'darwin'), ['/usr/bin/open', [url]])
  const [cmd, args] = browserCommand(url, 'win32')
  assert.ok(cmd.endsWith('\\System32\\rundll32.exe'))
  assert.deepEqual(args, ['url.dll,FileProtocolHandler', url])
})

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
  assert.equal((await call(server, 'desktop/ping')).status, 200)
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
