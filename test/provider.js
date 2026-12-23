import { readFile } from 'node:fs/promises'
import { strict as assert } from 'node:assert'
import { studio } from '../server/main.js'
import { pathToFileURL } from 'node:url'

export const token = 'sk-' + 'local-fixture-only'
export const batchID = 'batch_localTest'
const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVQIHWP8z8Dwn4GBgYGJAQoAHxcCAhEufosAAAAASUVORK5CYII='
export function mockTransport({ art = false } = {}) {
  let calls = [],
    batch,
    records
  function sse(type, b64_json) {
    return 'event: ' + type + '\r\ndata: ' + JSON.stringify({ type, b64_json }) + '\r\n\r\n'
  }
  async function fetcher(url, { method, headers, body }) {
    assert.equal(headers.Authorization, 'Bearer ' + token)
    assert.ok(url.startsWith('https://api.openai.com/v1/'))
    const path = url.replace('https://api.openai.com/v1', '')
    const data = typeof body === 'string' ? JSON.parse(body) : body
    calls.push({ path, method, data })
    const sample = async (n) =>
      art
        ? (await readFile(new URL('../public/art/' + n + '.webp', import.meta.url))).toString('base64')
        : png
    if (path === '/models')
      return Response.json({ data: [{ id: 'gpt-image-2.5-sunburst' }, { id: 'gpt-4.1-mini' }] })
    if (path === '/responses')
      return Response.json({
        output: [{ type: 'message', content: [{ type: 'output_text', text: '薄雾里的山谷与列车。' }] }]
      })
    if (path === '/images/generations' || path === '/images/edits') {
      if (data.prompt === 'fail')
        return Response.json({ error: { code: 'insufficient_quota', message: token } }, { status: 429 })
      if (data.stream) {
        const event = path.endsWith('edits') ? 'image_edit' : 'image_generation'
        const bytes = new TextEncoder().encode(
          sse(event + '.partial_image', await sample(1)) + sse(event + '.completed', await sample(2))
        )
        return new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(bytes.slice(0, 36))
              c.enqueue(bytes.slice(36))
              c.close()
            }
          }),
          { headers: { 'content-type': 'text/event-stream' } }
        )
      }
      return Response.json({ data: Array(data.n).fill({ b64_json: await sample(4) }) })
    }
    if (path === '/files') {
      assert.equal(data.get('purpose'), 'batch')
      records = (await data.get('file').text())
        .trim()
        .split('\n')
        .map((s) => JSON.parse(s))
      return Response.json({ id: 'file-testinput' })
    }
    if (path === '/batches') {
      batch = {
        ...data,
        id: batchID,
        status: 'validating',
        created_at: Math.floor(Date.now() / 1000),
        request_counts: { total: records.length, completed: 0, failed: 0 }
      }
      return Response.json(batch)
    }
    if (path === '/batches/' + batchID && batch) {
      if (batch.status === 'cancelled') return Response.json(batch)
      return Response.json({
        ...batch,
        status: 'completed',
        output_file_id: 'file-testoutput',
        request_counts: { ...batch.request_counts, completed: records.length }
      })
    }
    if (path === '/files/file-testoutput/content') {
      const output = []
      for (const row of records)
        output.push(
          JSON.stringify({
            custom_id: row.custom_id,
            response: {
              status_code: 200,
              body: { data: Array(row.body.n).fill({ b64_json: await sample(5) }) }
            }
          })
        )
      return new Response(output.reverse().join('\n'))
    }
    return Response.json({ error: { message: 'unexpected request' } }, { status: 404 })
  }
  return { fetcher, calls }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  studio({ transport: mockTransport({ art: true }).fetcher }).listen(3198, '127.0.0.1', () =>
    console.log('Local test server started')
  )
}
