import test from 'node:test'
import assert from 'node:assert/strict'
import { resolutions, identifySize, validSize, quote } from '../public/models.js'
import { imageRequest } from '../server/requests.js'

test('all resolution tiers preserve ratio, increase cost and reach image requests unchanged', () => {
  for (const aspect of ['square', 'land', 'tall', 'wide', 'story']) {
    let previous = 0
    const [x, y] = resolutions['1K'][aspect]
    for (const [tier, table] of Object.entries(resolutions)) {
      const size = table[aspect]
      const [w, h] = size
      assert.ok(validSize(size))
      assert.equal(w * y, h * x)
      assert.deepEqual(identifySize(size), { aspect, tier })
      const task = {
        model: '25s',
        mode: 'text',
        quality: '高',
        count: 1,
        bg: '自动',
        format: 'PNG',
        prompts: ['云'],
        size
      }
      for (const batch of [false, true]) assert.equal(imageRequest(task, batch).body.size, w + 'x' + h)
      const { total } = quote(task)
      assert.ok(total > previous)
      previous = total
    }
  }
  assert.deepEqual(resolutions['4K'].wide, [3840, 2160])
  assert.deepEqual(identifySize([1600, 1200]).manual, [1600, 1200])
  assert.equal(identifySize([0, 0]).aspect, 'auto')
  assert.equal(identifySize([4096, 4096]).aspect, 'auto')
})
