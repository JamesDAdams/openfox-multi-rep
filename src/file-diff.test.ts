import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execSync } from 'node:child_process'
import { parseUnifiedDiff, getFileDiff } from './file-diff.js'

describe('parseUnifiedDiff', () => {
  it('types added, removed and context lines and ignores headers', () => {
    const diff = [
      'diff --git a/a.ts b/a.ts',
      'index 111..222 100644',
      '--- a/a.ts',
      '+++ b/a.ts',
      '@@ -1,3 +1,4 @@',
      ' const a = 1',
      '-const b = 2',
      '+const b = 3',
      '+const c = 4',
      ' const d = 5',
    ].join('\n')

    const { lines, truncated } = parseUnifiedDiff(diff)
    expect(truncated).toBe(false)
    expect(lines).toEqual([
      { type: 'context', content: ' const a = 1' },
      { type: 'removed', content: '-const b = 2' },
      { type: 'added', content: '+const b = 3' },
      { type: 'added', content: '+const c = 4' },
      { type: 'context', content: ' const d = 5' },
    ])
  })

  it('caps output at maxLines and flags truncation', () => {
    const diff = ['@@ -1,5 +1,5 @@', ...Array.from({ length: 5 }, (_, i) => `+line ${i}`)].join('\n')
    const { lines, truncated } = parseUnifiedDiff(diff, 2)
    expect(lines).toHaveLength(2)
    expect(truncated).toBe(true)
  })
})

describe('getFileDiff', () => {
  let tempDir: string

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'multirepo-file-diff-test-'))
    execSync('git init -b main && git config user.name "Test" && git config user.email "test@example.com"', {
      cwd: tempDir,
    })
  })

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true })
  })

  it('returns added/removed lines for a modified file', async () => {
    await writeFile(join(tempDir, 'a.ts'), 'const a = 1\n')
    execSync('git add . && git commit -m "init"', { cwd: tempDir })
    await writeFile(join(tempDir, 'a.ts'), 'const a = 2\n')

    const res = await getFileDiff(tempDir, 'a.ts')
    expect(res.binary).toBe(false)
    expect(res.lines.some((l) => l.type === 'removed' && l.content === '-const a = 1')).toBe(true)
    expect(res.lines.some((l) => l.type === 'added' && l.content === '+const a = 2')).toBe(true)
  })

  it('shows untracked text files as added', async () => {
    await mkdir(join(tempDir, 'sub'), { recursive: true })
    await writeFile(join(tempDir, 'sub/new.ts'), 'export const x = 1\n')

    const res = await getFileDiff(tempDir, 'sub/new.ts')
    expect(res.lines).toEqual([{ type: 'added', content: '+export const x = 1' }])
  })

  it('shows deleted files as removed', async () => {
    await writeFile(join(tempDir, 'gone.ts'), 'export const gone = 1\n')
    execSync('git add . && git commit -m "init"', { cwd: tempDir })
    await rm(join(tempDir, 'gone.ts'))

    const res = await getFileDiff(tempDir, 'gone.ts')
    expect(res.lines).toContainEqual({ type: 'removed', content: '-export const gone = 1' })
  })

  it('flags binary files instead of dumping garbage', async () => {
    await writeFile(join(tempDir, 'img.bin'), Buffer.from([0x00, 0x01, 0x02, 0x00]))
    execSync('git add . && git commit -m "init"', { cwd: tempDir })
    await writeFile(join(tempDir, 'img.bin'), Buffer.from([0x00, 0x09, 0x02, 0x00]))

    const res = await getFileDiff(tempDir, 'img.bin')
    expect(res.binary).toBe(true)
    expect(res.lines).toEqual([])
  })
})
