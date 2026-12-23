import { readFileSync, writeFileSync } from 'node:fs'
import { Resvg } from '@resvg/resvg-js'
import { NtExecutable, NtExecutableResource, Resource, Data } from 'resedit'

// The native app icons use the same source drawing as the web favicon.
const logo = readFileSync(new URL('../public/logo.svg', import.meta.url), 'utf8').replace(
  'color-mix(in srgb,currentColor 48%,#ffb94d)',
  '#f4873f'
)
function png(size) {
  return new Resvg(logo, { fitTo: { mode: 'width', value: size } }).render().asPng()
}

export function windowsResources(path, version) {
  // The Node vendor signature does not cover a newly built application.
  // Emit an unsigned app. No upstream vendor identity is carried over.
  const exe = NtExecutable.from(readFileSync(path), { ignoreCert: true })
  const resources = NtExecutableResource.from(exe)
  const { entries } = resources
  const icons = [16, 24, 32, 48, 64, 128, 256].map((size) => Data.RawIconItem.from(png(size), size, size, 32))
  Resource.IconGroupEntry.replaceIconsForResource(entries, 1, 1033, icons)
  const info = Resource.VersionInfo.fromEntries(entries)[0]
  info.setFileVersion(version, 1033)
  info.setProductVersion(version, 1033)
  info.setStringValues(
    { lang: 1033, codepage: 1200 },
    {
      CompanyName: 'Huiguang Studio',
      FileDescription: '绘光 · 图片工作台',
      ProductName: 'Huiguang Studio',
      InternalName: 'Huiguang',
      OriginalFilename: path.split('/').at(-1),
      LegalCopyright: 'Includes Node.js, copyright Node.js contributors. See --license.'
    }
  )
  info.outputToResourceEntries(entries)
  resources.outputResource(exe)
  const output = Buffer.from(exe.generate())
  const result = NtExecutableResource.from(NtExecutable.from(output)).entries
  const blob = (arr) => Buffer.from(arr.find((item) => item.id === 'NODE_SEA_BLOB').bin)
  if (!blob(entries).equals(blob(result))) throw new Error('Windows SEA payload changed')
  writeFileSync(path, output)
}
