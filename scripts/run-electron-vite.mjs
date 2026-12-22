import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { rm, rename } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
const cli = join(dirname(require.resolve('electron-vite/package.json')), 'bin', 'electron-vite.js')
const env = { ...process.env }

function electronStarts(executable) {
  const result = spawnSync(executable, ['--version'], {
    encoding: 'utf8', env, timeout: 5000, windowsHide: true
  })
  return result.status === 0 && /^v\d+\.\d+\.\d+/m.test(result.stdout)
}

function copyRuntimeFiles(source, destination) {
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = join(source, entry.name)
    const to = join(destination, entry.name)
    if (entry.isDirectory()) {
      mkdirSync(to)
      copyRuntimeFiles(from, to)
    } else {
      writeFileSync(to, readFileSync(from))
    }
  }
}

async function stageRuntimes(electronPath, needsElectron) {
  const electronVersion = require('electron/package.json').version
  const viteRequire = createRequire(require.resolve('vite/package.json'))
  const esbuildRequire = createRequire(viteRequire.resolve('esbuild/package.json'))
  const esbuildVersion = esbuildRequire('./package.json').version
  const esbuildExe = esbuildRequire.resolve(`@esbuild/win32-${process.arch}/esbuild.exe`)
  const cache = join(tmpdir(), 'ackem-dev-runtimes')
  const target = join(cache, `electron-${electronVersion}-esbuild-${esbuildVersion}-${process.arch}`)
  const stagedElectron = join(target, 'electron.exe')
  const stagedEsbuild = join(target, 'esbuild.exe')

  if (!existsSync(stagedElectron) || !existsSync(stagedEsbuild)) {
    mkdirSync(cache, { recursive: true })
    const staging = mkdtempSync(join(cache, 'staging-'))
    try {
      // The executable and its Chromium resources must stay together.
      copyRuntimeFiles(dirname(electronPath), staging)
      writeFileSync(join(staging, 'esbuild.exe'), readFileSync(esbuildExe))
      try {
        await rename(staging, target)
      } catch (error) {
        if (!existsSync(stagedElectron) || !existsSync(stagedEsbuild)) throw error
      }
    } finally {
      await rm(staging, { recursive: true, force: true })
    }
  }

  // A production build only compiles files. Electron --version still initializes
  // Chromium on Windows and can fail in a non-interactive build session.
  env.ESBUILD_BINARY_PATH ||= stagedEsbuild
  if (!needsElectron) return
  if (!electronStarts(stagedElectron)) {
    throw new Error(`Electron failed to start from the workspace and from ${target}`)
  }
  env.ELECTRON_EXEC_PATH ||= stagedElectron
  console.log('[Ackem/dev] Using cached Electron and esbuild runtimes outside the workspace.')
}

async function main() {
  if (process.platform === 'win32' && !env.ELECTRON_EXEC_PATH) {
    const electronPath = require('electron')
    const needsElectron = process.argv[2] !== 'build'
    if (!needsElectron || !electronStarts(electronPath)) await stageRuntimes(electronPath, needsElectron)
  }

  const child = spawn(process.execPath, [...process.execArgv, cli, ...process.argv.slice(2)], {
    env, stdio: 'inherit'
  })
  child.on('error', error => {
    console.error(error)
    process.exitCode = 1
  })
  child.on('exit', code => { process.exitCode = code ?? 1 })
}

main().catch(error => {
  console.error('[Ackem/dev]', error.message)
  process.exitCode = 1
})
