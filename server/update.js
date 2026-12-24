import { createHash, randomUUID } from 'node:crypto'
import { readFile, writeFile, rename, unlink, copyFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { Failure } from './requests.js'
const repo = 'yourwjd123/huiguang-studio'
export function releaseInfo(release, current) {
  const version = /^v(\d{1,6}\.\d{1,6}\.\d{1,6})$/.exec(release.tag_name)?.[1]
  if (!version || release.draft || release.prerelease) throw new Failure('未找到有效的正式版本。')
  const old = current.split('.').map(Number)
  const diff = version
    .split('.')
    .map((x, i) => Number(x) - old[i])
    .find((n) => n !== 0)
  if (!(diff > 0)) return { current, update: false }
  const name = 'Huiguang-Studio-Lite-' + version + '-Windows-x64.exe'
  const asset = release.assets?.find((a) => a.name === name)
  const url = 'https://github.com/' + repo + '/releases/download/v' + version + '/' + name
  if (
    asset?.browser_download_url !== url ||
    !/^sha256:[a-f0-9]{64}$/.test(asset.digest) ||
    !(asset.size > 0 && asset.size < 32 * 1024 * 1024)
  )
    throw new Failure('发布包缺失或缺少文件校验信息，请前往 GitHub 查看。')
  return {
    current,
    update: true,
    version,
    url,
    hash: asset.digest.slice(7),
    size: asset.size,
    notes: String(release.body || '').slice(0, 4000)
  }
}
export function verifyBinary(bytes, hash) {
  if (
    createHash('sha256').update(bytes).digest('hex') !== hash ||
    bytes.length < 256 ||
    bytes.toString('ascii', 0, 2) !== 'MZ'
  )
    throw new Failure('更新包校验失败，原程序已保留。')
  const p = bytes.readUInt32LE(60)
  if (
    p + 94 > bytes.length ||
    bytes.readUInt32LE(p) !== 0x4550 ||
    bytes.readUInt16LE(p + 4) !== 0x8664 ||
    bytes.readUInt16LE(p + 92) !== 2
  )
    throw new Failure('更新包不是 Windows x64 轻量版。')
}
export function updater(current, target, transport = fetch) {
  let last
  async function check(signal) {
    const res = await transport('https://api.github.com/repos/' + repo + '/releases/latest', {
      headers: { 'User-Agent': 'Huiguang-Studio/' + current },
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(20000)])
    })
    if (!res.ok) throw new Failure('GitHub 版本检查失败，请稍后再试。', 502)
    return (last = releaseInfo(await res.json(), current))
  }
  async function download(version, signal, emit) {
    const next = last
    if (!next?.update || version !== next.version || !target) throw new Failure('请重新检查更新。')
    const res = await transport(next.url, { signal, headers: { 'User-Agent': 'Huiguang-Studio/' + current } })
    if (!res.ok) throw new Failure('无法下载更新，请稍后再试。')
    const parts = []
    let size = 0
    for await (const chunk of res.body) {
      size += chunk.length
      if (size > next.size) throw new Failure('更新包大小异常。')
      parts.push(chunk)
      await emit({ type: 'download', size })
    }
    const bytes = Buffer.concat(parts)
    verifyBinary(bytes, next.hash)
    if (size !== next.size) throw new Failure('下载未完成。')
    const temp = target + '.' + randomUUID() + '.part'
    try {
      await writeFile(temp, bytes, { flag: 'wx' })
    } catch {
      throw new Failure('无法写入启动器目录，请确认有写入权限。')
    }
    return { temp, hash: next.hash }
  }
  return { check, download }
}

// The detached helper waits for the launcher to exit before replacing its file.
export async function replaceLauncher(
  target,
  temp,
  hash,
  launch = async (file) => {
    const child = spawn(file, process.env.HUIGUANG_NO_OPEN === '1' ? ['--no-open'] : [], {
      detached: true,
      stdio: 'ignore'
    })
    await once(child, 'spawn')
    child.unref()
  }
) {
  if (!target || !temp.startsWith(target + '.') || !/^\.[a-f0-9-]{36}\.part$/.test(temp.slice(target.length)))
    throw new Error('Invalid update path')
  verifyBinary(await readFile(temp), hash)
  const backup = temp + '.bak'
  await copyFile(target, backup, constants.COPYFILE_EXCL)
  for (let n = 0; ; n++) {
    try {
      await rename(temp, target)
      break
    } catch (err) {
      if (n >= 80 || !['EBUSY', 'EPERM', 'EACCES'].includes(err.code)) throw err
      await wait(250)
    }
  }
  try {
    verifyBinary(await readFile(target), hash)
    await launch(target)
    await unlink(backup).catch(() => {})
  } catch {
    await rename(backup, target)
    await launch(target)
  }
}
