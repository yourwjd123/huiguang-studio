import { remembered } from './remember.js'
import { configure, summary, optimizeText, compatibleImages } from './connections.js'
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
  /^\/(?:index\.html|(?:app|api|models|storage|zip|pictures|icons|desk|panels|annotate)\.js|(?:style|desk)\.css|logo\.svg|art\/[0-7]\.webp)$/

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
  const memory = desktop?.vault ? remembered(desktop.vault) : null
  let updating = false
  const sessions = new Map()
  function purge() {
    for (const [id, s] of sessions) if (!s.pending && now() - s.used >= ttl) sessions.delete(id)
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
        ['/api/local', '/api/images', '/api/optimize', '/api/batches'].includes(path) ? maxBytes : 8192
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
      let session = sessions.get(id)
      const revision = memory?.revision
      const install = (value) => {
        const token = randomBytes(32).toString('hex')
        sessions.delete(id)
        sessions.set(token, value)
        setSession(token)
      }
      const pending = () => [...sessions.values()].some((s) => s.pending)
      if (memory?.busy) throw new Failure('正在更新凭据，请稍后重试。', 409)
      async function emit(data) {
        if (res.destroyed) throw new Failure('已断开连接。', 499)
        if (!res.headersSent)
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'X-Accel-Buffering': 'no' })
        if (!res.write(JSON.stringify(data) + '\n')) await once(res, 'drain', { signal })
      }
      if (desktop) {
        if (path === '/api/desktop/watch') return desktop.watch(res)
        if (path === '/api/local' && desktop.store) return respond(await desktop.store(input))
        if (path === '/api/update/check' && desktop.updates)
          return respond(await desktop.updates.check(signal))
        if (path === '/api/update/install' && desktop.updates) {
          if (updating || [...sessions.values()].some((s) => s.pending))
            throw new Failure('请先等待当前任务结束。', 409)
          updating = true
          try {
            const staged = await desktop.updates.download(input.version, signal, emit)
            signal.throwIfAborted()
            await desktop.restart(staged)
            res.once('finish', desktop.quit)
            await emit({ type: 'end' })
            return res.end()
          } catch (e) {
            updating = false
            throw e
          }
        }
        if (path === '/api/desktop/quit') {
          if (updating || [...sessions.values()].some((s) => s.pending))
            throw new Failure('还有请求正在处理，请稍后再退出。', 409)
          sessions.clear()
          setSession('')
          res.once('finish', desktop.quit)
          return respond({ stopped: true })
        }
      }
      if (path === '/api/session') {
        if (memory && !session && !updating) {
          if (sessions.size >= 100) throw new Failure('临时会话已满。', 503)
          const saved = await memory.read()
          if (saved.image || saved.text) {
            session = { ...saved, used: now(), pending: 0 }
            install(session)
          } else if (saved.vaultError) session = saved
        }
        return respond({
          ...summary(session),
          vaultError: session?.vaultError,
          desktopVersion: desktop?.version
        })
      }
      if (updating) throw new Failure('正在安装更新。', 409)
      if (path === '/api/connect' || path === '/api/probe') {
        const start = Date.now()
        const result = await configure(
          input,
          session,
          AbortSignal.any([signal, AbortSignal.timeout(25000)]),
          transport
        )
        if (signal.aborted || res.destroyed) return
        const { target, channel, available, verified, listed } = result
        if (path === '/api/probe') return respond({ verified, listed, ms: Date.now() - start })
        if (session?.pending) throw new Failure('请等待当前请求完成。', 409)
        if (sessions.size >= 100 && !session) throw new Failure('临时会话已满。', 503)
        const next = { ...session, [target]: channel, used: now(), pending: 0 }
        if (target === 'image') next.available = available
        if (memory) {
          await memory.change(revision, async () => {
            if (pending() || updating) throw new Failure('请等待当前任务完成。', 409)
            next.vaultError = await memory.save(target, channel, input.remember !== false)
            sessions.clear()
            install(next)
          })
        } else install(next)
        return respond(
          input.target
            ? { ...summary(next), vaultError: next.vaultError }
            : { connected: true, models: available }
        )
      }
      if (path === '/api/disconnect') {
        if (session?.pending || (memory && pending())) throw new Failure('请等待当前请求完成。', 409)
        if (memory)
          await memory.change(revision, async () => {
            sessions.clear()
            await memory.clear()
          })
        sessions.delete(id)
        setSession('')
        return respond({ connected: false })
      }
      if (!session || (!session.image && path !== '/api/optimize'))
        throw new Failure('请先配置 API Key，会话空闲 60 分钟后自动过期。', 401)
      if (session.pending >= 4) throw new Failure('当前请求较多，请稍后重试。', 429)
      active = session
      active.used = now()
      active.pending++
      if (path === '/api/optimize') {
        const result = await optimizeText(session, input, signal, transport)
        const viaImage = input.style === 'describe' && input.useImageKey === true
        if (!viaImage && session.text) await memory?.success(session, 'text')
        if (viaImage || session.text?.config.mode !== 'independent') await memory?.success(session, 'image')
        return respond(result)
      }
      const custom = session.image.config.provider === 'custom'
      if (custom && path !== '/api/images') throw new Failure('自定义图片接口不支持批处理。', 403)
      const api = createProvider(session.image.key, signal, transport)
      switch (path) {
        case '/api/images':
          if (custom) await compatibleImages(session.image, input, signal, transport, emit)
          else await api.images(input, emit)
          await memory?.success(session, 'image', { generation: input.model, route: 'direct' })
          break
        case '/api/results':
          await api.results(input.id, emit)
          break
        case '/api/batches':
          const batch = await api.submit(input)
          await memory?.success(session, 'image', { generation: input.model, route: 'batch' })
          return respond(batch)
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
            : '服务连接中断或超时。请先核对服务商用量或批次，再决定是否重试。'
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
