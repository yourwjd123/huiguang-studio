import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { request } from 'node:http'
import { win32 } from 'node:path'
import { studio } from './main.js'

const host = '127.0.0.1'
export const firstPort = 37671

export function browserCommand(url, platform = process.platform) {
  if (platform === 'win32') {
    const system = win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32')
    return [win32.join(system, 'rundll32.exe'), ['url.dll,FileProtocolHandler', url]]
  }
  if (platform === 'darwin') return ['/usr/bin/open', [url]]
  return ['/usr/bin/xdg-open', [url]]
}

function openBrowser(url) {
  const [program, args] = browserCommand(url)
  const child = spawn(program, args, { stdio: 'ignore', windowsHide: true })
  const fallback = () => console.error('请复制上方地址到浏览器中打开。')
  child.once('error', fallback)
  child.once('exit', (code) => {
    if (code) fallback()
  })
  child.unref()
}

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

export async function startDesktop({ version, port = firstPort, open = openBrowser, idleMs = 300000 }) {
  let idleTimer,
    stopping = false
  const desktop = {
    version,
    open() {
      desktop.touch()
      open('http://' + host + ':' + server.address().port + '/')
    },
    touch() {
      if (stopping) return
      clearTimeout(idleTimer)
      // Closing a tab should not abort a paid request in progress.
      idleTimer = setTimeout(() => {
        server.getConnections((err, count) => {
          if (err || count) desktop.touch()
          else desktop.quit()
        })
      }, idleMs)
      idleTimer.unref()
    },
    quit() {
      if (stopping) return
      stopping = true
      clearTimeout(idleTimer)
      server.close()
      server.closeIdleConnections()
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
    const address = 'http://' + host + ':' + server.address().port + '/'
    console.log('绘光 v' + version + ' 已启动\n\n  ' + address + '\n')
    console.log('请保留此窗口。点击工作台右上角的退出按钮可停止本地服务。')
    if (i > 0) console.log('常用端口被占用，已切换地址。原作品库仍保存在原地址下。')
    server.once('close', () => clearTimeout(idleTimer))
    desktop.open()
    return server
  }
  server.close()
  throw new Error('本机可用端口不足，请关闭占用端口的软件后重试。')
}
