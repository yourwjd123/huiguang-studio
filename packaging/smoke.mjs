// Runs the actual Windows GUI launchers with a fresh, isolated user cache.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import info from '../package.json' with { type: 'json' }
import runtime from './runtime.json' with { type: 'json' }

const dir = resolve(process.argv[2])
const version = info.version
const origin = 'http://127.0.0.1:37671'
const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const lite = 'Huiguang-Studio-Lite-' + version + '-Windows-x64.exe'
const files = [lite]
if (process.argv.includes('--include-full')) files.push('Huiguang-Studio-' + version + '-Windows-x64.exe')
assert.equal(process.platform + '-' + process.arch, 'win32-x64')
assert.deepEqual(readdirSync(dir).filter((name) => name.endsWith('.exe')).sort(), [...files].sort())

async function post(route) {
  const response = await fetch(origin + '/api/' + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin, 'X-Huiguang': '1' },
    body: '{}',
    signal: AbortSignal.timeout(15000)
  })
  assert.equal(response.status, 200)
  return route === 'desktop/watch' ? response.body.getReader() : response.json()
}

for (const file of files) {
  const binary = join(dir, file)
  const bytes = readFileSync(binary)
  const pe = bytes.readUInt32LE(0x3c)
  assert.equal(bytes.readUInt16LE(pe + 4), 0x8664, 'Requires Windows x64')
  assert.equal(bytes.readUInt16LE(pe + 24 + 68), 2, 'Requires GUI subsystem')
  if (file === lite) assert.ok(bytes.length < 2 * 1024 * 1024)
  console.log(file, hash(binary))
  const stage = mkdtempSync(join(tmpdir(), '绘光 Studio '))
  const root = join(stage, 'Huiguang-Studio')
  const nodeDir = join(root, 'runtime', 'node-' + runtime.version + '-win-x64')
  const node = join(nodeDir, 'node.exe')
  const app = join(root, 'app', version, 'studio.mjs')
  const env = { ...process.env, LOCALAPPDATA: stage, NODE_OPTIONS: '--invalid-option-to-test-clean-start' }

  async function run(offline, check) {
    const args = offline ? ['--no-open', '--offline'] : ['--no-open']
    const child = spawn(binary, args, { cwd: stage, env, stdio: 'inherit' })
    const done = once(child, 'exit')
    const deadline = Date.now() + (offline ? 30000 : 150000)
    try {
      if (!check) {
        assert.equal((await done)[0], 1)
        return
      }
      let session
      while (Date.now() < deadline && !session) {
        assert.equal(child.exitCode, null, 'Launcher exited before the service was ready')
        try {
          session = await post('session')
        } catch (err) {
          if (err.cause?.code !== 'ECONNREFUSED') throw err
          await wait(250)
        }
      }
      assert.deepEqual(session, { connected: false, desktopVersion: version })
      await check()
      const timeout = setTimeout(() => child.kill(), 12000)
      try {
        assert.equal((await done)[0], 0, 'Windows launcher did not exit normally')
      } finally {
        clearTimeout(timeout)
      }
      await assert.rejects(fetch(origin, { signal: AbortSignal.timeout(2000) }), 'Service still running')
    } finally {
      if (child.exitCode === null && !child.killed) child.kill()
    }
  }

  if (file === lite) {
    await run(true)
    assert.ok(!existsSync(node), 'Offline first start unexpectedly downloaded Node')
  }
  await run(file !== lite, async () => {
    assert.equal(hash(node), runtime.exeSha256)
    assert.equal(hash(join(nodeDir, 'LICENSE')), runtime.licenseSha256)
    assert.match(await (await fetch(origin)).text(), /<title>绘光/)
    assert.match(await (await fetch(origin + '/node-license.txt')).text(), /Copyright Node.js contributors/)
    assert.equal((await fetch(origin + '/art/0.webp')).status, 200)
    const view = await post('desktop/watch')
    assert.match(Buffer.from((await view.read()).value).toString(), /ready/)
    execFileSync(binary, ['--no-open', '--offline'], { cwd: stage, env, timeout: 20000 })
    await view.cancel()
    await wait(400)
    const second = await post('desktop/watch')
    await wait(3000)
    assert.equal((await post('session')).desktopVersion, version)
    await second.cancel()
  })
  console.log('First setup, license, duplicate, reload, last-tab close and process exit passed')
  const installed = statSync(node).mtimeMs
  const bundled = hash(app)
  writeFileSync(app, 'broken cached app')
  await run(true, async () => {
    assert.equal(statSync(node).mtimeMs, installed, 'Cached runtime unexpectedly changed')
    assert.equal(hash(app), bundled, 'Damaged app was not repaired')
    assert.equal((await post('desktop/quit')).stopped, true)
  })
  console.log('Offline restart, cache reuse, app repair and manual quit passed')
  if (file === lite) {
    writeFileSync(node, 'broken cached runtime')
    await run(true)
    console.log('Refused an invalid cached runtime')
  }
}
