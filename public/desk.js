import { icon } from './icons.js'
import { request, streaming } from './api.js'
import { db } from './storage.js'
import { fromBase64, decodeFile, suffix } from './pictures.js'

export const ui = { auth: {}, dirs: {}, version: '', busy: false }
export const $ = (s) => document.querySelector(s)
export const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  )
export const i = (name) => icon(name).outerHTML
export const btn = (action, label, on = false, extra = '') =>
  '<button type="button" data-do="' +
  action +
  '" class="btn ' +
  (on ? 'primary' : '') +
  '" ' +
  extra +
  '>' +
  label +
  '</button>'
export const pair = (a, b) => '<div class="pair">' + a + b + '</div>'
export const note = (s) => '<div class="note">' + i('info') + '<span>' + s + '</span></div>'
export const m = (s) => '<span class="soft">' + s + '</span>'
export const space = '<span class="gap"></span>'
export const foot = (s) => '<div class="foot">' + s + '</div>'
export const field = (s, v) => '<div class="fld">' + s + v + '</div>'
export const val = (id, value = '', attrs = '') =>
  '<input class="val" id="' + id + '" value="' + esc(value) + '" ' + attrs + '>'
export const select = (id, opts, current) =>
  '<select class="val" id="' +
  id +
  '">' +
  opts
    .map((item) => {
      const [v, s] = Array.isArray(item) ? item : [item, item]
      return (
        '<option value="' + esc(v) + '" ' + (v === current ? 'selected' : '') + '>' + esc(s) + '</option>'
      )
    })
    .join('') +
  '</select>'
export function blocked(el, reason) {
  el.disabled = !!reason
  el.title = reason || el.dataset.tooltip || ''
  el.classList.toggle('unavailable', !!reason)
}
const modal = document.createElement('dialog')
modal.className = 'card'
modal.id = 'hg-panel'
modal.setAttribute('aria-labelledby', 'hg-paneltitle')
let controller
let handlers = {}
export const panelOpen = () => modal.open
export function closePanel() {
  controller?.abort()
  controller = null
  handlers = {}
  modal.close()
  modal.replaceChildren()
}
modal.oncancel = (e) => {
  e.preventDefault()
  closePanel()
}
modal.addEventListener('click', async (e) => {
  e.stopPropagation()
  const b = e.target.closest('[data-do]')
  if (!b || b.disabled) return
  const action = b.dataset.do
  if (action === 'close') {
    closePanel()
    return
  }
  const handler = handlers[action]
  if (!handler) return
  const error = $('#panelError')
  error.hidden = true
  b.disabled = true
  try {
    await handler(b, controller.signal)
  } catch (err) {
    if (!error.isConnected || err.name === 'AbortError') return
    error.textContent = err.message
    error.hidden = false
    error.scrollIntoView({ block: 'nearest' })
    log('操作失败', err.message, '', 'info')
  } finally {
    b.disabled = false
  }
})
export function panel(title, ic, width, body, actions, extra = '') {
  controller?.abort()
  controller = new AbortController()
  handlers = actions
  modal.style.width = width + 'px'
  modal.innerHTML =
    '<div class="head"><div class="mark">' +
    i(ic) +
    '</div><span id="hg-paneltitle">' +
    esc(title) +
    '</span>' +
    space +
    extra +
    '<button data-do="close" class="hg-icon" aria-label="关闭">' +
    i('close') +
    '</button></div>' +
    body +
    '<div id="panelError" role="alert" hidden></div>'
  if (!modal.open) modal.showModal()
  modal.scrollTop = 0
  return controller.signal
}
let start, ticker
export function activity(name) {
  clearInterval(ticker)
  ui.busy = !!name
  const el = $('#desk-phase')
  if (!name) {
    el.textContent = '就绪'
    return
  }
  start = Date.now()
  const paint = () => {
    el.textContent = name + ' · ' + Math.floor((Date.now() - start) / 1000) + ' 秒'
  }
  paint()
  ticker = setInterval(paint, 1000)
}
export function log(kind, info, duration = '', ic = 'ok') {
  const host = $('.live .detail')
  if (!host) return
  const row = document.createElement('div')
  row.className = 'log'
  row.innerHTML =
    '<span class="time">' +
    new Date().toLocaleTimeString('zh-CN', { hour12: false }) +
    '</span><span class="inline">' +
    i(ic) +
    esc(kind) +
    '</span><span>' +
    esc(info) +
    '</span>' +
    m(esc(duration))
  host.prepend(row)
  if (host.children.length > 80) host.lastChild.remove()
  host.scrollTop = 0
}
export function connectionStatus() {
  const { image, text } = ui.auth
  const provider = { openai: 'OpenAI', deepseek: 'DeepSeek', custom: '自定义' }
  const connection = (label, channel) =>
    '<span class="inline"><b class="led ' +
    (!channel || channel.verified === false ? 'offline' : '') +
    '"></b>' +
    label +
    m(channel?.verified === false ? '未验证' : provider[channel?.provider] || '未连接') +
    '</span>'
  $('#desk-links').innerHTML =
    connection('图片 API', image) +
    (text?.mode === 'off'
      ? m('文本增强已关闭')
      : connection(
          '文本 API',
          text?.mode === 'independent' ? text : image?.provider === 'openai' ? image : null
        ))
}
export function setupDesk(deps) {
  Object.assign(ui, deps)
  const host = $('#hg-studio')
  host.append(modal)
  $('.hg-shell').insertAdjacentHTML(
    'beforeend',
    '<section class="live"><div class="barrow"><span class="inline strong">' +
      i('pulse') +
      '工作状态</span><span id="desk-phase" class="green" role="status">就绪</span><span id="desk-links"></span><span id="desk-count" class="muted"></span>' +
      space +
      '<span class="soft" id="desk-version"></span><button id="desk-check">' +
      i('redo') +
      '检查更新</button><button id="desk-fold" class="muted">展开' +
      i('up') +
      '</button></div><div class="detail" hidden></div></section>'
  )
  $('#desk-fold').onclick = (e) => {
    const box = $('.live .detail')
    box.hidden = !box.hidden
    e.currentTarget.innerHTML = box.hidden ? '展开' + i('up') : '收起' + i('down')
    document.documentElement.style.setProperty('--logspace', box.hidden ? '0px' : '112px')
  }
  $('#desk-check').onclick = checkUpdate
  connectionStatus()
  log('工作台', '本地工作台已就绪。')
}
const local = (op, extra = {}) => request('local', { op, ...extra })
export async function ready(version, stored) {
  ui.version = version
  $('#desk-version').textContent = version ? '轻量版 v' + version : '网页版'
  if (!version) return
  ui.dirs = await local('config')
  if (ui.dirs.gallery) await restoreImages(stored)
}
async function restoreImages(stored) {
  const known = new Set(stored.map((a) => a.diskName))
  const removed = new Set((await db.all('hiddenFiles')).map((x) => x.id))
  const { files } = await local('gallery')
  for (const { name, time } of files) {
    if (known.has(name) || removed.has(name)) continue
    try {
      const blob = fromBase64((await local('readImage', { id: name })).data)
      const dims = await decodeFile(blob)
      ui.restore({
        blob,
        dims,
        title: name,
        time,
        format: blob.type.slice(6).toUpperCase(),
        id: name,
        diskName: name,
        quality: '自动',
        prompt: ''
      })
    } catch {
      log('作品库', '未载入 ' + name, '', 'info')
    }
  }
  ui.repaint()
}
export async function savePicture(art) {
  if (!ui.dirs.gallery) return
  try {
    const data = await new Promise((resolve, reject) => {
      const rd = new FileReader()
      rd.onload = () => resolve(rd.result.split(',')[1])
      rd.onerror = () => reject(rd.error)
      rd.readAsDataURL(art.blob)
    })
    const result = await local('writeImage', { data, format: suffix(art.blob) })
    art.diskName = result.name
    log('图片保存', '已写入 ' + ui.dirs.gallery)
  } catch {
    storageError('图片未能写入指定文件夹，请检查存储设置。')
  }
}
function storageError(msg) {
  log('本地存储', msg, '', 'info')
  ui.notice(msg, true)
}
export async function rememberPrompts(prompts) {
  const time = Date.now()
  try {
    if (ui.dirs.prompts) {
      await local('writePrompts', { prompts })
    } else
      await Promise.all(
        prompts.map((text, index) =>
          db.put('history', { id: crypto.randomUUID(), text, time: time + index, history: true })
        )
      )
    log('提示词库', '已保存 ' + prompts.length + ' 条提示词。')
  } catch {
    storageError('未能保存提示词，请检查本地存储。')
  }
}
export function folders() {
  if (!ui.version) return ui.notice('自定义文件夹需要使用 Windows 轻量版。当前使用浏览器本地存储。')
  const tickets = {}
  function section(k, ic, title, description) {
    return (
      '<section class="fss">' +
      pair(
        '<span class="inline">' + i(ic) + title + '</span>',
        '<span id="fs-' + k + '" class="green"></span>'
      ) +
      '<div class="pathline"><button class="val" data-do="open" data-kind="' +
      k +
      '">' +
      i('folder') +
      '<span id="dir-' +
      k +
      '"></span>' +
      i('external') +
      '</button>' +
      btn('pick', '选择文件夹', false, 'data-kind="' + k + '"') +
      '</div><div class="desc">' +
      description +
      '</div></section>'
    )
  }
  function show(k, dir, verified = false) {
    $('#dir-' + k).textContent = dir || '浏览器本地存储（默认）'
    $('#dir-' + k).parentNode.disabled = !dir || !!tickets[k]
    $('#fs-' + k).textContent = dir ? (verified ? '可读写' : '已配置') : ''
  }
  panel(
    '本地存储',
    'folder',
    684,
    '<div class="fsbody">' +
      section(
        'gallery',
        'picture',
        '作品库图片',
        '生成、编辑和批处理的作品按实际图片格式保存，同时保留浏览器副本。'
      ) +
      section(
        'prompts',
        'book',
        '提示词库',
        '每条已提交的提示词存为一个 TXT 文件。放入 UTF-8 编码的 TXT 或 Markdown 文件，刷新提示词库即可导入。请使用专用目录。'
      ) +
      note('更换文件夹不会移动或删除旧文件。') +
      '</div>' +
      foot(btn('reset', '恢复默认位置') + space + btn('close', '取消') + btn('save', '保存设置', true)),
    {
      async pick(b, signal) {
        const k = b.dataset.kind
        const { token, dir } = await local('choose', { kind: k })
        if (token && !signal.aborted) {
          tickets[k] = token
          show(k, dir, true)
        }
      },
      open: (b) => local('open', { kind: b.dataset.kind }),
      reset() {
        for (const k of ['gallery', 'prompts']) {
          tickets[k] = null
          show(k)
        }
      },
      async save() {
        ui.dirs = await local('save', { tickets })
        closePanel()
        log('本地存储', '存储位置已更新。')
        ui.notice('已保存存储设置。')
        if (ui.dirs.gallery) restoreImages(ui.works()).catch((e) => storageError(e.message))
      }
    }
  )
  for (const k of ['gallery', 'prompts']) show(k, ui.dirs[k])
}
export async function library() {
  let mode = 'all',
    rows = []
  const signal = panel(
    '提示词库',
    'book',
    836,
    '<div class="libbody"><div class="searchbar">' +
      val('lib-search', '', 'placeholder="搜索提示词内容或文件名" type="search"') +
      select('lib-order', [
        ['recent', '最近更新'],
        ['old', '最早更新']
      ]) +
      '</div><div class="tabs"></div><div id="lib-list">读取中…</div></div><div class="libbar">' +
      i('info') +
      '导入会替换提示词，可撤销，不会自动生成图片。' +
      space +
      btn('settings', i('sliders') + '存储设置') +
      '</div>',
    {
      refresh: library,
      settings: folders,
      open: () => local('open', { kind: 'prompts' }),
      filter(b) {
        mode = b.dataset.filter
        render()
      },
      use(b) {
        ui.apply(rows[Number(b.dataset.index)].text)
        log('提示词库', '已导入提示词。')
      }
    },
    ui.dirs.prompts ? btn('open', i('folder') + '打开文件夹') : ''
  )
  const works = ui.works().filter((x) => !x.sample && !x.upload && x.prompt)
  const examples = new Map(works.map((a) => [a.prompt, a]))
  function render() {
    if (signal.aborted) return
    const query = $('#lib-search').value.trim().toLowerCase()
    const matches = (r, v) => v === 'all' || (v === 'history') === r.history
    $('.libbody .tabs').innerHTML =
      ['all', 'history', 'external']
        .map(
          (key, j) =>
            '<button data-do="filter" data-filter="' +
            key +
            '" class="' +
            (mode === key ? 'active' : '') +
            '">' +
            ['全部', '使用历史', '外部文件'][j] +
            ' ' +
            rows.filter((x) => matches(x, key)).length +
            '</button>'
        )
        .join('') +
      space +
      btn('refresh', i('redo') + '刷新')
    const sorted = rows
      .map((x, j) => ({ ...x, j }))
      .filter((r) => matches(r, mode) && ((r.name || '') + r.text).toLowerCase().includes(query))
      .sort((a, b) => ($('#lib-order').value === 'old' ? a.time - b.time : b.time - a.time))
    $('#lib-list').innerHTML =
      sorted
        .map((r) => {
          const art = r.history && examples.get(r.text)
          const title = r.history ? art?.title || r.text.slice(0, 18) : r.name
          const preview = art
            ? '<img loading="lazy" alt="" src="' + esc(art.url) + '">'
            : '<div class="fileart">' + i('file') + m(/\.md/i.test(r.name) ? 'MD' : 'TXT') + '</div>'
          return (
            '<div class="libentry">' +
            preview +
            '<details class="maintext"><summary class="caption"><span class="hg-truncate">' +
            esc(title) +
            '</span><span class="source ' +
            (!r.history ? 'disk' : '') +
            '">' +
            (r.history ? '使用历史' : '外部文件') +
            '</span>' +
            space +
            m(new Date(r.time).toLocaleString('zh-CN')) +
            '</summary><div class="excerpt">' +
            esc(r.text) +
            '</div></details>' +
            btn('use', i('enter') + '一键导入', false, 'data-index="' + r.j + '"') +
            '</div>'
          )
        })
        .join('') || '<div class="hg-empty">没有匹配的提示词</div>'
  }
  try {
    rows = await db.all('history')
    if (ui.dirs.prompts) {
      for (let offset = 0; !signal.aborted; offset += 60) {
        const { rows: list, more } = await local('prompts', { offset })
        rows.push(...list)
        if (!more) break
      }
    }
  } catch (e) {
    if (!signal.aborted) ui.notice(e.message, true)
  }
  if (signal.aborted) return
  const seen = new Set(rows.filter((x) => x.history).map((x) => x.text))
  for (const art of works)
    if (!seen.has(art.prompt)) {
      rows.push({ history: true, time: art.time, text: art.prompt })
      seen.add(art.prompt)
    }
  $('#lib-search').oninput = render
  $('#lib-order').onchange = render
  render()
}
async function checkUpdate() {
  const link = 'https://github.com/yourwjd123/huiguang-studio/releases/latest'
  if (!ui.version) {
    window.open(link, '_blank', 'noopener')
    return
  }
  if (ui.busy) return ui.notice('请等待当前任务完成。')
  const signal = panel(
    '检查更新',
    'cloud',
    530,
    '<div class="update-body">正在查询 GitHub Releases…</div>',
    {}
  )
  try {
    const info = await request('update/check', {}, signal)
    if (signal.aborted) return
    log('检查更新', info.update ? '发现版本 v' + info.version : '已是最新版本。')
    if (!info.update) {
      $('.update-body').textContent = '已是最新版本 v' + ui.version
      return
    }
    const mb = (n) => (n / 1048576).toFixed(2) + ' MB'
    const intro =
      '<div class="updateintro"><img src="/logo.svg" alt=""><div><div class="vtitle">发现新版本 v' +
      esc(info.version) +
      '</div>' +
      m('当前版本 v' + ui.version + ' · Windows x64 轻量版') +
      '</div></div>'
    panel(
      '检查更新',
      'cloud',
      530,
      '<div class="update-body">' +
        intro +
        '<div class="downloadbox">' +
        pair(
          '<b>更新内容</b>',
          '<a href="' + link + '" target="_blank" rel="noopener">GitHub Releases ↗</a>'
        ) +
        '<div class="changelog">' +
        esc(info.notes) +
        '</div></div>' +
        note(
          '更新将校验并自动重启工作台，已保存的作品会保留。请先保存草稿，仅本次会话使用的密钥需重新输入。'
        ) +
        '</div>' +
        foot(
          m(mb(info.size)) + space + btn('close', '稍后') + btn('install', i('download') + '更新并重启', true)
        ),
      {
        async install() {
          const stop = panel(
            '正在更新',
            'download',
            530,
            '<div class="update-body">正在下载 v' +
              esc(info.version) +
              '<progress id="progress" max="' +
              info.size +
              '" value="0"></progress><div id="progressText">正在连接 GitHub…</div>' +
              note('校验通过后会自动重启，请保持工作台打开。') +
              '</div>' +
              foot(space + btn('close', '取消下载')),
            {}
          )
          try {
            await streaming(
              'update/install',
              { version: info.version },
              (r) => {
                $('#progress').value = r.size
                $('#progressText').textContent =
                  Math.floor((r.size * 100) / info.size) + '% · ' + mb(r.size) + ' / ' + mb(info.size)
              },
              stop
            )
            ui.restarting()
          } catch (e) {
            if (!stop.aborted) {
              $('.update-body').textContent = '更新失败，已保留原版本。' + e.message
              $('.card .foot').innerHTML = btn('close', '关闭')
            }
          }
        }
      }
    )
  } catch (e) {
    if (!signal.aborted) {
      $('.update-body').innerHTML =
        esc(e.message) + '<a href="' + link + '" target="_blank" rel="noopener">查看 GitHub Releases</a>'
    }
  }
}
