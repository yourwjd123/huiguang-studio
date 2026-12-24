import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { windowsIcon } from './icons.mjs'
import runtime from './runtime.json' with { type: 'json' }
import info from '../package.json' with { type: 'json' }

const { version } = info
const args = process.argv.slice(2)
if (args.some((arg) => arg !== 'win-x64')) throw new Error('Only Windows x64 Lite is supported')
const work = resolve(process.env.HUIGUANG_BUILD || join(import.meta.dirname, '.build'))
const output = join(import.meta.dirname, 'dist')
mkdirSync(work, { recursive: true })
mkdirSync(output, { recursive: true })
const stage = mkdtempSync(join(work, 'stage-'))
const compiler =
  process.env.CSC || join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const nodeFolder = 'node-' + runtime.version + '-win-x64'
const url = 'https://nodejs.org/dist/' + runtime.version + '/' + nodeFolder + '.zip'
const publicFiles = [
  'index.html',
  'style.css',
  'logo.svg',
  'app.js',
  'api.js',
  'models.js',
  'icons.js',
  'pictures.js',
  'storage.js',
  'desk.css',
  'desk.js',
  'panels.js',
  'annotate.js',
  'zip.js',
  ...Array.from({ length: 8 }, (_, i) => 'art/' + i + '.webp')
]
const assets = Object.fromEntries(
  publicFiles.map((name) => [
    name,
    readFileSync(join(import.meta.dirname, '..', 'public', name)).toString('base64')
  ])
)
const { outputFiles } = await build({
  entryPoints: [join(import.meta.dirname, 'entry.js')],
  bundle: true,
  write: false,
  banner: { js: 'const HG_ASSETS = ' + JSON.stringify(assets) + ';' },
  format: 'esm',
  platform: 'node',
  target: 'node26',
  legalComments: 'inline'
})
const app = outputFiles[0].contents
writeFileSync(join(stage, 'app.mjs.gz'), gzipSync(app, { level: 9 }))
writeFileSync(join(stage, 'studio.ico'), windowsIcon())
writeFileSync(
  join(stage, 'BuildInfo.cs'),
  `
using System.Reflection;
[assembly: AssemblyTitle("绘光 · 图片工作台")]
[assembly: AssemblyProduct("Huiguang Studio")]
[assembly: AssemblyVersion("${version}.0")]
[assembly: AssemblyFileVersion("${version}.0")]
internal static class BuildInfo {
    public const string Version = "${version}";
    public const string Node = "${nodeFolder}";
    public const string Url = "${url}";
    public const long ZipBytes = ${runtime.zipBytes};
    public const string ZipHash = "${runtime.zipSha256}";
    public const string NodeHash = "${runtime.exeSha256}";
    public const string LicenseHash = "${runtime.licenseSha256}";
    public const string AppHash = "${hash(app)}";
}
`
)
copyFileSync(join(import.meta.dirname, 'Launcher.cs'), join(stage, 'Launcher.cs'))
copyFileSync(join(import.meta.dirname, 'Vault.cs'), join(stage, 'Vault.cs'))
const name = 'Huiguang-Studio-Lite-' + version + '-Windows-x64.exe'
const binary = join(stage, name)
execFileSync(
  compiler,
  [
    '-nologo',
    '-target:winexe',
    '-platform:x64',
    '-optimize+',
    '-codepage:65001',
    '-r:System.Windows.Forms.dll',
    '-r:System.Drawing.dll',
    '-r:System.IO.Compression.dll',
    '-win32icon:studio.ico',
    '-resource:app.mjs.gz,StudioApp',
    '-out:' + name,
    'BuildInfo.cs',
    'Launcher.cs',
    'Vault.cs'
  ],
  { cwd: stage, stdio: 'inherit' }
)
copyFileSync(binary, join(output, name))
console.log(name, hash(readFileSync(binary)))
