import { startDesktop } from '../server/desktop.js'
import info from '../package.json' with { type: 'json' }

try {
  // The Windows GUI owns browser activation, including subsequent launches.
  const server = await startDesktop({
    version: info.version,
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
