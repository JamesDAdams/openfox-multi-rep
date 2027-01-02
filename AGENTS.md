# AGENTS.md — openfox-multi-repo

Paths relative to `openfox-plugins/openfox-multi-repo/`.

## Purpose

OpenFox plugin for multi-repo Git management and orchestration of multiple dev servers. Automatic repository discovery, Git operations, dev server management, and integrated agent tools.

## Stack

- TypeScript, ESM, tsup, vitest 3.x
- peerDep: `openfox` (not specified)

## Commands

```bash
npm run build      # tsup
npm test           # vitest run
npm run typecheck  # tsc --noEmit
```

## Project Map

```
src/
├── index.ts              # Plugin entry point (register)
├── repository-scanner.ts # Git repository discovery
├── discovery.ts          # Discovery logic
├── git-ops.ts            # Git operations
├── dev-servers.ts        # Dev servers management
├── session-tracker.ts    # Session modified files tracking
├── vcs-provider.ts       # VCS provider (status, branch, ahead/behind, diff)
├── transforms.ts         # Data transforms
├── tools.ts              # Agent tools (multirepo_*)
├── ui.ts                 # UI slot (status bar, multi-repo view)
├── icons.ts              # UI icons
└── lucide-data.json      # Lucide icon data
```

## Where to Look What

- **Add an agent tool** → `src/tools.ts`
- **Modify repository discovery** → `src/repository-scanner.ts` + `src/discovery.ts`
- **Modify Git operations** → `src/git-ops.ts`
- **Modify the changed-file diff modal** → `src/file-diff.ts` + `openFileDiffModal` RPC in `src/index.ts`
- **Modify dev servers management** → `src/dev-servers.ts`
- **Modify session modified files tracking** → `src/session-tracker.ts`
- **Modify workspace lifecycle** → `src/vcs-provider.ts` (`supportsWorkspaces` / `workspaceExists` / `createWorkspace` / `applyWorkspaceBranch`): the host's `SessionManager.switchWorkspace` delegates to these via `delegate*` helpers in `openfox/src/server/plugins/vcs-providers.ts`; setup commands run per `setupDirs` through `runWorkspaceSetup` (`openfox/src/server/git/workspace.ts`)
- **Multi-Repo project settings tab** → `src/ui.ts` (`PluginSettingsTab`, `scope: 'project'`, empty `content`), registered in `src/index.ts` via `registerSettingsTab`; its body is served by the plugin's `initPanel` RPC (`buildDevHelpModalContent(..., { embedded: true })`), the same guide as the `openDevHelpModal` panel
- **Per-repo extension seams** → `buildGitSidebarUi` in `src/index.ts` emits two `pluginZone` nodes per repo card, both with `context: { repoName, repoPath, branch, workspaceName }`: `session.sidebar.git.branch.row` **inside** the branch row (left of the clickable branch name, on one horizontally scrollable line) and `session.sidebar.git.branch` under the row. Other plugins contribute to those zones (e.g. `openfox-git-pipelines`: the MR chip on the row, its stage columns below). Never render one plugin's widget directly in the card — contribute to the zone.
- **Add setting** → `src/index.ts` (SETTINGS_SCHEMA)

## Conventions

- `apiVersion: 2`, capabilities: `vcs`, `transforms`, `tools`, `commands`, `ui`, `rpc`, `settings`
- ESM build only via tsup (dts: false)
- `openfox` and `openfox/plugin` are externalized
- Every source file has its corresponding test (co-located)

## Cross-Project Dependencies

**Consumes**: `openfox` (peerDep), `openfox/plugin` (PluginRegistry, PluginToolContext, DeclarativeNode).

**Consumed by**: OpenFox (loaded as plugin).

**Touchpoints**:

- `src/index.ts` (register)
- `src/vcs-provider.ts` (VCS provider)
- `src/tools.ts` (agent tools multirepo_*)
- `src/dev-servers.ts` (dev servers management)

## Known Gotchas

- `dist/index.js` is the entry point loaded by OpenFox, not `src/`.
- Configuration via `.openfox/openfox-multi-repo.json`.
- Creating a workspace clones each configured sub-repo into `<workspace>/<relativePath>` and copies the multi-repo config there; `getGitSidebarUi` / `multirepoVcsProvider` resolve sub-repos from whatever workdir is passed (project root or workspace path), so no extra wiring is needed for workspace sessions.
- Module-level state for `git-status-all` (watch out for concurrency).
- Dev service state (`src/dev-servers.ts`) is keyed by `<resolved workdir>::<service id>`: a service only exists for the workdir it was started in, so a workspace session and the project root never share a service.
- Every `startService` / `stopService` / `getServicesState` / `getServiceLogs` call must pass the caller's workdir (`context.workdir`, RPC handlers fall back to `process.cwd()`); `stopAllServices()` is the only global one (plugin shutdown).
- `lucide-data.json` is icon data, do not edit by hand.

## Do Not Read / Do Not Touch

- `node_modules/`, `dist/`, `.git/`

## Further Reading

- [README.md](README.md) — overview

---

> After any change affecting structure, a command, a convention, an inter-project contract, or a primary flow, update this file in the same commit. If any information here is inaccurate, fix it.
