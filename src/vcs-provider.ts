import { spawn } from 'node:child_process'
import { copyFile, mkdir, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { PluginVcsContext, PluginVcsDiffFile, PluginVcsProvider } from 'openfox/plugin'
import { findSubGitRepos, isMultiRepoProject, type GitRepoInfo } from './discovery.js'
import { runGit as runGitOps } from './git-ops.js'
import { getSessionModifiedFiles, isSessionFilterEnabled, isFileInSession } from './session-tracker.js'

async function isGitDir(dir: string): Promise<boolean> {
  try {
    await stat(join(dir, '.git'))
    return true
  } catch {
    return false
  }
}

function runGit(cwd: string, args: string[]): Promise<{ stdout: string; code: number }> {
  return new Promise((resolve) => {
    const proc = spawn('git', args, {
      cwd,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    })
    let stdout = ''
    proc.stdout.on('data', (d) => {
      stdout += d.toString()
    })
    proc.on('close', (code) => resolve({ stdout, code: code ?? 0 }))
    proc.on('error', () => resolve({ stdout: '', code: 1 }))
  })
}

async function getRepoDiff(repo: GitRepoInfo): Promise<PluginVcsDiffFile[]> {
  const [diffRes, statusRes] = await Promise.all([
    runGit(repo.absolutePath, ['diff', '--ignore-submodules=none', '--name-status', 'HEAD']),
    runGit(repo.absolutePath, ['status', '--porcelain', '--ignore-submodules=none']),
  ])

  const files: PluginVcsDiffFile[] = []
  const seenPaths = new Set<string>()

  const addFile = (rawPath: string, status: PluginVcsDiffFile['status']) => {
    let filePath = rawPath.trim()
    if (filePath.startsWith('"') && filePath.endsWith('"')) {
      filePath = filePath.slice(1, -1)
    }
    if (!filePath) return

    const relativePath = repo.relativePath === '.' ? filePath : join(repo.relativePath, filePath)
    if (!seenPaths.has(relativePath)) {
      seenPaths.add(relativePath)
      files.push({ path: relativePath, status })
    }
  }

  // Parse git status --porcelain (captures staged, unstaged, untracked, deleted, renamed)
  if (statusRes.code === 0) {
    for (const rawLine of statusRes.stdout.split('\n')) {
      const line = rawLine.trimEnd()
      if (!line || line.length < 3) continue
      const statusCode = line.slice(0, 2)
      let filePath = line.slice(3).trim()

      if (filePath.includes(' -> ')) {
        filePath = filePath.split(' -> ')[1]!.trim()
      }

      let status: PluginVcsDiffFile['status'] = 'modified'
      if (statusCode.includes('A') || statusCode.includes('?')) {
        status = 'added'
      } else if (statusCode.includes('D')) {
        status = 'deleted'
      } else {
        status = 'modified'
      }

      addFile(filePath, status)
    }
  }

  // Also parse git diff HEAD
  if (diffRes.code === 0) {
    for (const rawLine of diffRes.stdout.split('\n')) {
      const line = rawLine.trim()
      if (!line) continue
      const [statusChar, ...parts] = line.split('\t')
      const filePath = parts.join('\t') || ''
      if (!filePath) continue

      const status: PluginVcsDiffFile['status'] =
        statusChar === 'A' ? 'added' : statusChar === 'D' ? 'deleted' : 'modified'
      addFile(filePath, status)
    }
  }

  return files
}

async function getRepoBranch(repo: GitRepoInfo): Promise<string | null> {
  const res = await runGit(repo.absolutePath, ['rev-parse', '--abbrev-ref', 'HEAD'])
  return res.code === 0 && res.stdout.trim() ? res.stdout.trim() : null
}

/**
 * The session filter needs both an owner and the opt-in setting. Without a
 * sessionId there is nothing to attribute work to, so the caller keeps seeing
 * the whole workspace (that is what the UI diff view relies on).
 */
function shouldFilterBySession(context: PluginVcsContext): boolean {
  return Boolean(context.sessionId) && isSessionFilterEnabled(context.projectId)
}

/**
 * Keep only the files this session wrote.
 *
 * Two properties matter more than recall here:
 *  - **fail closed**: with no recorded write the answer is an empty list, never
 *    "everything", so a broken tracker cannot leak untouched repos into the
 *    verifier and code-reviewer prompts;
 *  - **one predicate**: getDiffFiles and formatModifiedFiles share this code so
 *    the list a reviewer is told about and the list it is shown never diverge.
 */
function filterToSessionFiles(files: PluginVcsDiffFile[], context: PluginVcsContext): PluginVcsDiffFile[] {
  const sessionId = context.sessionId
  if (!sessionId) return []
  const sessionFiles = getSessionModifiedFiles(sessionId, context.workdir)
  if (sessionFiles.size === 0) return []
  return files.filter((f) => isFileInSession(f.path, sessionFiles, context.workdir))
}

export const multirepoVcsProvider: PluginVcsProvider = {
  id: 'openfox-multirepo-vcs',
  priority: 10,

  async detect(context: PluginVcsContext): Promise<boolean> {
    return isMultiRepoProject(context.workdir)
  },

  async getDiffFiles(context: PluginVcsContext): Promise<PluginVcsDiffFile[]> {
    const repos = await findSubGitRepos(context.workdir)
    const diffArrays = await Promise.all(repos.map((repo) => getRepoDiff(repo)))
    const allFiles = diffArrays.flat()

    if (!shouldFilterBySession(context)) return allFiles
    return filterToSessionFiles(allFiles, context)
  },

  async getBranch(context: PluginVcsContext): Promise<string | null> {
    const repos = await findSubGitRepos(context.workdir)
    if (repos.length === 0) return null

    const branches = await Promise.all(
      repos.map(async (r) => ({ name: r.name, branch: (await getRepoBranch(r)) ?? 'detached' })),
    )

    const uniqueBranches = new Set(branches.map((b) => b.branch))
    if (uniqueBranches.size === 1) {
      return `multi [${[...uniqueBranches][0]}]`
    }

    return `multi [${branches.map((b) => `${b.name}:${b.branch}`).join(', ')}]`
  },

  formatModifiedFiles(files: PluginVcsDiffFile[], context?: PluginVcsContext): string {
    const targetFiles = context && shouldFilterBySession(context) ? filterToSessionFiles(files, context) : files

    if (targetFiles.length === 0) return '(none)'
    return targetFiles.map((f) => `- ${f.path} (${f.status})`).join('\n')
  },

  async supportsWorkspaces(context: PluginVcsContext): Promise<boolean> {
    return isMultiRepoProject(context.workdir)
  },

  async workspaceExists(_context: PluginVcsContext, { wsPath }: { wsPath: string }): Promise<boolean> {
    try {
      return (await stat(join(wsPath, '.openfox', 'openfox-multi-repo.json'))).isFile()
    } catch {
      return false
    }
  },

  async createWorkspace(
    context: PluginVcsContext,
    { wsPath, branch }: { wsPath: string; branch?: string; sourceBranch?: string },
  ): Promise<{ handled: boolean; setupDirs?: string[] }> {
    const repos = await findSubGitRepos(context.workdir)
    if (repos.length === 0) return { handled: false }

    // The workspace root stays a git repository (a --shared clone of the project
    // root), then each configured sub-repo is cloned into its relative path.
    const rootClone = await runGitOps(context.workdir, ['clone', '--shared', context.workdir, wsPath])
    if (rootClone.code !== 0) await mkdir(wsPath, { recursive: true })
    if (branch) await checkoutIn(wsPath, branch)
    const clonedRepos: GitRepoInfo[] = []
    for (const repo of repos) {
      // A config entry may point at a directory that no longer exists (or is a
      // plain folder, not a repo): skip it so one stale entry cannot break the
      // whole workspace provisioning.
      if (!(await isGitDir(repo.absolutePath))) continue
      const target = join(wsPath, repo.relativePath)
      await mkdir(dirname(target), { recursive: true })
      const cloned = await runGitOps(context.workdir, ['clone', '--shared', repo.absolutePath, target])
      if (cloned.code !== 0) throw new Error(cloned.stderr.trim() || `git clone failed for ${repo.name}`)
      if (branch) await checkoutIn(target, branch)
      clonedRepos.push(repo)
    }

    // The workspace needs the same project list: copy the multi-repo config so
    // `findSubGitRepos(wsPath)` resolves the sub-repos the workspace just cloned.
    const configSrc = join(context.workdir, '.openfox', 'openfox-multi-repo.json')
    const configDst = join(wsPath, '.openfox', 'openfox-multi-repo.json')
    await mkdir(dirname(configDst), { recursive: true })
    await copyFile(configSrc, configDst)
    const wsConfigSrc = join(context.workdir, '.openfox', 'workspace.json')
    await copyFile(wsConfigSrc, join(wsPath, '.openfox', 'workspace.json')).catch(() => {})

    return {
      handled: true,
      setupDirs: clonedRepos.map((repo) => join(wsPath, repo.relativePath)),
    }
  },

  async applyWorkspaceBranch(
    context: PluginVcsContext,
    { wsPath, branch, sourceBranch }: { wsPath: string; branch: string; sourceBranch?: string },
  ): Promise<void> {
    const repos = await findSubGitRepos(context.workdir)
    await checkoutIn(wsPath, branch, sourceBranch)
    for (const repo of repos) {
      const target = join(wsPath, repo.relativePath)
      if (!(await isGitDir(target))) continue
      await checkoutIn(target, branch, sourceBranch)
    }
  },
}

async function checkoutIn(dir: string, branch: string, sourceBranch?: string): Promise<void> {
  const checkout = await runGitOps(dir, ['checkout', branch]).catch(() => ({
    code: 1,
  }))
  if (checkout.code === 0) return
  const created = await runGitOps(
    dir,
    sourceBranch ? ['checkout', '-b', branch, sourceBranch] : ['checkout', '-b', branch, `origin/${branch}`],
  ).catch(() => ({ code: 1 }))
  if (created.code !== 0 && !sourceBranch) await runGitOps(dir, ['checkout', '-b', branch])
}
