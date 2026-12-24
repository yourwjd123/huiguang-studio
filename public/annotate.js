import { $, i, esc, ui, blocked, space } from './desk.js'
import { asDataURL } from './pictures.js'

const labels = {
  loop: '自由圈选',
  box: '矩形',
  oval: '椭圆',
  pen: '画笔',
  arrow: '箭头',
  txt: '文字',
  brush: '补涂选区',
  eraser: '擦除'
}
const shapes = ['box', 'oval', 'loop']
const colors = ['#ffda59', '#5edfff', '#ffa3df', '#94edaa']
const separator = '<div class="vline"></div>'
const button = (id, title, contents) =>
  '<button data-draw="' + id + '" title="' + title + '" aria-label="' + title + '">' + contents + '</button>'
const canvas = $('#mark-canvas')
const layer = document.createElement('canvas')
let strokes = [],
  redo = [],
  drag,
  active = '',
  tool = 'loop',
  color = colors[0],
  width = 32,
  hide = false
let allowed, notify
const areas = () => strokes.filter((x) => labels[x.tool] && !['brush', 'eraser'].includes(x.tool))
const position = (e) => {
  const r = canvas.getBoundingClientRect()
  return [
    Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
    Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))
  ]
}
function shape(ctx, item, w, h) {
  const coords = item.points.map(([x, y]) => [x * w, y * h])
  const [x, y] = coords[0]
  const [a, b] = coords.at(-1)
  ctx.beginPath()
  if (item.tool === 'box') ctx.rect(x, y, a - x, b - y)
  else if (item.tool === 'oval')
    ctx.ellipse((x + a) / 2, (y + b) / 2, Math.abs(x - a) / 2, Math.abs(y - b) / 2, 0, 0, 2 * Math.PI)
  else {
    ctx.moveTo(x, y)
    for (const point of coords.slice(1)) ctx.lineTo(...point)
    if (coords.length === 1) ctx.lineTo(x + 0.05, y + 0.05)
    if (item.tool === 'loop') ctx.closePath()
    if (item.tool === 'arrow') {
      const angle = Math.atan2(b - y, a - x)
      for (const delta of [0.45, -0.45]) {
        ctx.moveTo(a, b)
        ctx.lineTo(a - 16 * Math.cos(angle + delta), b - 16 * Math.sin(angle + delta))
      }
    }
  }
}
function drawMask(ctx, w, h, items) {
  ctx.clearRect(0, 0, w, h)
  ctx.lineCap = ctx.lineJoin = 'round'
  ctx.fillStyle = ctx.strokeStyle = '#ff623c'
  for (const item of items) {
    if (!shapes.includes(item.tool) && !['brush', 'eraser'].includes(item.tool)) continue
    ctx.globalCompositeOperation = item.tool === 'eraser' ? 'destination-out' : 'source-over'
    shape(ctx, item, w, h)
    ctx.lineWidth = item.weight * w
    if (shapes.includes(item.tool)) ctx.fill()
    else ctx.stroke()
  }
  ctx.globalCompositeOperation = 'source-over'
}
function render() {
  if (!canvas.isConnected) return
  const w = canvas.clientWidth,
    h = canvas.clientHeight
  if (!w || !h) return
  const ratio = Math.min(2, devicePixelRatio)
  canvas.width = Math.round(w * ratio)
  canvas.height = Math.round(h * ratio)
  if (hide) return
  const c = canvas.getContext('2d')
  c.scale(ratio, ratio)
  const items = drag ? [...strokes, drag] : strokes
  layer.width = canvas.width
  layer.height = canvas.height
  drawMask(layer.getContext('2d'), layer.width, layer.height, items)
  if (active === 'mask') {
    c.fillStyle = '#11152166'
    c.fillRect(0, 0, w, h)
    c.globalCompositeOperation = 'destination-out'
    c.drawImage(layer, 0, 0, w, h)
    c.globalCompositeOperation = 'source-over'
  }
  c.globalAlpha = active === 'mask' ? 0.48 : 0.18
  c.drawImage(layer, 0, 0, w, h)
  c.globalAlpha = 1
  c.lineCap = c.lineJoin = 'round'
  c.shadowColor = '#0006'
  c.shadowBlur = 3
  let n = 0
  for (const item of items) {
    if (['brush', 'eraser'].includes(item.tool)) continue
    n++
    if (active === 'mask' && !shapes.includes(item.tool)) continue
    c.setLineDash(active === 'mask' ? [5, 4] : [])
    c.lineWidth = active === 'mask' ? 1.6 : item.tool === 'pen' ? item.weight * w : 2.7
    c.strokeStyle = active === 'mask' ? '#ffe0cf' : item.color
    shape(c, item, w, h)
    if (item.tool !== 'txt') c.stroke()
    if (active === 'mask' || item === drag) continue
    const xs = item.points.map((p) => p[0] * w),
      ys = item.points.map((p) => p[1] * h)
    const x = Math.min(...xs),
      y = Math.min(...ys)
    c.font = '600 14px "Microsoft YaHei",sans-serif'
    const label =
      String(n) + (item.text ? '  ' + item.text.slice(0, 24) + (item.text.length > 24 ? '…' : '') : '')
    const len = Math.min(w, Math.ceil(c.measureText(label).width + 18))
    const px = Math.max(0, Math.min(w - len, x)),
      py = Math.max(0, Math.min(h - 29, item.tool === 'txt' ? y : y < 35 ? y + 4 : y - 34))
    c.fillStyle = item.color
    c.beginPath()
    c.roundRect(px, py, len, 28, 7)
    c.fill()
    c.fillStyle = '#141c26'
    c.shadowBlur = 0
    c.fillText(label, px + 9, py + 19, len - 16)
    c.shadowBlur = 3
  }
}
function rebuild() {
  const enabled = !!active
  const bar = $('#drawing-tools')
  const list = $('#directives')
  const tools = active === 'mask' ? ['brush', 'eraser'] : ['loop', 'box', 'oval', 'pen', 'arrow', 'txt']
  const options = ['brush', 'eraser', 'pen'].includes(tool)
    ? '<label class="inline">粗细<input type="range" min="2" max="150" value="' +
      width +
      '" aria-label="笔刷大小"><output>' +
      width +
      ' px</output></label>'
    : ''
  bar.hidden = !enabled
  bar.innerHTML =
    tools.map((t) => button(t, labels[t], i(t) + labels[t])).join('') +
    separator +
    options +
    (active === 'mark'
      ? '<label class="drawcolor" title="选择标注颜色"><input type="color" value="' +
        color +
        '" aria-label="标注颜色"></label>'
      : '') +
    space +
    button('undo', '撤销', i('undo')) +
    button('forward', '重做', i('forward')) +
    separator +
    button('clear', '清空', i('trash') + '清空') +
    button('done', '完成', '完成')
  bar.querySelector('[data-draw="' + tool + '"]')?.classList.add('chosen')
  bar.querySelector('[data-draw=undo]').disabled = !strokes.length
  bar.querySelector('[data-draw=forward]').disabled = !redo.length
  list.hidden = !enabled && !strokes.length
  list.innerHTML =
    '<div class="pair"><h3>局部指令 <span class="segmentcount">' +
    areas().length +
    '</span></h3>' +
    button('mark', '增加选区', i('plus') + '添加选区') +
    '</div><div class="markitems">' +
    areas()
      .map(
        (item, n) =>
          '<div class="markitem"><span class="numlabel" style="--c:' +
          item.color +
          '">' +
          (n + 1) +
          '</span><span class="soft">' +
          labels[item.tool] +
          '</span><input data-dir="' +
          n +
          '" maxlength="500" placeholder="输入修改要求" aria-label="局部指令 ' +
          (n + 1) +
          '" value="' +
          esc(item.text) +
          '">' +
          button('remove' + n, '删除指令', i('trash')) +
          '</div>'
      )
      .join('') +
    '</div>'
  $('#drawing-info').innerHTML =
    '<span class="inline">' +
    i('info') +
    (active === 'mask'
      ? '橙色为编辑范围，画笔标注、文字和箭头不计入蒙版。'
      : '圈选可生成蒙版。标注通过局部指令和位置说明传达，原图保持不变。') +
    '</span>' +
    button(
      active === 'mask' ? 'mark' : 'mask',
      '切换模式',
      i('layers') + (active === 'mask' ? '返回圈选标注' : '预览编辑蒙版') + i('right')
    )
  $('#drawing-info button').disabled = !allowed('mask')
  canvas.style.pointerEvents = active ? 'auto' : 'none'
  $('#draw-mark').classList.toggle('chosen', active === 'mark')
  $('#draw-mask').setAttribute('aria-pressed', String(active === 'mask'))
  $('#draw-mask').classList.toggle('chosen', active === 'mask')
  $('#hold-source').hidden = !enabled && !strokes.length
  render()
  notify()
}
export function setupDraw(callback, capability) {
  notify = callback
  allowed = capability
  $('.hg-result-bar').insertAdjacentHTML('afterend', '<div class="drawbar" hidden id="drawing-tools"></div>')
  $('.hg-canvas').insertAdjacentHTML(
    'afterend',
    '<div class="hg-description" id="drawing-info" hidden></div><div id="directives" hidden></div>'
  )
  $('.hg-tools').insertAdjacentHTML(
    'afterbegin',
    '<button id="hold-source" hidden>' + i('eye') + '按住查看原图</button>'
  )
  const hold = $('#hold-source')
  hold.onpointerdown = (e) => {
    hold.setPointerCapture(e.pointerId)
    hide = true
    render()
  }
  hold.onlostpointercapture = () => {
    hide = false
    render()
  }
  new ResizeObserver(render).observe(canvas.parentNode)
  canvas.onpointerdown = (e) => {
    if (!active || ui.busy || drag || e.button !== 0) return
    canvas.setPointerCapture(e.pointerId)
    drag = {
      tool,
      color,
      text: '',
      weight: width / canvas.clientWidth,
      points: [position(e)],
      pointer: e.pointerId
    }
    render()
  }
  canvas.onpointermove = (e) => {
    if (!drag || drag.pointer !== e.pointerId) return
    if (drag.tool === 'txt') return
    if (['box', 'oval', 'arrow'].includes(tool)) drag.points.length = 1
    if (drag.points.length < 8000) drag.points.push(position(e))
    render()
  }
  canvas.onpointercancel = () => {
    drag = null
    render()
  }
  canvas.onpointerup = (e) => {
    if (!drag || drag.pointer !== e.pointerId) return
    const item = drag
    drag = null
    if (shapes.includes(tool) && item.points.length < 2) {
      render()
      return
    }
    strokes.push(item)
    redo = []
    color = colors[areas().length % colors.length]
    rebuild()
    if (!['brush', 'eraser'].includes(tool))
      $('#directives [data-dir="' + (areas().length - 1) + '"]')?.focus({ preventScroll: true })
  }
  $('#directives').oninput = (e) => {
    if (e.target.dataset.dir != null) {
      areas()[+e.target.dataset.dir].text = e.target.value
      render()
      notify()
    }
  }
  $('#drawing-tools').oninput = (e) => {
    if (e.target.type === 'color') color = e.target.value
    else {
      width = Number(e.target.value)
      $('#drawing-tools output').value = width + ' px'
    }
  }
  $('#hg-studio').addEventListener('click', (e) => {
    const button = e.target.closest('[data-draw]')
    if (!button || ui.busy) return
    const t = button.dataset.draw
    if (t === 'mask' || t === 'mark') {
      begin(t)
      return
    }
    if (t === 'undo' && strokes.length) redo.push(strokes.pop())
    if (t === 'forward' && redo.length) strokes.push(redo.pop())
    if (t === 'clear' && strokes.length && confirm('清空全部标注和蒙版？')) {
      strokes = []
      redo = []
    }
    if (t.startsWith('remove')) {
      const item = areas()[Number(t.slice(6))]
      strokes = strokes.filter((s) => s !== item)
      redo = []
    }
    if (t === 'done') active = ''
    if (labels[t]) {
      tool = t
      if (t === 'pen' && width === 32) width = 5
    }
    rebuild()
  })
}
export function begin(kind) {
  active = kind
  tool = kind === 'mask' ? 'brush' : 'loop'
  if (kind === 'mark' && !allowed('mask')) tool = 'arrow'
  rebuild()
  if (!allowed('mask')) for (const t of shapes) blocked($('[data-draw=' + t + ']'), '该服务商未启用蒙版')
  $('.hg-results').scrollIntoView({ block: 'nearest' })
}
export function updateDrawing(editing) {
  if (active && !allowed('mask') && (active === 'mask' || shapes.includes(tool))) {
    active = ''
    canvas.style.pointerEvents = 'none'
  }
  if ($('#drawing-info button')) $('#drawing-info button').disabled = !allowed('mask')
  canvas.hidden = !editing || ui.busy
  $('#drawing-tools').hidden = !editing || !active
  $('#drawing-info').hidden = !editing || !(active || strokes.length)
  $('#directives').hidden = !editing || !(active || strokes.length)
  $('#hold-source').hidden = !editing || !(active || strokes.length)
  for (const t of shapes) {
    const b = $('[data-draw=' + t + ']')
    if (b) blocked(b, !allowed('mask') ? '该服务商未启用蒙版' : '')
  }
  if (editing) render()
}
export function clearDrawing() {
  active = ''
  strokes = []
  redo = []
  drag = null
  color = colors[0]
  hide = false
  rebuild()
}
export function hasInstructions() {
  return areas().some((x) => x.text.trim())
}
export function directives() {
  const pct = (x) => Math.round(100 * x) + '%'
  return areas()
    .map((item, n) => {
      const xs = item.points.map((p) => p[0]),
        ys = item.points.map((p) => p[1])
      const [x, y] = item.points.at(-1)
      const where =
        item.tool === 'arrow' || item.tool === 'txt'
          ? '目标点 ' + pct(x) + ',' + pct(y)
          : '从 ' +
            pct(Math.min(...xs)) +
            ',' +
            pct(Math.min(...ys)) +
            ' 至 ' +
            pct(Math.max(...xs)) +
            ',' +
            pct(Math.max(...ys))
      return (
        '区域 ' +
        (n + 1) +
        '（' +
        labels[item.tool] +
        '，' +
        where +
        '）' +
        (item.text.trim() || '按整体要求修改')
      )
    })
    .filter(Boolean)
    .join('\n')
}
export async function exportMask([w, h]) {
  if (!strokes.some((x) => shapes.includes(x.tool) || x.tool === 'brush')) return
  const temp = document.createElement('canvas')
  temp.width = w
  temp.height = h
  const c = temp.getContext('2d')
  drawMask(c, w, h, strokes)
  c.globalCompositeOperation = 'source-out'
  c.fillStyle = 'white'
  c.fillRect(0, 0, w, h)
  const blob = await new Promise((resolve) => temp.toBlob(resolve))
  if (!blob || blob.size > 4194304) throw new Error('蒙版过大，请减少笔画。')
  return asDataURL(blob)
}
