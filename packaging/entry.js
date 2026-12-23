import { getAsset } from 'node:sea'
import { startDesktop } from '../server/desktop.js'
import info from '../package.json' with { type: 'json' }

const args = process.argv.slice(2)
if (args.includes('--license')) {
  process.stdout.write(Buffer.from(getAsset('node-license.txt')))
} else if (args.includes('--version')) {
  console.log('Huiguang Studio ' + info.version + ' (' + process.platform + '-' + process.arch + ')')
} else {
  if (process.platform === 'win32') process.title = '绘光 · 图片工作台'
  try {
    const server = await startDesktop({
      version: info.version,
      open: args.includes('--no-open') ? () => {} : undefined
    })
    if (server) {
      const stop = () => {
        server.close()
        server.closeAllConnections()
      }
      process.once('SIGINT', stop)
      process.once('SIGTERM', stop)
    } else {
      console.log('已通知正在运行的绘光打开工作台。')
    }
  } catch (error) {
    console.error('无法启动绘光。', error.message)
    process.exitCode = 1
    if (process.stdin.isTTY) {
      console.log('按回车键关闭。')
      process.stdin.once('data', () => process.stdin.pause())
    }
  }
}
