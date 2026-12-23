import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync
} from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { windowsResources } from './icons.mjs'

const root = resolve(import.meta.dirname, '..')
const { version } = JSON.parse(readFileSync(join(root, 'package.json')))
const work = resolve(process.env.HUIGUANG_BUILD || join(import.meta.dirname, '.build'))
const runtime = join(work, 'node')
mkdirSync(runtime, { recursive: true })
const stage = mkdtempSync(join(work, 'stage-'))
const output = join(import.meta.dirname, 'dist')
mkdirSync(output, { recursive: true })
const node = 'v26.15.1'
if (process.argv.slice(2).some((arg) => arg !== 'win-x64')) throw new Error('Only win-x64 is supported')
if (process.platform !== 'linux' || process.arch !== 'x64') throw new Error('Build on a Linux x64 host')
const sums = Object.fromEntries(
  readFileSync(join(import.meta.dirname, 'node-sha256.txt'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => line.split(/\s+/).reverse())
)
function run(cmd, args, cwd = stage) {
  execFileSync(cmd, args, { cwd, stdio: 'inherit' })
}
function digest(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}
function download(url, file, sha) {
  if (!existsSync(file) || digest(file) !== sha)
    run('curl', ['-fsSL', '--retry', '3', '--max-time', '300', url, '-o', file])
  if (!sha || digest(file) !== sha) throw new Error('Checksum mismatch: ' + file)
}
function extract(target) {
  const prefix = 'node-' + node + '-' + target
  const win = target.startsWith('win-')
  const filename = prefix + (win ? '.zip' : '.tar.xz')
  const file = join(runtime, filename)
  download('https://nodejs.org/dist/' + node + '/' + filename, file, sums[filename])
  const binary = prefix + (win ? '/node.exe' : '/bin/node')
  const license = prefix + '/LICENSE'
  if (win) run('unzip', ['-oq', file, binary, license])
  else run('tar', ['-xJf', file, binary, license])
  return { executable: join(stage, binary), license: join(stage, license) }
}
// The host Node executable is the compiler. Only the Windows x64 runtime
// and its license are included in the application.
const compiler = extract('linux-x64')
const { executable, license } = extract('win-x64')
const main = join(stage, 'app.mjs')
await build({
  entryPoints: [join(import.meta.dirname, 'entry.js')],
  outfile: main,
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node26',
  legalComments: 'inline'
})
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
  'zip.js',
  ...Array.from({ length: 8 }, (_, i) => 'art/' + i + '.webp')
]
const assets = Object.fromEntries(publicFiles.map((name) => [name, join(root, 'public', name)]))

const filename = 'Huiguang-Studio-' + version + '-Windows-x64.exe'
const binary = join(stage, filename)
const config = {
  main: 'app.mjs',
  mainFormat: 'module',
  executable,
  output: binary,
  disableExperimentalSEAWarning: true,
  useCodeCache: false,
  useSnapshot: false,
  execArgvExtension: 'none',
  execArgv: ['--use-env-proxy'],
  assets: { ...assets, 'node-license.txt': license }
}
const configPath = join(stage, 'win-x64.json')
writeFileSync(configPath, JSON.stringify(config))
run(compiler.executable, ['--build-sea', configPath])
chmodSync(binary, 0o755)
windowsResources(binary, version)
const hash = digest(binary)
copyFileSync(binary, join(output, filename))
console.log('Ready: ' + filename + '\nSHA-256 ' + hash)
