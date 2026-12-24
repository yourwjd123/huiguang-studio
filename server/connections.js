import { request } from 'node:https'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { Failure, imageRequest, promptRequest } from './requests.js'
import { createProvider } from './openai.js'
import { textModels } from '../public/models.js'

export const official = 'https://api.openai.com/v1'
const providers = { openai: official, deepseek: 'https://api.deepseek.com/v1' }
function endpoint(raw) {
  let url
  try {
    url = new URL(raw)
  } catch {
    throw new Failure('请输入完整的 HTTPS 接口地址。')
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    !url.hostname.includes('.') ||
    url.hostname.includes(':') ||
    isIP(url.hostname) ||
    url.href.length > 512
  )
    throw new Failure('请使用不含密钥和查询参数的公网 HTTPS 域名。')
  return url.href.replace(/\/+$/, '')
}

// Resolve once and pin the public IPv4 address for this connection, keeping TLS
// validation on the original hostname. Never follow a redirect with a credential.
export function publicAddress(ip) {
  const [a, b] = ip.split('.').map(Number)
  return (
    isIP(ip) === 4 &&
    ![0, 10, 127].includes(a) &&
    a < 224 &&
    !(a === 169 && b === 254) &&
    !(a === 100 && b >= 64 && b <= 127) &&
    !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && [0, 168].includes(b)) &&
    !(a === 198 && [18, 19].includes(b))
  )
}
async function remote(url, opts, transport) {
  if (transport !== fetch) return transport(url, { ...opts, redirect: 'error' })
  const target = new URL(url)
  if (target.protocol !== 'https:' || target.username || target.password || target.hostname.includes(':'))
    throw new Failure('不支持此资源地址。')
  const { address } = await lookup(target.hostname, { family: 4 })
  if (!publicAddress(address)) throw new Failure('接口地址必须指向公网。')
  const input = new Request(url, opts)
  const bytes = input.body ? Buffer.from(await input.arrayBuffer()) : null
  const headers = Object.fromEntries(input.headers)
  if (bytes) headers['content-length'] = bytes.length
  return new Promise((resolve, reject) => {
    const req = request(
      target,
      {
        family: 4,
        agent: false,
        lookup: (_name, _options, done) => done(null, address, 4),
        headers,
        method: input.method,
        signal: opts.signal
      },
      (res) => {
        let size = 0
        const chunks = []
        res.on('data', (chunk) => {
          size += chunk.length
          if (size > 80 * 1024 * 1024) res.destroy(new Failure('第三方响应过大。', 413))
          else chunks.push(chunk)
        })
        res.on('error', reject)
        res.on('end', () =>
          resolve(
            new Response([204, 205, 304].includes(res.statusCode) ? null : Buffer.concat(chunks), {
              status: res.statusCode
            })
          )
        )
      }
    )
    req.on('error', reject)
    req.end(bytes)
  })
}
async function call(config, path, signal, transport, data) {
  const headers = { Authorization: 'Bearer ' + config.key }
  if (data && !(data instanceof FormData)) {
    headers['Content-Type'] = 'application/json'
    data = JSON.stringify(data)
  }
  const res = await remote(
    config.base + path,
    { method: data ? 'POST' : 'GET', headers, body: data, signal },
    transport
  )
  if (!res.ok)
    throw new Failure('接口返回 HTTP ' + res.status + '，请检查地址、密钥、模型和访问权限。', res.status)
  return res.json()
}

export function summary(s) {
  return { connected: !!s?.image, models: s?.available, image: s?.image?.config, text: s?.text?.config }
}

export async function configure(input, s, signal, transport) {
  const target = input.target === 'text' ? 'text' : 'image'
  const old = s?.[target]
  const isText = target === 'text'
  const provider = input.provider || 'openai'
  const mode = isText ? input.mode || 'independent' : 'image'
  const model = String(input.model || '').trim()
  if (isText && mode === 'off') return { target, channel: { config: { mode } } }
  if (!['custom', 'openai', ...(isText ? ['deepseek'] : [])].includes(provider))
    throw new Failure('请选择服务商。')
  if (isText && !['shared', 'independent'].includes(mode)) throw new Failure('请选择密钥来源。')
  const shared = mode === 'shared'
  if (
    shared &&
    (!s?.image || s.image.config.provider !== 'openai' || s.image.base !== official || provider !== 'openai')
  )
    throw new Failure('请先连接官方图片 API，或单独配置文本密钥。')
  const base = provider === 'custom' ? endpoint(input.base) : providers[provider]
  const key = shared
    ? s.image.key
    : typeof input.key === 'string' && input.key.trim()
      ? input.key.trim()
      : old?.base === base && old.config.provider === provider && old.config.mode === mode
        ? old.key
        : ''
  if (
    !key ||
    !/^[!-~]{1,512}$/.test(key) ||
    key.startsWith('sk-admin-') ||
    (provider === 'openai' && !/^sk-[a-zA-Z0-9_-]{12,500}$/.test(key))
  )
    throw new Failure('请填写有效的 API Key，勿使用管理密钥。')
  if ((provider !== 'openai' || isText) && (!model || model.length > 180 || /[\r\n]/.test(model)))
    throw new Failure('请填写有效的模型 ID。')
  const config = {
    mode,
    provider,
    base,
    model,
    vision: isText && (provider === 'openai' || (provider === 'custom' && input.vision === true)),
    edit: !isText && (provider === 'openai' || input.edit === true),
    mask: !isText && (provider === 'openai' || (input.edit === true && input.mask === true))
  }
  const channel = { key, base, config }
  let available
  try {
    if (provider === 'openai') available = await createProvider(key, signal, transport).models()
    else {
      const list = await call(channel, '/models', signal, transport)
      if (!Array.isArray(list.data)) throw new Failure('未收到模型列表，请核对兼容接口。')
      available = list.data.map((x) => x.id)
    }
  } catch (err) {
    if (
      ![403, 404, 405].includes(err.status) ||
      !input.restricted ||
      (provider === 'openai' && err.status !== 403)
    )
      throw err
    available = null
  }
  config.verified = available !== null
  return {
    target,
    channel,
    available: provider === 'openai' ? available : undefined,
    verified: available !== null,
    listed: !model || !available || available.includes(model)
  }
}
export async function optimizeText(s, input, signal, transport) {
  const config = s.text?.config
  if (config?.mode === 'off') throw new Failure('文本增强已关闭。', 403)
  const useImage = input.style === 'describe' && input.useImageKey === true
  const text = useImage || !config || config.mode === 'shared' ? s.image : s.text
  if (!text || ((useImage || !config || config.mode === 'shared') && text.config.provider !== 'openai'))
    throw new Failure('请单独配置文本 API。')
  const model = useImage ? input.model : config?.model || input.model || textModels[0]
  if (text.config.provider === 'openai') {
    if (useImage && !textModels.includes(model)) throw new Failure('请选择可用的视觉模型。')
    return createProvider(text.key, signal, transport).optimize({ ...input, model }, !!config)
  }
  if (input.style === 'describe' && !config.vision) throw new Failure('请选择支持视觉输入的模型。')
  const req = promptRequest({ ...input, model }, true)
  const content = req.input[0].content
  const result = await call(text, '/chat/completions', signal, transport, {
    model,
    messages: [
      { role: 'system', content: req.instructions },
      {
        role: 'user',
        content:
          content.length === 1
            ? content[0].text
            : [
                { type: 'text', text: content[0].text },
                { type: 'image_url', image_url: { url: content[1].image_url } }
              ]
      }
    ]
  })
  const out = result.choices?.[0]
  if (
    typeof out?.message?.content !== 'string' ||
    !out.message.content.trim() ||
    out.finish_reason === 'length'
  )
    throw new Failure('未返回完整文本。', 502)
  return { text: out.message.content.trim() }
}

export async function compatibleImages(channel, input, signal, transport, emit) {
  const config = channel.config
  if ((input.mode === 'edit' && !config.edit) || (input.mask && !config.mask))
    throw new Failure('该接口未启用编辑或蒙版。')
  const { body, path, prompts } = imageRequest({ ...input, model: '25s', stream: false }, false)
  const fields = {
    model: config.model,
    prompt: prompts[0],
    n: body.n,
    size: body.size,
    quality: body.quality,
    output_format: body.output_format
  }
  if (body.output_compression != null) fields.output_compression = body.output_compression
  if (body.background !== 'auto') fields.background = body.background
  let payload = fields
  if (body.images) {
    payload = new FormData()
    for (const [k, v] of Object.entries(fields)) payload.append(k, String(v))
    const add = (name, url, index) => {
      const [prefix, encoded] = url.split(',')
      const type = prefix.slice(5, -7)
      payload.append(
        name,
        new Blob([Buffer.from(encoded, 'base64')], { type }),
        name + index + '.' + type.split('/')[1]
      )
    }
    body.images.forEach((im, j) => add(body.images.length === 1 ? 'image' : 'image[]', im.image_url, j))
    if (body.mask) add('mask', body.mask.image_url, 0)
  }
  const result = await call(channel, path, signal, transport, payload)
  let count = 0
  for (const item of result.data || []) {
    let data = item.b64_json
    if (!data && item.url) {
      const file = await remote(item.url, { signal, method: 'GET', headers: {} }, transport)
      if (file.ok) data = Buffer.from(await file.arrayBuffer()).toString('base64')
    }
    if (typeof data === 'string' && data) {
      await emit({ type: 'image', data })
      count++
    }
  }
  if (!count) throw new Failure('接口没有返回可用图片，请先核实用量。', 502)
}
