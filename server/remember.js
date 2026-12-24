import { Failure } from './requests.js'
import { official } from './connections.js'
import { models, supportsBatch } from '../public/models.js'

const targets = ['image', 'text']
const warning = 'Windows 凭据管理器不可用，请检查系统权限或取消勾选记住连接。'

// Each entry binds one secret to its endpoint. Shared text never stores a second copy.
function record(channel) {
  const { config, key } = channel
  return { config, key: ['shared', 'off'].includes(config.mode) ? undefined : key }
}
function restore(target, saved) {
  if (!saved) return
  const { config, key } = saved
  const { mode, provider, base, model, edit, mask, vision, generation, route } = config
  if (target === 'text' && mode === 'off') return { config: { mode } }
  if (target === 'image' ? mode !== 'image' : !['independent', 'shared'].includes(mode)) throw Error()
  if (
    !['openai', 'deepseek', 'custom'].includes(provider) ||
    typeof model !== 'string' ||
    typeof base !== 'string'
  )
    throw Error()
  if (
    (provider === 'openai' && base !== official) ||
    (provider === 'deepseek' && base !== 'https://api.deepseek.com/v1') ||
    new URL(base).protocol !== 'https:'
  )
    throw Error()
  if (mode === 'shared' ? provider !== 'openai' : typeof key !== 'string' || !key) throw Error()
  const safe = {
    mode,
    provider,
    base,
    model,
    edit: !!edit,
    mask: !!mask,
    vision: !!vision,
    verified: true,
    remember: true
  }
  if (target === 'image' && provider === 'openai' && Object.hasOwn(models, generation)) {
    safe.generation = generation
    safe.route = route === 'batch' && supportsBatch(generation) ? 'batch' : 'direct'
  }
  return { config: safe, base, key: mode === 'shared' ? undefined : key }
}

export function remembered(vault) {
  let revision = 0
  let busy = false
  async function change(expected, operation) {
    if (busy || revision !== expected) throw new Failure('连接设置已变化，请刷新后重试。', 409)
    busy = true
    revision++
    try {
      return await operation()
    } finally {
      busy = false
    }
  }
  async function read() {
    const current = revision
    const result = {}
    for (const target of targets) {
      try {
        const channel = restore(target, await vault.read(target))
        if (channel) result[target] = channel
      } catch {
        result.vaultError = warning
      }
    }
    if (current !== revision || busy) throw new Failure('正在更新连接设置。', 409)
    return result
  }
  async function save(target, channel, remember) {
    const cfg = channel.config
    cfg.remember = remember
    const waiting = remember && cfg.verified === false
    try {
      await vault.write(target, remember && !waiting ? record(channel) : null)
    } catch {
      if (!remember || waiting || cfg.mode === 'off' || cfg.mode === 'shared')
        throw new Failure('无法删除原有凭据，请检查 Windows 凭据管理器后重试。', 409)
      cfg.remember = false
      return warning
    }
  }
  async function success(s, target, options) {
    const channel = s[target]
    if (!channel?.config.remember) return
    const cfg = channel.config
    const changes = options && cfg.provider === 'openai' ? options : {}
    if (cfg.verified && Object.entries(changes).every(([k, v]) => cfg[k] === v)) return
    const next = { ...channel, config: { ...cfg, ...changes, verified: true } }
    try {
      await vault.write(target, record(next))
      channel.config = next.config
    } catch {
      s.vaultError = warning
    }
  }
  async function clear() {
    const results = await Promise.allSettled(targets.map((k) => vault.write(k, null)))
    if (results.some((r) => r.status === 'rejected'))
      throw new Failure('未能全部删除，请重试或在 Windows 凭据管理器中删除 HuiguangStudio 条目。', 409)
  }
  return {
    read,
    save,
    success,
    clear,
    change,
    get revision() {
      return revision
    },
    get busy() {
      return busy
    }
  }
}
