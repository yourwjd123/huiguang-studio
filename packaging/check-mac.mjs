// Ad-hoc app bundles have a CodeDirectory but no developer CMS certificate.
// Verify the signed pages and sealed resources of our thin Mach-O builds.
import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest()
}

export function checkBundle(app, arch) {
  const contents = join(app, 'Contents')
  const bin = readFileSync(join(contents, 'MacOS', 'Huiguang'))
  assert.equal(bin.readUInt32LE(), 0xfeedfacf)
  assert.equal(bin.readUInt32LE(4), arch === 'arm64' ? 0x100000c : 0x1000007)
  let signature, sea
  for (let i = 0, offset = 32; i < bin.readUInt32LE(16); ++i) {
    const type = bin.readUInt32LE(offset)
    if (type === 0x1d) signature = bin.readUInt32LE(offset + 8)
    if (type === 0x19 && bin.toString('ascii', offset + 8, offset + 16) === 'NODE_SEA') {
      const start = Number(bin.readBigUInt64LE(offset + 40))
      sea = bin.subarray(start, start + Number(bin.readBigUInt64LE(offset + 48)))
    }
    offset += bin.readUInt32LE(offset + 4)
  }
  assert.ok(sea?.includes('desktop/quit') && sea.includes('<html lang="zh-CN">'))
  assert.ok(signature && bin.readUInt32BE(signature) === 0xfade0cc0)
  assert.equal(bin.readUInt32BE(signature + 12), 0)
  const dir = bin.subarray(signature + bin.readUInt32BE(signature + 16))
  assert.equal(dir.readUInt32BE(), 0xfade0c02)
  assert.ok(dir.readUInt32BE(12) & 2)
  const hashes = dir.readUInt32BE(16),
    pages = dir.readUInt32BE(28),
    end = dir.readUInt32BE(32)
  const bytes = dir[36],
    pageSize = 2 ** dir[39]
  assert.equal(bytes, 32)
  assert.equal(end, signature)
  assert.equal(pages, Math.ceil(end / pageSize))
  function check(slot, buffer) {
    const index = hashes + bytes * slot
    assert.ok(
      sha256(buffer).equals(dir.subarray(index, index + bytes)),
      'macOS resource mismatch at slot ' + slot
    )
  }
  for (let i = 0; i < pages; i++) check(i, bin.subarray(i * pageSize, Math.min((i + 1) * pageSize, end)))
  check(-1, readFileSync(join(contents, 'Info.plist')))
  const manifest = readFileSync(join(contents, '_CodeSignature', 'CodeResources'))
  check(-3, manifest)
  for (const resource of ['Huiguang.icns', 'Node-LICENSE.txt']) {
    const bytes = readFileSync(join(contents, 'Resources', resource))
    assert.ok(manifest.includes(sha256(bytes).toString('base64')))
  }
  console.log('Verified ' + pages + ' macOS ' + arch + ' code pages and sealed resources')
}
