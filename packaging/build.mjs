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
import { basename, join, resolve } from 'node:path'
import { build } from 'esbuild'
import { windowsResources, macIcon } from './icons.mjs'
import { checkBundle } from './check-mac.mjs'

const root = resolve(import.meta.dirname, '..')
const { version } = JSON.parse(readFileSync(join(root, 'package.json')))
const work = resolve(process.env.HUIGUANG_BUILD || join(import.meta.dirname, '.build'))
const runtime = join(work, 'node')
mkdirSync(runtime, { recursive: true })
const stage = mkdtempSync(join(work, 'stage-'))
const output = join(import.meta.dirname, 'dist')
mkdirSync(output, { recursive: true })
const node = 'v26.15.1'
const targets = ['win-x64', 'win-arm64', 'darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64']
const selected = process.argv.length > 2 ? [...new Set(process.argv.slice(2))] : targets
if (selected.some((t) => !targets.includes(t)))
  throw new Error('Unknown target. Options: ' + targets.join(', '))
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
function macSigner() {
  const name = 'apple-codesign-0.29.0-x86_64-unknown-linux-musl.tar.gz'
  const file = join(work, name)
  download(
    'https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign/0.29.0/' + name,
    file,
    'dbe85cedd8ee4217b64e9a0e4c2aef92ab8bcaaa41f20bde99781ff02e600002'
  )
  run('tar', ['-xzf', file, '--strip-components=1'])
  return join(stage, 'rcodesign')
}
const compiler = extract('linux-x64')
const signer = selected.some((t) => t.startsWith('darwin')) ? macSigner() : null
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

function buildApp(target, binary) {
  const { executable, license } = target === 'linux-x64' ? compiler : extract(target)
  const config = {
    main,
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
  const path = join(stage, target + '.json')
  writeFileSync(path, JSON.stringify(config))
  run(compiler.executable, ['--build-sea', path])
  chmodSync(binary, 0o755)
  return license
}

function buildMac(target, dest) {
  const dir = join(stage, target)
  const app = join(dir, 'Huiguang Studio.app')
  const resources = join(app, 'Contents', 'Resources')
  mkdirSync(resources, { recursive: true })
  mkdirSync(join(app, 'Contents', 'MacOS'), { recursive: true })
  const binary = join(app, 'Contents', 'MacOS', 'Huiguang')
  const license = buildApp(target, binary)
  copyFileSync(license, join(resources, 'Node-LICENSE.txt'))
  macIcon(join(resources, 'Huiguang.icns'))
  const properties = {
    CFBundleName: '绘光',
    LSMinimumSystemVersion: '13.5',
    CFBundleDisplayName: '绘光',
    CFBundleExecutable: 'Huiguang',
    CFBundleIdentifier: 'io.github.yourwjd123.huiguang-studio',
    CFBundlePackageType: 'APPL',
    CFBundleIconFile: 'Huiguang.icns',
    CFBundleVersion: version,
    CFBundleShortVersionString: version,
    CFBundleDevelopmentRegion: 'zh_CN',
    CFBundleInfoDictionaryVersion: '6.0'
  }
  const xml = Object.entries(properties)
    .map(([key, value]) => '<key>' + key + '</key><string>' + value + '</string>')
    .join('\n')
  writeFileSync(
    join(app, 'Contents', 'Info.plist'),
    '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n' +
      xml +
      '\n<key>LSUIElement</key><true/>\n</dict></plist>\n'
  )
  run(signer, ['sign', app])
  checkBundle(app, target.split('-')[1])
  run('zip', ['-qr', dest, basename(app)], dir)
}

const checks = []
for (const target of selected) {
  const [os, arch] = target.split('-')
  const system = { win: 'Windows', darwin: 'macOS', linux: 'Linux' }[os]
  const ext = { win: '.exe', darwin: '.zip', linux: '.tar.gz' }[os]
  const filename = 'Huiguang-Studio-' + version + '-' + system + '-' + arch + ext
  const path = join(stage, filename)
  if (os === 'darwin') buildMac(target, path)
  if (os === 'win') {
    buildApp(target, path)
    windowsResources(path, version)
  }
  if (os === 'linux') {
    const dir = join(stage, target)
    mkdirSync(dir)
    const binary = join(dir, 'Huiguang-Studio')
    buildApp(target, binary)
    run('tar', ['-czf', path, basename(binary)], dir)
  }
  const hash = digest(path)
  copyFileSync(path, join(output, filename))
  checks.push(hash + '  ' + filename)
  console.log('Ready: ' + filename)
}
writeFileSync(join(output, 'SHA256SUMS.txt'), checks.join('\n') + '\n')
