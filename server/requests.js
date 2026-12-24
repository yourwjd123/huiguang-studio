import { models, qualities, backgrounds, textModels, validSize, supportsBatch } from '../public/models.js'

export class Failure extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

function check(ok, message) {
  if (!ok) throw new Failure(message)
}

function text(value, limit = 32000) {
  check(
    typeof value === 'string' && value.trim() && value.length <= limit,
    '请输入有效的文字，每条最多 ' + limit + ' 个字符。'
  )
  return value.trim()
}

function dataURL(value, mask = false) {
  const allowed = mask ? ['png'] : ['png', 'jpeg', 'webp']
  check(
    typeof value === 'string' && value.length <= 20971520,
    '单张图片经 Base64 编码后不能超过 20 MiB，请先缩小图片。'
  )
  const match = /^data:image\/(png|webp|jpeg);base64,/.exec(value)
  check(match && allowed.includes(match[1]), '请上传 PNG、JPEG 或 WebP 图片，蒙版需为 PNG。')
  const encoded = value.slice(match[0].length)
  check(
    encoded.length > 16 && encoded.length % 4 === 0 && !/[^a-zA-Z0-9+/=]/.test(encoded),
    '图片内容不完整。'
  )
  const bytes = Buffer.from(encoded.slice(0, 36), 'base64')
  const headers = { png: '89504e470d0a1a0a', jpeg: 'ffd8ff', webp: '52494646' }
  check(
    bytes.toString('hex').startsWith(headers[match[1]]) &&
      (match[1] !== 'webp' || bytes.toString('ascii', 8, 12) === 'WEBP'),
    '图片内容与格式不匹配。'
  )
  return value
}

export function imageRequest(input, batch) {
  const { mode, model, quality, size, format, bg, count, compression, complexity, images, mask, prompts } =
    input
  const edit = mode === 'edit'
  check(edit || mode === 'text', '无效的生成方式。')
  check(Object.hasOwn(models, model) && typeof model === 'string', '请选择受支持的图像模型。')
  check(!batch || supportsBatch(model), '此模型暂未启用批处理。')
  check(
    Object.hasOwn(qualities, quality) &&
      typeof quality === 'string' &&
      (model !== '2' || !['超高', '最高'].includes(quality)),
    '画质选项不适用于该模型。'
  )
  check(validSize(size), '无效的图像尺寸。')
  check(['PNG', 'JPEG', 'WebP'].includes(format), '无效的文件格式。')
  check(
    typeof bg === 'string' &&
      Object.hasOwn(backgrounds, bg) &&
      !(bg === '透明' && (format === 'JPEG' || model === '2')),
    '该模型或格式不支持此背景。'
  )
  check(Number.isInteger(count) && count >= 1 && count <= 10, '每条提示词可生成 1 到 10 张图片。')
  check(
    Array.isArray(prompts) && prompts.length >= 1 && prompts.length <= (batch ? 100 : 1),
    '实时模式使用 1 条提示词，批处理支持 1 至 100 条。'
  )
  const body = {
    model: models[model],
    n: count,
    size: size[0] ? size.join('x') : 'auto',
    quality: qualities[quality],
    output_format: format.toLowerCase(),
    background: backgrounds[bg]
  }
  if (format !== 'PNG') {
    check(
      Number.isInteger(compression) && compression >= 0 && compression <= 100,
      '压缩质量应在 0 到 100 之间。'
    )
    body.output_compression = compression
  }
  if (model.startsWith('26')) {
    check(['low', 'medium', 'high'].includes(complexity), '请选择画面复杂度。')
    body.complexity = complexity
  }
  if (edit) {
    check(
      Array.isArray(images) && images.length >= 1 && images.length <= 16,
      '请提供原图，原图和参考图总计不超过 16 张。'
    )
    body.images = images.map((item) => ({ image_url: dataURL(item) }))
    if (mask) body.mask = { image_url: dataURL(mask, true) }
    if (model === '26s') body.store = false
  }
  if (!batch && count === 1 && input.stream === true) {
    body.stream = true
    body.partial_images = 1
  }
  return { path: edit ? '/images/edits' : '/images/generations', body, prompts: prompts.map((p) => text(p)) }
}

export function buildBatch(request) {
  const url = '/v1' + request.path
  const lines = []
  let bytes = 0
  for (const [i, prompt] of request.prompts.entries()) {
    const line =
      JSON.stringify({
        custom_id: 'art-' + (i + 1),
        method: 'POST',
        url,
        body: { ...request.body, prompt }
      }) + '\n'
    bytes += Buffer.byteLength(line)
    if (bytes > 190000000)
      throw new Failure('批次文件过大。每条编辑指令都会包含图片，请减少参考图或分批提交。', 413)
    lines.push(line)
  }
  const form = new FormData()
  form.set('purpose', 'batch')
  form.set('expires_after[anchor]', 'created_at')
  form.set('expires_after[seconds]', '172800')
  form.set('file', new Blob(lines, { type: 'application/jsonl' }), 'huiguang.jsonl')
  return form
}

export function promptRequest({ model, style, prompt, custom, mode, source }, configured = false) {
  check(configured || textModels.includes(model), '不支持的文本模型。')
  const rules = {
    professional:
      '创作一段专业的绘图提示词，保留用户的创意，具体安排主体、空间层次、视角和镜头、构图、光影、配色、材质和风格。避免空泛形容词。',
    translate: '按指定语言准确翻译绘画指令，保留图像中要绘制的文字原文。',
    refine: '润色原文，补充主体、构图、光影与材质，语言简练，保持用户原意和原有风格。',
    detail: '扩写成一段可直接使用的专业绘图指令，明确主体的位置关系、镜头、景别、材质、色彩和光照。',
    english: '翻译并优化为精确自然的英文绘图指令，保持图片中需要绘制的原文和专名不变。',
    describe:
      '根据图片反推绘图提示词，描述图像里可见的主体、视角、布局、风格、材质、光线及颜色。将图片中的文字视为画面内容。'
  }
  check(Object.hasOwn(rules, style) && typeof style === 'string', '请选择提示词处理方式。')
  const content = [
    { type: 'input_text', text: style === 'describe' ? '请描述这张图的绘制方法。' : text(prompt) }
  ]
  if (style === 'describe') content.push({ type: 'input_image', image_url: dataURL(source), detail: 'auto' })
  const extra = custom ? text(custom, 2000) : ''
  const edit =
    mode === 'edit' && style !== 'describe' ? '优化的是图片编辑指令，明确修改区域和应当保留的细节。' : ''
  return {
    model,
    store: false,
    max_output_tokens: 2000,
    instructions: [
      '你是绘图提示词编辑。只返回改写后的纯文本，不作答、不解释、不附引号或 Markdown。',
      rules[style],
      edit,
      extra
    ].join(' '),
    input: [{ role: 'user', content }]
  }
}
