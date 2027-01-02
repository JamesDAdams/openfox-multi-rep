import { describe, expect, it, afterEach } from 'vitest'
import {
  startService,
  stopService,
  stopAllServices,
  getServicesState,
  getServiceLogs,
  type ServiceStateView,
} from './dev-servers.js'

const WORKDIR_A = '/tmp/multirepo-workdir-a'
const WORKDIR_B = '/tmp/multirepo-workdir-b'

describe('dev-servers module', () => {
  afterEach(() => {
    stopAllServices()
  })

  it('starts and tracks a background dev service', async () => {
    startService(WORKDIR_A, 'test-service', process.cwd(), 'node -e "setInterval(() => { console.log(\'tick\'); }, 50)"')
    const states = getServicesState(WORKDIR_A)
    expect(states).toHaveLength(1)
    expect(states[0]?.name).toBe('test-service')
    expect(states[0]?.status).toBe('running')

    // Wait briefly to collect logs
    await new Promise((resolve) => setTimeout(resolve, 150))
    const logs = getServiceLogs(WORKDIR_A, 'test-service')
    expect(logs.length).toBeGreaterThan(0)
  })

  it('stops a running service', async () => {
    startService(WORKDIR_A, 'stop-service', process.cwd(), 'node -e "setInterval(() => {}, 100)"')
    expect(getServicesState(WORKDIR_A).find((s: ServiceStateView) => s.name === 'stop-service')?.status).toBe('running')

    stopService(WORKDIR_A, 'stop-service')
    expect(getServicesState(WORKDIR_A).find((s: ServiceStateView) => s.name === 'stop-service')?.status).toBe('stopped')
  })

  it('restarts service when starting already running service with same name', async () => {
    startService(WORKDIR_A, 'dup-service', process.cwd(), 'node -e "setInterval(() => {}, 100)"')
    const firstState = getServicesState(WORKDIR_A).find((s: ServiceStateView) => s.name === 'dup-service')
    expect(firstState?.status).toBe('running')

    startService(WORKDIR_A, 'dup-service', process.cwd(), 'node -e "setInterval(() => {}, 100)"')
    const secondState = getServicesState(WORKDIR_A).find((s: ServiceStateView) => s.name === 'dup-service')
    expect(secondState?.status).toBe('running')
  })

  it('keeps services isolated per workdir', () => {
    startService(WORKDIR_A, 'shared-id', process.cwd(), 'node -e "setInterval(() => {}, 100)"')

    expect(getServicesState(WORKDIR_A).find((s) => s.name === 'shared-id')?.status).toBe('running')
    expect(getServicesState(WORKDIR_B)).toHaveLength(0)

    startService(WORKDIR_B, 'shared-id', process.cwd(), 'node -e "setInterval(() => {}, 100)"')
    expect(getServicesState(WORKDIR_A)).toHaveLength(1)
    expect(getServicesState(WORKDIR_B)).toHaveLength(1)

    stopService(WORKDIR_B, 'shared-id')
    expect(getServicesState(WORKDIR_B).find((s) => s.name === 'shared-id')?.status).toBe('stopped')
    expect(getServicesState(WORKDIR_A).find((s) => s.name === 'shared-id')?.status).toBe('running')
  })
})
