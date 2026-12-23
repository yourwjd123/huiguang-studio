async function post(path, body, signal) {
  const res = await fetch('/api/' + path, {
    method: 'POST',
    credentials: 'same-origin',
    signal,
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-Huiguang': '1' },
    body: JSON.stringify(body)
  })
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    const err = new Error(data.error || '工作台请求失败，请检查服务或网关限制。')
    err.status = res.status
    throw err
  }
  return res
}

export async function request(path, body = {}, signal) {
  return (await post(path, body, signal)).json()
}

export async function streaming(path, body, handle, signal) {
  const res = await post(path, body, signal)
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) throw new Error('连接提前结束，请先核对用量或批次状态。')
      buffer += value
      let end
      while ((end = buffer.indexOf('\n')) >= 0) {
        const record = JSON.parse(buffer.slice(0, end))
        buffer = buffer.slice(end + 1)
        if (record.type === 'error') throw new Error(record.error)
        if (record.type === 'end') return
        await handle(record)
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}
