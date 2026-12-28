import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const native = join(root, 'src-tauri')
const project = join(native, 'ohos')
const mode = process.argv[2] ?? 'check'
if (!['check', 'build', 'hap', 'lock'].includes(mode))
  throw new Error('Usage: npm run ohos -- [check|build|hap|lock]')

const generate = (name, content) => {
  const path = join(project, name)
  if (!existsSync(path) || readFileSync(path, 'utf8') !== content)
    writeFileSync(path, content)
}

// Resolve the OHOS runtime in its own Cargo graph, using the shared source and dependencies.
const manifest = readFileSync(join(native, 'Cargo.toml'), 'utf8')
  .split(/(?=^\[\w)/m)
  .filter(section => /^\[(?:package|dependencies|features)\]/.test(section))
  .join('')
const runtime = readFileSync(join(project, 'runtime.toml'), 'utf8')
generate('Cargo.toml', `${manifest.trimEnd()}\n\n${runtime}`)

const config = JSON.parse(readFileSync(join(native, 'tauri.conf.json'), 'utf8'))
const { productName, identifier, app } = config
const ohos = {
  productName,
  identifier,
  version: '../../package.json',
  build: { devUrl: config.build.devUrl, frontendDist: 'dist' },
  app: {
    security: {
      ...app.security,
      csp: { ...app.security.csp, 'frame-src': 'https://console.geekfun.club/mobile-verification.html' },
    },
    windows: [
      { title: productName, url: 'index.html' },
    ],
  },
  bundle: {
    active: false,
    icon: ['../icons/128x128.png'],
  },
}
generate('tauri.conf.json', `${JSON.stringify(ohos, null, 2)}\n`)

const target = 'aarch64-unknown-linux-ohos'
const sdk = resolve(process.env.OHOS_HOME || process.env.DEVECO_SDK_HOME || '/Applications/DevEco-Studio.app/Contents/sdk')
const ndk = resolve(process.env.OHOS_NDK_HOME || join(sdk, 'default', 'openharmony'))
const bin = join(ndk, 'native', 'llvm', 'bin')
const clang = join(bin, `${target}-clang`)
const env = {
  ...process.env,
  OHOS_HOME: sdk,
  OHOS_NDK_HOME: ndk,
  CARGO_NET_GIT_FETCH_WITH_CLI: 'true',
  CC_aarch64_unknown_linux_ohos: clang,
  AR_aarch64_unknown_linux_ohos: join(bin, 'llvm-ar'),
  CARGO_TARGET_AARCH64_UNKNOWN_LINUX_OHOS_LINKER: clang,
  AWS_LC_SYS_NO_ASM: '1',
  TAURI_ENV_PLATFORM: 'ohos',
}
const run = (cmd, args, cwd, environment = env) => {
  const { error, status } = spawnSync(cmd, args, { cwd, env: environment, stdio: 'inherit' })
  if (error)
    throw error
  if (status !== 0)
    process.exit(status ?? 1)
}

const assembleHap = () => {
  const host = join(project, 'app')
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const [major, minor, patch] = version.split('.').map(Number)
  const versionCode = major * 10000 + minor * 100 + patch
  if (!Number.isInteger(versionCode) || minor > 99 || patch > 99)
    throw new Error(`Cannot derive a HarmonyOS version code from ${version}`)

  const media = join(host, 'AppScope', 'resources', 'base', 'media')
  const libs = join(host, 'entry', 'libs', 'arm64-v8a')
  mkdirSync(media, { recursive: true })
  mkdirSync(libs, { recursive: true })
  copyFileSync(join(native, 'icons', '128x128@2x.png'), join(media, 'app_icon.png'))
  const targetDir = resolve(project, env.CARGO_TARGET_DIR || 'target')
  const library = 'libsqlkit_lib.so'
  copyFileSync(join(targetDir, target, 'release', library), join(libs, library))

  const metadata = {
    app: {
      bundleName: identifier,
      vendor: 'GeekFun',
      versionCode,
      versionName: version,
      icon: '$media:app_icon',
      label: '$string:app_name',
      // Tauri's Linux path resolver needs a writable home inside the app sandbox.
      appEnvironments: [
        { name: 'HOME', value: '/data/storage/el2/base/files' },
      ],
    },
  }
  generate('app/AppScope/app.json5', `${JSON.stringify(metadata, null, 2)}\n`)
  // DevEco writes local signing credentials into this file.
  const profile = join(host, 'build-profile.json5')
  if (!existsSync(profile))
    copyFileSync(join(host, 'build-profile.template.json5'), profile)

  const studio = dirname(sdk)
  const tools = join(studio, 'tools')
  const hostEnv = {
    ...process.env,
    DEVECO_SDK_HOME: sdk,
    JAVA_HOME: process.env.JAVA_HOME || join(studio, 'jbr', 'Contents', 'Home'),
    PATH: [
      ...['node', 'ohpm', 'hvigor'].map(tool => join(tools, tool, 'bin')),
      process.env.PATH,
    ].join(delimiter),
  }
  run('ohpm', ['install'], host, hostEnv)
  run('hvigorw', [
    '--mode',
    'module',
    '-p',
    'product=default',
    '-p',
    'module=entry@default',
    '-p',
    'buildMode=debug',
    'assembleHap',
    '--no-daemon',
  ], host, hostEnv)
}

if (mode === 'lock') {
  run('cargo', ['generate-lockfile'], project)
}
else {
  if (!existsSync(clang))
    throw new Error(`Missing ${clang}. Set OHOS_NDK_HOME to the OpenHarmony SDK directory.`)
  const build = mode === 'build' || mode === 'hap'
  if (build) {
    const args = [
      'run',
      'build',
      '--',
      '--outDir',
      'src-tauri/ohos/dist',
    ]
    const npm = process.env.npm_execpath
    if (npm)
      run(process.execPath, [npm, ...args], root)
    else
      run('npm', args, root)
  }
  const options = build
    ? ['--release', '--features', 'tauri/custom-protocol']
    : []
  run('cargo', [
    build ? 'build' : 'check',
    '--locked',
    '--lib',
    '--target',
    target,
    ...options,
  ], project)
  if (mode === 'hap')
    assembleHap()
}
