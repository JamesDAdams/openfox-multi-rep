import { spawn, type ChildProcess } from 'node:child_process'
import { resolve } from 'node:path'

export interface RunningService {
  name: string
  workdir: string
  process: ChildProcess | null
  status: 'running' | 'stopped' | 'error'
  logs: string[]
  cwd?: string
  command?: string
}

export interface ServiceStateView {
  name: string
  status: 'running' | 'stopped' | 'error'
  logCount: number
}

const runningServices = new Map<string, RunningService>()
const MAX_LOGS = 500

const serviceKey = (workdir: string, name: string): string => `${resolve(workdir)}::${name}`

export function startService(workdir: string, name: string, cwd: string, command: string): void {
  stopService(workdir, name)

  const key = serviceKey(workdir, name)

  try {
    const proc = spawn(command, {
      cwd,
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })

    const service: RunningService = {
      name,
      workdir: resolve(workdir),
      process: proc,
      status: 'running',
      logs: [],
      cwd,
      command,
    }

    const appendLog = (data: Buffer | string) => {
      const lines = data.toString().split('\n')
      for (const line of lines) {
        if (line.trim()) {
          service.logs.push(line)
          if (service.logs.length > MAX_LOGS) {
            service.logs.shift()
          }
        }
      }
    }

    proc.stdout?.on('data', appendLog)
    proc.stderr?.on('data', appendLog)

    proc.on('error', (err) => {
      service.status = 'error'
      service.logs.push(`Error: ${err.message}`)
    })

    proc.on('close', (code) => {
      if (service.status === 'running') {
        service.status = code === 0 ? 'stopped' : 'error'
      }
    })

    runningServices.set(key, service)
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err)
    runningServices.set(key, {
      name,
      workdir: resolve(workdir),
      process: null,
      status: 'error',
      logs: [`Failed to spawn service: ${errorMsg}`],
      cwd,
      command,
    })
  }
}

export function stopService(workdir: string, name: string): void {
  const s = runningServices.get(serviceKey(workdir, name))
  if (s) {
    if (s.process && !s.process.killed) {
      try {
        s.process.kill()
      } catch {
        // Ignore kill errors
      }
    }
    s.status = 'stopped'
  }
}

export function stopAllServices(): void {
  for (const s of runningServices.values()) {
    if (s.process && !s.process.killed) {
      try {
        s.process.kill()
      } catch {
        // Ignore kill errors
      }
    }
    s.status = 'stopped'
  }
  runningServices.clear()
}

export function getServicesState(workdir: string): ServiceStateView[] {
  const resolved = resolve(workdir)
  return Array.from(runningServices.values())
    .filter((s) => s.workdir === resolved)
    .map((s) => ({
      name: s.name,
      status: s.status,
      logCount: s.logs.length,
    }))
}

export function getServiceLogs(workdir: string, name: string): string[] {
  return runningServices.get(serviceKey(workdir, name))?.logs ?? []
}
