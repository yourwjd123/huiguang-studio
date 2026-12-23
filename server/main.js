import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { once } from 'node:events'
import { pathToFileURL } from 'node:url'
import { Failure } from './requests.js'
import { createProvider } from './openai.js'

// The Windows build supplies a read-only map containing the public files.
const assets = typeof HG_ASSETS === 'undefined' ? null : HG_ASSETS
const ttl = 60 * 60 * 1000
const maxBytes = 48 * 1024 * 1024
const types = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  webp: 'image/webp',
  svg: 'image/svg+xml'
}
const files =
  /^\/(?:index\.html|(?:app|api|models|storage|zip|pictures|icons)\.js|style\.css|logo\.svg|art\/[0-7]\.webp)$/

async function parse(req, limit) {
  if (!req.headers['content-type']?.startsWith('application/json'))
    throw new Failure('仅接受 JSON 请求。', 415)
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new Failure('图片总量过大，请减小文件或减少参考图。', 413)
    chunks.push(chunk)
  }
  const data = JSON.parse(Buffer.concat(chunks).toString())
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Failure('无效请求。')
  return data
}

function checkOrigin(req, publicOrigin) {
  const origin = req.headers.origin
  if (!origin || req.headers['x-huiguang'] !== '1') throw new Failure('仅允许工作台发起的同源请求。', 403)
  const local = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(origin)
  if (local && origin === 'http://' + req.headers.host) return false
  if (publicOrigin && origin === publicOrigin && origin.startsWith('https://')) return true
  throw new Failure('请通过本机地址访问，或在服务端设置已受保护的 HTTPS 站点地址。', 403)
}

export function studio({ transport = fetch, publicOrigin = '', now = Date.now, desktop } = {}) {
  const sessions = new Map()
  function purge() {
    for (const [id, s] of sessions) if (now() - s.used >= ttl) sessions.delete(id)
  }
  const cleanup = setInterval(purge, 60000)
  cleanup.unref()
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'none'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: data:; script-src 'self'"
    )
    const path = req.url.split('?')[0]
    function respond(data, status = 200) {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(data))
    }
    const controller = new AbortController()
    res.on('close', () => {
      if (!res.writableEnded) controller.abort()
    })
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15 * 60 * 1000)])
    let active
    try {
      // A second launch asks the running copy to open its own URL. Never
      // navigate to an arbitrary listener occupying our preferred port.
      if (desktop && req.method === 'POST' && path === '/api/desktop/open') {
        if (
          req.headers.origin ||
          req.headers['sec-fetch-site'] ||
          req.headers['x-huiguang-launch'] !== '1' ||
          req.socket.remoteAddress !== '127.0.0.1'
        )
          throw new Failure('仅允许本机启动器调用。', 403)
        desktop.open()
        res.writeHead(204, { 'X-Huiguang-Launch': '1' })
        return res.end()
      }
      if (req.method === 'GET' || req.method === 'HEAD') {
        const name = path === '/' ? '/index.html' : path
        if (assets && name === '/node-license.txt') {
          const license = await readFile(new URL('./LICENSE', pathToFileURL(process.execPath)))
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
          return res.end(license)
        }
        if (!files.test(name)) throw new Failure('未找到该资源。', 404)
        const file = assets
          ? Buffer.from(assets[name.slice(1)], 'base64')
          : await readFile(new URL('../public' + name, import.meta.url))
        res.writeHead(200, { 'Content-Type': types[name.split('.').at(-1)], 'Content-Length': file.length })
        res.end(file)
        return
      }
      if (req.method !== 'POST' || !path.startsWith('/api/')) throw new Failure('不支持该请求。', 405)
      const secure = checkOrigin(req, publicOrigin)
      const input = await parse(
        req,
        ['/api/images', '/api/optimize', '/api/batches'].includes(path) ? maxBytes : 8192
      )
      const cookie = secure ? '__Host-hg' : 'hg'
      const id = req.headers.cookie
        ?.split(/;\s*/)
        .find((x) => x.startsWith(cookie + '='))
        ?.split('=')[1]
      const setSession = (value) =>
        res.setHeader(
          'Set-Cookie',
          cookie +
            '=' +
            value +
            '; Path=/; HttpOnly; SameSite=Strict' +
            (secure ? '; Secure' : '') +
            (value ? '' : '; Max-Age=0')
        )
      purge()
      const session = sessions.get(id)
      if (desktop) {
        if (path === '/api/desktop/watch') return desktop.watch(res)
        if (path === '/api/desktop/quit') {
          if ([...sessions.values()].some((s) => s.pending))
            throw new Failure('还有请求正在处理，请稍后再退出。', 409)
          sessions.clear()
          setSession('')
          res.once('finish', desktop.quit)
          return respond({ stopped: true })
        }
      }
      if (path === '/api/connect') {
        const key = typeof input.key === 'string' ? input.key.trim() : ''
        if (!/^sk-[a-zA-Z0-9_-]{12,500}$/.test(key) || key.startsWith('sk-admin-'))
          throw new Failure('请输入有效的普通 OpenAI API Key，勿使用管理密钥。')
        const api = createProvider(key, AbortSignal.any([signal, AbortSignal.timeout(25000)]), transport)
        let available
        try {
          available = await api.models()
        } catch (err) {
          if (err.status !== 403 || input.restricted !== true) throw err
          // A restricted key can be used without the optional models.read scope.
          available = null
        }
        if (signal.aborted || res.destroyed) return
        if (sessions.size >= 100 && !session) throw new Failure('临时会话已满。', 503)
        const token = randomBytes(32).toString('hex')
        sessions.delete(id)
        sessions.set(token, { key, used: now(), available, pending: 0 })
        setSession(token)
        return respond({ connected: true, models: available })
      }
      if (path === '/api/disconnect') {
        sessions.delete(id)
        setSession('')
        return respond({ connected: false })
      }
      if (path === '/api/session')
        return respond({ connected: !!session, models: session?.available, desktopVersion: desktop?.version })
      if (!session) throw new Failure('请先配置 API Key，会话空闲 60 分钟后自动过期。', 401)
      if (session.pending >= 4) throw new Failure('当前请求较多，请稍后重试。', 429)
      active = session
      active.used = now()
      active.pending++
      const api = createProvider(session.key, signal, transport)
      async function emit(data) {
        if (res.destroyed) throw new Failure('已断开连接。', 499)
        if (!res.headersSent)
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'X-Accel-Buffering': 'no' })
        if (!res.write(JSON.stringify(data) + '\n')) await once(res, 'drain', { signal })
      }
      switch (path) {
        case '/api/images':
          await api.images(input, emit)
          break
        case '/api/results':
          await api.results(input.id, emit)
          break
        case '/api/optimize':
          return respond(await api.optimize(input))
        case '/api/batches':
          return respond(await api.submit(input))
        case '/api/batch':
          return respond(await api.status(input.id))
        case '/api/cancel':
          return respond(await api.cancel(input.id))
        default:
          throw new Failure('未知操作。', 404)
      }
      await emit({ type: 'end' })
      res.end()
    } catch (err) {
      if (res.destroyed || res.writableEnded) return
      const status = err instanceof Failure ? err.status : err instanceof SyntaxError ? 400 : 502
      const error =
        err instanceof Failure
          ? err.message
          : err instanceof SyntaxError
            ? '无法解析数据。'
            : '服务连接中断或超时。请先核对 OpenAI 用量或批次，再决定是否重试。'
      if (res.headersSent) res.end(JSON.stringify({ type: 'error', error }) + '\n')
      else respond({ error }, status)
    } finally {
      if (active) active.pending--
    }
  })
  server.once('close', () => {
    clearInterval(cleanup)
    sessions.clear()
  })
  return server
}

if (!assets && process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 3000)
  const host = process.env.HOST || (process.env.CODEX_PREVIEW_HOST ? '0.0.0.0' : '127.0.0.1')
  const publicOrigin =
    process.env.PUBLIC_ORIGIN ||
    (process.env.CODEX_PREVIEW_HOST ? 'https://' + process.env.CODEX_PREVIEW_HOST : '')
  studio({ publicOrigin }).listen(port, host, () =>
    console.log('绘光已启动 ' + (publicOrigin || 'http://' + host + ':' + port))
  )
}
