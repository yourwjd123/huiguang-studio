// Store already compressed images directly. Use Blob parts and process
// CRCs one at a time so making an archive doesn't duplicate every image.
const table = Uint32Array.from({ length: 256 }, (_, x) => {
  for (let i = 0; i < 8; i++) x = x & 1 ? (x >>> 1) ^ 0xedb88320 : x >>> 1
  return x
})
async function crc32(blob) {
  let crc = -1
  for (const byte of new Uint8Array(await blob.arrayBuffer())) crc = (crc >>> 8) ^ table[(crc ^ byte) & 255]
  return (crc ^ -1) >>> 0
}
function header(...fields) {
  const buf = new ArrayBuffer(fields.reduce((n, [len]) => n + len, 0))
  const view = new DataView(buf)
  let offset = 0
  for (const [len, val] of fields) {
    if (len === 4) view.setUint32(offset, val, true)
    else view.setUint16(offset, val, true)
    offset += len
  }
  return buf
}
export async function zip(files) {
  const parts = [],
    directory = []
  let offset = 0,
    dirSize = 0
  for (const { name, blob } of files) {
    const filename = new TextEncoder().encode(name)
    const size = blob.size
    const common = [
      [2, 20],
      [2, 0x800],
      [2, 0],
      [2, 0],
      [2, 33],
      [4, await crc32(blob)],
      [4, size],
      [4, size],
      [2, filename.length],
      [2, 0]
    ]
    const local = header([4, 0x04034b50], ...common)
    const entry = header([4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset])
    parts.push(local, filename, blob)
    directory.push(entry, filename)
    offset += local.byteLength + filename.length + size
    dirSize += entry.byteLength + filename.length
    if (offset + dirSize > 0xffffffff) throw new Error('压缩包超过 4 GiB，请分批保存图片。')
  }
  const end = header(
    [4, 0x06054b50],
    [2, 0],
    [2, 0],
    [2, files.length],
    [2, files.length],
    [4, dirSize],
    [4, offset],
    [2, 0]
  )
  return new Blob([...parts, ...directory, end], { type: 'application/zip' })
}
