import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile, readdir, writeFile, unlink, rename, stat, realpath, lstat } from 'node:fs/promises'
import { join, basename, isAbsolute } from 'node:path'
import { randomUUID } from 'node:crypto'
import { Failure } from './requests.js'

export async function pickFolder(launcher) {
  const { stdout } = await promisify(execFile)(launcher, ['--choose-folder'])
  return Buffer.from(stdout.trim(), 'base64').toString('utf8')
}
export function localStore(root, pick, open) {
  const file = join(root, 'folders.json')
  const chosen = new Map()
  const fields = ['gallery', 'prompts']
  async function config() {
    try {
      return JSON.parse(await readFile(file, 'utf8'))
    } catch (e) {
      if (e.code === 'ENOENT') return {}
      throw e
    }
  }
  async function folder(dir) {
    if (!isAbsolute(dir) || !(await stat(dir)).isDirectory()) throw new Failure('请选择有效文件夹。')
    const real = await realpath(dir)
    const probe = join(real, '.huiguang-' + randomUUID() + '.tmp')
    await writeFile(probe, '', { flag: 'wx' })
    await unlink(probe)
    return real
  }
  async function list(dir, pattern, limit) {
    if (!dir) return []
    const entries = await readdir(dir, { withFileTypes: true })
    const files = []
    for (const item of entries) {
      if (!item.isFile() || !pattern.test(item.name)) continue
      const path = join(dir, item.name)
      const metadata = await lstat(path)
      if (metadata.isFile() && metadata.size <= limit)
        files.push({ name: item.name, time: metadata.mtimeMs, path })
    }
    return files.sort((a, b) => b.time - a.time)
  }
  async function dispatch({ op, kind, tickets, data, format, prompts, id, offset = 0 }) {
    const dirs = await config()
    if (op === 'config') return dirs
    if (op === 'choose' && fields.includes(kind)) {
      const path = await pick()
      if (!path) return {}
      const dir = await folder(path)
      const token = randomUUID()
      if (chosen.size >= 32) chosen.delete(chosen.keys().next().value)
      chosen.set(token, { dir, kind })
      return { token, dir }
    }
    if (op === 'save') {
      for (const field of fields) {
        if (tickets?.[field] === null) delete dirs[field]
        else if (tickets?.[field]) {
          const selection = chosen.get(tickets[field])
          if (selection?.kind !== field) throw new Failure('请重新选择目录。')
          dirs[field] = await folder(selection.dir)
        }
      }
      const tmp = file + '.' + randomUUID()
      await writeFile(tmp, JSON.stringify(dirs), { flag: 'wx' })
      await rename(tmp, file)
      chosen.clear()
      return dirs
    }
    if (op === 'open' && fields.includes(kind) && dirs[kind]) {
      const dir = await realpath(dirs[kind])
      if (!(await stat(dir)).isDirectory()) throw new Failure('目录不可用。')
      await open(dir)
      return {}
    }
    if (op === 'writeImage') {
      if (!dirs.gallery) return {}
      if (!['png', 'jpg', 'webp'].includes(format) || typeof data !== 'string')
        throw new Failure('图片数据无效。')
      const bytes = Buffer.from(data, 'base64')
      if (!bytes.length || bytes.length > 35 * 1024 * 1024) throw new Failure('图片文件过大。')
      const name = 'HG-' + Date.now() + '-' + randomUUID() + '.' + format
      await writeFile(join(dirs.gallery, name), bytes, { flag: 'wx' })
      return { name }
    }
    if (op === 'writePrompts') {
      if (!dirs.prompts) return {}
      if (!Array.isArray(prompts) || prompts.length > 100) throw new Failure('无法保存提示词。')
      for (const p of prompts) {
        if (typeof p !== 'string' || p.length > 32000) throw new Failure('提示词过长。')
        await writeFile(join(dirs.prompts, 'HG-' + Date.now() + '-' + randomUUID() + '.txt'), p, {
          flag: 'wx'
        })
      }
      return { saved: true }
    }
    if (op === 'prompts') {
      const entries = await list(dirs.prompts, /\.(txt|md|markdown)$/i, 128000)
      const rows = []
      if (!Number.isSafeInteger(offset) || offset < 0) throw new Failure('无效页码。')
      for (const { path, name, time } of entries.slice(offset, offset + 60)) {
        const text = (await readFile(path, 'utf8')).replace(/^\uFEFF/, '').trim()
        if (!text || text.length > 32000) continue
        const history = /^HG-\d+-[\da-f-]{36}\.txt$/i.test(name)
        rows.push({ name, text, time, history })
      }
      return { rows, more: offset + 60 < entries.length }
    }
    const pattern = /^HG-\d+-[\da-f-]{36}\.(png|jpg|webp)$/i
    if (op === 'gallery')
      return {
        files: (await list(dirs.gallery, pattern, 35 * 1024 * 1024)).map(({ name, time }) => ({ name, time }))
      }
    if (
      op === 'readImage' &&
      dirs.gallery &&
      typeof id === 'string' &&
      basename(id) === id &&
      pattern.test(id)
    ) {
      const path = join(dirs.gallery, id)
      const info = await lstat(path)
      if (info.isFile() && info.size <= 35 * 1024 * 1024)
        return { data: (await readFile(path)).toString('base64') }
    }
    throw new Failure('该本地操作不可用。')
  }
  return async (input) => {
    try {
      return await dispatch(input)
    } catch (err) {
      if (err instanceof Failure) throw err
      throw new Failure('无法访问本地文件夹，请检查路径、磁盘空间和读写权限。', 409)
    }
  }
}
