import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execSync } from 'node:child_process'
import type { PluginVcsDiffFile, PluginContext } from 'openfox/plugin'
import { multirepoVcsProvider } from './vcs-provider.js'
import {
  recordSessionModifiedFile,
  clearSessionModifiedFiles,
  setTrackerContext,
} from './session-tracker.js'

describe('vcs-provider module', () => {
  let tempDir: string

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'multirepo-vcs-test-'))
  })

  afterEach(async () => {
    clearSessionModifiedFiles()
    setTrackerContext(undefined, undefined)
    await rm(tempDir, { recursive: true, force: true })
  })

  it('has correct id and priority', () => {
    expect(multirepoVcsProvider.id).toBe('openfox-multirepo-vcs')
    expect(multirepoVcsProvider.priority).toBe(10)
  })

  it('detects false when no .openfox/openfox-multi-repo.json exists', async () => {
    const backend = join(tempDir, 'backend')
    const frontend = join(tempDir, 'frontend')
    await mkdir(join(backend, '.git'), { recursive: true })
    await mkdir(join(frontend, '.git'), { recursive: true })

    const detected = await multirepoVcsProvider.detect({ workdir: tempDir })
    expect(detected).toBe(false)
  })

  it('detects true when .openfox/openfox-multi-repo.json exists with projects', async () => {
    const openfoxDir = join(tempDir, '.openfox')
    await mkdir(openfoxDir, { recursive: true })
    await writeFile(
      join(openfoxDir, 'openfox-multi-repo.json'),
      JSON.stringify({ projects: ['backend', 'frontend'] }),
    )

    const detected = await multirepoVcsProvider.detect({ workdir: tempDir })
    expect(detected).toBe(true)
  })

  it('aggregates diff files with prefixed paths from configured git repositories', async () => {
    const backend = join(tempDir, 'backend')
    const frontend = join(tempDir, 'frontend')
    const openfoxDir = join(tempDir, '.openfox')
    await mkdir(backend, { recursive: true })
    await mkdir(frontend, { recursive: true })
    await mkdir(openfoxDir, { recursive: true })

    await writeFile(
      join(openfoxDir, 'openfox-multi-repo.json'),
      JSON.stringify({ projects: [{ name: 'backend', path: 'backend' }, { name: 'frontend', path: 'frontend' }] }),
    )

    // Init git in backend with initial commit
    execSync('git init && git config user.name "Test" && git config user.email "test@example.com"', { cwd: backend })
    await writeFile(join(backend, 'server.ts'), 'console.log("initial")')
    execSync('git add . && git commit -m "init backend"', { cwd: backend })

    // Init git in frontend with initial commit
    execSync('git init && git config user.name "Test" && git config user.email "test@example.com"', { cwd: frontend })
    await writeFile(join(frontend, 'App.tsx'), 'export const App = () => 1')
    execSync('git add . && git commit -m "init frontend"', { cwd: frontend })

    // Modify backend file
    await writeFile(join(backend, 'server.ts'), 'console.log("modified")')

    // Add untracked frontend file
    await writeFile(join(frontend, 'style.css'), 'body {}')

    const diffFiles = await multirepoVcsProvider.getDiffFiles({ workdir: tempDir })
    expect(diffFiles).toHaveLength(2)

    const backendDiff = diffFiles.find((f: PluginVcsDiffFile) => f.path === 'backend/server.ts')
    expect(backendDiff).toBeDefined()
    expect(backendDiff?.status).toBe('modified')

    const frontendDiff = diffFiles.find((f: PluginVcsDiffFile) => f.path === 'frontend/style.css')
    expect(frontendDiff).toBeDefined()
    expect(frontendDiff?.status).toBe('added')
  })

  it('resolves unified branch name when all configured repos are on the same branch', async () => {
    const backend = join(tempDir, 'backend')
    const frontend = join(tempDir, 'frontend')
    const openfoxDir = join(tempDir, '.openfox')
    await mkdir(backend, { recursive: true })
    await mkdir(frontend, { recursive: true })
    await mkdir(openfoxDir, { recursive: true })

    await writeFile(
      join(openfoxDir, 'openfox-multi-repo.json'),
      JSON.stringify({ projects: ['backend', 'frontend'] }),
    )

    execSync('git init -b main && git config user.name "Test" && git config user.email "test@example.com"', { cwd: backend })
    await writeFile(join(backend, 'a.txt'), 'a')
    execSync('git add . && git commit -m "init"', { cwd: backend })

    execSync('git init -b main && git config user.name "Test" && git config user.email "test@example.com"', { cwd: frontend })
    await writeFile(join(frontend, 'b.txt'), 'b')
    execSync('git add . && git commit -m "init"', { cwd: frontend })

    const branch = await multirepoVcsProvider.getBranch?.({ workdir: tempDir })
    expect(branch).toBe('multi [main]')
  })

  it('resolves detailed branch names when repos are on different branches', async () => {
    const backend = join(tempDir, 'backend')
    const frontend = join(tempDir, 'frontend')
    const openfoxDir = join(tempDir, '.openfox')
    await mkdir(backend, { recursive: true })
    await mkdir(frontend, { recursive: true })
    await mkdir(openfoxDir, { recursive: true })

    await writeFile(
      join(openfoxDir, 'openfox-multi-repo.json'),
      JSON.stringify({ projects: ['backend', 'frontend'] }),
    )

    execSync('git init -b main && git config user.name "Test" && git config user.email "test@example.com"', { cwd: backend })
    await writeFile(join(backend, 'a.txt'), 'a')
    execSync('git add . && git commit -m "init"', { cwd: backend })

    execSync('git init -b feat-ui && git config user.name "Test" && git config user.email "test@example.com"', { cwd: frontend })
    await writeFile(join(frontend, 'b.txt'), 'b')
    execSync('git add . && git commit -m "init"', { cwd: frontend })

    const branch = await multirepoVcsProvider.getBranch?.({ workdir: tempDir })
    expect(branch).toBe('multi [backend:main, frontend:feat-ui]')
  })

  it('formats modified files correctly', () => {
    expect(multirepoVcsProvider.formatModifiedFiles?.([], { workdir: tempDir })).toBe('(none)')
    expect(
      multirepoVcsProvider.formatModifiedFiles?.(
        [
          { path: 'backend/server.ts', status: 'modified' },
          { path: 'frontend/styles.css', status: 'added' },
        ],
        { workdir: tempDir },
      ),
    ).toBe('- backend/server.ts (modified)\n- frontend/styles.css (added)')
  })

  it('filters diff files and formats according to session modified files', async () => {
    const backend = join(tempDir, 'backend')
    const frontend = join(tempDir, 'frontend')
    const openfoxDir = join(tempDir, '.openfox')
    await mkdir(backend, { recursive: true })
    await mkdir(frontend, { recursive: true })
    await mkdir(openfoxDir, { recursive: true })

    await writeFile(
      join(openfoxDir, 'openfox-multi-repo.json'),
      JSON.stringify({ projects: [{ name: 'backend', path: 'backend' }, { name: 'frontend', path: 'frontend' }] }),
    )

    execSync('git init && git config user.name "Test" && git config user.email "test@example.com"', { cwd: backend })
    await writeFile(join(backend, 'server.ts'), 'console.log("initial")')
    execSync('git add . && git commit -m "init backend"', { cwd: backend })

    execSync('git init && git config user.name "Test" && git config user.email "test@example.com"', { cwd: frontend })
    await writeFile(join(frontend, 'App.tsx'), 'export const App = () => 1')
    execSync('git add . && git commit -m "init frontend"', { cwd: frontend })

    await writeFile(join(backend, 'server.ts'), 'console.log("modified")')
    await writeFile(join(frontend, 'style.css'), 'body {}')

    recordSessionModifiedFile('session-abc', 'backend/server.ts')

    const allDiff = await multirepoVcsProvider.getDiffFiles({ workdir: tempDir })
    expect(allDiff).toHaveLength(2)

    const sessionDiff = await multirepoVcsProvider.getDiffFiles({ workdir: tempDir, sessionId: 'session-abc' })
    expect(sessionDiff).toHaveLength(1)
    expect(sessionDiff[0]?.path).toBe('backend/server.ts')

    const formattedSession = multirepoVcsProvider.formatModifiedFiles?.(allDiff, {
      workdir: tempDir,
      sessionId: 'session-abc',
    })
    expect(formattedSession).toBe('- backend/server.ts (modified)')

    const emptySessionDiff = await multirepoVcsProvider.getDiffFiles({
      workdir: tempDir,
      sessionId: 'session-empty',
    })
    expect(emptySessionDiff).toHaveLength(0)

    const formattedEmpty = multirepoVcsProvider.formatModifiedFiles?.(allDiff, {
      workdir: tempDir,
      sessionId: 'session-empty',
    })
    expect(formattedEmpty).toBe('(none)')

    const mockDisabledContext: PluginContext = {
      id: 'test',
      version: '1.0',
      runtime: { mode: 'development', configDirectory: tempDir },
      logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      storage: { get: () => undefined, set: vi.fn() },
      settings: () => ({ sessionModifiedFilesOnly: false }),
      notify: vi.fn(),
      publish: vi.fn(),
    }
    setTrackerContext(mockDisabledContext)

    const disabledDiff = await multirepoVcsProvider.getDiffFiles({
      workdir: tempDir,
      sessionId: 'session-abc',
    })
    expect(disabledDiff).toHaveLength(2)

    const formattedDisabled = multirepoVcsProvider.formatModifiedFiles?.(allDiff, {
      workdir: tempDir,
      sessionId: 'session-abc',
    })
    expect(formattedDisabled).toBe('- backend/server.ts (modified)\n- frontend/style.css (added)')
  })

  it('only reports files from the repo the session touched, not same-named files in other repos', async () => {
    // Replays the reported incident: several repos each carry a `src/client.ts`,
    // but the session edited exactly one of them. The reviewers must be told
    // about that single file, not about every same-named counterpart.
    const names = ['backend', 'frontend', 'tools']
    const openfoxDir = join(tempDir, '.openfox')
    await mkdir(openfoxDir, { recursive: true })
    await writeFile(
      join(openfoxDir, 'openfox-multi-repo.json'),
      JSON.stringify({ projects: names.map((name) => ({ name, path: name })) }),
    )

    for (const name of names) {
      const repo = join(tempDir, name)
      await mkdir(join(repo, 'src'), { recursive: true })
      execSync('git init -b main && git config user.name "Test" && git config user.email "test@example.com"', {
        cwd: repo,
      })
      await writeFile(join(repo, 'src', 'client.ts'), 'export const client = 0')
      execSync('git add . && git commit -m "init"', { cwd: repo })
      // Every repo now has a dirty, same-named file.
      await writeFile(join(repo, 'src', 'client.ts'), `export const client = '${name}'`)
    }

    // The session only wrote the backend one.
    recordSessionModifiedFile('session-incident', 'backend/src/client.ts', tempDir)

    const allDiff = await multirepoVcsProvider.getDiffFiles({ workdir: tempDir })
    expect(allDiff).toHaveLength(3)

    const sessionDiff = await multirepoVcsProvider.getDiffFiles({
      workdir: tempDir,
      sessionId: 'session-incident',
    })
    expect(sessionDiff.map((f: PluginVcsDiffFile) => f.path)).toEqual(['backend/src/client.ts'])

    const formatted = multirepoVcsProvider.formatModifiedFiles?.(allDiff, {
      workdir: tempDir,
      sessionId: 'session-incident',
    })
    expect(formatted).toBe('- backend/src/client.ts (modified)')
    expect(formatted).not.toContain('frontend/')
    expect(formatted).not.toContain('tools/')
  })

  it('fails closed when the session has no recorded writes', async () => {
    // A tracker that has nothing to report must yield nothing — never the whole
    // workspace, which is exactly how untouched repos reached the reviewers.
    const backend = join(tempDir, 'backend')
    const openfoxDir = join(tempDir, '.openfox')
    await mkdir(backend, { recursive: true })
    await mkdir(openfoxDir, { recursive: true })
    await writeFile(
      join(openfoxDir, 'openfox-multi-repo.json'),
      JSON.stringify({ projects: [{ name: 'backend', path: 'backend' }] }),
    )
    execSync('git init -b main && git config user.name "Test" && git config user.email "test@example.com"', {
      cwd: backend,
    })
    await writeFile(join(backend, 'a.ts'), 'a')
    execSync('git add . && git commit -m "init"', { cwd: backend })
    await writeFile(join(backend, 'a.ts'), 'changed')

    const allDiff = await multirepoVcsProvider.getDiffFiles({ workdir: tempDir })
    expect(allDiff).toHaveLength(1)

    const sessionDiff = await multirepoVcsProvider.getDiffFiles({ workdir: tempDir, sessionId: 'nothing-here' })
    expect(sessionDiff).toEqual([])

    expect(
      multirepoVcsProvider.formatModifiedFiles?.(allDiff, { workdir: tempDir, sessionId: 'nothing-here' }),
    ).toBe('(none)')
  })

  it('applies the same predicate to getDiffFiles and formatModifiedFiles', async () => {
    const backend = join(tempDir, 'backend')
    const openfoxDir = join(tempDir, '.openfox')
    await mkdir(backend, { recursive: true })
    await mkdir(openfoxDir, { recursive: true })
    await writeFile(
      join(openfoxDir, 'openfox-multi-repo.json'),
      JSON.stringify({ projects: [{ name: 'backend', path: 'backend' }] }),
    )
    execSync('git init -b main && git config user.name "Test" && git config user.email "test@example.com"', {
      cwd: backend,
    })
    await writeFile(join(backend, 'a.ts'), 'a')
    await writeFile(join(backend, 'b.ts'), 'b')
    execSync('git add . && git commit -m "init"', { cwd: backend })
    await writeFile(join(backend, 'a.ts'), 'changed')
    await writeFile(join(backend, 'b.ts'), 'changed')

    recordSessionModifiedFile('session-pred', 'backend/a.ts', tempDir)

    const context = { workdir: tempDir, sessionId: 'session-pred' }
    const diff = await multirepoVcsProvider.getDiffFiles(context)
    const formatted = multirepoVcsProvider.formatModifiedFiles?.(diff, context)

    expect(diff.map((f: PluginVcsDiffFile) => f.path)).toEqual(['backend/a.ts'])
    expect(formatted).toBe('- backend/a.ts (modified)')
  })
})

describe('multirepo workspace lifecycle', () => {
  let root: string

  const git = (cwd: string, cmd: string) => execSync(cmd, { cwd, stdio: 'ignore' })

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'multirepo-ws-test-'))
    git(root, 'git init -b main && git config user.name "Test" && git config user.email "t@e.com"')
    for (const name of ['backend', 'frontend']) {
      const repo = join(root, name)
      await mkdir(repo, { recursive: true })
      git(repo, 'git init -b main && git config user.name "Test" && git config user.email "t@e.com"')
      await writeFile(join(repo, 'index.ts'), `export const ${name} = 1`)
      git(repo, 'git add . && git commit -m init')
    }
    await mkdir(join(root, '.openfox'), { recursive: true })
    await writeFile(
      join(root, '.openfox', 'openfox-multi-repo.json'),
      JSON.stringify({
        projects: [
          { name: 'backend', path: './backend' },
          { name: 'frontend', path: './frontend' },
        ],
      }),
    )
    await writeFile(join(root, '.openfox', 'workspace.json'), JSON.stringify({ setup: ['true'] }))
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('creates a multi-repo workspace with a git root and each sub-repo on its branch', async () => {
    const wsPath = join(root, '..', `ws-${Date.now()}`)
    try {
      expect(await multirepoVcsProvider.supportsWorkspaces?.({ workdir: root })).toBe(true)
      expect(await multirepoVcsProvider.workspaceExists?.({ workdir: root }, { wsPath })).toBe(false)

      const res = await multirepoVcsProvider.createWorkspace?.({ workdir: root }, { wsPath, branch: 'main' })
      expect(res?.handled).toBe(true)
      expect(res?.setupDirs).toEqual([join(wsPath, 'backend'), join(wsPath, 'frontend')])

      // Workspace root stays a git repository (the core gate relies on it).
      expect(execSync('git rev-parse --git-dir', { cwd: wsPath }).toString().trim()).toBeTruthy()
      expect(
        execSync('git branch --show-current', { cwd: join(wsPath, 'backend') })
          .toString()
          .trim(),
      ).toBe('main')

      // Configured projects resolve inside the workspace as in the project root.
      expect(await multirepoVcsProvider.workspaceExists?.({ workdir: root }, { wsPath })).toBe(true)
      const wsBranch = await multirepoVcsProvider.getBranch?.({
        workdir: wsPath,
      })
      expect(wsBranch).toBe('multi [main]')

      await writeFile(join(wsPath, 'backend', 'index.ts'), 'changed')
      const wsDiff = await multirepoVcsProvider.getDiffFiles?.({
        workdir: wsPath,
      })
      expect(wsDiff?.map((f) => f.path)).toEqual(['backend/index.ts'])
    } finally {
      await rm(wsPath, { recursive: true, force: true })
    }
  })

  it('applies a branch to every sub-repo of an existing workspace', async () => {
    const wsPath = join(root, '..', `ws-branch-${Date.now()}`)
    try {
      await multirepoVcsProvider.createWorkspace?.({ workdir: root }, { wsPath, branch: 'main' })
      await multirepoVcsProvider.applyWorkspaceBranch?.({ workdir: root }, { wsPath, branch: 'feature' })
      for (const name of ['backend', 'frontend']) {
        expect(
          execSync('git branch --show-current', { cwd: join(wsPath, name) })
            .toString()
            .trim(),
        ).toBe('feature')
      }
    } finally {
      await rm(wsPath, { recursive: true, force: true })
    }
  })
})

describe('workspace parity for session filter and status tool', () => {
  let root: string
  const git = (cwd: string, cmd: string) => execSync(cmd, { cwd, stdio: 'ignore' })

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'multirepo-ws-parity-'))
    git(root, 'git init -b main && git config user.name T && git config user.email t@e.com')
    for (const name of ['backend', 'frontend']) {
      const repo = join(root, name)
      await mkdir(repo, { recursive: true })
      git(repo, 'git init -b main && git config user.name T && git config user.email t@e.com')
      await writeFile(join(repo, 'index.ts'), 'x')
      git(repo, 'git add . && git commit -m init')
    }
    await mkdir(join(root, '.openfox'), { recursive: true })
    await writeFile(
      join(root, '.openfox', 'openfox-multi-repo.json'),
      JSON.stringify({
        projects: [
          { name: 'backend', path: './backend' },
          { name: 'frontend', path: './frontend' },
        ],
      }),
    )
  })

  afterEach(async () => {
    clearSessionModifiedFiles()
    setTrackerContext(undefined, undefined)
    await rm(root, { recursive: true, force: true })
  })

  it('filters workspace diffs by session-modified files and reports multi-status', async () => {
    const wsPath = join(root, '..', `ws-parity-${Date.now()}`)
    try {
      await multirepoVcsProvider.createWorkspace?.({ workdir: root }, { wsPath })
      await writeFile(join(wsPath, 'backend', 'index.ts'), 'changed-backend')
      await writeFile(join(wsPath, 'frontend', 'index.ts'), 'changed-frontend')

      recordSessionModifiedFile('sess-ws', 'backend/index.ts', wsPath)
      const filtered = await multirepoVcsProvider.getDiffFiles?.({
        workdir: wsPath,
        sessionId: 'sess-ws',
      })
      expect(filtered?.map((f) => f.path)).toEqual(['backend/index.ts'])

      const context = { workdir: wsPath, sessionId: 'sess-ws' }
      const { multirepoStatusTool } = await import('./tools.js')
      const res = await multirepoStatusTool.execute({}, context)
      expect(res.success).toBe(true)
      expect(res.output).toContain('backend')
      expect(res.output).toContain('frontend')
      expect(res.output).toContain('Branche: main')
    } finally {
      await rm(wsPath, { recursive: true, force: true })
    }
  })
})
