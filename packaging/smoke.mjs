// Exercise the downloaded release binary with an isolated working directory.
import { spawn, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

const dir = resolve(process.argv[2])
const stage = mkdtempSync(join(tmpdir(), 'Huiguang Studio '))
const files = readdirSync(dir).filter((name) => name.startsWith('Huiguang-Studio-'))
assert.equal(files.length, 1)
const file = files[0],
  archive = join(dir, file)
const hash = createHash('sha256').update(readFileSync(archive)).digest('hex')
assert.ok(
  readFileSync(join(dir, 'SHA256SUMS.txt'), 'utf8')
    .split(/\r?\n/)
    .includes(hash + '  ' + file)
)
console.log(file, hash)
let binary = archive
if (process.platform === 'darwin') {
  execFileSync('ditto', ['-x', '-k', archive, stage])
  const app = join(stage, 'Huiguang Studio.app')
  execFileSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app], { stdio: 'inherit' })
  binary = join(app, 'Contents', 'MacOS', 'Huiguang')
} else if (process.platform === 'linux') {
  execFileSync('tar', ['-xzf', archive, '-C', stage])
  binary = join(stage, 'Huiguang-Studio')
}
const opts = { cwd: stage, encoding: 'utf8', timeout: 20000 }
const version = execFileSync(binary, ['--version'], opts).trim()
console.log(version)
assert.ok(version.includes(file.includes('-arm64.') ? '-arm64)' : '-x64)'))
const child = spawn(binary, ['--no-open'], { cwd: stage, stdio: ['ignore', 'pipe', 'inherit'] })
const done = once(child, 'exit')
const timeout = setTimeout(() => child.kill(), 30000)
try {
  let text = ''
  for await (const chunk of child.stdout.iterator({ destroyOnReturn: false })) {
    text += chunk.toString()
    if (text.match(/http:\/\/127\.0\.0\.1:\d+\//)) break
  }
  const origin = text.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
  assert.ok(origin, 'did not receive a local server address')
  async function post(route) {
    const response = await fetch(origin + '/api/' + route, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, 'X-Huiguang': '1' },
      body: '{}'
    })
    assert.equal(response.status, 200)
    return response.json()
  }
  assert.match(await (await fetch(origin)).text(), /<title>绘光/)
  const session = await post('session')
  assert.equal(session.connected, false)
  assert.ok(version.includes(' ' + session.desktopVersion + ' '))
  assert.equal((await fetch(origin + '/art/0.webp')).status, 200)
  execFileSync(binary, ['--no-open'], opts)
  assert.equal((await post('desktop/quit')).stopped, true)
  assert.equal((await done)[0], 0)
  console.log('Launch, local page, duplicate launch and shutdown passed')
} finally {
  clearTimeout(timeout)
  if (child.exitCode === null) child.kill()
}
