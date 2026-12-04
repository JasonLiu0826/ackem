import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  CAPABILITY_SOURCES,
  validateCapabilityDescriptor,
  type CapabilityDescriptor,
  type CapabilitySource,
  type CapabilityValidationIssue
} from '../../../shared/capabilities'

export interface LoadedCapabilityVersion {
  source: CapabilitySource
  slug: string
  version: string
  descriptor: CapabilityDescriptor
  versionDir: string
  capabilityPath: string
}

export interface CapabilityScanError {
  path: string
  issues: string[]
}

export interface CapabilityScanResult {
  versions: LoadedCapabilityVersion[]
  errors: CapabilityScanError[]
}

const isDir = (path: string): boolean => {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'))

/**
 * 扫描 data/capabilities/<source>/<slug>/<version>/capability.json。
 * 纯文件扫描 + 卡片校验，不读写状态、不执行任何能力。
 */
export function scanCapabilityDirectory(dataRoot: string): CapabilityScanResult {
  const capabilitiesRoot = join(dataRoot, 'capabilities')
  const versions: LoadedCapabilityVersion[] = []
  const errors: CapabilityScanError[] = []

  if (!existsSync(capabilitiesRoot)) return { versions, errors }

  let sourceNames: string[] = []
  try {
    sourceNames = readdirSync(capabilitiesRoot)
  } catch {
    return { versions, errors }
  }

  for (const sourceName of sourceNames) {
    if (!(CAPABILITY_SOURCES as readonly string[]).includes(sourceName)) continue
    const source = sourceName as CapabilitySource
    const sourceDir = join(capabilitiesRoot, sourceName)
    if (!isDir(sourceDir)) continue

    for (const slug of safeReaddir(sourceDir)) {
      const slugDir = join(sourceDir, slug)
      if (!isDir(slugDir)) continue

      for (const versionName of safeReaddir(slugDir)) {
        const versionDir = join(slugDir, versionName)
        if (!isDir(versionDir)) continue
        const capabilityPath = join(versionDir, 'capability.json')
        if (!existsSync(capabilityPath)) continue

        let raw: unknown
        try {
          raw = readJson(capabilityPath)
        } catch (error) {
          errors.push({
            path: capabilityPath,
            issues: [`capability.json 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`]
          })
          continue
        }

        const result = validateCapabilityDescriptor(raw)
        if (!result.ok) {
          errors.push({ path: capabilityPath, issues: result.issues.map(formatIssue) })
          continue
        }

        const descriptor = result.value
        if (descriptor.slug !== slug) {
          errors.push({ path: capabilityPath, issues: [`目录 slug（${slug}）与卡片 slug（${descriptor.slug}）不一致`] })
          continue
        }
        if (descriptor.version !== versionName) {
          errors.push({ path: capabilityPath, issues: [`目录版本（${versionName}）与卡片版本（${descriptor.version}）不一致`] })
          continue
        }
        if (descriptor.source !== source) {
          errors.push({ path: capabilityPath, issues: [`目录 source（${source}）与卡片 source（${descriptor.source}）不一致`] })
          continue
        }

        versions.push({
          source,
          slug,
          version: descriptor.version,
          descriptor,
          versionDir,
          capabilityPath
        })
      }
    }
  }

  return { versions, errors }
}

function safeReaddir(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

function formatIssue(issue: CapabilityValidationIssue): string {
  return issue.path ? `${issue.path}: ${issue.message}` : issue.message
}
