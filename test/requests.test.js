import test from 'node:test'
import assert from 'node:assert/strict'
import { quote, validSize } from '../public/models.js'
import { imageRequest, promptRequest, buildBatch } from '../server/requests.js'
import { createProvider } from '../server/openai.js'
import { mockTransport, token } from './provider.js'

export const input = {
  mode: 'text',
  model: '25s',
  quality: '高',
  size: [1536, 1024],
  format: 'PNG',
  bg: '自动',
  count: 1,
  prompts: ['海边的晚霞']
}
const image =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVQIHWP8z8Dwn4GBgYGJAQoAHxcCAhEufosAAAAASUVORK5CYII='
const invalid = (patch) => assert.throws(() => imageRequest({ ...input, ...patch }, false))

test('output cost matches the published tables across orientations and quality settings', () => {
  const qualities = ['低', '中', '高', '超高', '最高']
  for (const [model, square, land] of [
    ['25s', [196, 439, 1756, 3122, 7024], [158, 343, 1372, 2459, 5488]],
    ['26f', [824, 1449, 1756, 3122, 7024], [664, 1132, 1372, 2459, 5488]],
    ['2', [196, 1756, 7024], [158, 1372, 5488]]
  ]) {
    for (const [n, value] of square.entries()) {
      for (const [size, expected] of [
        [[1024, 1024], value],
        [[1536, 1024], land[n]],
        [[1024, 1536], land[n]]
      ]) {
        const q = quote({ ...input, model, size, quality: qualities[n] })
        assert.equal(q.tokens, expected)
        assert.equal(q.total, expected * 30)
      }
    }
  }
  assert.equal(quote({ ...input, count: 2, channel: 'batch' }, 3).total, 123480)
  assert.equal(quote({ ...input, size: [2048, 1152] }).total, 42390)
  assert.equal(quote({ ...input, quality: '自动' }).known, false)
  assert.equal(quote({ ...input, size: [0, 0] }).known, false)
})

test('dimensions, prompt count and incompatible image settings are validated', () => {
  assert.ok(validSize([3840, 2160]))
  for (const size of [
    [1, 1],
    [0, 32],
    [1537, 1024],
    [2048, 512],
    [3840, 3840],
    [-1024, -1024]
  ])
    invalid({ size })
  invalid({ model: 'unknown' })
  invalid({ count: 11 })
  invalid({ mode: 'edit', images: ['https://example.org/untrusted'] })
  invalid({ mode: 'edit', images: Array(17).fill(image) })
  invalid({ prompts: [''] })
  invalid({ prompts: ['a', 'b'] })
  invalid({ format: 'JPEG', bg: '透明', compression: 85 })
  invalid({ model: '2', quality: '最高' })
  assert.throws(() => imageRequest({ ...input, model: '26f' }, true))
})

test('real-time images and batch edits have distinct payloads', async () => {
  const req = imageRequest({ ...input, stream: true, unexpected: 1 }, false)
  assert.equal(req.path, '/images/generations')
  assert.equal(req.body.partial_images, 1)
  assert.equal(req.body.unexpected, undefined)
  const edit = imageRequest(
    {
      ...input,
      mode: 'edit',
      images: [image, image],
      mask: image,
      format: 'WebP',
      bg: '透明',
      compression: 80,
      count: 2,
      prompts: ['A', 'B'],
      stream: true
    },
    true
  )
  const form = buildBatch(edit)
  const rows = (await form.get('file').text())
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
  assert.equal(rows.length, 2)
  assert.equal(rows[1].custom_id, 'art-2')
  assert.equal(rows[1].url, '/v1/images/edits')
  const body = rows[1].body
  assert.deepEqual(body.images, [{ image_url: image }, { image_url: image }])
  assert.equal(body.mask.image_url, image)
  assert.equal(body.prompt, 'B')
  assert.equal(body.n, 2)
  assert.equal(body.output_compression, 80)
  assert.equal(body.stream, undefined)
})

test('only reverse prompting includes an image and Responses storage is disabled', () => {
  const p = { style: 'refine', model: 'gpt-4.1-mini', source: image, prompt: '夜景' }
  assert.equal(promptRequest(p).input[0].content.length, 1)
  const d = promptRequest({ ...p, style: 'describe' })
  assert.equal(d.input[0].content[1].image_url, image)
  assert.equal(d.store, false)
})

test('streaming parses split events and bulk output maps by custom ID', async () => {
  const { fetcher, calls } = mockTransport()
  const provider = createProvider(token, undefined, fetcher)
  const events = []
  await provider.images({ ...input, stream: true }, (e) => events.push(e))
  assert.deepEqual(
    events.map((x) => x.type),
    ['preview', 'image']
  )
  const job = await provider.submit({ ...input, prompts: ['A', 'B'], count: 2 })
  assert.equal(calls.at(-1).data.completion_window, '24h')
  const output = []
  await provider.results(job.id, (e) => output.push([e.index, e.part]))
  assert.deepEqual(output, [
    [1, 0],
    [1, 1],
    [0, 0],
    [0, 1]
  ])
  await assert.rejects(provider.status('../other'))
})

test('batch cancellation and mixed success/expired requests', async () => {
  const job = {
    id: 'batch_test',
    endpoint: '/v1/images/edits',
    metadata: { app: 'huiguang-studio' },
    status: 'in_progress'
  }
  const provider = createProvider(token, undefined, async (url) => {
    if (url.endsWith('/cancel')) return Response.json({ ...job, status: 'cancelling' })
    if (url.endsWith('/content'))
      return new Response(JSON.stringify({ custom_id: 'art-3', error: { code: 'batch_expired' } }))
    return Response.json(job)
  })
  assert.equal((await provider.cancel(job.id)).status, 'cancelling')
  job.status = 'expired'
  job.error_file_id = 'file-expired'
  await provider.results(job.id, (row) => {
    assert.equal(row.index, 2)
    assert.equal(row.type, 'failure')
  })
  job.metadata = {}
  await assert.rejects(provider.status(job.id))
})

test('2.6 editing opts out of stored edits, and JPG requests reset non-applicable streaming flags', () => {
  const req = imageRequest(
    {
      ...input,
      mode: 'edit',
      model: '26s',
      images: [image],
      format: 'JPEG',
      compression: 75,
      complexity: 'medium',
      count: 2,
      stream: true
    },
    false
  )
  assert.equal(req.body.store, false)
  assert.equal(req.body.output_compression, 75)
  assert.equal(req.body.complexity, 'medium')
  assert.equal(req.body.stream, undefined)
  assert.equal(req.body.partial_images, undefined)
  assert.equal(req.body.output_format, 'jpeg')
})

test('a paid request with interrupted output is never retried automatically', async () => {
  let calls = 0
  const provider = createProvider(token, undefined, async () => {
    calls++
    return new Response('data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
  })
  await assert.rejects(
    provider.images({ ...input, stream: true }, () => assert.fail()),
    /未收到完整图片/
  )
  assert.equal(calls, 1)
})
