import {
  setupDesk,
  ui,
  connectionStatus,
  ready,
  activity,
  log,
  blocked,
  library,
  folders,
  panelOpen,
  closePanel,
  rememberPrompts,
  savePicture
} from './desk.js'
import { settings, enhance, canSee } from './panels.js'
import {
  begin,
  clearDrawing,
  setupDraw,
  updateDrawing,
  hasInstructions,
  directives,
  exportMask
} from './annotate.js'
import { icon } from './icons.js'
import { models, quote, validSize, supportsBatch, sizes, resolutions, identifySize } from './models.js'
import { request, streaming } from './api.js'
import { db } from './storage.js'
import { decodeFile, imageData, fromBase64, download, suffix, sourceBlob } from './pictures.js'
import { zip } from './zip.js'

const host = document.getElementById('hg-studio')
const q = (selector) => host.querySelector(selector)
const all = (selector) => Array.from(host.querySelectorAll(selector))
const el = (name) => q('#hg-' + name)
const act = (name) => q('[data-act="' + name + '"]')

all('[data-i]').forEach((i) => i.replaceWith(icon(i.dataset.i)))
all('button,select,input[type="range"],input[type="checkbox"]').forEach((b) =>
  b.classList.add('cursor-interaction')
)
const make = (tag, cls, txt) => {
  const node = document.createElement(tag)
  node.className = cls || ''
  if (tag === 'button') node.classList.add('cursor-interaction')
  if (txt !== undefined) node.textContent = txt
  return node
}
const photos = all('#hg-photos img')
const prompts = [
  '雨夜的山间小站，穿红色雨衣的女孩在站台等候末班车。暖黄的车灯倒映在积水里，深蓝色调，日系手绘动画，电影感构图。',
  '海边小镇的夏日明信片，三联画。橘子花、白色房屋和蓝色海湾，一只橘猫坐在窗台看帆船，厚涂水彩质感。',
  '时尚杂志大片。穿着雕塑感银色羽绒服的模特坐在橄榄绿色沙发上，酒红色背景，柔和侧光，低机位。',
  '工业风科幻机库，一艘飞船停靠在潮湿的金属平台上，天窗投下冷色光束，机械细节丰富，电影剧照。',
  '日出时的薰衣草田，紫色花垄延伸向远山，一棵孤树立在晨雾中，柔和金色逆光，写实风光摄影。',
  '刚切开的血橙挞，摆上奶油和橙花，温暖的午后阳光照在酥脆的挞皮上，美食杂志俯拍。',
  '一家三口透过圆形舷窗看向弯曲的太空城市，远处万家灯火，深蓝与金色，复古科幻杂志插画。',
  '戴绿色兜帽的小探险家坐在森林里，听小鸟唱歌，身边有一只松鼠。温暖金色阳光，复古儿童绘本。'
]
const edits = [
  '保留女孩和列车的位置，把雨夜变成飘雪的冬夜，让车灯的暖光落在雪地上。',
  '保持构图，把橘猫换成一只白猫，让海面呈现落日的暖色。',
  '保留服装轮廓和人物姿势，把背景换成干净的浅灰色。',
  '让飞船的发动机发出蓝色光芒，保留现有环境。',
  '在树下加一辆小巧的白色自行车，保持晨光和花田不变。',
  '在桌上放一杯红茶，保持现有的光线和拍摄角度。',
  '让远处的城市升起一轮人造太阳，保持前景人物的剪影。',
  '把森林的背景变为雪景，给小松鼠加一条红围巾，保留手绘笔触。'
]
const artSizes = ['land', 'square', 'land', 'square', 'square', 'land', 'square', 'tall']
const initial = {
  scene: 'studio',
  mode: 'text',
  channel: 'direct',
  model: '25s',
  id: 's0',
  count: 1,
  aspect: 'land',
  tier: '1K',
  quality: '高',
  format: 'PNG',
  bg: '自动',
  advanced: false,
  likes: [],
  theme: 'system'
}
const state = { ...initial }
const pic = el('image'),
  prompt = el('prompt')

let connected = false,
  pick = '',
  filter = 'all',
  jobId = 0,
  refs = [],
  sampleIndex = 0
let drafts = { text: prompts[0], edit: edits[0] },
  oldDraft = null,
  toastTimer,
  lastFocus
let recordedFunds = null
const dims = (pair) => (pair[0] ? pair.join(' × ') : '自动尺寸')
const chosen = (attribute, value) =>
  all('[data-' + attribute + ']').forEach((b) =>
    b.setAttribute('aria-pressed', String(b.dataset[attribute] === String(value)))
  )

const qualityLabel = (x) => (x === '自动' ? '自动画质' : x + '画质')
const getModel = () => el('model').selectedOptions[0].text
function setTheme() {
  host.style.colorScheme = state.theme === 'system' ? '' : state.theme
  const isDark =
    state.theme === 'dark' ||
    (state.theme === 'system' &&
      (getComputedStyle(host).colorScheme === 'dark' ||
        (getComputedStyle(host).colorScheme.includes(' ') &&
          matchMedia('(prefers-color-scheme: dark)').matches)))
  act('theme').replaceChildren(icon(isDark ? 'sun' : 'moon'))
  act('theme').dataset.next = isDark ? 'light' : 'dark'
}
const cash = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 6
})
const dollars = (micros) => cash.format(micros / 1000000)

function custom() {
  return ui.auth.image?.provider === 'custom'
}
function allowed(key) {
  return !custom() || !!ui.auth.image[key]
}
function estimate() {
  if (custom()) return { known: false, count: state.count }
  return quote(
    { ...state, size: outputSize() },
    state.channel === 'batch' ? el('extras').childElementCount + 1 : 1
  )
}
function updateEstimate() {
  const cost = estimate()
  const preview = el('cost')
  preview.textContent = custom()
    ? '请查看服务商定价'
    : cost.known
      ? '≈ ' + dollars(cost.total)
      : '待定 · 查看原因'
  el('savings').hidden = state.channel !== 'batch'
  el('savings').textContent = cost.known ? '比实时省 ' + dollars(cost.total) : '出图费省 50%'
  preview.classList.toggle('hg-unpriced', !cost.known)
  act('estimate').setAttribute(
    'aria-label',
    '费用预估，' + cost.count + ' 张，' + preview.textContent + '，查看明细'
  )
  const flag = el('budget-flag')
  flag.hidden = !recordedFunds
  const over = !!(recordedFunds && cost.known && cost.total > recordedFunds.value * 1000000)
  flag.classList.toggle('hg-over', over)
  flag.textContent = recordedFunds
    ? (over ? '预估出图费超出手动记录余额 ' : '手动记录余额 ') + cash.format(recordedFunds.value) + ' · 查看'
    : ''
  return cost
}
function estimateDialog() {
  const cost = updateEstimate()
  const batch = state.channel === 'batch'
  const edit = state.mode === 'edit'
  el('tier').textContent = batch ? 'Batch · 24h' : '实时 API'
  el('total').textContent = cost.known ? '≈ ' + dollars(cost.total) : '暂无法估算'
  q('#hg-quote-model span:first-child').textContent = getModel()
  q('#hg-quote-model span:last-child').textContent = edit ? '图片编辑' : '文生图'
  el('quote-params').textContent = dims(outputSize()) + ' · ' + qualityLabel(state.quality)
  el('quote-tokens').textContent = cost.known ? cost.tokens.toLocaleString('en-US') + ' tokens' : '生成后确定'
  el('quote-rate').textContent = '$' + cost.rate + ' / 百万 tokens'
  el('unit').textContent = cost.known ? dollars(cost.unit) : '—'
  el('requests').textContent = batch
    ? cost.requests + ' 条 × ' + state.count + ' 张，共 ' + cost.count + ' 张'
    : cost.count + ' 张'
  const compare = el('compare')
  compare.hidden = !cost.known || !supportsBatch(state.model)
  if (!compare.hidden) {
    const alternative = cost.tokens * cost.count * (batch ? 30 : 15)
    compare.querySelector('span').textContent = (batch ? '实时 API ' : 'Batch ') + dollars(alternative)
    compare.querySelector('strong').textContent = '批处理省 ' + dollars(Math.abs(alternative - cost.total))
  }
  const lines = []
  if (!cost.known) lines.push('自动画质或自动尺寸由模型决定。请指定画质和尺寸来估算。')
  lines.push(edit ? '仅估算成图费用，提示词、原图和参考图输入另计。' : '仅估算成图费用，提示词输入另计。')
  if (!batch && state.count === 1 && el('stream').checked) lines.push('每张渐进预览另计 $0.003。')
  lines.push('实际费用以 OpenAI 账单为准。')
  el('excluded').textContent = lines.join('')
  dialog('estimate', '费用预估')
}
function balanceDialog() {
  el('funds').value = recordedFunds ? String(recordedFunds.value) : ''
  el('funds-error').hidden = true
  act('forget').hidden = !recordedFunds
  act('remember').textContent = recordedFunds ? '更新' : '记录'
  el('record-info').textContent =
    (recordedFunds ? '记录于 ' + recordedFunds.time + '。' : '') +
    '只在当前页面中用于费用对比，不会自动同步或扣减。'
  dialog('balance', 'API 余额查询')
}
function rememberFunds() {
  const value = el('funds').valueAsNumber
  const valid = Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER
  el('funds-error').hidden = valid
  if (!valid) {
    el('funds').focus()
    return
  }
  recordedFunds = {
    value,
    time: new Date().toLocaleString('zh-CN', {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    })
  }
  updateEstimate()
  close()
}
function buttonLabel() {
  const btn = act('run')
  const n = updateEstimate().count
  btn.querySelector('span').textContent =
    state.channel === 'batch'
      ? '提交批处理 · ' + n + ' 张'
      : (state.mode === 'text' ? '生成' : '编辑') + (state.count > 1 ? ' ' + state.count + ' 张' : '图片')
  btn.disabled =
    !(prompt.value.trim() || (state.mode === 'edit' && hasInstructions())) ||
    (state.channel === 'batch' && all('#hg-extras textarea').some((x) => !x.value.trim())) ||
    !el('busy').hidden
  btn.querySelector('kbd').hidden = state.channel === 'batch'
  act('enhance').disabled = !!running
  act('clear').disabled = !prompt.value
}
function fillPrompt(text) {
  drafts[state.mode] = text
  if (prompt.value !== text) prompt.value = text
  oldDraft = null
  act('revert').hidden = true
  buttonLabel()
}
function controls() {
  if (custom()) {
    state.channel = 'direct'
    if (!allowed('edit')) state.mode = 'text'
  }
  const noBatch = custom() ? '自定义图片 API 不支持批处理，请切换到官方接口。' : ''
  for (const b of [
    q('[data-channel=batch]'),
    ...['refresh', 'newjob', 'restore', 'jobresult', 'cancelJob', 'retrieve'].map(act)
  ])
    blocked(b, noBatch)
  for (const b of [act('balance'), act('estimate')])
    blocked(b, custom() ? '第三方接口请查看服务商定价。' : '')
  for (const b of [q('[data-mode=edit]'), act('edit')])
    blocked(b, !allowed('edit') ? '请在自定义 API 设置中启用图片编辑。' : '')
  blocked(act('mask'), !allowed('mask') ? '该接口未启用蒙版。' : '')
  el('model').disabled = custom()
  el('custom-limit').hidden = !custom()
  el('custom-limit').textContent =
    '自定义接口不支持批处理和官方计费功能。' + (!allowed('edit') ? '当前未启用图片编辑。' : '')
  act('enhance').hidden = act('reverse').hidden = ui.auth.text?.mode === 'off'
  blocked(act('reverse'), canSee() ? '' : '请先配置支持视觉的文本模型。')
  el('stream').disabled = custom()
  if (custom()) el('stream').checked = false
  el('stream').title = custom() ? '自定义接口未启用渐进预览。' : ''
  if (custom()) state.model = '25s'

  chosen('mode', state.mode)
  chosen('channel', state.channel)
  chosen('aspect', state.aspect)
  const manual = ['custom', 'auto'].includes(state.aspect)
  chosen('tier', manual ? 'custom' : state.tier)
  const [w, h] = outputSize()
  const ratio = manual ? (w === h ? 'square' : w > h ? 'land' : 'tall') : state.aspect
  for (const [tier, table] of Object.entries(resolutions)) {
    const button = q('[data-tier="' + tier + '"]')
    const pair = table[ratio]
    button.disabled = !validSize(pair)
    button.title = button.disabled ? '该尺寸超出接口限制' : dims(pair) + ' px'
  }
  el('tier-note').textContent = custom()
    ? '以服务商支持的尺寸为准'
    : !manual && state.tier === '4K' && Math.max(w, h) < 3840
      ? '已按像素上限适配'
      : ''
  const batch = state.channel === 'batch'
  const edit = state.mode === 'edit'
  q('.hg-desk').classList.toggle('hg-extra-space', batch || edit || state.advanced)
  el('source-field').hidden = !edit
  el('prompt-label').textContent = edit ? '编辑指令' : '提示词'
  prompt.placeholder = edit ? '描述要修改的内容和需要保留的细节…' : '描述你想画的主体、场景和风格…'
  el('window').hidden = !batch
  act('again').querySelector('span').textContent = batch ? '复用提示词' : '重新生成'
  act('add').hidden = !batch
  el('extras').hidden = !batch || !el('extras').children.length
  el('stream-field').hidden = batch || state.count > 1
  el('count-label').textContent = batch ? '每条生成数量' : '生成数量'
  if (batch && !supportsBatch(state.model)) state.model = state.model === '26f' ? '25f' : '25s'
  all('#hg-model option').forEach((o) => (o.disabled = batch && !supportsBatch(o.value)))
  el('model').value = state.model

  el('format').value = state.format
  const legacy = state.model === '2'
  for (const opt of el('quality').options) opt.disabled = legacy && ['超高', '最高'].includes(opt.value)
  if (legacy && ['超高', '最高'].includes(state.quality)) state.quality = '高'
  el('quality').value = state.quality

  if ((state.format === 'JPEG' || legacy) && state.bg === '透明') state.bg = '自动'
  el('bg').value = state.bg
  el('bg').options[2].disabled = state.format === 'JPEG' || legacy
  el('complex-field').hidden = !state.model.startsWith('26')
  el('compress-field').hidden = state.format === 'PNG'
  el('dims').textContent = dims(outputSize())
  el('count').textContent = state.count
  act('minus').disabled = state.count <= 1
  act('plus').disabled = state.count >= 10
  el('more').hidden = !state.advanced
  q('.hg-summary').textContent = state.format + ' · ' + state.bg + '背景'
  act('advanced').setAttribute('aria-expanded', String(state.advanced))
  buttonLabel()
}
function extra() {
  if (el('extras').childElementCount >= 99) return notice('单个批次最多 100 条提示词。')
  const line = make('div')
  const input = make('textarea')
  input.setAttribute('aria-label', '批次提示词')
  input.maxLength = 32000
  input.placeholder = '输入下一条提示词…'
  const remove = make('button', 'hg-icon')
  remove.dataset.act = 'remove'
  remove.setAttribute('aria-label', '删除此条提示词')
  remove.append(icon('close'))
  line.append(input, remove)
  el('extras').append(line)
  el('extras').hidden = false
  input.focus()
  buttonLabel()
}
function outputSize() {
  if (state.aspect === 'auto') return sizes.auto
  if (state.aspect === 'custom') return state.manual
  return resolutions[state.tier][state.aspect]
}
function saveSize() {
  try {
    localStorage.setItem('hg-size', JSON.stringify(outputSize()))
  } catch {
    storageWarning()
  }
  controls()
}
function setSize() {
  const w = el('width').valueAsNumber,
    h = el('height').valueAsNumber
  if (!validSize([w, h]) || w === 0) {
    el('size-hint').textContent =
      '宽高需为 16 的倍数，最长边 ≤ 3840 px，长宽比不超过 3:1，总像素为 655,360 至 8,294,400。'
    el('size-hint').classList.add('hg-warning')
    return
  }
  Object.assign(state, identifySize([w, h]))
  close()
  saveSize()
}
const works = new Map()
const samples = photos.map((photo, i) => ({
  id: 's' + i,
  url: photo.src,
  title: photo.alt,
  prompt: prompts[i],
  edit: edits[i],
  dims: sizes[artSizes[i]],
  format: 'PNG',
  quality: '高',
  sample: true
}))
for (const sample of samples) works.set(sample.id, sample)
const current = () => works.get(state.id)
const jobs = new Map()
let sourceId = state.id,
  resultId = null,
  series = [],
  running = null,
  available = null,
  refreshing = false
let uploadPurpose = 'replace',
  importedOnlyInMemory = false

function notice(message, isError = false) {
  clearTimeout(toastTimer)
  const box = el('toast')
  box.hidden = false
  box.textContent = message
  box.classList.toggle('hg-error', isError)
  toastTimer = setTimeout(
    () => {
      box.hidden = true
    },
    isError ? 9000 : 3400
  )
}
function report(error) {
  if (error.status === 401)
    request('session')
      .then(session)
      .catch(() => {})
  const message =
    error.name === 'AbortError'
      ? '已停止等待，已发出的请求仍可能产生费用。'
      : error instanceof TypeError && /fetch|network/i.test(error.message)
        ? '网络中断，请核对 OpenAI 用量和批次状态。'
        : error.message
  log('操作失败', message, '', 'info')
  if (el('overlay').hidden) notice(message, true)
  else {
    el('dialog-error').textContent = message
    el('dialog-error').hidden = false
  }
}
function dialog(which, title) {
  if (el('overlay').hidden) lastFocus = document.activeElement
  el('overlay').hidden = false
  q('.hg-shell').inert = true
  el('dialog-title').textContent = title
  el('dialog-error').hidden = true
  all('[data-overlay]').forEach((panel) => (panel.hidden = panel.dataset.overlay !== which))
  act('close').focus({ preventScroll: true })
}
function close() {
  if (el('overlay').hidden) return

  el('overlay').hidden = true
  q('.hg-shell').inert = false
  if (lastFocus?.isConnected) lastFocus.focus({ preventScroll: true })
}
function session(status) {
  connected = status.connected
  available = status.models
  ui.auth = { ...status }
  try {
    if (!status.text && localStorage.getItem('hg-text-off') === 'true') ui.auth.text = { mode: 'off' }
  } catch {}
  connectionStatus()
  el('key-name').textContent = 'API 设置'
  if (!connected || custom()) recordedFunds = null
  q('.hg-nav [data-page=jobs]').lastChild.textContent = ''
  q('.hg-nav [data-page=jobs]').childNodes[1].textContent = custom() ? '批处理记录' : '批处理'
  for (const option of el('model').options) {
    option.textContent = custom()
      ? status.image.model
      : models[option.value]
          .replace('gpt-image-', 'GPT Image ')
          .replace('-sunburst', ' · Sunburst')
          .replace('-flare', ' · Flare') +
        (available && !available.includes(models[option.value]) ? '（未列出）' : '')
  }
  if (available && !available.includes(models[state.model])) {
    const match = Object.keys(models).find(
      (id) => available.includes(models[id]) && (state.channel !== 'batch' || supportsBatch(id))
    )
    if (match) state.model = match
  }
  if (custom() && state.mode === 'edit' && !allowed('edit')) {
    state.mode = 'text'
    fillPrompt(drafts.text)
  }
  controls()
  paintJobs()
  paint()
}
function requireKey() {
  if (!connected) settings()
  return connected
}

function thumb(art) {
  const image = make('img')
  image.src = art.url
  image.alt = art.title
  image.loading = 'lazy'
  return image
}
const byRecent = (a, b) => b.time - a.time
function gallery() {
  return [
    ...Array.from(works.values())
      .filter((a) => !a.sample && !a.upload)
      .sort(byRecent),
    ...samples
  ]
}
function recent() {
  const wrap = el('strip')
  wrap.replaceChildren()
  for (const art of gallery().slice(0, 8)) {
    const b = make('button')
    b.dataset.sample = art.id
    b.title = art.title
    b.setAttribute('aria-label', art.title)
    b.append(thumb(art))
    wrap.append(b)
  }
  chosen('sample', state.id)
}

function updateMask() {
  const editing = state.mode === 'edit'
  const original = state.id === sourceId
  updateDrawing(editing && original)
  el('badge').textContent = editing
    ? original
      ? '原图'
      : '编辑结果'
    : current().sample
      ? '示例'
      : current().upload
        ? '本地图'
        : '已生成'
  act('edit').hidden = editing
  act('again').hidden = editing
  el('compare-source').hidden = !editing || !resultId
  act('original').textContent = original ? '查看编辑结果' : '查看编辑前原图'
}
function paintSource() {
  q('.hg-source img').src = works.get(sourceId).url
  el('refs').replaceChildren()
  for (const id of refs) {
    const b = make('button', 'hg-source')
    b.dataset.removeRef = id
    b.setAttribute('aria-label', '移除参考图 ' + works.get(id).title)
    b.append(thumb(works.get(id)), make('span', '', '移除'))
    el('refs').append(b)
  }
}
function describeArt(art) {
  const [w, h] = art.dims
  const r = w / h
  const frame = el('picture')
  frame.style.width = Math.min(1, r / 1.5) * 100 + '%'
  frame.style.height = Math.min(1, 1.5 / r) * 100 + '%'

  pic.src = art.url
  pic.alt = art.title
  pic.style.objectPosition = art.id === 's0' ? '50% 37%' : 'center'
}
function paint() {
  const art = current()
  el('art-title').textContent = art.title
  el('art-title').title = art.prompt || art.title
  describeArt(art)
  el('outsize').textContent = dims(art.dims)
  el('outquality').textContent = art.upload ? '本地上传' : qualityLabel(art.quality)
  el('outtype').textContent = art.format
  const liked = state.likes.includes(art.id)
  act('like').hidden = !!art.upload
  act('like').setAttribute('aria-pressed', String(liked))
  act('like').title = liked ? '取消收藏' : '收藏'
  act('like').setAttribute('aria-label', act('like').title)
  chosen('sample', art.id)
  const selection = el('selection')
  selection.hidden = series.length < 2
  selection.replaceChildren()
  if (series.length > 1) {
    series.forEach((id, index) => {
      const b = make('button', 'hg-outline', String(index + 1))
      b.dataset.result = id
      b.setAttribute('aria-pressed', String(id === state.id))
      selection.append(b)
    })
  }
  paintSource()
  updateMask()
}

function resetSource(id) {
  sourceId = id
  resultId = null
  clearDrawing()
  refs = []
}
function selectArt(id, edit = false) {
  const art = works.get(id)
  if (!art) return
  state.id = id
  state.mode = edit ? 'edit' : 'text'
  resetSource(id)
  series = []
  if (art.sample) sampleIndex = Number(id.slice(1))
  if (!art.upload) {
    Object.assign(state, identifySize(art.dims))
    state.quality = art.quality || '自动'
    state.format = art.format
    if (art.model && Object.hasOwn(models, art.model)) {
      state.model = art.model
      if (!supportsBatch(art.model)) state.channel = 'direct'
    }
    drafts.text = art.prompt || ''
  }
  drafts.edit = art.edit || ''
  fillPrompt(drafts[state.mode])
  controls()
  paint()
}
function showMode(mode) {
  if (mode === state.mode) return
  if (mode === 'edit' && sourceId !== state.id && !resultId) resetSource(state.id)
  state.mode = mode
  fillPrompt(drafts[mode])
  controls()
  paint()
}

function paintLibrary() {
  el('library-name').textContent = pick === 'replace' ? '替换原图' : pick ? '选择参考图' : '作品库'
  el('pick-tip').hidden = !pick
  el('storage-note').hidden = !!pick
  act('upload').hidden = !pick
  el('filters').hidden = !!pick
  q('[data-scene="library"] [data-act="back"]').hidden = !pick
  chosen('filter', filter)
  const container = el('library')
  container.replaceChildren()
  for (const art of gallery()) {
    const liked = state.likes.includes(art.id)
    if (!pick && filter === 'liked' && !liked) continue
    const item = make('div', 'hg-entry')
    const b = make('button', 'hg-gallery-button')
    b.dataset.art = art.id
    b.title = art.prompt || art.title
    const text = make('span')
    text.append(make('b', 'hg-truncate', art.title))
    if (liked) text.append(icon('heart'))
    b.append(thumb(art), text)
    item.append(b)
    if (!pick && !art.sample) {
      const remove = make('button', 'hg-delete')
      remove.setAttribute('aria-label', '删除 ' + art.title)
      remove.dataset.delete = art.id
      remove.append(icon('trash'))
      item.append(remove)
    }
    container.append(item)
  }
  if (!container.children.length) container.append(make('p', 'hg-hint', '还没有收藏的作品。'))
}
function page(name, purpose = '') {
  state.scene = name
  pick = purpose
  all('[data-scene]').forEach((v) => {
    v.hidden = v.dataset.scene !== name
  })
  all('.hg-nav button').forEach((b) => {
    if (b.dataset.page === (name === 'large' || purpose ? 'studio' : name))
      b.setAttribute('aria-current', 'page')
    else b.removeAttribute('aria-current')
  })
  if (name === 'library') paintLibrary()
  if (name === 'jobs') {
    paintJobs()
    if (connected) refresh().catch(report)
  }
  if (name === 'large') {
    const art = current()
    const r = art.dims[0] / art.dims[1]
    const frame = q('.hg-large-frame')
    frame.style.aspectRatio = String(r)
    frame.style.width = 'min(100%, ' + Math.round(1100 * r) + 'px)'
    el('full').src = art.url
    el('full').style.objectPosition = pic.style.objectPosition
    el('large-name').textContent = art.title
  }
  window.scrollTo(0, 0)
}

function storageWarning() {
  importedOnlyInMemory = true
  el('storage-note').textContent =
    '浏览器没有可用存储空间。部分作品和任务只在本页保留，请及时下载并复制批次 ID。'
  notice(el('storage-note').textContent, true)
}
function rememberUI() {
  try {
    localStorage.setItem('hg-ui', JSON.stringify({ theme: state.theme, likes: state.likes }))
  } catch {
    storageWarning()
  }
}
function insert(art) {
  const prev = works.get(art.id)
  if (prev?.blob) URL.revokeObjectURL(prev.url)
  works.set(art.id, { ...art, url: URL.createObjectURL(art.blob) })
}
// Uploaded originals are temporary. Keep only the files used by this edit.
function releaseUploads() {
  for (const art of works.values()) {
    if (!art.upload || art.id === state.id || art.id === sourceId || refs.includes(art.id)) continue
    URL.revokeObjectURL(art.url)
    works.delete(art.id)
  }
}
async function saveWork(art) {
  await savePicture(art)
  insert(art)
  try {
    await db.put('art', art)
  } catch {
    storageWarning()
  }
}
async function removeWork(id) {
  if (!confirm('从作品库移除此作品？已另存到文件夹的副本会保留。')) return
  const art = works.get(id)
  if (!art || art.sample) return
  if (art.diskName) await db.put('hiddenFiles', { id: art.diskName })
  await db.remove('art', id).catch(storageWarning)
  URL.revokeObjectURL(art.url)
  works.delete(id)
  state.likes = state.likes.filter((x) => x !== id)
  refs = refs.filter((x) => x !== id)
  series = series.filter((x) => x !== id)
  if ([sourceId, state.id, resultId].includes(id)) selectArt('s0')
  rememberUI()
  recent()
  paintLibrary()
  paint()
}

function addReference(id) {
  if (id === sourceId || refs.includes(id)) throw new Error('这张图片已在使用中。')
  if (refs.length >= 15) throw new Error('最多添加 15 张参考图。')
  refs.push(id)
  paintSource()
}
function openFile(purpose) {
  uploadPurpose = purpose
  el('file').multiple = true
  el('file').value = ''
  el('file').click()
}
async function upload(files, purpose) {
  if (!files.length || running) return
  if (!allowed('edit')) throw new Error('自定义接口未启用编辑。')
  const replace = purpose === 'replace'
  if (files.length + (replace ? 0 : refs.length + 1) > 16) throw new Error('原图和参考图总计不能超过 16 张。')
  const added = []
  for (const file of files) {
    const size = await decodeFile(file)
    added.push({
      id: crypto.randomUUID(),
      blob: file,
      title: file.name || '粘贴图片',
      dims: size,
      format: suffix(file).toUpperCase().replace('JPG', 'JPEG'),
      upload: true
    })
  }
  for (const item of added) insert(item)
  if (replace) {
    const first = added.shift()
    const draft = state.mode === 'edit' && !works.get(sourceId).sample ? drafts.edit : ''
    selectArt(first.id, true)
    fillPrompt(draft)
  }
  for (const { id } of added) addReference(id)
  releaseUploads()
  page('studio')
  notice(replace ? '已载入原图，可涂抹需要修改的区域。' : '已添加参考图。')
}
el('file').addEventListener('change', () => {
  const files = [...el('file').files]
  el('file').value = ''
  upload(files, uploadPurpose).catch(report)
})
document.addEventListener('dragover', (e) => {
  if (state.scene === 'stopped' || panelOpen()) return
  if (e.dataTransfer.types.includes('Files')) e.preventDefault()
})
document.addEventListener('drop', (e) => {
  if (state.scene === 'stopped' || panelOpen()) return
  if (!e.dataTransfer.files.length) return
  e.preventDefault()
  if (el('overlay').hidden) upload([...e.dataTransfer.files], pick || 'replace').catch(report)
})
document.addEventListener('paste', (e) => {
  if (state.scene === 'stopped' || panelOpen()) return
  if (!el('overlay').hidden || !e.clipboardData.files.length) return
  e.preventDefault()
  upload([...e.clipboardData.files], pick || 'replace').catch(report)
})

function options() {
  const prompts = [prompt.value.trim()]
  if (state.channel === 'batch') prompts.push(...all('#hg-extras textarea').map((x) => x.value.trim()))
  return {
    mode: state.mode,
    model: state.model,
    size: outputSize(),
    quality: state.quality,
    format: state.format,
    bg: state.bg,
    count: state.count,
    prompts,
    complexity: ['low', 'medium', 'high'][el('complex').selectedIndex],
    compression: el('compress').valueAsNumber,
    stream: state.channel === 'direct' && state.count === 1 && el('stream').checked
  }
}
const titleOf = (text) => Array.from(text.replace(/\s+/g, ' ').trim()).slice(0, 15).join('') || '未命名作品'
async function resultArt(record, opts, id) {
  const blob = fromBase64(record.data)
  const prompt = opts.prompts[record.index || 0] || ''
  const bitmap = await createImageBitmap(blob)
  const dims = [bitmap.width, bitmap.height]
  bitmap.close()
  return {
    id,
    blob,
    dims,
    format: { png: 'PNG', webp: 'WebP', jpg: 'JPEG' }[suffix(blob)],
    quality: opts.quality,
    model: opts.model,
    prompt,
    mode: opts.mode,
    title: titleOf(prompt),
    time: Date.now(),
    usage: record.usage
  }
}
function lock(value, batch) {
  activity(value ? (batch ? '提交批处理' : '正在生成') : '')
  el('busy').hidden = !value
  updateMask()
  q('.hg-settings').inert = value
  q('.hg-recent').inert = value
  q('.hg-top').inert = value
  for (const area of all(
    '.hg-result-bar,.hg-description,#drawing-tools,#directives,#hg-selection,#hg-compare-source'
  ))
    area.inert = value
  act('stop').hidden = batch
  el('loading').textContent = batch ? '正在提交批处理…' : '正在生成图片…'
  buttonLabel()
}
async function run() {
  if (running || !requireKey() || act('run').disabled) return
  const input = options()
  const batch = state.channel === 'batch'
  const edit = state.mode === 'edit'
  if (edit && directives())
    input.prompts = input.prompts.map(
      (p) =>
        p + '\n按以下局部指令修改。坐标原点在左上，横纵按宽高百分比定位。不要绘制标注本身。\n' + directives()
    )
  const cost = estimate()
  if (
    available &&
    !available.includes(models[state.model]) &&
    !confirm('项目模型列表未列出此模型。仍要尝试提交吗？')
  )
    return
  if (
    recordedFunds &&
    cost.known &&
    cost.total > recordedFunds.value * 1e6 &&
    !confirm('本次预估出图费超过手动记录的余额。仍要继续吗？')
  )
    return
  const controller = new AbortController()
  running = controller
  updateMask()
  lock(true, batch)
  const created = []
  let tempURL
  try {
    if (window.innerWidth < 700 || q('.hg-canvas').getBoundingClientRect().top < 0)
      q('.hg-results').scrollIntoView({ block: 'start' })
    if (edit) {
      input.mask = allowed('mask') ? await exportMask(works.get(sourceId).dims) : undefined
      input.images = [await imageData(works.get(sourceId), !!input.mask)]
      for (const id of refs) input.images.push(await imageData(works.get(id)))
      if (input.images.reduce((sum, x) => sum + x.length, input.mask?.length || 0) > 47 * 1024 * 1024)
        throw new Error('请减少图片数量或缩小图片，编码后的总大小不能超过 47 MiB。')
    }
    await rememberPrompts(input.prompts)
    if (batch) {
      const response = await request('batches', input, controller.signal)
      const { images, mask, ...params } = input
      const job = {
        ...response,
        params,
        label: titleOf(input.prompts[0]),
        price: cost.known ? dollars(cost.total) : null
      }
      await storeJob(job)
      page('jobs')
      if (!importedOnlyInMemory) notice('批次已提交，关闭页面后仍会继续处理。')
      return
    }
    await streaming(
      'images',
      input,
      async (record) => {
        if (record.type === 'preview') {
          if (tempURL) URL.revokeObjectURL(tempURL)
          tempURL = URL.createObjectURL(fromBase64(record.data))
          pic.src = tempURL
          el('busy').classList.add('hg-partial')
          el('loading').textContent = '正在完善细节…'
        }
        if (record.type === 'image') {
          const art = await resultArt(record, input, crypto.randomUUID())
          await saveWork(art)
          created.push(art.id)
          el('loading').textContent = '已收到 ' + created.length + ' / ' + input.count + ' 张'
        }
      },
      controller.signal
    )
    log('图片生成', '已生成 ' + created.length + ' 张图片。')
    if (!importedOnlyInMemory) notice('已生成 ' + created.length + ' 张图片，已存入本机作品库。')
  } finally {
    if (tempURL) URL.revokeObjectURL(tempURL)
    el('busy').classList.remove('hg-partial')
    if (created.length) {
      series = created
      state.id = created[0]
      if (edit) resultId = state.id
      else {
        resetSource(state.id)
        drafts.edit = ''
      }
      recent()
    }
    running = null
    lock(false, false)
    paint()
    if (batch && state.scene === 'jobs') refresh().catch(report)
  }
}

const finalStates = new Set(['completed', 'failed', 'cancelled', 'expired'])
const statusText = {
  validating: '校验中',
  in_progress: '处理中',
  finalizing: '整理结果',
  completed: '已完成',
  expired: '已过期',
  failed: '失败',
  cancelling: '正在取消',
  cancelled: '已取消'
}
const pending = (job) => !finalStates.has(job.status)
async function storeJob(job) {
  jobs.set(job.id, job)
  try {
    await db.put('jobs', job)
  } catch {
    storageWarning()
  }
}
function imported(job) {
  return gallery()
    .filter((a) => a.batch === job.id)
    .sort((a, b) => a.number - b.number)
}
function paintJobs() {
  const wrap = el('jobs')
  wrap.replaceChildren()
  if (!jobs.size)
    wrap.append(make('div', 'hg-empty', '还没有批次。新建后可在这里查看进度、导入作品和下载 ZIP。'))
  for (const job of [...jobs.values()].sort((a, b) => b.created - a.created)) {
    const card = make('article', 'hg-job')
    const saved = imported(job)
    if (saved.length) card.append(thumb(saved[0]))
    else {
      const symbol = make('span', 'hg-job-icon')
      symbol.append(icon('layers'))
      card.append(symbol)
    }
    const info = make('div', 'hg-job-name')
    info.append(
      make('h3', 'hg-truncate', job.label),
      make(
        'span',
        'hg-hint',
        new Date(job.created * 1000).toLocaleString('zh-CN') + (job.price ? ' · 出图费预估 ' + job.price : '')
      )
    )
    const stat = make('div', 'hg-stat')
    const bar = make('progress')
    const counts = job.counts || {}
    bar.max = counts.total || job.params.prompts.length || 1
    bar.value = (counts.completed || 0) + (counts.failed || 0)
    bar.setAttribute('aria-label', '已处理请求数')
    stat.append(
      make(
        'span',
        'hg-numeric',
        (statusText[job.status] || job.status) + ' · ' + bar.value + '/' + bar.max + ' 条'
      ),
      bar
    )
    const b = make(
      'button',
      'hg-outline',
      saved.length ? '查看作品' : job.hasOutput ? '获取结果' : '查看详情'
    )
    b.dataset.job = job.id
    card.append(info, stat, b)
    wrap.append(card)
  }
  q('#desk-count').textContent = custom()
    ? '批处理不可用'
    : '批处理 ' + [...jobs.values()].filter(pending).length
  q('.hg-dot').hidden = ![...jobs.values()].some(pending)
}
async function refresh() {
  if (custom() || refreshing || !connected || running) return
  refreshing = true
  act('refresh').disabled = true
  try {
    for (const job of jobs.values()) {
      if (!pending(job)) continue
      try {
        const status = await request('batch', { id: job.id })
        if (jobs.get(job.id) === job) await storeJob({ ...job, ...status })
      } catch (error) {
        if (error.status === 401) throw error
        notice(job.label + ' · ' + error.message, true)
      }
    }
  } finally {
    paintJobs()
    act('refresh').disabled = custom()
    refreshing = false
  }
}
function jobDialog(id) {
  jobId = id
  const job = jobs.get(id)
  const saved = imported(job)
  const report = el('job-report')
  report.replaceChildren(
    make('div', 'hg-hint hg-id', job.id),
    make('strong', '', (statusText[job.status] || job.status) + ' · 已导入 ' + saved.length + ' 张'),
    make(
      'span',
      'hg-hint',
      '成功 ' +
        (job.counts?.completed || 0) +
        ' 条，失败 ' +
        (job.counts?.failed || 0) +
        ' 条' +
        (job.price ? ' · 预计出图费 ' + job.price : '')
    )
  )
  if (job.params.prompts.length) {
    const list = make('ol')
    job.params.prompts.forEach((t) => list.append(make('li', '', t)))
    report.append(list)
  }
  if (job.errors?.length || job.failures?.length)
    report.append(make('div', 'hg-warning', [...(job.errors || []), ...(job.failures || [])].join(' ')))
  if (saved.length) {
    const row = make('div', 'hg-batch-thumbs')
    for (const art of saved) {
      const btn = make('button')
      btn.dataset.view = art.id
      btn.append(thumb(art))
      row.append(btn)
    }
    report.append(row)
  }
  if (job.hasOutput) report.append(make('span', 'hg-hint', '结果文件在 OpenAI 保留 7 天，请及时导入并下载。'))
  act('jobresult').hidden = !job.hasOutput || pending(job)
  act('jobresult').textContent = saved.length ? '重新导入批次' : '导入结果到作品库'
  act('zip').hidden = !saved.length
  act('cancelJob').hidden = !pending(job) || job.status === 'cancelling'
  act('forgetJob').hidden = false
  dialog('job', '批次详情')
}
async function retrieve() {
  const id = el('batch-id').value.trim()
  const data = await request('batch', { id })
  const original = jobs.get(id) || {
    label: '找回的批次',
    params: { prompts: [], quality: '自动', mode: 'text' }
  }
  await storeJob({ ...original, ...data })
  close()
  paintJobs()
  jobDialog(id)
}
async function importJob(job) {
  if (!requireKey()) return
  const failures = []
  const button = act('jobresult')
  let received = 0
  const controller = new AbortController()
  running = controller
  button.disabled = true
  button.textContent = '正在读取…'
  try {
    await streaming(
      'results',
      { id: job.id },
      async (record) => {
        if (record.type === 'failure') {
          failures.push('第 ' + (record.index + 1) + ' 条：' + record.message)
        } else if (record.type === 'image') {
          const id = [job.id, record.index, record.part].join('-')
          const art = await resultArt(record, job.params, id)
          await saveWork({ ...art, batch: job.id, number: record.index * 10 + record.part })
          button.textContent = '已导入 ' + ++received + ' 张…'
        }
      },
      controller.signal
    )
    await storeJob({ ...job, failures })
  } finally {
    running = null
    button.disabled = false
    paintJobs()
    recent()
    paint()
    if (!el('overlay').hidden) jobDialog(job.id)
  }
}
async function exportBatch(job) {
  const saved = imported(job)
  if (!saved.length) return
  const size = saved.reduce((sum, a) => sum + a.blob.size, 0)
  if (size > 0xff000000) throw new Error('批次大于 4 GiB，请单独下载作品。')
  const files = saved.map((a) => ({
    name: 'image-' + (Math.floor(a.number / 10) + 1) + '-' + ((a.number % 10) + 1) + '.' + suffix(a.blob),
    blob: a.blob
  }))
  const details = saved.map((a, i) => ({
    name: files[i].name,
    prompt: a.prompt,
    size: a.dims,
    model: models[a.model]
  }))
  files.push({ name: 'prompts.json', blob: new Blob([JSON.stringify(details, null, 2)]) })
  download(await zip(files), job.id + '.zip')
}
setInterval(() => {
  if (!document.hidden && state.scene === 'jobs' && connected && el('overlay').hidden) refresh().catch(report)
}, 60000)

let desktopChannel, desktopView
function showStopped() {
  connected = false
  state.scene = 'stopped'

  desktopView?.abort()
  desktopChannel?.close()
  document.title = '已退出绘光'
  const panel = make('main', 'hg-stopped')
  panel.append(
    make('h2', '', '已退出绘光'),
    make('p', '', '本地服务已关闭，已记住的连接会保留。你可以关闭此标签页了。'),
    make('p', 'hg-hint', '下次双击绘光即可重新打开工作台。')
  )
  host.replaceChildren(panel)
}
function desktopControls(version) {
  host.classList.add('hg-local')
  act('quit').hidden = false

  if ('BroadcastChannel' in window) {
    desktopChannel = new BroadcastChannel('huiguang-desktop')
    desktopChannel.onmessage = (event) => {
      if (event.data === 'quit') showStopped()
    }
  }
  // Share one long-lived connection across tabs to leave the browser's other
  // HTTP/1.1 slots available for images and API requests. A reload can reconnect.
  function connectView() {
    if (state.scene === 'stopped') return
    desktopView?.abort()
    desktopView = new AbortController()
    const { signal } = desktopView
    const watch = async () => {
      while (!signal.aborted) {
        try {
          await streaming('desktop/watch', {}, () => {}, signal)
          return
        } catch (err) {
          if (signal.aborted || err.status) return
          await new Promise((resolve) => setTimeout(resolve, 350))
        }
      }
    }
    if (navigator.locks) {
      navigator.locks.request('huiguang-desktop', { signal }, watch).catch(() => {
        if (!signal.aborted) watch()
      })
    } else watch()
  }
  window.addEventListener('pagehide', () => desktopView?.abort())
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) connectView()
  })
  connectView()
}

async function action(name, b) {
  const job = jobs.get(jobId)
  switch (name) {
    case 'quit':
      if (confirm('退出绘光？已记住的连接和本机作品会保留，已提交的批处理仍会继续。')) {
        await request('desktop/quit')
        desktopChannel?.postMessage('quit')
        showStopped()
      }
      break
    case 'theme':
      state.theme = b.dataset.next
      document.documentElement.style.colorScheme = state.theme
      setTheme()
      rememberUI()
      break
    case 'key':
      settings()
      break
    case 'folders':
      folders()
      break
    case 'prompts':
      await library()
      break
    case 'reverse':
      enhance('describe')
      break
    case 'revert':
      if (oldDraft !== null) fillPrompt(oldDraft)
      break
    case 'close':
      close()
      break
    case 'balance':
    case 'budget':
      balanceDialog()
      break
    case 'remember':
      rememberFunds()
      break
    case 'forget':
      recordedFunds = null
      updateEstimate()
      close()
      break
    case 'estimate':
      estimateDialog()
      break
    case 'advanced':
      state.advanced = !state.advanced
      controls()
      break
    case 'size': {
      const [w, h] = outputSize()[0] ? outputSize() : sizes.land
      el('width').value = w
      el('height').value = h
      el('size-hint').textContent = '宽高均为 16 的倍数，最长边不超过 3840 px。'
      el('size-hint').classList.remove('hg-warning')
      dialog('size', '自定义尺寸')
      break
    }
    case 'auto':
      state.aspect = 'auto'
      close()
      saveSize()
      break
    case 'apply':
      setSize()
      break
    case 'minus':
    case 'plus':
      state.count += name === 'plus' ? 1 : -1
      controls()
      break
    case 'ideas':
      sampleIndex = (sampleIndex + 1) % samples.length
      fillPrompt(
        state.mode === 'text'
          ? prompts[sampleIndex]
          : [
              '将画面改成水彩插画风格，保留原有构图和主体。',
              '把场景改成清晨，加入温暖的金色侧光。',
              '将图片中的主体保留为彩色，背景改成黑白。'
            ][sampleIndex % 3]
      )
      break
    case 'enhance':
      enhance()
      break
    case 'clear':
      fillPrompt('')
      prompt.focus()
      break
    case 'add':
      extra()
      break
    case 'remove':
      b.parentElement.remove()
      controls()
      break
    case 'like':
      if (state.likes.includes(state.id)) state.likes = state.likes.filter((i) => i !== state.id)
      else state.likes.push(state.id)
      rememberUI()
      paint()
      break
    case 'zoom':
      page('large')
      break
    case 'back':
      page('studio')
      break
    case 'edit':
      resetSource(state.id)
      showMode('edit')
      break
    case 'original':
      state.id = state.id === sourceId ? resultId : sourceId
      paint()
      break
    case 'nextEdit':
      state.id = resultId
      resetSource(state.id)
      series = []
      fillPrompt('')
      paint()
      prompt.focus()
      break
    case 'replace':
    case 'pick':
      page('library', name)
      break
    case 'upload':
      openFile(pick)
      break
    case 'uploadMain':
      openFile('replace')
      break
    case 'mark':
    case 'mask':
      state.id = sourceId
      paint()
      begin(name)
      break
    case 'download': {
      const art = current()
      const blob = await sourceBlob(art)
      download(blob, art.title.replace(/\.[A-Za-z]{3,4}$/, '') + '.' + suffix(blob))
      break
    }
    case 'run':
      await run()
      break
    case 'again':
      if (current().prompt) fillPrompt(current().prompt)
      if (state.channel === 'batch') {
        notice('已复用提示词，核对本批次后再提交。')
        prompt.focus()
      } else await run()
      break
    case 'stop':
      running?.abort()
      break
    case 'newjob':
      state.channel = 'batch'
      page('studio')
      controls()
      break
    case 'refresh':
      if (requireKey()) await refresh()
      break
    case 'restore':
      if (requireKey()) dialog('restore', '找回批次')
      break
    case 'retrieve':
      await retrieve()
      break
    case 'jobresult':
      await importJob(job)
      break
    case 'zip':
      await exportBatch(job)
      break
    case 'cancelJob':
      if (requireKey() && confirm('取消该批次？已处理的请求仍会计费。')) {
        await storeJob({ ...job, ...(await request('cancel', { id: job.id })) })
        paintJobs()
        jobDialog(job.id)
      }
      break
    case 'forgetJob':
      if (confirm('只移除本机记录？已导入的作品会保留，正在执行的批次不会取消。请先保存批次 ID。')) {
        await db.remove('jobs', job.id)
        jobs.delete(job.id)
        close()
        paintJobs()
      }
      break
  }
}

async function handleClick(e) {
  const b = e.target.closest('button')
  if (running) {
    if (b?.dataset.act === 'stop') running.abort()
    if ((b?.dataset.act === 'close' || e.target === el('overlay')) && !el('overlay').hidden) {
      running.abort()
      close()
    }
    return
  }
  if (e.target === el('overlay')) {
    close()
    return
  }
  if (!b || b.disabled || b.dataset.waiting) return
  el('dialog-error').hidden = true
  const d = b.dataset
  b.dataset.waiting = '1'
  try {
    if (d.page) {
      filter = 'all'
      page(d.page)
    } else if (d.mode) showMode(d.mode)
    else if (d.channel) {
      const swap = d.channel === 'batch' && !supportsBatch(state.model)
      state.channel = d.channel
      controls()
      if (swap) notice('当前批处理支持 GPT Image 2.5，已切换模型。')
    } else if (d.aspect) {
      state.aspect = d.aspect
      saveSize()
    } else if (d.tier === 'custom') {
      await action('size', b)
    } else if (d.tier) {
      state.tier = d.tier
      if (state.aspect === 'auto' || state.aspect === 'custom') {
        const [w, h] = outputSize()
        state.aspect = w === h ? 'square' : w > h ? 'land' : 'tall'
      }
      saveSize()
    } else if (d.sample) selectArt(d.sample, state.mode === 'edit')
    else if (d.art) {
      if (pick === 'pick') addReference(d.art)
      else selectArt(d.art, pick === 'replace')
      page('studio')
    } else if (d.delete) await removeWork(d.delete)
    else if (d.removeRef) {
      refs = refs.filter((i) => i !== d.removeRef)
      paintSource()
    } else if (d.result) {
      state.id = d.result
      if (state.mode === 'edit') resultId = state.id
      paint()
    } else if (d.filter) {
      filter = d.filter
      paintLibrary()
    } else if (d.job) jobDialog(d.job)
    else if (d.view) {
      close()
      selectArt(d.view)
      page('studio')
    } else if (d.act) await action(d.act, b)
  } finally {
    delete b.dataset.waiting
    releaseUploads()
  }
}
host.addEventListener('click', (e) => handleClick(e).catch(report))
host.addEventListener('input', (e) => {
  const target = e.target
  if (target === prompt) fillPrompt(prompt.value)
  if (target.matches('#hg-extras textarea')) buttonLabel()
  if (target === el('compress')) el('percentage').textContent = target.value + '%'
})
host.addEventListener('change', (e) => {
  const key = e.target.id.slice(3)
  if (['model', 'format', 'bg', 'quality'].includes(key)) {
    state[key] = e.target.value
    controls()
  }
})
document.addEventListener('keydown', (e) => {
  if (state.scene === 'stopped' || panelOpen()) return
  if (e.isComposing) return
  if (!el('overlay').hidden) {
    if (e.key === 'Escape') {
      running?.abort()
      close()
    }
    if (e.key === 'Enter') {
      if (e.target === el('funds')) {
        e.preventDefault()
        rememberFunds()
      }
      if (e.target === el('batch-id')) {
        e.preventDefault()
        act('retrieve').click()
      }
    }
    if (e.key === 'Tab') {
      const items = all(
        '#hg-overlay button,#hg-overlay input,#hg-overlay a,#hg-overlay textarea,#hg-overlay select'
      ).filter((n) => n.getClientRects().length > 0 && !n.disabled)
      const first = items[0],
        last = items.at(-1)
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
  } else if (e.key === 'Escape' && state.scene === 'large') page('studio')
  else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && state.scene === 'studio') {
    e.preventDefault()
    act('run').click()
  }
})

async function init() {
  setupDesk({
    notice,
    session,
    current,
    prompt,
    mode: () => state.mode,
    works: () => [...works.values()],
    restore: insert,
    repaint: recent,
    apply(value) {
      const before = prompt.value
      fillPrompt(value)
      oldDraft = before
      act('revert').hidden = false
      closePanel()
      prompt.focus()
    },
    restarting() {
      closePanel()
      desktopChannel?.postMessage('quit')
      showStopped()
      q('.hg-stopped h2').textContent = '更新已校验，正在重启绘光…'
    }
  })
  setupDraw(() => {
    buttonLabel()
    updateMask()
  }, allowed)

  for (const b of all('[data-tooltip]')) b.title = b.dataset.tooltip
  act('run').querySelector('kbd').textContent = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ ↵' : 'Ctrl ↵'
  try {
    const prefs = JSON.parse(localStorage.getItem('hg-ui') || '{}')
    if (['dark', 'light'].includes(prefs.theme)) {
      document.documentElement.style.colorScheme = prefs.theme
      state.theme = prefs.theme
    }
    if (Array.isArray(prefs.likes)) state.likes = prefs.likes
  } catch {
    storageWarning()
  }
  setTheme()
  selectArt('s0')
  recent()
  session({ connected: false })
  const loadSession = request('session')
    .then((status) => {
      session(status)
      if (status.desktopVersion) desktopControls(status.desktopVersion)
      return status.desktopVersion
    })
    .catch(report)
  try {
    const [saved, storedJobs] = await Promise.all([db.all('art'), db.all('jobs')])
    for (const work of saved) insert(work)
    for (const job of storedJobs) jobs.set(job.id, job)
    if (saved.length) selectArt(saved.sort(byRecent)[0].id)
    recent()
    paintJobs()
  } catch {
    storageWarning()
  }
  try {
    const saved = JSON.parse(localStorage.getItem('hg-size'))
    if (validSize(saved)) {
      Object.assign(state, identifySize(saved))
      controls()
    }
  } catch {
    storageWarning()
  }
  const desktopVersion = await loadSession
  if (desktopVersion && ui.auth.image?.generation) {
    state.model = ui.auth.image.generation
    state.channel = ui.auth.image.route
    controls()
  }
  if (ui.auth.vaultError) notice(ui.auth.vaultError, true)
  else if (ui.auth.image?.remember || (ui.auth.text?.mode === 'independent' && ui.auth.text.remember))
    log('接口设置', '已从本机 Windows 凭据管理器恢复连接。')
  await ready(desktopVersion, [...works.values()])
  let syncing = false
  const sync = async () => {
    if (syncing || document.hidden || running || panelOpen() || state.scene === 'stopped') return
    syncing = true
    try {
      const status = await request('session')
      try {
        if (!status.text && localStorage.getItem('hg-text-off') === 'true') status.text = { mode: 'off' }
      } catch {}
      if (status.vaultError && !ui.auth.vaultError) notice(status.vaultError, true)
      if (state.scene !== 'stopped') connectionStatus()
      if (
        !running &&
        !panelOpen() &&
        state.scene !== 'stopped' &&
        JSON.stringify([status.image, status.text, status.models]) !==
          JSON.stringify([ui.auth.image, ui.auth.text, ui.auth.models])
      ) {
        if (connected && !status.connected) log('会话', '连接已断开或已过期，请重新配置密钥。', '', 'info')
        session(status)
      }
    } catch {
      if (state.scene !== 'stopped') q('#desk-links').textContent = '本地服务连接中断'
    } finally {
      syncing = false
    }
  }
  setInterval(sync, 30000)
  window.addEventListener('focus', sync)
}
init().catch(report)
