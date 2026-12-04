#!/usr/bin/env node
/**
 * 分层边界检查（架构防腐化）。
 *
 * 规则见 _design/设置页-改版方案.md §10.6：
 * 1. 渲染层不得引入主进程代码（type-only 除外，测试文件除外）
 * 2. 主进程不得引入渲染层代码
 * 3. shared 层不得依赖 electron / react / node:fs
 * 4. safeStorage 只允许出现在安全编解码与模型适配器里
 * 5. 设置页组件不得直接引用主进程模块
 *
 * 用法：npm run check:arch
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join, relative, resolve, sep } from 'node:path'

const ROOT = process.cwd()
const SRC = resolve(ROOT, 'src')
const MAIN = resolve(SRC, 'main')
const SHARED = resolve(SRC, 'shared')
const RENDERER = resolve(SRC, 'renderer')

const IMPORT_RE = /(?:from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g
const SAFE_STORAGE_ALLOWED = [
  resolve(MAIN, 'security', 'safeStorageCodec.ts'),
]
const SAFE_STORAGE_ALLOWED_DIRS = [resolve(MAIN, 'models', 'adapters')]

const violations = []

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) {
      if (name === 'node_modules') continue
      walk(full)
    } else if (/\.(ts|tsx)$/.test(name)) {
      files.push(full)
    }
  }
}

const files = []
walk(SRC)

function isInside(file, dir) {
  return file === dir || file.startsWith(dir + sep)
}

function resolveSpecifier(file, spec) {
  if (spec.startsWith('.')) {
    const base = resolve(file, '..', spec)
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
      try {
        if (statSync(candidate).isFile()) return candidate
      } catch {
        /* continue */
      }
    }
    return base
  }
  if (spec.startsWith('@renderer/')) {
    const rest = spec.slice('@renderer/'.length)
    return resolve(RENDERER, 'src', rest)
  }
  return null
}

function rel(file) {
  return relative(ROOT, file).split(sep).join('/')
}

for (const file of files) {
  const text = readFileSync(file, 'utf8')
  const isTest = /\.test\.tsx?$/.test(file)
  const fileRel = rel(file)

  if (isInside(file, SHARED)) {
    for (const match of text.matchAll(IMPORT_RE)) {
      const spec = match[1]
      if (/^(electron|react|react-dom|node:fs|node:child_process|node:os|node:path)(\/|$)/.test(spec)) {
        violations.push(`${fileRel}: shared 层禁止依赖 ${spec}`)
      }
    }
  }

  for (const match of text.matchAll(IMPORT_RE)) {
    const spec = match[1]
    const target = resolveSpecifier(file, spec)
    if (!target) continue
    const isTypeOnly = new RegExp(`import\\s+type[^;]*from\\s+['"]${spec.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]`).test(text)

    if (isInside(file, RENDERER) && isInside(target, MAIN)) {
      const isSettingsUi = fileRel.startsWith('src/renderer/src/components/settings/')
      if (isTest || file.endsWith('.d.ts')) continue
      if (isSettingsUi) {
        violations.push(`${fileRel}: 设置页组件不得直接引用主进程模块（${spec}）`)
      } else if (!isTypeOnly) {
        violations.push(`${fileRel}: 渲染层不得引入主进程实现（${spec}）`)
      }
      continue
    }

    if (isInside(file, MAIN) && isInside(target, RENDERER)) {
      violations.push(`${fileRel}: 主进程不得引入渲染层代码（${spec}）`)
    }
  }

  const electronImport = text.match(/import\s*\{([^}]*)\}\s*from\s*['"]electron['"]/)
  if (!isTest && electronImport && /\bsafeStorage\b/.test(electronImport[1])) {
    const allowed =
      SAFE_STORAGE_ALLOWED.includes(file) ||
      SAFE_STORAGE_ALLOWED_DIRS.some((dir) => isInside(file, dir))
    if (!allowed) violations.push(`${fileRel}: safeStorage 只允许在安全编解码与模型适配器中使用`)
  }
}

// 能力层边界（P0）：
// - capabilities/builtin/** 不得 import chat / workbench / memory / extensions / db 的实现
// - registry / invoker 等平台文件不得 import 具体 builtin 能力
{
  const CAPABILITIES = resolve(MAIN, 'capabilities')
  const BUILTIN = resolve(CAPABILITIES, 'builtin')
  const FORBIDDEN_FROM_BUILTIN = [
    resolve(MAIN, 'chat'),
    resolve(MAIN, 'workbench'),
    resolve(MAIN, 'memory'),
    resolve(MAIN, 'extensions'),
    resolve(MAIN, 'db')
  ]
  for (const file of files) {
    if (!isInside(file, CAPABILITIES)) continue
    const text = readFileSync(file, 'utf8')
    const inBuiltin = isInside(file, BUILTIN)
    for (const match of text.matchAll(IMPORT_RE)) {
      const target = resolveSpecifier(file, match[1])
      if (!target) continue
      if (inBuiltin && FORBIDDEN_FROM_BUILTIN.some((dir) => isInside(target, dir))) {
        violations.push(`${rel(file)}: 能力实现不得直接依赖 ${rel(target)}（只能走 ports）`)
      }
      if (!inBuiltin && isInside(target, BUILTIN)) {
        // runtime.ts 是能力平台的组装根：允许它注入内置能力卡片
        if (!rel(file).endsWith('capabilities/runtime.ts')) {
          violations.push(`${rel(file)}: 能力平台不得直接 import 具体能力 ${rel(target)}（按 id 解析）`)
        }
      }
    }
  }
}

if (violations.length > 0) {
  console.error('架构边界检查未通过：')
  for (const violation of violations) console.error('  - ' + violation)
  process.exit(1)
}

console.log(`架构边界检查通过（${files.length} 个文件）`)
