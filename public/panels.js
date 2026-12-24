import {
  ui,
  $,
  i,
  esc,
  btn,
  pair,
  m,
  space,
  foot,
  field,
  val,
  select,
  note,
  panel,
  closePanel,
  log,
  activity
} from './desk.js'
import { request } from './api.js'
import { textModels } from './models.js'
import { decodeFile, imageData } from './pictures.js'

const providers = { openai: 'OpenAI', deepseek: 'DeepSeek', custom: '自定义兼容接口' }
const suggested = { openai: textModels[0], deepseek: 'deepseek-chat', custom: '' }
const segment = (a, b, second, first, last) =>
  '<div class="seg">' + btn(first, a, !second) + btn(last, b, second) + '</div>'
const check = (id, text, checked) =>
  '<label class="check"><input type="checkbox" id="' +
  id +
  '" ' +
  (checked ? 'checked' : '') +
  '>' +
  text +
  '</label>'
const password = (label, existing) =>
  field(
    label,
    '<div class="passwordbox">' +
      val(
        'api-password',
        '',
        'type="password" autocomplete="off" spellcheck="false" maxlength="512" placeholder="' +
          (existing ? '留空沿用当前密钥' : '粘贴 API Key') +
          '"'
      ) +
      '<button data-do="eye" aria-label="显示或隐藏密钥">' +
      i('eye') +
      '</button></div>'
  )
const defaultUrl = {
  openai: 'https://api.openai.com/v1',
  deepseek: 'https://api.deepseek.com/v1',
  custom: ''
}
export function settings(tab = 'image') {
  const { image, text } = ui.auth
  let custom = image?.provider === 'custom'
  let enabled = text?.mode !== 'off'
  let independent = text?.mode === 'independent' || image?.provider !== 'openai'
  let provider = text?.provider || 'openai'
  const render = () => {
    const isText = tab === 'text'
    const selected = isText ? (independent ? provider : 'openai') : custom ? 'custom' : 'openai'
    const saved = ui.auth[tab]
    const reuse =
      saved?.provider === selected && (!isText || saved.mode === (independent ? 'independent' : 'shared'))
    const key = password(isText ? '文本 API Key' : '服务商 API Key', reuse)
    const base = field(
      '接口地址（Base URL）',
      val(
        'api-base',
        reuse ? saved.base : defaultUrl[selected],
        'placeholder="https://api.example.com/v1" maxlength="512" ' +
          (selected === 'custom' ? '' : 'readonly')
      )
    )
    const tabs =
      '<div class="api4tabs">' +
      btn('image', i('picture') + '图片 API', !isText) +
      btn('text', i('txt') + '文本增强 <small>可选</small>', isText) +
      '</div>'
    let content = ''
    if (!isText) {
      content = segment('OpenAI 官方（默认）', '自定义图片 API', custom, 'official', 'custom')
      if (!custom)
        content +=
          '<div class="api4info"><b>GPT Image</b>' +
          m('使用绘光内置的 OpenAI 图片接口。填入密钥即可连接，模型可在工作台切换。') +
          '</div>' +
          password(
            pair(
              'OpenAI API Key',
              '<a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener">获取密钥 ↗</a>'
            ),
            reuse
          )
      else
        content +=
          '<div class="api4tip">' +
          i('info') +
          '<div><b>自定义接口有功能限制</b><br>仅使用实时 API。批处理、OpenAI 余额和官方费用预估不可用。请按照服务商文档勾选兼容功能。</div></div>' +
          base +
          key +
          field('图像模型 ID', val('api-model', image?.model, 'placeholder="服务商提供的模型 ID"')) +
          '<div class="pick">' +
          check('api-edit', '支持图片编辑', reuse && image.edit) +
          check('api-mask', '支持编辑蒙版', reuse && image.mask) +
          '</div>'
    } else {
      content = pair(
        '<b>启用文本增强</b>',
        btn(
          'switch',
          m(enabled ? '已开启' : '已关闭') + '<span class="switch ' + (enabled ? '' : 'off') + '"></span>'
        )
      )
      if (enabled) {
        content += segment('沿用 OpenAI 密钥', '单独配置', independent, 'share', 'separate')
        const label = field(
          '文本模型',
          val(
            'api-model',
            reuse ? saved.model : suggested[selected],
            'list="model-list" maxlength="180" placeholder="填写模型 ID"'
          ) +
            '<datalist id="model-list">' +
            (selected === 'openai'
              ? textModels
              : selected === 'deepseek'
                ? ['deepseek-chat', 'deepseek-reasoner']
                : []
            )
              .map((v) => '<option value="' + v + '"></option>')
              .join('') +
            '</datalist>'
        )
        content += independent
          ? '<div class="twoval">' +
            field('服务商', select('api-provider', Object.entries(providers), selected)) +
            label +
            '</div>' +
            base +
            key
          : label
        if (selected === 'custom')
          content += check('api-vision', '该文本模型支持图片输入', reuse && text.vision)
      }
      content += note('关闭后停止所有文本模型请求，仍可用本地提示词库。图片反推需要支持视觉的模型。')
    }
    const off = isText && !enabled
    const restricted =
      '<div id="restrictedOpt" hidden>' +
      check('skip-list', '模型列表受限，仍要保存为未验证连接', false) +
      '</div>'
    const auth = !!image || text?.mode === 'independent'
    const body =
      tabs +
      '<div class="api4body">' +
      content +
      (ui.version && !off
        ? check(
            'api-remember',
            isText && !independent ? '记住文本设置（共用图片密钥）' : '在此 Windows 账户记住此连接和密钥',
            saved?.remember !== false
          )
        : '') +
      restricted +
      '<div id="testResult" hidden role="status"></div>' +
      (!off
        ? note(
            selected === 'custom'
              ? '只向你信任的服务商提交密钥。修改接口地址需重新输入密钥。'
              : ui.version
                ? '验证通过并保存后，下次启动自动恢复。检测连接不会保存密钥。'
                : '密钥仅用于本次会话。检测连接只查询模型列表，不发起付费生成。'
          )
        : '') +
      (auth || ui.version
        ? pair(
            auth || ui.version ? btn('disconnect', '断开并清除全部密钥') : '',
            ui.version ? '<a target="_blank" rel="noopener" href="/node-license.txt">运行环境许可</a>' : ''
          )
        : '') +
      '</div>' +
      foot(
        '<div class="api4foot">' +
          (!off ? btn('probe', i('pulse') + '检测连接') : space) +
          btn('close', '取消') +
          btn('save', isText ? '保存设置' : '保存并连接', true) +
          '</div>'
      )
    async function submit(save, signal) {
      const payload = {
        target: tab,
        remember: off || !!$('#api-remember')?.checked,
        provider: selected,
        mode: isText ? (off ? 'off' : independent ? 'independent' : 'shared') : 'image',
        key: $('#api-password')?.value.trim(),
        base: $('#api-base')?.value.trim(),
        model: $('#api-model')?.value.trim(),
        edit: $('#api-edit')?.checked,
        mask: $('#api-mask')?.checked,
        vision: $('#api-vision')?.checked,
        restricted: save && $('#skip-list').checked
      }
      const result = $('#testResult')
      const area = $('.api4body')
      const buttons = $('.api4foot')
      area.inert = buttons.inert = true
      result.hidden = false
      result.className = 'muted'
      result.textContent = off ? '正在关闭…' : '正在检测连接…'
      const name = isText ? '文本 API' : '图片 API'
      activity(save ? '保存设置' : '检测连接')
      try {
        const status = await request(save ? 'connect' : 'probe', payload, signal)
        if (signal.aborted) return
        if (save) {
          if (isText) {
            try {
              localStorage.setItem('hg-text-off', String(off))
            } catch {}
          }
          ui.session(status)
          closePanel()
          const msg =
            status.vaultError ||
            (off
              ? '已关闭文本增强。'
              : status[tab]?.verified === false
                ? payload.remember
                  ? '首次成功调用后记住此连接。'
                  : '本次会话使用，访问权限未验证。'
                : name + (ui.version && payload.remember ? ' 已连接，设置已记住。' : ' 已连接。'))
          log('接口设置', msg)
          ui.notice(msg, !!status.vaultError)
        } else {
          result.className = status.listed ? 'green' : 'accent'
          result.textContent =
            '连接正常 · ' + status.ms + ' ms' + (status.listed ? '' : ' · 模型列表未列出当前模型，请确认 ID')
          log('连接检测', name + ' · ' + result.textContent)
        }
      } catch (err) {
        result.hidden = true
        if ([403, 404, 405].includes(err.status) && (selected !== 'openai' || err.status === 403))
          $('#restrictedOpt').hidden = false
        throw err
      } finally {
        activity('')
        area.inert = buttons.inert = false
      }
    }
    const signal = panel('API 设置', 'sliders', 598, body, {
      image() {
        tab = 'image'
        render()
      },
      text() {
        tab = 'text'
        render()
      },
      official() {
        custom = false
        render()
      },
      custom() {
        custom = true
        render()
      },
      switch() {
        enabled = !enabled
        render()
      },
      share() {
        independent = false
        render()
      },
      separate() {
        independent = true
        render()
      },
      eye() {
        const input = $('#api-password')
        input.type = input.type === 'text' ? 'password' : 'text'
      },
      probe: (_, s) => submit(false, s),
      save: (_, s) => submit(true, s),
      async disconnect() {
        if (
          ui.version &&
          !confirm(
            '断开图片和文本连接，并从当前 Windows 凭据管理器删除绘光记住的全部密钥和连接设置？作品和提示词会保留。'
          )
        )
          return
        const status = await request('disconnect')
        try {
          localStorage.removeItem('hg-text-off')
        } catch {}
        ui.session(status)
        closePanel()
        ui.notice('已断开并清除全部密钥。')
      }
    })
    const share = $('[data-do=share]')
    if (share && image?.provider !== 'openai') {
      share.disabled = true
      share.title = '请先连接官方图片 API'
    }
    if ($('#api-provider'))
      $('#api-provider').onchange = (e) => {
        provider = e.target.value
        render()
      }
    if ($('#api-base') && !$('#api-base').readOnly)
      $('#api-base').oninput = () => {
        $('#api-password').value = ''
        $('#api-password').placeholder = '请重新输入当前服务商密钥'
      }
    if ($('#api-edit')) {
      const sync = () => {
        const input = $('#api-mask')
        input.disabled = !$('#api-edit').checked
        if (input.disabled) input.checked = false
      }
      $('#api-edit').onchange = sync
      sync()
    }
    $('.api4body').oninput = (e) => {
      if (e.target.id !== 'skip-list') {
        $('#testResult').hidden = true
        $('#restrictedOpt').hidden = true
        $('#skip-list').checked = false
      }
    }
    $('.api4body').onkeydown = (e) => {
      if (e.key === 'Enter' && e.target.id === 'api-password' && !signal.aborted) {
        e.preventDefault()
        $('[data-do=save]').click()
      }
    }
    if (!reuse) $('#api-password')?.focus()
  }
  render()
}

export function canSee() {
  const { image, text } = ui.auth
  return (
    text?.mode !== 'off' && (image?.provider === 'openai' || (text?.mode === 'independent' && text?.vision))
  )
}
export function enhance(style = 'professional') {
  const { image, text, models } = ui.auth
  const own = text?.mode === 'independent'
  if (text?.mode === 'off') return
  if (!own && image?.provider !== 'openai') return settings('text')
  const provider = own ? text.provider : 'openai'
  const model = text?.model || textModels.find((x) => models?.includes(x)) || textModels[0]
  const vision = []
  if (own && text.vision) vision.push(['independent', providers[provider] + ' / ' + model])
  if (image?.provider === 'openai') for (const name of textModels) vision.push([name, 'OpenAI / ' + name])
  const tools = [
    ['professional', '专业提示词', 'wand'],
    ['refine', '润色', 'pen'],
    ['detail', '扩写', 'lines'],
    ['translate', '翻译', 'lang'],
    ['describe', '图片反推', 'scan']
  ]
  let original = ui.prompt.value
  let art = ui.current()
  let objectURL
  function render() {
    const reverse = style === 'describe'
    const nav =
      '<div class="sidenav"><div class="group">提示词工具</div>' +
      tools
        .map(
          ([key, label, ic]) =>
            '<button data-do="tool" data-tool="' +
            key +
            '" class="navitem ' +
            (style === key ? 'current' : '') +
            '" ' +
            (key === 'describe' && !vision.length ? 'disabled title="请先配置视觉模型"' : '') +
            '>' +
            i(ic) +
            label +
            '</button>'
        )
        .join('') +
      space +
      '<div class="sub"></div><button class="navitem" data-do="settings">' +
      i('sliders') +
      '文本设置</button></div>'
    const language = field(
      '输出语言',
      select(
        'language',
        ['简体中文', '英语', '日语', '繁体中文', '韩语', '法语', '西班牙语'],
        style === 'translate' ? '英语' : '简体中文'
      )
    )
    const parts = ['主体与场景', '构图', '光影与色彩', '风格', '镜头']
    const prefs = reverse
      ? '<div class="picarea"><img id="vision-pic" alt="反推原图"><div class="info"><b class="hg-truncate">' +
        esc(art.title) +
        '</b>' +
        m(art.dims.join(' × ')) +
        btn('pick', i('upload') + '更换图片') +
        '<input type="file" id="vision-file" hidden accept="image/png,image/jpeg,image/webp"></div></div>' +
        '<div class="twoval">' +
        field('视觉模型', select('vision-model', vision)) +
        language +
        '</div>' +
        field(
          '提取内容',
          '<div class="pick">' + parts.map((p, j) => check('part' + j, p, true)).join('') + '</div>'
        )
      : field(
          '原始提示词',
          '<textarea class="phrase" id="original-text" rows="3" maxlength="32000">' +
            esc(original) +
            '</textarea>'
        ) +
        '<div class="prefs">' +
        field(
          '创作类型',
          select('genre', ['自动', '插画 / 动画', '写实摄影', '电商产品', '海报设计', '建筑空间', '3D 渲染'])
        ) +
        field('细节程度', select('detail-level', ['详细', '简洁', '非常详细'])) +
        language +
        '</div>'
    const out =
      '<div class="result" hidden id="enhanced">' +
      pair('<b>' + (reverse ? '反推结果' : '增强结果') + '</b>', btn('copy', i('copy') + '复制')) +
      '<textarea id="result-body" rows="4" maxlength="32000" class="phrase out"></textarea></div>'
    const action = reverse ? '反推' : '增强'
    const body =
      '<div class="side-body">' +
      nav +
      '<div class="pcontent">' +
      prefs +
      field(
        '补充要求（可选）',
        val('instructions', '', 'maxlength="1600" placeholder="例如，保留原有构图，强调冷暖对比"')
      ) +
      out +
      note('<span id="enhance-note"></span>') +
      '</div></div>' +
      foot(
        m(i('cube') + '<span id="model-summary"></span>') +
          space +
          btn('optimize', i('wand') + '开始' + action, true) +
          btn('apply', '应用到提示词', true, 'hidden')
      )
    const signal = panel(reverse ? '图片反推' : '文本增强', reverse ? 'scan' : 'wand', 848, body, {
      tool(b) {
        original = $('#original-text')?.value ?? original
        style = b.dataset.tool
        render()
      },
      settings: () => settings('text'),
      pick: () => $('#vision-file').click(),
      async copy() {
        await navigator.clipboard.writeText($('#result-body').value)
        ui.notice('已复制。')
      },
      apply() {
        const value = $('#result-body').value.trim()
        if (!value) throw new Error('请输入有效提示词。')
        ui.apply(value)
        log('文本增强', '已应用' + tools.find((t) => t[0] === style)[1])
      },
      async optimize(b, s) {
        const selected = $('#vision-model')?.value
        const useImageKey = reverse && selected !== 'independent'
        const custom = ['输出语言为' + $('#language').value]
        if (reverse) {
          const chosen = parts.filter((_, j) => $('#part' + j).checked)
          if (!chosen.length) throw new Error('请选择要提取的内容。')
          custom.push('只提取以下内容，忽略其他属性。' + chosen.join('、'))
        } else {
          original = $('#original-text').value.trim()
          if (!original) throw new Error('请填写原始提示词。')
          custom.push('创作类型为' + $('#genre').value + '，细节程度为' + $('#detail-level').value)
        }
        custom.push($('#instructions').value.trim())
        const data = {
          style,
          model: useImageKey ? selected : model,
          mode: ui.mode(),
          custom: custom.join('。'),
          useImageKey
        }
        const content = $('.side-body')
        const apply = $('[data-do=apply]')
        content.inert = true
        apply.disabled = true
        b.textContent = '正在' + action + '…'
        activity('正在' + action)
        try {
          if (reverse) data.source = await imageData(art)
          else data.prompt = original
          const { text } = await request('optimize', data, s)
          if (s.aborted) return
          if (text.length > 32000) throw new Error('结果超过 32000 字符。')
          $('#result-body').value = text
          $('#enhanced').hidden = false
          apply.hidden = false
          b.classList.remove('primary')
          $('#enhanced').scrollIntoView({ block: 'nearest' })
          log('文本增强', action + '完成，请预览结果。')
        } finally {
          activity('')
          content.inert = false
          apply.disabled = false
          b.textContent = '重新' + action
        }
      }
    })
    function refresh() {
      const chosen = $('#vision-model')?.value
      const where = reverse && chosen !== 'independent' ? 'OpenAI' : providers[provider]
      $('#model-summary').textContent = where + ' · ' + (reverse && chosen !== 'independent' ? chosen : model)
      $('#enhance-note').textContent =
        '点击' +
        action +
        '后将' +
        (reverse ? '所选图片' : '输入的文本') +
        '发送给 ' +
        where +
        '，按模型用量计费。'
      $('#enhanced').hidden = true
      $('[data-do=apply]').hidden = true
    }
    refresh()
    if (reverse) {
      $('#vision-model').onchange = refresh
      $('#vision-pic').src = art.url
      $('#vision-file').onchange = async (e) => {
        const blob = e.target.files[0]
        if (!blob) return
        try {
          const dims = await decodeFile(blob)
          if (signal.aborted) return
          if (objectURL) URL.revokeObjectURL(objectURL)
          objectURL = URL.createObjectURL(blob)
          art = { blob, dims, url: objectURL, title: blob.name }
          render()
        } catch (err) {
          ui.notice(err.message, true)
        }
      }
    }
    signal.addEventListener('abort', () =>
      queueMicrotask(() => {
        if (objectURL && !$('#hg-panel .side-body')) URL.revokeObjectURL(objectURL)
      })
    )
  }
  render()
}
