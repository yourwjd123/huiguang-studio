import { readFileSync } from 'node:fs'
import { Resvg } from '@resvg/resvg-js'

const logo = readFileSync(new URL('../public/logo.svg', import.meta.url), 'utf8').replace(
  'color-mix(in srgb,currentColor 48%,#ffb94d)',
  '#f4873f'
)

// Windows ICO accepts PNG data. A width or height byte of zero represents 256.
export function windowsIcon() {
  const sizes = [16, 24, 32, 48, 64, 128, 256]
  const header = Buffer.alloc(6 + sizes.length * 16)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(sizes.length, 4)
  let offset = header.length
  const images = sizes.map((size, index) => {
    const png = new Resvg(logo, { fitTo: { mode: 'width', value: size } }).render().asPng()
    const at = 6 + 16 * index
    header[at] = header[at + 1] = size % 256
    header.writeUInt16LE(1, at + 4)
    header.writeUInt16LE(32, at + 6)
    header.writeUInt32LE(png.length, at + 8)
    header.writeUInt32LE(offset, at + 12)
    offset += png.length
    return png
  })
  return Buffer.concat([header, ...images])
}
