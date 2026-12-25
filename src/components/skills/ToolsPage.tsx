import { memo, useRef, useState, type ChangeEvent } from 'react'
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Search,
  ImagePlus,
  Pencil,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react'
import type { TFunction } from 'i18next'
import type {
  CustomToolConfigDto,
  SyncMode,
  ToolConfigDto,
  ToolStatusDto,
} from './types'
import ToolIcon from './ToolIcon'
import ConfirmActionModal from './modals/ConfirmActionModal'

const AVATAR_INPUT_MAX_BYTES = 2 * 1024 * 1024
const AVATAR_SIZE = 128

const createAvatarDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = AVATAR_SIZE
        canvas.height = AVATAR_SIZE
        const context = canvas.getContext('2d')
        if (!context) {
          reject(new Error('Canvas is unavailable'))
          return
        }
        const cropSize = Math.min(image.naturalWidth, image.naturalHeight)
        const sourceX = (image.naturalWidth - cropSize) / 2
        const sourceY = (image.naturalHeight - cropSize) / 2
        context.drawImage(
          image,
          sourceX,
          sourceY,
          cropSize,
          cropSize,
          0,
          0,
          AVATAR_SIZE,
          AVATAR_SIZE,
        )
        resolve(canvas.toDataURL('image/png'))
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)))
      } finally {
        URL.revokeObjectURL(objectUrl)
      }
    }
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      reject(new Error('Image could not be decoded'))
    }
    image.src = objectUrl
  })

type ToolsPageProps = {
  toolStatus: ToolStatusDto | null
  toolConfig: ToolConfigDto | null
  onToolConfigChange: (config: ToolConfigDto) => Promise<boolean>
  embedded?: boolean
  onBack?: () => void
  t: TFunction
}

const ToolsPage = ({
  toolStatus,
  toolConfig,
  onToolConfigChange,
  embedded = false,
  onBack,
  t,
}: ToolsPageProps) => {
  const [customToolName, setCustomToolName] = useState('')
  const [customToolAvatar, setCustomToolAvatar] = useState<string | null>(null)
  const [customToolSkillsDir, setCustomToolSkillsDir] = useState('')
  const [customToolProjectDir, setCustomToolProjectDir] = useState('')
  const [customToolSyncMode, setCustomToolSyncMode] = useState<SyncMode>('auto')
  const [editingCustomToolKey, setEditingCustomToolKey] = useState<string | null>(null)
  const [pendingRemoveCustomTool, setPendingRemoveCustomTool] = useState<CustomToolConfigDto | null>(null)
  const [savingCustomTool, setSavingCustomTool] = useState(false)
  const [avatarError, setAvatarError] = useState('')
  const [filter, setFilter] = useState<'enabled' | 'detected' | 'all' | 'custom'>('enabled')
  const [search, setSearch] = useState('')
  const [expandedKey, setExpandedKey] = useState<string | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const editorTriggerRef = useRef<HTMLButtonElement>(null)
  const addButtonRef = useRef<HTMLButtonElement>(null)
  const activeFilterRef = useRef<HTMLButtonElement>(null)
  const avatarRequest = useRef(0)
  const avatarInputRef = useRef<HTMLInputElement>(null)
  const customToolNameInputRef = useRef<HTMLInputElement>(null)
  const effectiveToolConfig = toolConfig ?? {
    disabled_builtin_tools: [],
    custom_tools: [],
  }
  const disabledBuiltinTools = new Set(effectiveToolConfig.disabled_builtin_tools)
  const customToolsByKey = new Map(
    effectiveToolConfig.custom_tools.map((tool) => [tool.key, tool]),
  )

  const makeCustomToolKey = (label: string) => {
    const slug = label
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
    const base = slug && /^[a-z]/.test(slug) ? slug : 'custom_tool'
    const prefix = `custom_${base}`
    const existingKeys = new Set(effectiveToolConfig.custom_tools.map((tool) => tool.key))
    if (!existingKeys.has(prefix)) return prefix
    let suffix = 2
    while (existingKeys.has(`${prefix}_${suffix}`)) suffix += 1
    return `${prefix}_${suffix}`
  }

  const updateToolConfig = (next: ToolConfigDto) =>
    onToolConfigChange({
      disabled_builtin_tools: [...next.disabled_builtin_tools],
      custom_tools: next.custom_tools.map((tool) => ({ ...tool })),
    })

  const resetCustomToolForm = () => {
    ++avatarRequest.current
    setEditingCustomToolKey(null)
    setCustomToolName('')
    setCustomToolAvatar(null)
    setCustomToolSkillsDir('')
    setCustomToolProjectDir('')
    setCustomToolSyncMode('auto')
    setAvatarError('')
  }

  const editCustomTool = (key: string) => {
    const tool = effectiveToolConfig.custom_tools.find((item) => item.key === key)
    if (!tool) return
    setEditingCustomToolKey(tool.key)
    setCustomToolName(tool.label)
    setCustomToolAvatar(tool.avatar ?? null)
    setCustomToolSkillsDir(tool.skills_dir)
    setCustomToolProjectDir(tool.project_skills_dir ?? '')
    setCustomToolSyncMode(tool.sync_mode)
    setAvatarError('')
  }

  const openEditor = (trigger: HTMLButtonElement) => {
    editorTriggerRef.current = trigger
    setEditorOpen(true)
    window.requestAnimationFrame(() => customToolNameInputRef.current?.focus())
  }

  const closeEditor = () => {
    resetCustomToolForm()
    setEditorOpen(false)
    window.requestAnimationFrame(() => {
      const trigger = editorTriggerRef.current
      const target = trigger?.isConnected ? trigger : addButtonRef.current
      target?.focus()
    })
  }

  const setBuiltinToolEnabled = (key: string, enabled: boolean) => {
    const disabled = new Set(effectiveToolConfig.disabled_builtin_tools)
    if (enabled) {
      disabled.delete(key)
    } else {
      disabled.add(key)
    }
    return updateToolConfig({
      ...effectiveToolConfig,
      disabled_builtin_tools: [...disabled],
    })
  }

  const setCustomToolEnabled = (key: string, enabled: boolean) => {
    return updateToolConfig({
      ...effectiveToolConfig,
      custom_tools: effectiveToolConfig.custom_tools.map((tool) =>
        tool.key === key ? { ...tool, enabled } : tool,
      ),
    })
  }

  const removeCustomTool = async () => {
    if (!pendingRemoveCustomTool || savingCustomTool) return
    setSavingCustomTool(true)
    try {
      const saved = await updateToolConfig({
        ...effectiveToolConfig,
        custom_tools: effectiveToolConfig.custom_tools.filter(
          (tool) => tool.key !== pendingRemoveCustomTool.key,
        ),
      })
      if (!saved) return
      if (editingCustomToolKey === pendingRemoveCustomTool.key) {
        resetCustomToolForm()
      }
      setPendingRemoveCustomTool(null)
    } finally {
      setSavingCustomTool(false)
    }
  }

  const saveCustomTool = async () => {
    const label = customToolName.trim()
    const skillsDir = customToolSkillsDir.trim()
    if (!label || !skillsDir || savingCustomTool) return
    const nextToolValues = {
      label,
      avatar: customToolAvatar,
      skills_dir: skillsDir,
      project_skills_dir: customToolProjectDir.trim() || null,
      sync_mode: customToolSyncMode,
    }
    const customTools = editingCustomToolKey
      ? effectiveToolConfig.custom_tools.map((tool) =>
          tool.key === editingCustomToolKey
            ? { ...tool, ...nextToolValues }
            : tool,
        )
      : [
          ...effectiveToolConfig.custom_tools,
          {
            key: makeCustomToolKey(label),
            ...nextToolValues,
            enabled: true,
          } satisfies CustomToolConfigDto,
        ]
    setSavingCustomTool(true)
    try {
      const saved = await updateToolConfig({
        ...effectiveToolConfig,
        custom_tools: customTools,
      })
      if (saved) {
        if (!editingCustomToolKey) {
          setFilter('custom')
          setSearch('')
        }
        closeEditor()
      }
    } finally {
      setSavingCustomTool(false)
    }
  }

  const handleAvatarChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    const request = ++avatarRequest.current
    setAvatarError('')
    if (!file.type.startsWith('image/')) {
      setAvatarError(t('toolManagement.avatarTypeError'))
      return
    }
    if (file.size > AVATAR_INPUT_MAX_BYTES) {
      setAvatarError(t('toolManagement.avatarSizeError'))
      return
    }
    try {
      const avatar = await createAvatarDataUrl(file)
      if (request === avatarRequest.current) setCustomToolAvatar(avatar)
    } catch {
      if (request === avatarRequest.current) setAvatarError(t('toolManagement.avatarReadError'))
    }
  }

  const tools = toolStatus?.tools ?? []
  const isToolEnabled = (tool: (typeof tools)[number]) => {
    if (tool.is_custom) {
      return customToolsByKey.get(tool.key)?.enabled ?? tool.enabled
    }
    return toolConfig ? !disabledBuiltinTools.has(tool.key) : tool.enabled
  }
  const filters = [
    { key: 'enabled', label: t('toolManagement.enabledCount'), items: tools.filter(isToolEnabled) },
    { key: 'detected', label: t('toolManagement.detectedCount'), items: tools.filter(tool => tool.installed) },
    { key: 'all', label: t('toolManagement.allTools'), items: tools },
    { key: 'custom', label: t('toolManagement.customCount'), items: tools.filter(tool => tool.is_custom) },
  ] as const
  const term = search.trim().toLocaleLowerCase()
  const toolName = (tool: (typeof tools)[number]) => t(`tools.${tool.key}`, { defaultValue: tool.label })
  const visibleTools = filters.find(item => item.key === filter)!.items
    .filter(tool => [toolName(tool), tool.label, tool.key].some(text => text.toLocaleLowerCase().includes(term)))
    .sort((a, b) => Number(b.installed) - Number(a.installed) || toolName(a).localeCompare(toolName(b)))

  const toggleTool = async (tool: (typeof tools)[number]) => {
    if (savingCustomTool || !toolConfig) return
    setSavingCustomTool(true)
    const enabled = !isToolEnabled(tool)
    try {
      if (tool.is_custom) {
        await setCustomToolEnabled(tool.key, enabled)
      } else {
        await setBuiltinToolEnabled(tool.key, enabled)
      }
    } finally {
      setSavingCustomTool(false)
      if (filter === 'enabled' && document.activeElement === document.body) activeFilterRef.current?.focus()
    }
  }

  return (
    <div className={`tools-page${embedded ? ' embedded' : ''}`}>
      <div className="tools-page-body">
        <section className="tools-panel tool-catalog" hidden={editorOpen}>
          <header className="tools-panel-head tool-catalog-heading">
            <div>
              {!embedded && <button className="icon-btn" type="button" onClick={onBack} aria-label={t('back')}><ArrowLeft size={18} /></button>}
              <h2>{t('toolManagement.title')}</h2>
              <p>{t('toolManagement.builtinHint')}</p>
            </div>
            <button type="button" ref={addButtonRef} className="btn btn-secondary" disabled={savingCustomTool || !toolConfig} onClick={event => {
              resetCustomToolForm()
              openEditor(event.currentTarget)
            }}><Plus size={16} />{t('toolManagement.addCustom')}</button>
          </header>
          <div className="tool-catalog-toolbar">
            <div className="tool-catalog-filters" role="group" aria-label={t('toolManagement.filterTools')}>
              {filters.map(item => <button type="button" key={item.key} ref={filter === item.key ? activeFilterRef : undefined} aria-pressed={filter === item.key} onClick={() => setFilter(item.key)}>
                {item.label}<span>{item.items.length}</span>
              </button>)}
            </div>
            <label className="tool-catalog-search"><Search size={15} aria-hidden="true" />
              <input type="search" aria-label={t('toolManagement.searchTools')} placeholder={t('toolManagement.searchTools')} value={search} onChange={event => setSearch(event.target.value)} />
            </label>
          </div>
          {visibleTools.length ? <table className="tool-catalog-table">
            <thead><tr><th scope="col">{t('toolsLabel')}</th><th scope="col">{t('toolManagement.detection')}</th><th scope="col">{t('toolManagement.enableColumn')}</th></tr></thead>
            {visibleTools.map(tool => {
              const name = toolName(tool)
              const expanded = expandedKey === tool.key
              return <tbody key={tool.key}><tr>
                <td><div className="tool-catalog-identity">
                  <button className="tool-catalog-disclosure" type="button" aria-expanded={expanded} aria-label={t('toolManagement.showDirectories', { name })} onClick={() => setExpandedKey(expanded ? null : tool.key)}>
                    <ChevronRight size={14} /><ToolIcon toolKey={tool.key} label={name} avatar={tool.avatar} /><strong>{name}</strong>
                  </button>
                  {tool.is_custom && <div className="tool-catalog-actions">
                    <button type="button" className="icon-btn" title={t('toolManagement.editCustom')} aria-label={t('toolManagement.editCustom')} disabled={savingCustomTool || !toolConfig} onClick={event => { editCustomTool(tool.key); openEditor(event.currentTarget) }}><Pencil size={15} /></button>
                    <button type="button" className="icon-btn danger" title={t('toolManagement.removeCustom')} aria-label={t('toolManagement.removeCustom')} disabled={savingCustomTool || !toolConfig} onClick={() => setPendingRemoveCustomTool(customToolsByKey.get(tool.key) ?? null)}><Trash2 size={15} /></button>
                  </div>}
                </div></td>
                <td><span className="tool-catalog-detection">{tool.installed ? t('toolManagement.detected') : t('toolManagement.notDetected')}</span></td>
                <td><button type="button" className={`settings-toggle${isToolEnabled(tool) ? ' checked' : ''}`} role="switch" aria-checked={isToolEnabled(tool)} aria-label={name} disabled={savingCustomTool || !toolConfig} onClick={() => void toggleTool(tool)}><span className="settings-toggle-knob" /></button></td>
              </tr>
              {expanded && <tr><td colSpan={3} className="tool-catalog-detail"><dl>
                <dt>{t('toolManagement.globalDirectory')}</dt><dd>{tool.skills_dir}</dd>
                {tool.supports_project_scope && tool.project_skills_dir && (
                  <><dt>{t('toolManagement.projectDirectory')}</dt><dd>{tool.project_skills_dir}</dd></>
                )}
                {tool.is_custom && <><dt>{t('toolManagement.syncModeLabel')}</dt><dd>{t(`toolManagement.syncModes.${tool.sync_mode ?? 'auto'}`)}</dd></>}
              </dl></td></tr>}
              </tbody>
            })}
          </table> : <p className="tool-catalog-empty" role="status">{t(!toolStatus ? 'detectingTools' : 'toolManagement.emptyView')}</p>}
        </section>
        {editorOpen && <section className="tools-panel tool-catalog-editor">
          <div className="tools-panel-head">
            <div>
              <h3>
                {editingCustomToolKey
                  ? t('toolManagement.editCustomTitle')
                  : t('toolManagement.customSection')}
              </h3>
              <p>
                {editingCustomToolKey
                  ? t('toolManagement.editCustomHint')
                  : t('toolManagement.customHint')}
              </p>
            </div>
          </div>
          <fieldset className="tool-management-add tools-add-grid" disabled={savingCustomTool}>
            <div className="custom-tool-avatar-field">
              <button
                className="custom-tool-avatar-picker"
                type="button"
                onClick={() => avatarInputRef.current?.click()}
                aria-label={t('toolManagement.chooseAvatar')}
              >
                <ToolIcon
                  toolKey="custom_preview"
                  label={customToolName || t('toolManagement.avatarFallback')}
                  avatar={customToolAvatar}
                  className="custom-tool-avatar-preview"
                />
                <span className="custom-tool-avatar-edit" aria-hidden="true">
                  <ImagePlus size={13} />
                </span>
              </button>
              <div className="custom-tool-avatar-copy">
                <strong>{t('toolManagement.avatarLabel')}</strong>
                <small>{t('toolManagement.avatarHint')}</small>
                <div className="custom-tool-avatar-actions">
                  <button
                    className="btn btn-secondary custom-tool-avatar-action"
                    type="button"
                    onClick={() => avatarInputRef.current?.click()}
                  >
                    <ImagePlus size={14} />
                    {t('toolManagement.chooseAvatar')}
                  </button>
                  {customToolAvatar ? (
                    <button
                      className="btn btn-ghost custom-tool-avatar-action"
                      type="button"
                      onClick={() => {
                        ++avatarRequest.current
                        setCustomToolAvatar(null)
                        setAvatarError('')
                      }}
                    >
                      <X size={14} />
                      {t('toolManagement.removeAvatar')}
                    </button>
                  ) : null}
                </div>
                {avatarError ? (
                  <small className="custom-tool-avatar-error" role="alert">
                    {avatarError}
                  </small>
                ) : null}
              </div>
              <input
                ref={avatarInputRef}
                className="custom-tool-avatar-input"
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                tabIndex={-1}
                onChange={handleAvatarChange}
              />
            </div>
            <input
              ref={customToolNameInputRef}
              className="settings-input"
              value={customToolName}
              placeholder={t('toolManagement.namePlaceholder')}
              aria-label={t('toolManagement.namePlaceholder')}
              onChange={(event) => setCustomToolName(event.target.value)}
            />
            <input
              className="settings-input mono"
              value={customToolSkillsDir}
              placeholder={t('toolManagement.skillsDirPlaceholder')}
              aria-label={t('toolManagement.skillsDirPlaceholder')}
              onChange={(event) => setCustomToolSkillsDir(event.target.value)}
            />
            <input
              className="settings-input mono"
              value={customToolProjectDir}
              placeholder={t('toolManagement.projectDirPlaceholder')}
              aria-label={t('toolManagement.projectDirPlaceholder')}
              onChange={(event) => setCustomToolProjectDir(event.target.value)}
            />
            <label className="custom-tool-mode-field">
              <span>{t('toolManagement.syncModeLabel')}</span>
              <div className="settings-select-wrap">
                <select
                  className="settings-select"
                  value={customToolSyncMode}
                  onChange={(event) =>
                    setCustomToolSyncMode(event.target.value as SyncMode)
                  }
                >
                  <option value="auto">{t('toolManagement.syncModes.auto')}</option>
                  <option value="symlink">
                    {t('toolManagement.syncModes.symlink')}
                  </option>
                  <option value="junction">
                    {t('toolManagement.syncModes.junction')}
                  </option>
                  <option value="copy">{t('toolManagement.syncModes.copy')}</option>
                </select>
                <ChevronDown className="settings-select-caret" aria-hidden="true" />
              </div>
              <small>
                {t(`toolManagement.syncModeHints.${customToolSyncMode}`)}
              </small>
            </label>
            <div className="custom-tool-form-actions">
              <button className="btn btn-secondary" type="button" onClick={closeEditor}>{t('cancel')}</button>
              <button className="btn btn-primary" type="button" onClick={() => void saveCustomTool()} disabled={!customToolName.trim() || !customToolSkillsDir.trim()}>
                {editingCustomToolKey ? <Save size={16} /> : <Plus size={16} />}
                {t(editingCustomToolKey ? 'toolManagement.saveCustom' : 'toolManagement.addCustom')}
              </button>
            </div>
          </fieldset>
        </section>}
      </div>
      <ConfirmActionModal
        open={Boolean(pendingRemoveCustomTool)}
        loading={savingCustomTool}
        title={t('toolManagement.removeCustomTitle')}
        body={t('toolManagement.removeCustomBody', {
          name: pendingRemoveCustomTool?.label ?? '',
          path: pendingRemoveCustomTool?.skills_dir ?? '',
        })}
        cancelLabel={t('cancel')}
        confirmLabel={t('toolManagement.removeCustomConfirm')}
        onRequestClose={() => setPendingRemoveCustomTool(null)}
        onConfirm={() => void removeCustomTool()}
      />
    </div>
  )
}

export default memo(ToolsPage)
