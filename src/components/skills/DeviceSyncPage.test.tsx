// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { StrictMode } from 'react'
import { listen } from '@tauri-apps/api/event'
import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import { afterEach, describe, expect, it, vi } from 'vitest'
import DeviceSyncPage from './DeviceSyncPage'
import DeviceSyncScopeEditor from './DeviceSyncScopeEditor'

const invokeMock = vi.hoisted(() => vi.fn())

vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => undefined) }))
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn() }))

describe('DeviceSyncPage', () => {
  it('keeps a missing-central check failure visible until a successful recheck', async () => {
    let missing = true
    invokeMock.mockImplementation((command: string) => {
      if (command === 'get_device_sync_config') return Promise.resolve({ provider: 'gitee', remote_url: 'https://gitee.com/example/sync.git', branch: 'main', has_credential: true, visibility: 'private', auto_check: false, auto_sync: false })
      if (command === 'get_device_sync_status') return Promise.resolve({ configured: true, is_running: false, last_run_status: 'success', last_run_at: 1000, conflict_count: 0 })
      if (command === 'get_device_sync_pending_oauth') return Promise.resolve(null)
      if (command === 'check_device_sync') return missing ? Promise.reject('DEVICE_SYNC_FAILURE_centralMissing') : Promise.resolve({ items: [], added: 0, updated: 0, deleted: 0, conflicted: 0 })
      return Promise.resolve([])
    })
    render(<DeviceSyncPage active isTauri onSkillsChanged={vi.fn(async () => undefined)} onConflictCountChange={vi.fn()} onOpenToolIssues={vi.fn()} t={((key: string) => key) as TFunction} />)
    fireEvent.click(await screen.findByRole('button', { name: 'deviceSync.check' }))
    expect((await screen.findByRole('alert')).textContent).toContain('deviceSync.failureReasons.centralMissing')
    expect(screen.getByText('deviceSync.visualState.failed')).toBeTruthy()
    expect(invokeMock.mock.calls.some(([command]) => command === 'run_device_sync')).toBe(false)
    missing = false
    await waitFor(() => expect(screen.getByRole('button', { name: 'deviceSync.check' }).hasAttribute('disabled')).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: 'deviceSync.check' }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('shows a background credential failure without opening settings or requesting credentials', async () => {
    invokeMock.mockImplementation((command: string) => {
      if (command === 'get_device_sync_config') return Promise.resolve({ provider: 'gitee', remote_url: 'https://gitee.com/example/sync.git', branch: 'main', has_credential: true, visibility: 'private', auto_check: false, auto_sync: true, auto_sync_schedule: { mode: 'interval', minutes: 5 } })
      if (command === 'get_device_sync_status') return Promise.resolve({ configured: true, is_running: false, last_run_status: 'failed', last_run_at: 2000, conflict_count: 0 })
      if (command === 'get_device_sync_history') return Promise.resolve([{ id: 'failed', started_at: 1000, finished_at: 2000, status: 'failed', added: 0, updated: 0, deleted: 0, conflicted: 0, error: 'DEVICE_SYNC_FAILURE_credentialMissing' }])
      if (command === 'get_device_sync_pending_oauth') return Promise.resolve(null)
      return Promise.resolve([])
    })
    render(<DeviceSyncPage active isTauri onSkillsChanged={vi.fn(async () => undefined)} onConflictCountChange={vi.fn()} onOpenToolIssues={vi.fn()} t={((key: string) => key) as TFunction} />)
    expect(await screen.findByRole('button', { name: 'deviceSync.configureCredentials' })).toBeTruthy()
    expect(screen.getByText('deviceSync.failureReasons.credentialMissing')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(invokeMock.mock.calls.every(([command]) => ['get_device_sync_config', 'get_device_sync_status', 'get_device_sync_history', 'get_device_sync_conflicts', 'get_device_sync_oauth_availability', 'get_device_sync_pending_oauth', 'get_device_sync_devices'].includes(command))).toBe(true)
  })

  it('offers credential recovery after manual sync without reading credentials on page load', async () => {
    const error = 'DEVICE_SYNC_READ_CREDENTIAL_REQUIRED'
    const config = { provider: 'gitee', remote_url: 'https://gitee.com/example/sync.git', branch: 'main', has_credential: true, visibility: 'private', auto_check: false, auto_sync: false }
    let completeRepositoryLoad: () => void = () => undefined
    const repositoryRequest = new Promise<Array<{ name: string; clone_url: string; web_url: string; visibility: string; private: boolean }>>((resolve) => {
      completeRepositoryLoad = () => resolve([{ name: 'sync', clone_url: config.remote_url, web_url: config.remote_url, visibility: 'private', private: true }])
    })
    invokeMock.mockImplementation((command: string) => {
      if (command === 'get_device_sync_config' || command === 'save_device_sync_config') return Promise.resolve(config)
      if (command === 'list_device_sync_repositories') return repositoryRequest
      if (command === 'get_device_sync_status') return Promise.resolve({ configured: true, is_running: false, last_run_status: 'failed', last_run_at: 2000, conflict_count: 0 })
      if (command === 'get_device_sync_history') return Promise.resolve([{ id: 'failure', started_at: 1000, finished_at: 2000, status: 'failed', error: 'DEVICE_SYNC_FAILURE_credentialMissing', added: 0, updated: 0, deleted: 0, conflicted: 0 }])
      if (command === 'get_device_sync_pending_oauth') return Promise.resolve(null)
      if (command === 'run_device_sync') return Promise.reject(error)
      return Promise.resolve([])
    })
    render(<DeviceSyncPage active isTauri onSkillsChanged={vi.fn(async () => undefined)} onConflictCountChange={vi.fn()} onOpenToolIssues={vi.fn()} t={((key: string) => key) as TFunction} />)
    fireEvent.click(await screen.findByRole('button', { name: 'deviceSync.syncLocalRepository' }))
    const recoveryButton = await screen.findByRole('button', { name: 'deviceSync.configureCredentials' })
    await waitFor(() => expect(recoveryButton.hasAttribute('disabled')).toBe(false))
    fireEvent.click(recoveryButton)
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('deviceSync.advancedSettings').closest('details')?.open).toBe(true)
    expect(within(dialog).queryByPlaceholderText('deviceSync.tokenStored')).toBeNull()
    expect(invokeMock.mock.calls.some(([command]) => ['list_device_sync_repositories', 'start_device_sync_oauth', 'disconnect_device_sync'].includes(command))).toBe(false)
    fireEvent.change(within(dialog).getByPlaceholderText('deviceSync.tokenPlaceholder'), { target: { value: 'replacement-test-token' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'deviceSync.loadRepositories' }))
    expect(within(dialog).getByText('deviceSync.loadingRepositories')).toBeTruthy()
    expect(invokeMock.mock.calls.some(([command]) => command === 'save_device_sync_config')).toBe(false)
    await act(async () => completeRepositoryLoad())
    expect(await within(dialog).findByRole('radio', { name: 'sync' })).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'deviceSync.saveChanges' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByRole('button', { name: 'deviceSync.configureCredentials' })).toBeNull()
    expect(invokeMock).toHaveBeenCalledWith('save_device_sync_config', { config: expect.objectContaining({ remote_url: config.remote_url, token: 'replacement-test-token', credential_key: null, auto_sync: false }) })
    expect(invokeMock.mock.calls.some(([command]) => command === 'disconnect_device_sync')).toBe(false)
  })

  it('clears a manual credential warning when a later background sync succeeds', async () => {
    let completed = false
    invokeMock.mockImplementation((command: string) => {
      if (command === 'get_device_sync_config') return Promise.resolve({ provider: 'gitee', remote_url: 'https://gitee.com/example/sync.git', branch: 'main', has_credential: true, visibility: 'private', auto_check: false, auto_sync: false })
      if (command === 'get_device_sync_status') return Promise.resolve({ configured: true, is_running: false, last_run_status: 'success', last_run_at: completed ? 2000 : 1000, conflict_count: 0 })
      if (command === 'get_device_sync_pending_oauth') return Promise.resolve(null)
      if (command === 'run_device_sync') return Promise.reject('DEVICE_SYNC_READ_CREDENTIAL_REQUIRED')
      return Promise.resolve([])
    })
    render(<DeviceSyncPage active isTauri onSkillsChanged={vi.fn(async () => undefined)} onConflictCountChange={vi.fn()} onOpenToolIssues={vi.fn()} t={((key: string) => key) as TFunction} />)
    fireEvent.click(await screen.findByRole('button', { name: 'deviceSync.syncLocalRepository' }))
    await screen.findByRole('button', { name: 'deviceSync.configureCredentials' })
    completed = true
    const handler = vi.mocked(listen).mock.calls.filter(([name]) => name === 'device-sync-completed').at(-1)![1]
    await act(async () => handler({ event: 'device-sync-completed', id: 1, payload: true }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'deviceSync.configureCredentials' })).toBeNull())
  })

  it('only renames this device and refreshes its shared name without starting sync', async () => {
    let renamed = false
    invokeMock.mockImplementation((command: string) => {
      if (command === 'get_device_sync_config') return Promise.resolve({ provider: 'github', remote_url: 'https://github.com/example/sync.git', branch: 'main', has_credential: true, visibility: 'private' })
      if (command === 'get_device_sync_status') return Promise.resolve({ configured: true, is_running: false, last_run_status: 'success', conflict_count: 0 })
      if (command === 'get_device_sync_devices') return Promise.resolve([
        { id: 'local', name: renamed ? 'Office Mac' : 'Local Mac', alias: null, is_current: true, last_seen_at: 1000 },
        { id: 'remote', name: 'Home PC', alias: 'Old remark', is_current: false, last_seen_at: 1000 },
      ])
      if (command === 'set_device_sync_device_alias') { renamed = true; return Promise.resolve() }
      if (command === 'get_device_sync_pending_oauth') return Promise.resolve(null)
      return Promise.resolve([])
    })
    render(<DeviceSyncPage active isTauri onSkillsChanged={vi.fn(async () => undefined)} onConflictCountChange={vi.fn()} onOpenToolIssues={vi.fn()} t={((key: string) => key) as TFunction} />)
    await screen.findByText('Home PC')
    expect(screen.queryByText('Old remark')).toBeNull()
    expect(screen.getAllByRole('button', { name: 'deviceSync.editDeviceAlias' })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'deviceSync.editDeviceAlias' }))
    const input = screen.getByRole('textbox', { name: 'deviceSync.deviceAlias' })
    expect((input as HTMLInputElement).value).toBe('Local Mac')
    fireEvent.change(input, { target: { value: 'Office Mac' } })
    fireEvent.click(screen.getByRole('button', { name: 'deviceSync.saveDeviceAlias' }))
    await waitFor(() => expect(screen.getAllByText('Office Mac').length).toBeGreaterThan(0))
    expect(invokeMock).toHaveBeenCalledWith('set_device_sync_device_alias', { deviceId: 'local', alias: 'Office Mac' })
    expect(invokeMock.mock.calls.some(([command]) => command === 'run_device_sync')).toBe(false)
  })

  it('explains unavailable Gitee browser authorization and exposes manual connection', async () => {
    invokeMock.mockImplementation((command: string) => {
      if (command === 'get_device_sync_config' || command === 'get_device_sync_pending_oauth') return Promise.resolve(null)
      if (command === 'get_device_sync_oauth_availability') return Promise.resolve([{ provider: 'gitee', available: false }])
      if (command === 'get_device_sync_status') return Promise.resolve({ configured: false, is_running: false, conflict_count: 0 })
      return Promise.resolve([])
    })
    render(<DeviceSyncPage active isTauri onSkillsChanged={vi.fn(async () => undefined)} onConflictCountChange={vi.fn()} onOpenToolIssues={vi.fn()} t={((key: string) => key) as TFunction} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Gitee' }))
    expect(await screen.findByText('deviceSync.oauthUnavailableTitle')).toBeTruthy()
    expect(screen.getByText('deviceSync.oauthUnavailable')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'deviceSync.signInWith' })).toBeNull()
    expect(screen.queryByText('deviceSync.oauthHelp')).toBeNull()
    expect(screen.getByText('deviceSync.otherConnectionMethods').closest('details')?.open).toBe(true)
  })

  it('matches a typed Gitee URL after loading repositories and identifies visibility', async () => {
    let savedConfig: Record<string, unknown> | null = null
    invokeMock.mockImplementation((command: string, args?: { config?: Record<string, unknown> }) => {
      if (command === 'get_device_sync_config') return Promise.resolve(savedConfig)
      if (command === 'get_device_sync_pending_oauth') return Promise.resolve(null)
      if (command === 'get_device_sync_oauth_availability') return Promise.resolve([{ provider: 'gitee', available: false }])
      if (command === 'get_device_sync_status') return Promise.resolve({ configured: false, is_running: false, conflict_count: 0 })
      if (command === 'list_device_sync_repositories') {
        return Promise.resolve([{
          name: 'skills-hub-sync',
          web_url: 'https://gitee.com/example/skills-hub-sync',
          clone_url: 'https://gitee.com/example/skills-hub-sync.git',
          ssh_url: 'git@gitee.com:example/skills-hub-sync.git',
          private: true,
          visibility: 'private',
        }])
      }
      if (command === 'save_device_sync_config') {
        savedConfig = { ...args?.config, has_credential: true }
        return Promise.resolve(savedConfig)
      }
      if (command === 'run_device_sync') return Promise.resolve({ status: 'success', changes: { added: 0, updated: 0, deleted: 0, conflicted: 0 } })
      return Promise.resolve([])
    })
    render(<DeviceSyncPage active isTauri onSkillsChanged={vi.fn(async () => undefined)} onConflictCountChange={vi.fn()} onOpenToolIssues={vi.fn()} t={((key: string) => key) as TFunction} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Gitee' }))
    const remoteUrlInput = screen.getByText('deviceSync.remoteUrl').closest('label')?.querySelector('input')
    expect(remoteUrlInput).toBeTruthy()
    fireEvent.change(remoteUrlInput!, { target: { value: 'https://gitee.com/example/skills-hub-sync' } })
    const tokenInput = screen.getByText('deviceSync.token').closest('label')?.querySelector('input')
    expect(tokenInput).toBeTruthy()
    fireEvent.change(tokenInput!, { target: { value: 'gitee-test-token' } })
    expect(invokeMock.mock.calls.some(([command]) => command === 'list_device_sync_repositories')).toBe(false)
    fireEvent.click(await screen.findByRole('button', { name: 'deviceSync.refreshRepositories' }))

    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('list_device_sync_repositories', {
      providerId: 'gitee',
      token: 'gitee-test-token',
      credentialKey: null,
    }))
    await waitFor(() => expect(screen.getByLabelText('deviceSync.repositoryVisibility').textContent).toBe('deviceSync.visibility.private'))
    fireEvent.click(screen.getByRole('button', { name: 'deviceSync.startSync' }))
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('save_device_sync_config', {
      config: expect.objectContaining({
        provider: 'gitee',
        remote_url: 'https://gitee.com/example/skills-hub-sync.git',
        token: 'gitee-test-token',
        visibility: 'private',
      }),
    }))
    await waitFor(() => expect(invokeMock.mock.calls.some(([command]) => command === 'run_device_sync')).toBe(true))
  })

  it('confirms a single strategy for the displayed conflicts and retries only the remaining ones', async () => {
    const success = vi.spyOn(toast, 'success')
    let ids = ['alpha', 'beta', 'gamma']
    let fail = true
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'get_device_sync_config') return { provider: 'gitlab', remote_url: 'git@example.test:sync.git', branch: 'main' }
      if (command === 'get_device_sync_pending_oauth') return null
      if (command === 'get_device_sync_status') return { configured: true, is_running: false, conflict_count: ids.length }
      if (command === 'get_device_sync_conflicts') return ids.map(id => ({ id, skill_id: id, skill_name: id, files: ['SKILL.md'] }))
      if (command === 'resolve_device_sync_conflicts') {
        if (fail) { ids = ids.slice(1); throw 'DEVICE_SYNC_FAILURE_permission' }
        ids = []
        return { state: 'finished', result: { status: 'success' } }
      }
      return []
    })
    const t = ((key: string, values?: { count?: number }) => values?.count === undefined ? key : key + ' ' + values.count) as TFunction
    render(<DeviceSyncPage active isTauri onSkillsChanged={vi.fn(async () => undefined)} onConflictCountChange={vi.fn()} onOpenToolIssues={vi.fn()} t={t} />)
    const option = async (mode: string) => screen.findByRole('button', { name: 'deviceSync.bulkChoice.' + mode })
    fireEvent.click(await option('keep_local'))
    fireEvent.click(await option('use_remote'))
    expect(screen.getByText('deviceSync.bulkEffect.use_remote 3')).toBeTruthy()
    expect(invokeMock.mock.calls.some(([command]) => command.startsWith('resolve_device_sync'))).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'deviceSync.bulkApply 3' }))
    expect(await screen.findByText(/deviceSync.bulkStopped/)).toBeTruthy()
    expect(invokeMock).toHaveBeenCalledWith('resolve_device_sync_conflicts', { conflictIds: ['alpha', 'beta', 'gamma'], resolution: 'use_remote' })
    await waitFor(() => expect(screen.queryByRole('button', { name: /alpha/ })).toBeNull())
    fail = false
    fireEvent.click(await option('keep_local'))
    fireEvent.click(screen.getByRole('button', { name: 'deviceSync.bulkApply 2' }))
    expect(await screen.findByText('deviceSync.noConflicts')).toBeTruthy()
    expect(invokeMock).toHaveBeenCalledWith('resolve_device_sync_conflicts', { conflictIds: ['beta', 'gamma'], resolution: 'keep_local' })
    expect(success).toHaveBeenCalledWith('deviceSync.syncComplete')
  })

  it('chooses local and repository Skills before the first sync and retains the draft after a failed refresh', async () => {
    let saved: Record<string, unknown> | null = null
    const local = { id: 'home', name: 'Home guide', local: true, remote: false }
    const remote = { id: 'shared', name: 'Team guide', local: false, remote: true }
    let failRefresh = true
    invokeMock.mockImplementation(async (command: string, args?: { refreshRemote?: boolean; config?: Record<string, unknown> }) => {
      if (command === 'get_device_sync_config') return saved
      if (command === 'get_device_sync_pending_oauth') return null
      if (command === 'get_device_sync_status') return { configured: !!saved, is_running: false, conflict_count: 0 }
      if (command === 'save_device_sync_config') {
        saved = args?.config ?? null
        return saved
      }
      if (command === 'list_device_sync_scope_skills') {
        if (!args?.refreshRemote) return [local]
        if (failRefresh) throw new Error('DEVICE_SYNC_FAILURE_fetch')
        return [remote, local]
      }
      return []
    })
    render(<DeviceSyncPage active isTauri onSkillsChanged={vi.fn(async () => undefined)} onConflictCountChange={vi.fn()} onOpenToolIssues={vi.fn()} t={((key: string) => key) as TFunction} />)
    const url = await screen.findByLabelText('deviceSync.remoteUrl')
    fireEvent.change(url, { target: { value: 'git@example.invalid:skills.git' } })
    fireEvent.click(screen.getByRole('button', { name: 'deviceSync.chooseBeforeSync' }))
    const localBox = await screen.findByRole('checkbox', { name: /Home guide/ })
    expect(screen.getByText('deviceSync.visualState.ready')).toBeTruthy()
    expect(saved).toMatchObject({ scope: { mode: 'include', include: [], exclude: [] }, auto_sync: false })
    fireEvent.click(localBox)
    fireEvent.click(screen.getByRole('button', { name: 'deviceSync.scopeRefresh' }))
    expect(await screen.findByText('deviceSync.scopeLoadFailed')).toBeTruthy()
    expect((localBox as HTMLInputElement).checked).toBe(true)
    failRefresh = false
    fireEvent.click(screen.getByRole('button', { name: 'deviceSync.retry' }))
    fireEvent.click(await screen.findByRole('checkbox', { name: /Team guide/ }))
    fireEvent.click(screen.getByRole('button', { name: 'deviceSync.saveChanges' }))
    await waitFor(() => expect(saved).toMatchObject({ scope: { mode: 'include', include: ['home', 'shared'], exclude: [] } }))
    expect(invokeMock.mock.calls.some(([command]) => command === 'run_device_sync')).toBe(false)
  })

  it('keeps inclusion and exclusion lists independent through save, cancel and sync-all', async () => {
    let saved = { mode: 'all', include: [] as string[], exclude: [] as string[] }
    const config = () => ({ provider: 'github', remote_url: 'git@example.invalid:scope.git', branch: 'main', scope: saved })
    invokeMock.mockImplementation(async (command: string, args?: { config: { scope: typeof saved } }) => {
      if (command === 'get_device_sync_config') return config()
      if (command === 'get_device_sync_pending_oauth') return null
      if (command === 'get_device_sync_status') return { configured: true, is_running: false, conflict_count: 0 }
      if (command === 'list_device_sync_scope_skills') return ['Office', 'Home'].map(id => ({ id, name: id, local: true, remote: true }))
      if (command === 'save_device_sync_config') {
        saved = args!.config.scope
        return config()
      }
      return []
    })
    render(<DeviceSyncPage active isTauri onSkillsChanged={vi.fn(async () => undefined)} onConflictCountChange={vi.fn()} onOpenToolIssues={vi.fn()} t={((key: string) => key) as TFunction} />)
    const open = async () => fireEvent.click(await screen.findByRole('button', { name: 'deviceSync.syncSettings' }))
    const mode = (value: string) => screen.getByRole('button', { name: new RegExp('deviceSync.scopeMode.' + value) })
    const box = async (name: string) => await screen.findByRole<HTMLInputElement>('checkbox', { name: new RegExp(name) })
    const save = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'deviceSync.saveChanges' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    }

    await open()
    fireEvent.click(mode('exclude'))
    expect(mode('all').textContent).toContain('deviceSync.scopeInEffect')
    expect(mode('exclude').textContent).toContain('deviceSync.scopeAfterSave')
    fireEvent.click(await box('Office'))
    const expand = () => fireEvent.click(screen.getByRole('button', { name: 'deviceSync.expandSettings' }))
    const fullscreen = () => screen.getByRole('dialog').classList.contains('is-fullscreen')
    expand()
    expect(fullscreen()).toBe(true)
    expect((await box('Office')).checked).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'deviceSync.restoreDrawer' }))
    expect(fullscreen()).toBe(false)
    expand()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(fullscreen()).toBe(false)
    expect((await box('Office')).checked).toBe(true)
    expand()
    await save()
    expect(saved).toEqual({ mode: 'exclude', exclude: ['Office'], include: [] })

    await open()
    expect(fullscreen()).toBe(false)
    expect(mode('exclude').getAttribute('aria-current')).toBe('true')
    fireEvent.click(mode('include'))
    expect((await box('Office')).checked).toBe(false)
    fireEvent.click(await box('Home'))
    fireEvent.click(mode('exclude'))
    expect((await box('Office')).checked).toBe(true)
    expect((await box('Home')).checked).toBe(false)
    fireEvent.click(mode('include'))
    expect((await box('Home')).checked).toBe(true)
    await save()

    await open()
    fireEvent.click(mode('exclude'))
    fireEvent.click(await box('Office'))
    fireEvent.keyDown(window, { key: 'Escape' })
    await open()
    expect(mode('include').getAttribute('aria-current')).toBe('true')
    fireEvent.click(mode('all'))
    await save()
    expect(saved).toEqual({ mode: 'all', exclude: ['Office'], include: ['Home'] })
    await open()
    fireEvent.click(mode('exclude'))
    expect((await box('Office')).checked).toBe(true)
    fireEvent.click(mode('include'))
    expect((await box('Office')).checked).toBe(false)
    expect((await box('Home')).checked).toBe(true)
  })

  it('matches any selected tag, combines search and preserves hidden scope selections', async () => {
    const tagged = { id: 'review', name: 'Review notes', tags: ['Office'], local: true, remote: false }
    const shared = { id: 'shared', name: 'Shared guide', tags: ['office', 'Docs'], local: true, remote: true }
    const remote = { id: 'team', name: 'Team notes', tags: ['Docs'], local: false, remote: true }
    const plain = { id: 'home', name: 'Home notes', tags: [], local: true, remote: true }
    invokeMock.mockResolvedValueOnce([tagged, shared, remote, plain]).mockResolvedValueOnce([plain])
    const scope = { mode: 'exclude' as const, include: [], exclude: ['home', 'missing'] }
    const onChange = vi.fn()
    render(<DeviceSyncScopeEditor scope={scope} savedScope={scope} onChange={onChange} disabled={false}
      t={((key: string) => key) as TFunction} />)
    const trigger = screen.getByRole('button', { name: /deviceSync.scopeTagFilter/ })
    fireEvent.click(trigger)
    const options = within(screen.getByRole('group', { name: 'deviceSync.scopeTagFilter' }))
    const office = await options.findByRole('button', { name: /^office$/i })
    const docs = options.getByRole('button', { name: 'Docs' })
    const untagged = options.getByRole('button', { name: 'untagged' })
    fireEvent.click(office)
    expect(screen.getAllByRole('checkbox')).toHaveLength(2)
    fireEvent.click(docs)
    expect(office.getAttribute('aria-pressed')).toBe('true')
    expect(docs.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getAllByRole('checkbox')).toHaveLength(3)
    fireEvent.click(untagged)
    expect(screen.getAllByRole('checkbox')).toHaveLength(4)
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /Home notes/ }).checked).toBe(true)
    fireEvent.click(untagged)
    const search = screen.getByRole('searchbox')
    fireEvent.change(search, { target: { value: 'team' } })
    expect(screen.getAllByRole('checkbox')).toHaveLength(1)
    fireEvent.click(screen.getByRole('checkbox', { name: /Team notes/ }))
    expect(onChange).toHaveBeenCalledWith({ ...scope, exclude: ['home', 'missing', 'team'] })
    fireEvent.keyDown(docs, { key: 'Escape' })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger)
    fireEvent.click(screen.getByRole('button', { name: 'deviceSync.scopeRefresh' }))
    expect(await screen.findByText('deviceSync.scopeNoMatch')).toBeTruthy()
    fireEvent.change(search, { target: { value: '' } })
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
    fireEvent.click(trigger)
    expect(office.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(docs)
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
    fireEvent.click(options.getByRole('button', { name: 'clearAll' }))
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /missing/ }).checked).toBe(true)
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('shows one checked row when a saved local selection acquires a repository ID', async () => {
    const scope = { mode: 'exclude' as const, include: ['home-id'], exclude: ['home-id'] }
    const onChange = vi.fn()
    invokeMock.mockResolvedValue([{ id: 'repo-id', aliases: ['home-id'], name: 'Office notes', local: true, remote: true }])
    const props = { savedScope: scope, disabled: false, onChange, t: ((key: string) => key) as TFunction }
    const { rerender } = render(<DeviceSyncScopeEditor {...props} scope={scope} />)
    const row = await screen.findByRole<HTMLInputElement>('checkbox', { name: /Office notes/ })
    expect(screen.getAllByRole('checkbox')).toHaveLength(1)
    expect(row.checked).toBe(true)
    fireEvent.click(row)
    expect(onChange).toHaveBeenCalledWith({ ...scope, exclude: [] })
    rerender(<DeviceSyncScopeEditor {...props} scope={{ ...scope, mode: 'include', exclude: [] }} />)
    expect(row.checked).toBe(true)
    rerender(<DeviceSyncScopeEditor {...props} scope={{ ...scope, exclude: ['repo-id', 'home-id'] }} />)
    expect(screen.getAllByRole('checkbox')).toHaveLength(1)
    expect(screen.queryByText(/deviceSync.scopeUnsaved/)).toBeNull()
  })

  it('shares the initial scope read and shows a saved ID only once when its Skill is missing', async () => {
    let finish!: (rows: unknown[]) => void
    const read = new Promise<unknown[]>(resolve => { finish = resolve })
    invokeMock.mockImplementation(() => read)
    const scope = { mode: 'exclude' as const, include: [], exclude: ['scope-demo'] }
    render(<StrictMode><DeviceSyncScopeEditor scope={scope} savedScope={scope}
      disabled={false} onChange={vi.fn()} t={((key: string) => key) as TFunction} /></StrictMode>)
    expect(invokeMock.mock.calls.filter(([command]) => command === 'list_device_sync_scope_skills')).toHaveLength(1)
    await act(async () => { finish([]) })
    const row = screen.getByRole('checkbox', { name: 'scope-demo deviceSync.scopeLocation.missing' })
    expect((row as HTMLInputElement).checked).toBe(true)
    expect(screen.getByRole('button', { name: /deviceSync.scopeMode.exclude/ }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'no match' } })
    expect(screen.getByText('deviceSync.scopeNoMatch')).toBeTruthy()
  })

  it('clears a manual token when switching Git providers', async () => {
    invokeMock.mockImplementation((command: string) => {
      if (command === 'get_device_sync_config' || command === 'get_device_sync_pending_oauth') return Promise.resolve(null)
      if (command === 'get_device_sync_oauth_availability') return Promise.resolve([{ provider: 'gitee', available: false }])
      if (command === 'get_device_sync_status') return Promise.resolve({ configured: false, is_running: false, conflict_count: 0 })
      return Promise.resolve([])
    })
    render(<DeviceSyncPage active isTauri onSkillsChanged={vi.fn(async () => undefined)} onConflictCountChange={vi.fn()} onOpenToolIssues={vi.fn()} t={((key: string) => key) as TFunction} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Gitee' }))
    const giteeTokenInput = screen.getByText('deviceSync.token').closest('label')?.querySelector('input')
    fireEvent.change(giteeTokenInput!, { target: { value: 'gitee-test-token' } })
    fireEvent.click(screen.getByRole('button', { name: 'GitHub' }))

    const githubTokenInput = screen.getByText('deviceSync.token').closest('label')?.querySelector('input')
    expect(githubTokenInput?.value).toBe('')
    expect(screen.queryByRole('button', { name: 'deviceSync.loadRepositories' })).toBeNull()
  })

  it('invalidates repository visibility when the manual token changes', async () => {
    invokeMock.mockImplementation((command: string) => {
      if (command === 'get_device_sync_config' || command === 'get_device_sync_pending_oauth') return Promise.resolve(null)
      if (command === 'get_device_sync_oauth_availability') return Promise.resolve([{ provider: 'gitee', available: false }])
      if (command === 'get_device_sync_status') return Promise.resolve({ configured: false, is_running: false, conflict_count: 0 })
      if (command === 'list_device_sync_repositories') return Promise.resolve([{
        name: 'skills-hub-sync',
        web_url: 'https://gitee.com/example/skills-hub-sync',
        clone_url: 'https://gitee.com/example/skills-hub-sync.git',
        ssh_url: 'git@gitee.com:example/skills-hub-sync.git',
        private: true,
        visibility: 'private',
      }])
      return Promise.resolve([])
    })
    render(<DeviceSyncPage active isTauri onSkillsChanged={vi.fn(async () => undefined)} onConflictCountChange={vi.fn()} onOpenToolIssues={vi.fn()} t={((key: string) => key) as TFunction} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Gitee' }))
    const tokenInput = screen.getByText('deviceSync.token').closest('label')?.querySelector('input')
    fireEvent.change(tokenInput!, { target: { value: 'first-token' } })
    fireEvent.click(await screen.findByRole('button', { name: 'deviceSync.loadRepositories' }))
    fireEvent.click(await screen.findByRole('radio', { name: /skills-hub-sync/ }))
    expect(screen.getByLabelText('deviceSync.repositoryVisibility').textContent).toBe('deviceSync.visibility.private')

    fireEvent.change(tokenInput!, { target: { value: 'second-token' } })
    expect(screen.getByLabelText('deviceSync.repositoryVisibility').textContent).toBe('deviceSync.visibility.unknown')
    expect(screen.queryByRole('radio', { name: /skills-hub-sync/ })).toBeNull()
  })

  it('shows named changes and explicitly marks legacy history without details', async () => {
    invokeMock.mockImplementation((command: string) => {
      if (command === 'get_device_sync_config') return Promise.resolve({ provider: 'github', remote_url: 'https://github.com/example/sync.git', branch: 'main', has_credential: true, visibility: 'private' })
      if (command === 'get_device_sync_status') return Promise.resolve({ configured: true, is_running: false, last_run_status: 'success', conflict_count: 0 })
      if (command === 'get_device_sync_history') return Promise.resolve([
        { id: 'new', started_at: 20, status: 'success', added: 0, updated: 1, deleted: 0, conflicted: 0, items: [{ skill_id: 'one', name: 'human-writing', kind: 'updated', direction: 'upload' }] },
        { id: 'legacy', started_at: 10, status: 'success', added: 1, updated: 0, deleted: 0, conflicted: 0 },
      ])
      if (command === 'get_device_sync_pending_oauth') return Promise.resolve(null)
      return Promise.resolve([])
    })
    const t = ((key: string) => key) as TFunction
    render(<DeviceSyncPage active isTauri onSkillsChanged={vi.fn(async () => undefined)} onConflictCountChange={vi.fn()} onOpenToolIssues={vi.fn()} t={t} />)
    fireEvent.click(await screen.findByRole('tab', { name: 'deviceSync.history' }))
    fireEvent.click(screen.getByText('deviceSync.changeDetails'))
    expect(screen.getByText('human-writing')).toBeTruthy()
    expect(screen.getByText('deviceSync.changeKind.updated')).toBeTruthy()
    expect(screen.getByText('deviceSync.changeDirection.upload')).toBeTruthy()
    expect(screen.getByText('deviceSync.legacyHistoryNote')).toBeTruthy()
  })

  it('loads the second half of the retained history once', async () => {
    const history = Array.from({ length: 100 }, (_, i) => ({ id: `run-${i}`, started_at: 100-i, status: 'success', added: 1, updated: 0, deleted: 0, conflicted: 0, items: [{ skill_id: `skill-${i}`, name: `skill-${i}`, kind: 'added', direction: 'download' }] }))
    invokeMock.mockImplementation((command: string, args?: { limit?: number }) => {
      if (command === 'get_device_sync_config') return Promise.resolve({ provider: 'github', remote_url: 'https://github.com/example/sync.git', branch: 'main', has_credential: true })
      if (command === 'get_device_sync_status') return Promise.resolve({ configured: true, last_run_status: 'success', conflict_count: 0 })
      if (command === 'get_device_sync_history') return Promise.resolve(history.slice(0, args?.limit ?? 50))
      if (command === 'get_device_sync_pending_oauth') return Promise.resolve(null)
      return Promise.resolve([])
    })
    render(<DeviceSyncPage active isTauri onSkillsChanged={vi.fn(async () => undefined)} onConflictCountChange={vi.fn()} onOpenToolIssues={vi.fn()} t={((key: string) => key) as TFunction} />)
    fireEvent.click(await screen.findByRole('tab', { name: 'deviceSync.history' }))
    expect(screen.getByText('skill-49')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'deviceSync.loadMoreHistory' }))
    expect(await screen.findByText('skill-99')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'deviceSync.loadMoreHistory' })).toBeNull()
    expect(screen.getAllByText('skill-0')).toHaveLength(1)
  })

  it('explains a no-change run above historical failures', async () => {
    invokeMock.mockImplementation((command: string) => {
      if (command === 'get_device_sync_config') return Promise.resolve({ provider: 'github', remote_url: 'https://github.com/example/sync.git', branch: 'main', has_credential: true })
      if (command === 'get_device_sync_status') return Promise.resolve({ configured: true, last_run_status: 'unchanged', last_run_at: 2000, conflict_count: 0 })
      if (command === 'get_device_sync_history') return Promise.resolve([{ id: 'old', started_at: 1000, finished_at: 1000, status: 'failed', error: 'DEVICE_SYNC_FAILURE_auth' }])
      if (command === 'get_device_sync_pending_oauth') return Promise.resolve(null)
      return Promise.resolve([])
    })
    render(<DeviceSyncPage active isTauri onSkillsChanged={vi.fn(async () => undefined)} onConflictCountChange={vi.fn()} onOpenToolIssues={vi.fn()} t={((key: string) => key) as TFunction} />)
    expect(await screen.findByText('deviceSync.confirmedInSync')).toBeTruthy()
    expect(screen.getByText('deviceSync.lastConfirmedValue')).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: 'deviceSync.history' }))
    expect(screen.getByText('deviceSync.noChangeHistoryNote')).toBeTruthy()
    expect(screen.getAllByText('deviceSync.status.failed').length).toBeGreaterThan(0)
    expect(screen.queryByText('deviceSync.visualState.healthy')).toBeNull()
  })
  it('keeps cloud success visible and offers navigation for pending tools', async () => {
    invokeMock.mockImplementation((command: string) => {
      if (command === 'get_device_sync_config') return Promise.resolve({ provider: 'github', remote_url: 'https://github.com/example/sync.git', branch: 'main', has_credential: true, visibility: 'private' })
      if (command === 'get_device_sync_status') return Promise.resolve({ configured: true, is_running: false, last_run_status: 'success', last_run_at: 2000, conflict_count: 0, tool_issues: [{ skill_name: 'example', tool: 'hermes' }] })
      if (command === 'get_device_sync_pending_oauth') return Promise.resolve(null)
      return Promise.resolve([])
    })
    const open = vi.fn()
    render(<DeviceSyncPage active isTauri onSkillsChanged={vi.fn(async () => undefined)} onConflictCountChange={vi.fn()} onOpenToolIssues={open} t={((key: string) => key) as TFunction} />)
    expect(await screen.findByText('deviceSync.visualState.healthy')).toBeTruthy()
    expect(screen.queryByText('example')).toBeNull()
    const details = screen.getByRole('button', { name: 'deviceSync.showToolIssues' })
    expect(details.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(details)
    expect(screen.getByText('example')).toBeTruthy()
    expect(screen.getByText('hermes')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'deviceSync.hideToolIssues' }))
    expect(screen.queryByText('example')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'deviceSync.openToolIssues' }))
    expect(open).toHaveBeenCalledOnce()
    expect(screen.queryByText('deviceSync.failureReasons.targetModified')).toBeNull()
  })
  it('refreshes device records immediately after checking and keeps historical devices out of the sync summary', async () => {
    let checked = false
    invokeMock.mockImplementation((command: string) => {
      if (command === 'get_device_sync_config') return Promise.resolve({ provider: 'github', remote_url: 'https://github.com/example/sync.git', branch: 'main', has_credential: true, visibility: 'private' })
      if (command === 'get_device_sync_status') return Promise.resolve({ configured: true, is_running: false, last_run_status: 'success', last_run_at: 2000, conflict_count: 0 })
      if (command === 'get_device_sync_devices') return Promise.resolve(checked ? [{ id: 'other', name: 'Home PC', alias: null, is_current: false, last_seen_at: 1000, last_commit: null }] : [])
      if (command === 'check_device_sync') { checked = true; return Promise.resolve({ added: 0, updated: 0, deleted: 0, conflicted: 0 }) }
      if (command === 'get_device_sync_pending_oauth') return Promise.resolve(null)
      return Promise.resolve([])
    })
    const t = ((key: string) => key) as TFunction
    render(<DeviceSyncPage active isTauri onSkillsChanged={vi.fn(async () => undefined)} onConflictCountChange={vi.fn()} onOpenToolIssues={vi.fn()} t={t} />)
    fireEvent.click(await screen.findByRole('button', { name: 'deviceSync.check' }))
    expect(await screen.findByText('Home PC')).toBeTruthy()
    expect(screen.queryByText('deviceSync.deviceState.pending')).toBeNull()
    expect(screen.queryByText('deviceSync.deviceState.stale')).toBeNull()
    expect(screen.getByRole('tab', { name: /deviceSync.devices/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'deviceSync.connectAnotherDevice' }))
    const guide = screen.getByRole('dialog', { name: 'deviceSync.connectAnotherDevice' })
    expect(within(guide).getByText('deviceSync.connectGuideInstall')).toBeTruthy()
    expect(within(guide).getByText('deviceSync.connectGuideRepository')).toBeTruthy()
    expect(within(guide).getByText('deviceSync.connectGuideSync')).toBeTruthy()
    expect(within(guide).getByText('deviceSync.connectGuideRefresh')).toBeTruthy()
    expect(screen.queryByRole('dialog', { name: 'deviceSync.syncHelpTitle' })).toBeNull()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'deviceSync.connectAnotherDevice' }))
    fireEvent.click(screen.getByRole('button', { name: 'deviceSync.syncHelpTrigger' }))
    expect(screen.getByRole('dialog', { name: 'deviceSync.syncHelpTitle' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'deviceSync.connectAnotherDevice' }))
    expect(screen.queryByRole('dialog', { name: 'deviceSync.syncHelpTitle' })).toBeNull()
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('refreshes the saved failure immediately after a failed manual sync', async () => {
    let failed = false
    invokeMock.mockImplementation((command: string) => {
      if (command === 'get_device_sync_config') return Promise.resolve({ provider: 'github', remote_url: 'https://github.com/example/sync.git', branch: 'main', has_credential: true, visibility: 'private' })
      if (command === 'get_device_sync_status') return Promise.resolve({ configured: true, is_running: false, last_run_status: failed ? 'failed' : 'success', last_run_at: 2000, conflict_count: 0 })
      if (command === 'get_device_sync_history') return Promise.resolve(failed ? [{ id: 'failed', started_at: 1000, finished_at: 2000, status: 'failed', added: 0, updated: 0, deleted: 0, conflicted: 0, error: 'DEVICE_SYNC_FAILURE_auth' }] : [])
      if (command === 'run_device_sync') { failed = true; return Promise.reject('DEVICE_SYNC_FAILURE_auth') }
      if (command === 'get_device_sync_pending_oauth') return Promise.resolve(null)
      return Promise.resolve([])
    })
    const t = ((key: string) => key) as TFunction
    render(<DeviceSyncPage active isTauri onSkillsChanged={vi.fn(async () => undefined)} onConflictCountChange={vi.fn()} onOpenToolIssues={vi.fn()} t={t} />)
    await screen.findByText('deviceSync.visualState.healthy')
    fireEvent.click(screen.getByRole('button', { name: 'deviceSync.syncLocalRepository' }))
    expect(await screen.findByText('deviceSync.failureReasons.auth')).toBeTruthy()
  })
  it.each([
    ['DEVICE_SYNC_FAILURE_network', 'network'],
    ['DEVICE_SYNC_FAILURE_pathLength', 'pathLength'],
    [null, 'unknown'],
    ['Authorization: Bearer do-not-display', 'unknown'],
  ])('shows safe persistent failure details for %s', async (error, reason) => {
    invokeMock.mockImplementation((command: string) => {
      if (command === 'get_device_sync_config') return Promise.resolve({ provider: 'github', remote_url: 'https://github.com/example/sync.git', branch: 'main', has_credential: true, visibility: 'private' })
      if (command === 'get_device_sync_status') return Promise.resolve({ configured: true, is_running: false, last_run_status: 'failed', last_run_at: 2000, conflict_count: 0 })
      if (command === 'get_device_sync_history') return Promise.resolve([{ id: 'failed', started_at: 1000, finished_at: 2000, status: 'failed', added: 0, updated: 0, deleted: 0, conflicted: 0, error }])
      if (command === 'get_device_sync_pending_oauth') return Promise.resolve(null)
      return Promise.resolve([])
    })
    const t = ((key: string) => key) as TFunction
    render(<DeviceSyncPage active isTauri onSkillsChanged={vi.fn(async () => undefined)} onConflictCountChange={vi.fn()} onOpenToolIssues={vi.fn()} t={t} />)
    expect(await screen.findByText(`deviceSync.failureReasons.${reason}`)).toBeTruthy()
    expect(screen.getAllByText('deviceSync.failureCode').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('tab', { name: 'deviceSync.history' }))
    const details = screen.getByText('deviceSync.failureDetails').closest('details')!
    fireEvent.click(within(details).getByText('deviceSync.failureDetails'))
    expect(details.open).toBe(true)
    expect(within(details).getByText(`deviceSync.failureReasons.${reason}`)).toBeTruthy()
    expect(screen.queryByText('deviceSync.previewSummary')).toBeNull()
    expect(document.body.textContent).not.toContain('do-not-display')
  })
  it('shows the saved schedule and backend deadline, and opens automation without credential calls', async () => {
    invokeMock.mockImplementation((command: string) => {
      if (command === 'get_device_sync_config') return Promise.resolve({
        provider: 'github', remote_url: 'https://github.com/example/sync.git', branch: 'main',
        username: 'example', auto_check: false, auto_sync: true,
        auto_sync_schedule: { mode: 'interval', minutes: 15 }, visibility: 'private', public_upload_confirmed: false, has_credential: true,
      })
      if (command === 'get_device_sync_status') return Promise.resolve({
        configured: true, is_running: false, provider: 'github', remote_url: 'https://github.com/example/sync.git',
        auto_check: false, auto_sync: true, pending_local_changes: 0, conflict_count: 0,
        last_run_status: 'success', last_run_at: 1000,
        schedule_status: { state: 'scheduled', next_at: 1780000000000 },
      })
      if (command === 'get_device_sync_pending_oauth') return Promise.resolve(null)
      return Promise.resolve([])
    })
    const t = ((key: string, options?: { count?: number; value?: string }) =>
      `${key}${options?.count !== undefined ? ` ${options.count}` : ''}${options?.value ? ` ${options.value}` : ''}`) as TFunction
    render(<DeviceSyncPage active isTauri onSkillsChanged={vi.fn(async () => undefined)} onConflictCountChange={vi.fn()} onOpenToolIssues={vi.fn()} t={t} />)
    const summary = await screen.findByRole('region', { name: 'deviceSync.scheduleSummary' })
    expect(within(summary).getByText('deviceSync.scheduleInterval 15')).toBeTruthy()
    expect(summary.querySelector('time')?.dateTime).toBe('2026-05-28T20:26:40.000Z')
    const before = invokeMock.mock.calls.length
    fireEvent.click(within(summary).getByRole('button', { name: 'deviceSync.editSchedule' }))
    const automation = screen.getByRole('region', { name: 'deviceSync.automation' })
    expect(document.activeElement).toBe(automation)
    fireEvent.change(screen.getByRole('spinbutton', { name: 'deviceSync.intervalMinutes' }), { target: { value: '30' } })
    expect(within(summary).getByText('deviceSync.scheduleInterval 15')).toBeTruthy()
    expect(invokeMock.mock.calls.length).toBe(before)
    fireEvent.click(screen.getByText('deviceSync.advancedSettings'))
    expect(screen.queryByRole('combobox', { name: 'deviceSync.repositoryVisibility' })).toBeNull()
    expect(screen.getByLabelText('deviceSync.repositoryVisibility').textContent).toBe('deviceSync.visibility.private')
    const errorToast = vi.spyOn(toast, 'error')
    fireEvent.change(screen.getByLabelText('deviceSync.remoteUrl'), { target: { value: 'https://github.com/example/other.git' } })
    expect(screen.getByLabelText('deviceSync.repositoryVisibility').textContent).toBe('deviceSync.visibility.unknown')
    fireEvent.click(screen.getByRole('button', { name: 'deviceSync.saveChanges' }))
    expect(errorToast).toHaveBeenCalledWith('deviceSync.visibilityUnknownHelp')
    expect(invokeMock.mock.calls.length).toBe(before)
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    invokeMock.mockReset()
  })
  it.each([
    { state: 'disabled', enabled: false, next: null, label: 'deviceSync.scheduleHint.disabled' },
    { state: 'paused', enabled: true, next: 1780000000000, label: 'deviceSync.scheduleHint.paused' },
    { state: 'backoff', enabled: true, next: 1780000000000, label: 'deviceSync.scheduleRetryAt' },
    { state: 'waiting', enabled: true, next: null, label: 'deviceSync.scheduleHint.waiting' },
    { state: 'running', enabled: true, next: 1780000000000, label: 'deviceSync.scheduleHint.running' },
  ])('renders daily schedule state $state without suggesting a false deadline', async ({ state, enabled, next, label }) => {
    invokeMock.mockImplementation((command: string) => {
      if (command === 'get_device_sync_config') return Promise.resolve({
        provider: 'github', remote_url: 'https://github.com/example/sync.git', branch: 'main',
        username: 'example', auto_check: false, auto_sync: enabled,
        auto_sync_schedule: { mode: 'daily', time: '09:00' }, visibility: 'private', public_upload_confirmed: false, has_credential: true,
      })
      if (command === 'get_device_sync_status') return Promise.resolve({
        configured: true, is_running: state === 'running', provider: 'github',
        remote_url: 'https://github.com/example/sync.git', auto_check: false, auto_sync: enabled,
        pending_local_changes: 0, conflict_count: state === 'paused' ? 1 : 0,
        last_run_status: 'success', last_run_at: 1000,
        schedule_status: { state, next_at: next },
      })
      if (command === 'get_device_sync_pending_oauth') return Promise.resolve(null)
      return Promise.resolve([])
    })
    const t = ((key: string, options?: { value?: string }) => key === 'deviceSync.scheduleDaily' ? `${key} ${options?.value}` : key) as TFunction
    render(<DeviceSyncPage active isTauri onSkillsChanged={vi.fn(async () => undefined)} onConflictCountChange={vi.fn()} onOpenToolIssues={vi.fn()} t={t} />)
    const summary = await screen.findByRole('region', { name: 'deviceSync.scheduleSummary' })
    expect(within(summary).getByText(label)).toBeTruthy()
    expect(Boolean(summary.querySelector('time'))).toBe(state === 'backoff')
    expect(Boolean(within(summary).queryByText('deviceSync.scheduleDaily 09:00'))).toBe(enabled)
  })
  it('shows a recognizable icon for every supported Git platform', () => {
    const t = ((key: string) => key) as TFunction

    render(
      <DeviceSyncPage onOpenToolIssues={vi.fn()}
        active={false}
        isTauri={false}
        onSkillsChanged={vi.fn(async () => undefined)}
        onConflictCountChange={vi.fn()}
        t={t}
      />,
    )

    for (const provider of ['GitHub', 'GitLab', 'Gitee']) {
      expect(
        screen
          .getByRole('button', { name: provider, hidden: true })
          .querySelector('svg'),
      ).toBeTruthy()
    }
  })

  it('keeps a large repository list collapsible and closes it after selection', async () => {
    const repositories = Array.from({ length: 12 }, (_, index) => ({
      name: `repository-${index}`,
      clone_url: `https://github.com/example/repository-${index}.git`,
      private: true,
    }))
    invokeMock.mockImplementation((command: string) => {
      if (command === 'get_device_sync_config') return Promise.resolve(null)
      if (command === 'get_device_sync_status') return Promise.resolve({ is_running: false })
      if (command === 'get_device_sync_oauth_availability') {
        return Promise.resolve([{ provider: 'github', available: true }])
      }
      if (command === 'get_device_sync_pending_oauth') {
        return Promise.resolve({
          provider: 'github',
          credential_key: 'github:test',
          account: { login: 'example' },
        })
      }
      if (command === 'list_device_sync_repositories') return Promise.resolve(repositories)
      return Promise.resolve([])
    })
    const t = ((key: string) => key) as TFunction

    render(
      <DeviceSyncPage onOpenToolIssues={vi.fn()}
        active
        isTauri
        onSkillsChanged={vi.fn(async () => undefined)}
        onConflictCountChange={vi.fn()}
        t={t}
      />,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'deviceSync.loadRepositories' }))
    expect(await screen.findByRole('searchbox', { name: 'deviceSync.searchRepositories' })).toBeTruthy()
    expect(screen.getByText('repository-11')).toBeTruthy()

    fireEvent.click(screen.getByText('repository-11'))
    await waitFor(() => {
      expect(screen.queryByRole('searchbox', { name: 'deviceSync.searchRepositories' })).toBeNull()
    })
    expect(screen.getByText('repository-11')).toBeTruthy()
  })

  it.each([false, true])('keeps help local and shows exchange motion only when backend running is %s', async (isRunning) => {
    invokeMock.mockImplementation((command: string) => {
      if (command === 'get_device_sync_config') {
        return Promise.resolve({
          provider: 'github',
          remote_url: 'https://github.com/example/skills-hub-sync.git',
          branch: 'main',
          username: 'example',
          auto_check: false,
          auto_sync: false,
          visibility: 'private', public_upload_confirmed: false, has_credential: true,
        })
      }
      if (command === 'get_device_sync_status') {
        return Promise.resolve({
          configured: true,
          is_running: isRunning,
          provider: 'github',
          remote_url: 'https://github.com/example/skills-hub-sync.git',
          auto_check: false,
          auto_sync: false,
          last_synced_commit: 'abc123',
          repository_head_commit: 'abc123',
          pending_local_changes: 0,
          conflict_count: 0,
          last_run_status: 'success',
          last_run_at: 1_780_000_000,
        })
      }
      if (command === 'get_device_sync_devices') {
        return Promise.resolve([
          {
            id: 'current-device',
            name: 'Office Mac',
            last_commit: 'abc123',
            last_seen_at: 1_780_000_000,
            is_current: true,
          },
        ])
      }
      if (command === 'get_device_sync_oauth_availability') {
        return Promise.resolve([{ provider: 'github', available: true }])
      }
      if (command === 'get_device_sync_pending_oauth') return Promise.resolve(null)
      return Promise.resolve([])
    })
    const t = ((key: string) => key) as TFunction

    render(
      <DeviceSyncPage onOpenToolIssues={vi.fn()}
        active
        isTauri
        onSkillsChanged={vi.fn(async () => undefined)}
        onConflictCountChange={vi.fn()}
        t={t}
      />,
    )

    const trigger = await screen.findByRole('button', {
      name: 'deviceSync.syncHelpTrigger',
    })
    const callsBeforeOpening = invokeMock.mock.calls.length

    const exchange = screen.getByRole('group', { name: 'deviceSync.localRepositoryExchange' })
    expect(exchange.getAttribute('aria-busy')).toBe(String(isRunning))
    expect(exchange.classList.contains('is-syncing')).toBe(isRunning)

    fireEvent.click(trigger)
    expect(screen.getByText('deviceSync.syncHelpOtherDevices')).toBeTruthy()

    expect(
      screen.getByRole('dialog', { name: 'deviceSync.syncHelpTitle' }),
    ).toBeTruthy()
    expect(invokeMock).toHaveBeenCalledTimes(callsBeforeOpening)

    fireEvent.click(
      screen.getByRole('button', { name: 'deviceSync.syncHelpClose' }),
    )
    expect(
      screen.queryByRole('dialog', { name: 'deviceSync.syncHelpTitle' }),
    ).toBeNull()

    fireEvent.click(trigger)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(
      screen.queryByRole('dialog', { name: 'deviceSync.syncHelpTitle' }),
    ).toBeNull()
    expect(invokeMock).toHaveBeenCalledTimes(callsBeforeOpening)
    fireEvent.click(screen.getByRole('button', { name: 'deviceSync.syncSettings' }))
    expect(screen.getByRole('dialog', { name: 'deviceSync.syncSettings' })).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: /deviceSync.autoSync/ }))
    const minutes = screen.getByRole('spinbutton', { name: 'deviceSync.intervalMinutes' }) as HTMLInputElement
    expect(minutes.value).toBe('15')
    fireEvent.change(minutes, { target: { value: '4' } })
    expect(screen.getByRole('alert').textContent).toBe('deviceSync.invalidSchedule')
    const callsBeforeInvalidSave = invokeMock.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'deviceSync.saveChanges' }))
    expect(invokeMock.mock.calls.length).toBe(callsBeforeInvalidSave)
    fireEvent.click(screen.getByRole('button', { name: 'autoUpdateScheduleDaily' }))
    expect((screen.getByLabelText('deviceSync.dailyTime') as HTMLInputElement).value).toBe('09:00')
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'deviceSync.syncSettings' })).toBeNull()

    if (!isRunning) {
      const infoToast = vi.spyOn(toast, 'info')
      let finishCheck!: (value: unknown) => void
      invokeMock.mockImplementationOnce(() => new Promise((resolve) => { finishCheck = resolve }))
      fireEvent.click(screen.getByRole('button', { name: 'deviceSync.check' }))
      expect(exchange.classList.contains('is-syncing')).toBe(false)
      expect(exchange.getAttribute('aria-busy')).toBe('false')
      finishCheck({ added: 0, updated: 0, deleted: 0, conflicted: 0 })
      await waitFor(() => expect((screen.getByRole('button', { name: 'deviceSync.syncLocalRepository' }) as HTMLButtonElement).disabled).toBe(false))

      let finishSync!: (value: unknown) => void
      invokeMock.mockImplementationOnce(() => new Promise((resolve) => { finishSync = resolve }))
      fireEvent.click(screen.getByRole('button', { name: 'deviceSync.syncLocalRepository' }))
      expect(exchange.classList.contains('is-syncing')).toBe(true)
      finishSync({ status: 'success', changes: { added: 0, updated: 0, deleted: 0, conflicted: 0 }, message: 'device sync completed' })
      await waitFor(() => expect(exchange.classList.contains('is-syncing')).toBe(false))
      expect(infoToast).toHaveBeenCalledWith('deviceSync.alreadyInSync')
    }
  })
})
