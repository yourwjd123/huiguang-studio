import { buildBatch, Failure, imageRequest, promptRequest } from './requests.js'

const base = 'https://api.openai.com/v1'
const client = 'huiguang-studio'
const batchID = /^batch_[a-zA-Z0-9_-]{1,160}$/
const fileID = /^file[-_][a-zA-Z0-9_-]{1,160}$/
export const terminal = ['completed', 'failed', 'expired', 'cancelled']

// Do not echo provider messages containing request bodies, prompts or credentials.
export function describeError(status, code) {
  if (status === 401) return 'API Key 无效或已撤销，请重新配置。'
  if (status === 403) return '当前密钥没有此操作的权限，请检查项目权限、模型访问权限及组织验证。'
  if (status === 404) return '未找到模型、批次或文件，请核对项目和文件有效期。'
  if (status === 413) return '提交的图片或批次过大，请减小文件后再试。'
  if (code === 'insufficient_quota' || code === 'credit_balance_exhausted')
    return 'OpenAI 账户可用额度不足，请查看 API 余额和用量上限。'
  if (status === 429) return '请求触发使用限制，请查看限额，稍后再试。'
  if (/safety|moderation|policy/i.test(code || '')) return '请求未通过内容审核，请调整提示词或图片。'
  if (status >= 500) return 'OpenAI 服务暂时不可用，请稍后重试。'
  return 'OpenAI 未接受请求，请检查模型、图片和参数。'
}
function errorFor(status, error) {
  const code = String(error?.code || '')
  const tag = /^[a-zA-Z0-9_.-]{1,64}$/.test(code) && !code.startsWith('sk-') ? ' (' + code + ')' : ''
  return new Failure(describeError(status, code) + tag, status)
}

async function* lines(stream) {
  const decoder = new TextDecoder()
  let remaining = ''
  for await (const data of stream) {
    remaining += decoder.decode(data, { stream: true })
    let end
    while ((end = remaining.indexOf('\n')) >= 0) {
      yield remaining.slice(0, end).trimEnd()
      remaining = remaining.slice(end + 1)
    }
  }
  remaining += decoder.decode()
  if (remaining) yield remaining
}

function packBatch(job) {
  if (
    !batchID.test(job.id) ||
    job.metadata?.app !== client ||
    !['/v1/images/generations', '/v1/images/edits'].includes(job.endpoint)
  ) {
    throw new Failure('未找到本工作台创建的图像批次。', 404)
  }
  return {
    id: job.id,
    status: job.status,
    counts: job.request_counts,
    created: job.created_at,
    expires: job.expires_at,
    hasOutput: !!(job.output_file_id || job.error_file_id),
    errors: (job.errors?.data || []).map(
      (e) => '第 ' + (e.line || '?') + ' 行 · ' + describeError(400, e.code)
    )
  }
}

export function createProvider(key, signal, transport = fetch) {
  async function send(path, body, method = body ? 'POST' : 'GET') {
    const headers = { Authorization: 'Bearer ' + key }
    if (body && !(body instanceof FormData)) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(body)
    }
    const res = await transport(base + path, { method, headers, body, signal, redirect: 'error' })
    if (!res.ok) {
      const json = await res.json().catch(() => null)
      throw errorFor(res.status, json?.error)
    }
    return res
  }

  const json = async (...args) => (await send(...args)).json()
  async function images(input, emit) {
    const request = imageRequest(input, false)
    const res = await send(request.path, { ...request.body, prompt: request.prompts[0] })
    let seen = 0
    if (res.headers.get('content-type')?.includes('text/event-stream')) {
      for await (const line of lines(res.body)) {
        if (!line.startsWith('data:')) continue
        const raw = line.slice(5).trim()
        if (!raw || raw === '[DONE]') continue
        const event = JSON.parse(raw)
        if (event.error || event.type === 'error') throw errorFor(400, event.error || event)
        if (!event.b64_json) continue
        if (event.type.endsWith('.partial_image')) await emit({ type: 'preview', data: event.b64_json })
        if (event.type.endsWith('.completed')) {
          seen++
          await emit({ type: 'image', data: event.b64_json, usage: event.usage })
        }
      }
    } else {
      const result = await res.json()
      for (const image of result.data || []) {
        if (image.b64_json) {
          seen++
          await emit({ type: 'image', data: image.b64_json, usage: seen === 1 ? result.usage : undefined })
        }
      }
    }
    if (!seen) throw new Failure('请求已结束，但未收到完整图片，请先检查用量再决定是否重试。', 502)
  }

  async function submit(input) {
    const request = imageRequest(input, true)
    const uploaded = await json('/files', buildBatch(request))
    if (!fileID.test(uploaded.id)) throw new Failure('批次文件上传未返回有效 ID。', 502)
    // Input expires after 48h. Never retry a paid creation or delete its
    // input after an ambiguous network failure.
    const batch = await json('/batches', {
      input_file_id: uploaded.id,
      endpoint: '/v1' + request.path,
      completion_window: '24h',
      metadata: { app: client },
      output_expires_after: { anchor: 'created_at', seconds: 604800 }
    })
    return packBatch(batch)
  }
  async function getJob(id) {
    if (typeof id !== 'string' || !batchID.test(id)) throw new Failure('无效的批次 ID。')
    const job = await json('/batches/' + id)
    packBatch(job)
    if (id !== job.id) throw new Failure('批次 ID 不匹配。', 502)
    return job
  }

  async function results(id, emit) {
    const job = await getJob(id)
    if (!terminal.includes(job.status)) throw new Failure('批次尚未结束。', 409)
    const files = [job.output_file_id, job.error_file_id].filter(Boolean)
    if (!files.length) throw new Failure('没有可用的结果文件，请查看批次状态。', 404)
    for (const file of files) {
      if (!fileID.test(file)) throw new Failure('无效的批次文件 ID。', 502)
      const res = await send('/files/' + file + '/content')
      for await (const raw of lines(res.body)) {
        if (!raw.trim()) continue
        const row = JSON.parse(raw)
        const index = Number(/^art-(\d+)$/.exec(row.custom_id)?.[1]) - 1
        if (!Number.isInteger(index) || index < 0) throw new Failure('无法匹配批次中的提示词。', 502)
        const body = row.response?.body
        if (row.error || body?.error || !Array.isArray(body?.data) || !body.data.length) {
          await emit({
            type: 'failure',
            index,
            message: describeError(row.response?.status_code || 400, (row.error || body?.error)?.code)
          })
          continue
        }
        for (const [part, img] of body.data.entries()) {
          if (img.b64_json)
            await emit({
              type: 'image',
              index,
              part,
              data: img.b64_json,
              usage: part === 0 ? body.usage : undefined
            })
          else await emit({ type: 'failure', index, message: '结果缺少图片数据。' })
        }
      }
    }
  }
  return {
    models: async () => (await json('/models')).data.map((m) => m.id).filter((m) => m.startsWith('gpt-')),
    async optimize(input, configured = false) {
      const result = await json('/responses', promptRequest(input, configured))
      const text = result.output
        ?.flatMap((item) => item.content || [])
        .filter((item) => item.type === 'output_text')
        .map((item) => item.text)
        .join('')
        .trim()
      if (!text || result.status === 'incomplete')
        throw new Failure('未收到完整的优化结果，原提示词已保留。', 502)
      return { text }
    },
    images,
    submit,
    results,
    status: async (id) => packBatch(await getJob(id)),
    async cancel(id) {
      const job = await getJob(id)
      if (terminal.includes(job.status) || job.status === 'cancelling') return packBatch(job)
      return packBatch(await json('/batches/' + id + '/cancel', {}))
    }
  }
}
