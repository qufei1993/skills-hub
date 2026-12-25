// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { TFunction } from 'i18next'
import { afterEach, expect, it, vi } from 'vitest'
import ToolsPage from './ToolsPage'
import type { ToolStatusDto } from './types'

afterEach(cleanup)

const t = ((key: string, options?: { defaultValue?: string }) =>
  options?.defaultValue ?? key) as TFunction

it('separates enabled tools from detected tools and reveals paths only on request', () => {
  const status: ToolStatusDto = {
    installed: ['cursor'],
    newly_installed: [],
    tools: ['cursor', 'codex'].map(key => ({
      key, label: key, avatar: null, installed: key === 'cursor', enabled: key === 'codex',
      is_custom: false, skills_dir: '/tools/' + key, project_skills_dir: '.agents/skills',
      supports_project_scope: true, sync_mode: 'auto',
    })),
  }
  const props = { toolStatus: status, onToolConfigChange: vi.fn(), t }
  const view = render(<ToolsPage {...props} toolConfig={null} />)
  expect(screen.getByRole('switch', { name: 'codex' })).toBeTruthy()
  expect(screen.queryByRole('switch', { name: 'cursor' })).toBeNull()
  view.rerender(<ToolsPage {...props} toolConfig={{ disabled_builtin_tools: ['cursor'], custom_tools: [] }} />)
  fireEvent.click(screen.getByRole('button', { name: /toolManagement.detectedCount/ }))
  expect(screen.queryByRole('switch', { name: 'codex' })).toBeNull()
  expect(screen.getByRole('switch', { name: 'cursor' }).getAttribute('aria-checked')).toBe('false')
  fireEvent.click(screen.getByRole('button', { name: /toolManagement.allTools/ }))
  expect(screen.getAllByRole('switch')).toHaveLength(2)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'CURS' } })
  expect(screen.getAllByRole('switch')).toHaveLength(1)
  expect(screen.queryByText('/tools/cursor')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'toolManagement.showDirectories' }))
  expect(screen.getByText('/tools/cursor')).toBeTruthy()
  expect(screen.getByText('.agents/skills')).toBeTruthy()
  expect(props.onToolConfigChange).not.toHaveBeenCalled()
})

it('shows only the global directory for Rovo CLI even when a project path is supplied', () => {
  const status: ToolStatusDto = {
    installed: ['rovo'],
    newly_installed: [],
    tools: [{
      key: 'rovo', label: 'Rovo CLI', installed: true, enabled: true, is_custom: false,
      skills_dir: '/home/test/.rovo/skills', project_skills_dir: '.rovo/skills',
      supports_project_scope: false, sync_mode: 'auto',
    }],
  }
  render(<ToolsPage toolStatus={status} toolConfig={null} onToolConfigChange={vi.fn()} t={t} />)
  fireEvent.click(screen.getByRole('button', { name: 'toolManagement.showDirectories' }))
  expect(screen.getByText('/home/test/.rovo/skills')).toBeTruthy()
  expect(screen.queryByText('toolManagement.projectDirectory')).toBeNull()
  expect(screen.queryByText('.rovo/skills')).toBeNull()
})

it('displays bundled icons for the expanded tool catalog', () => {
  const keys = [
    'aider_desk', 'autohand', 'codearts_agent', 'cortex_code', 'deep_agents',
    'firebender', 'forgecode', 'gitlab_duo', 'grok_build', 'ibm_bob', 'lingma',
    'minimax_code', 'oh_my_pi', 'posit_assistant', 'qoder_cn', 'rovo', 'rovo_dev', 'warp', 'zed',
  ]
  const tools = keys.map(key => ({
    key, label: key, installed: true, enabled: true, is_custom: false,
    skills_dir: '', project_skills_dir: '', supports_project_scope: true,
    sync_mode: 'auto' as const,
  }))
  render(<ToolsPage toolStatus={{ tools, installed: keys, newly_installed: [] }}
    toolConfig={{ disabled_builtin_tools: [], custom_tools: [] }} onToolConfigChange={vi.fn()} t={t} />)
  for (const key of keys) {
    const image = screen.getByText(key).closest('button')?.querySelector('img')
    expect(image?.getAttribute('src'), key).toMatch(/^(?:\/|data:image\/)/)
  }
})
