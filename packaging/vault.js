// The GUI parent owns the two Credential Manager records. Never pass secrets
// through arguments, environment variables, local files or HTTP responses.
import { createInterface } from 'node:readline'

export function windowsVault() {
  const lines = createInterface({ input: process.stdin, terminal: false })
  let queue = Promise.resolve()
  let broken = false
  function exchange(target, value) {
    const task = queue.then(async () => {
      if (broken || !['image', 'text'].includes(target)) throw Error('Vault unavailable')
      const result = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          broken = true
          lines.off('line', reply)
          reject(Error('Vault timeout'))
        }, 7000)
        function reply(line) {
          clearTimeout(timer)
          resolve(line.trim())
        }
        lines.once('line', reply)
        process.stdout.write('HG-VAULT ' + target + ' ' + value + '\n')
      })
      if (result === 'ERROR') throw Error('Vault unavailable')
      return result
    })
    queue = task.catch(() => {})
    return task
  }
  return {
    close() {
      process.stdout.write('HG-DONE\n')
      lines.close()
      process.stdin.destroy()
    },
    async read(target) {
      const encoded = await exchange(target, 'READ')
      return encoded === 'EMPTY' ? null : JSON.parse(Buffer.from(encoded, 'base64').toString())
    },
    async write(target, record) {
      const data = record ? Buffer.from(JSON.stringify(record)).toString('base64') : 'DELETE'
      if ((await exchange(target, data)) !== 'OK') throw Error('Vault write failed')
    }
  }
}
