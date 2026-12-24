// Runs the Windows x64 Lite launcher with a fresh, isolated user cache.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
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
const file = 'Huiguang-Studio-Lite-' + version + '-Windows-x64.exe'
assert.equal(process.platform + '-' + process.arch, 'win32-x64')
assert.deepEqual(
  readdirSync(dir)
    .filter((name) => name.endsWith('.exe'))
    .sort(),
  [file]
)

async function post(route, data = {}) {
  const response = await fetch(origin + '/api/' + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin, 'X-Huiguang': '1' },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(15000)
  })
  assert.equal(response.status, 200)
  return route === 'desktop/watch' ? response.body.getReader() : response.json()
}

const binary = join(dir, file)
const bytes = readFileSync(binary)
const pe = bytes.readUInt32LE(0x3c)
assert.equal(bytes.readUInt16LE(pe + 4), 0x8664, 'Requires Windows x64')
assert.equal(bytes.readUInt16LE(pe + 24 + 68), 2, 'Requires GUI subsystem')
assert.ok(bytes.length < 2 * 1024 * 1024)
console.log(file, hash(binary))
const stage = mkdtempSync(join(tmpdir(), '绘光 Studio '))
const root = join(stage, 'Huiguang-Studio')
const nodeDir = join(root, 'runtime', 'node-' + runtime.version + '-win-x64')
const node = join(nodeDir, 'node.exe')
const app = join(root, 'app', version, 'studio.mjs')
const env = {
  ...process.env,
  LOCALAPPDATA: stage,
  HUIGUANG_TEST_ID: randomUUID(),
  NODE_OPTIONS: '--invalid-option-to-test-clean-start'
}

async function run(offline, check, expected = {}) {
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
    assert.deepEqual(session, { connected: false, desktopVersion: version, ...expected })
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

await run(true)
assert.ok(!existsSync(node), 'Offline first start unexpectedly downloaded Node')
await run(false, async () => {
  assert.equal(hash(node), runtime.exeSha256)
  assert.equal(hash(join(nodeDir, 'LICENSE')), runtime.licenseSha256)
  assert.match(await (await fetch(origin)).text(), /<title>绘光/)
  assert.match(await (await fetch(origin + '/node-license.txt')).text(), /Copyright Node.js contributors/)
  assert.equal((await fetch(origin + '/art/0.webp')).status, 200)
  assert.deepEqual(await post('local', { op: 'config' }), {})
  for (const asset of ['desk.js', 'desk.css', 'panels.js', 'annotate.js']) {
    assert.equal((await fetch(origin + '/' + asset)).status, 200)
  }
  const view = await post('desktop/watch')
  assert.match(Buffer.from((await view.read()).value).toString(), /ready/)
  execFileSync(binary, ['--no-open', '--offline'], { cwd: stage, env, timeout: 20000 })
  await view.cancel()
  await wait(400)
  const second = await post('desktop/watch')
  await wait(3000)
  assert.equal((await post('session')).desktopVersion, version)
  const stored = await post('connect', { target: 'text', mode: 'off' })
  assert.equal(stored.text.mode, 'off')
  await second.cancel()
})
console.log('First setup, license, duplicate, reload, last-tab close and process exit passed')
const installed = statSync(node).mtimeMs
const bundled = hash(app)
writeFileSync(app, 'broken cached app')
await run(
  true,
  async () => {
    assert.equal(statSync(node).mtimeMs, installed, 'Cached runtime unexpectedly changed')
    assert.equal(hash(app), bundled, 'Damaged app was not repaired')
    assert.deepEqual(await post('disconnect'), { connected: false })
    assert.deepEqual(await post('session'), { connected: false, desktopVersion: version })
    assert.equal((await post('desktop/quit')).stopped, true)
  },
  { text: { mode: 'off' } }
)
console.log('Windows vault save, restart, restore and full deletion passed')
console.log('Offline restart, cache reuse, app repair and manual quit passed')
// Exercise the bundled helper, file replacement and automatic relaunch
// with a local copy of this exact build and an isolated user profile.
const target = join(stage, '绘光 update.exe')
const temp = target + '.' + randomUUID() + '.part'
writeFileSync(target, 'old')
writeFileSync(temp, bytes)
const updateEnv = { ...env, HUIGUANG_LAUNCHER: target, HUIGUANG_NO_OPEN: '1' }
delete updateEnv.NODE_OPTIONS
execFileSync(node, [app, '--apply-update', temp, hash(binary)], { cwd: root, env: updateEnv, timeout: 40000 })
assert.equal(hash(target), hash(binary))
assert.ok(!existsSync(temp))
let relaunched = false
for (let i = 0; i < 100; i++) {
  try {
    const status = await post('session')
    assert.equal(status.desktopVersion, version)
    relaunched = true
    break
  } catch (e) {
    if (e.cause?.code !== 'ECONNREFUSED') throw e
  }
  await wait(250)
}
assert.ok(relaunched, 'Restarted server unavailable')
assert.equal((await post('desktop/quit')).stopped, true)
await wait(1500)
console.log('Bundled update helper replaced the launcher and restarted the workbench')
writeFileSync(node, 'broken cached runtime')
await run(true)
console.log('Refused an invalid cached runtime')
