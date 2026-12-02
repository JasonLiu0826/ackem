/**
 * 跨平台的原子写文件。
 *
 * 先写临时文件并 fsync，再 rename 覆盖目标；崩溃时目标文件要么是旧内容，
 * 要么是新内容，不会出现半截 JSON。
 */
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, writeSync } from 'node:fs'
import { dirname } from 'node:path'

export function writeFileAtomic(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const temp = `${path}.${process.pid}.${Date.now().toString(36)}.tmp`
  let fd: number | null = null
  try {
    fd = openSync(temp, 'w')
    writeSync(fd, content)
    fsyncSync(fd)
    closeSync(fd)
    fd = null
    renameSync(temp, path)
  } catch (error) {
    if (fd !== null) {
      try { closeSync(fd) } catch { /* ignore */ }
    }
    try { rmSync(temp, { force: true }) } catch { /* ignore */ }
    throw error
  }
}

/**
 * 串行执行器：把并发写请求排成队列，避免后写覆盖先写。
 */
export function createSerialQueue(): <T>(task: () => T | Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve()
  return <T>(task: () => T | Promise<T>): Promise<T> => {
    const run = tail.then(task, task)
    tail = run.catch(() => undefined)
    return run
  }
}
