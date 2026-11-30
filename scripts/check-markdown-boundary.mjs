#!/usr/bin/env node
/**
 * markdown 模块的边界检查。
 *
 * 规则见 _design/markdown-开发计划.md §0.2：
 * - 模块内部只能依赖 react / react-markdown / remark-* / rehype-* 等通用包；
 * - 不能反向依赖应用（store、components、i18n、assets、@renderer 别名）；
 * - 唯一的例外是 adapters/，它本来就是宿主适配层。
 *
 * 用法：npm run check:md
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

const MODULE_ROOT = resolve('src/renderer/src/markdown')
const ADAPTER_DIR = resolve(MODULE_ROOT, 'adapters')

const ALLOWED_PACKAGE = /^(react|react-dom|react-markdown|remark-[a-z0-9-]+|rehype-[a-z0-9-]+|unified|hast|hast-[a-z0-9-]+|mdast-[a-z0-9-]+|unist-[a-z0-9-]+|vfile|devlop|shiki|@shikijs\/[a-z0-9-]+|katex|mermaid|dompurify)(\/.*)?$/

/** 测试文件额外允许的依赖 */
const ALLOWED_IN_TESTS = /^(vitest|@testing-library\/[a-z0-9-]+)$/

const files = []
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full)
    else if (/\.(ts|tsx|css)$/.test(name)) files.push(full)
  }
}
walk(MODULE_ROOT)

const violations = []
const importRe = /(?:from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g

for (const file of files) {
  const rel = relative(process.cwd(), file)
  const isAdapter = file.startsWith(ADAPTER_DIR + sep)
  const isTest = rel.includes('__tests__')
  const source = readFileSync(file, 'utf8')

  if (!isAdapter && source.includes('window.ackem')) {
    violations.push(`${rel}: 直接访问 window.ackem（应放进 adapters/）`)
  }

  if (file.endsWith('.css') && source.includes('@apply')) {
    violations.push(`${rel}: 出现 @apply（模块样式不得依赖 Tailwind）`)
  }

  if (!/\.(ts|tsx)$/.test(file)) continue

  for (const match of source.matchAll(importRe)) {
    const spec = match[1]
    if (spec.startsWith('.')) {
      if (isAdapter) continue
      const target = resolve(file, '..', spec)
      if (!target.startsWith(MODULE_ROOT + sep) && target !== MODULE_ROOT) {
        violations.push(`${rel}: 越界引用 ${spec}`)
      }
      continue
    }
    if (spec.startsWith('@renderer/')) {
      if (!isAdapter) violations.push(`${rel}: 使用应用别名 ${spec}`)
      continue
    }
    if (!ALLOWED_PACKAGE.test(spec) && !(isTest && ALLOWED_IN_TESTS.test(spec))) {
      violations.push(`${rel}: 未授权依赖 ${spec}`)
    }
  }
}

if (violations.length > 0) {
  console.error('markdown 模块边界检查未通过：')
  for (const v of violations) console.error('  - ' + v)
  process.exit(1)
}

console.log(`markdown 模块边界检查通过（${files.length} 个文件）`)
