import { spawn, execFile } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { startDesktop } from '../server/desktop.js'
import { localStore, pickFolder } from '../server/local.js'
import { updater, replaceLauncher } from '../server/update.js'
import info from '../package.json' with { type: 'json' }

const launcher = process.env.HUIGUANG_LAUNCHER
if (process.argv[2] === '--apply-update') {
  await replaceLauncher(launcher, process.argv[3], process.argv[4])
} else {
  try {
    const services = launcher
      ? {
          store: localStore(
            process.cwd(),
            () => pickFolder(launcher),
            (dir) => {
              const child = execFile(join(process.env.SystemRoot, 'explorer.exe'), [dir], {
                windowsHide: true
              })
              child.on('error', () => {})
              child.unref()
            }
          ),
          updates: updater(info.version, launcher),
          async restart({ temp, hash }) {
            const helper = spawn(process.execPath, [process.argv[1], '--apply-update', temp, hash], {
              windowsHide: true,
              detached: true,
              stdio: 'ignore'
            })
            await once(helper, 'spawn')
            helper.unref()
          }
        }
      : {}
    const server = await startDesktop({
      version: info.version,
      services,
      open: (url) => console.log('OPEN ' + url)
    })
    if (server) {
      const stop = () => {
        server.close()
        server.closeAllConnections()
      }
      process.once('SIGINT', stop)
      process.once('SIGTERM', stop)
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
