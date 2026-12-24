import { once } from 'node:events'
import { request } from 'node:http'
import { studio } from './main.js'

const host = '127.0.0.1'
export const firstPort = 37671

// Ask another local copy to reopen itself. Do not follow redirects, read data
// from the listener, pass credentials, or dispatch a URL supplied by it.
function activate(port) {
  return new Promise((resolve) => {
    const req = request(
      {
        host,
        port,
        agent: false,
        method: 'POST',
        path: '/api/desktop/open',
        headers: { 'X-Huiguang-Launch': '1', 'Content-Length': '0' },
        signal: AbortSignal.timeout(650)
      },
      (res) => {
        resolve(res.statusCode === 204 && res.headers['x-huiguang-launch'] === '1')
        res.destroy()
      }
    )
    req.on('error', () => resolve(false))
    req.end()
  })
}

export async function startDesktop({
  version,
  port = firstPort,
  open,
  services = {},
  idleMs = 90000,
  closeMs = 2500
}) {
  let timer
  let stopping = false
  const views = new Set()
  function arm(delay) {
    clearTimeout(timer)
    if (!stopping && !views.size) timer = setTimeout(desktop.quit, delay).unref()
  }
  const desktop = {
    ...services,
    version,
    open() {
      if (stopping) return
      arm(idleMs)
      open('http://' + host + ':' + server.address().port + '/')
    },
    watch(res) {
      if (stopping) return res.end()
      clearTimeout(timer)
      views.add(res)
      // Use the lifetime of a real browser connection. Background pages may
      // suspend JS timers, and idle keep-alive sockets can outlive the tab.
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'X-Accel-Buffering': 'no' })
      const ping = () => res.write('{"type":"ready"}\n')
      ping()
      const keepAlive = setInterval(ping, 15000).unref()
      res.once('close', () => {
        clearInterval(keepAlive)
        views.delete(res)
        arm(closeMs)
      })
    },
    quit() {
      if (stopping) return
      stopping = true
      clearTimeout(timer)
      for (const view of views) view.end('{"type":"end"}\n')
      server.close()
      // Also release unused speculative browser connections.
      server.closeAllConnections()
    }
  }
  const server = studio({ desktop })
  for (let i = 0; i < 20; ++i) {
    try {
      server.listen(port + i, host)
      await once(server, 'listening')
    } catch (error) {
      if (!['EADDRINUSE', 'EACCES'].includes(error.code)) throw error
      if (error.code === 'EADDRINUSE' && (await activate(port + i))) {
        server.close()
        return null
      }
      continue
    }
    server.once('close', () => clearTimeout(timer))
    desktop.open()
    return server
  }
  server.close()
  throw new Error('本机可用端口不足，请关闭占用端口的软件后重试。')
}
