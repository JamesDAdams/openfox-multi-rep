import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runGit } from './git-ops.js'

export const MAX_DIFF_LINES = 500

export interface DiffLine {
  type: 'added' | 'removed' | 'context'
  content: string
}

export interface FileDiff {
  lines: DiffLine[]
  truncated: boolean
  binary: boolean
}

function looksBinary(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, 8000)
  return sample.includes(0)
}

export function parseUnifiedDiff(diffText: string, maxLines = MAX_DIFF_LINES): { lines: DiffLine[]; truncated: boolean } {
  const lines: DiffLine[] = []
  let truncated = false
  let inHunk = false

  for (const rawLine of diffText.split('\n')) {
    if (rawLine.startsWith('@@')) {
      inHunk = true
      continue
    }
    if (!inHunk) continue
    if (rawLine.startsWith('diff --git ') || rawLine.startsWith('Binary files ')) {
      inHunk = false
      continue
    }
    if (rawLine === '') continue

    const marker = rawLine[0]
    if (marker !== '+' && marker !== '-' && marker !== ' ') continue

    if (lines.length >= maxLines) {
      truncated = true
      break
    }
    const type = marker === '+' ? 'added' : marker === '-' ? 'removed' : 'context'
    lines.push({ type, content: rawLine })
  }

  return { lines, truncated }
}

export async function getFileDiff(repoPath: string, filePath: string, maxLines = MAX_DIFF_LINES): Promise<FileDiff> {
  const diffRes = await runGit(repoPath, ['diff', '--no-color', 'HEAD', '--', filePath])

  if (diffRes.code === 0 && /^Binary files /m.test(diffRes.stdout)) {
    return { lines: [], truncated: false, binary: true }
  }

  if (diffRes.code === 0 && diffRes.stdout.trim()) {
    const parsed = parseUnifiedDiff(diffRes.stdout, maxLines)
    if (parsed.lines.length > 0) {
      return { lines: parsed.lines, truncated: parsed.truncated, binary: false }
    }
  }

  // Untracked files produce no diff against HEAD: show the whole file as added.
  try {
    const buffer = await readFile(join(repoPath, filePath))
    if (looksBinary(buffer)) {
      return { lines: [], truncated: false, binary: true }
    }
    const fileLines = buffer.toString('utf8').replace(/\n$/, '').split('\n')
    const truncated = fileLines.length > maxLines
    return {
      lines: fileLines.slice(0, maxLines).map((line) => ({ type: 'added', content: `+${line}` })),
      truncated,
      binary: false,
    }
  } catch {
    return { lines: [], truncated: false, binary: false }
  }
}
