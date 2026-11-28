import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { AlertCircle, Check, LoaderCircle, RefreshCw, Search, Tags, ChevronDown } from 'lucide-react'
import type { TFunction } from 'i18next'
import type { DeviceSyncScope, DeviceSyncScopeSkill } from './types'

type Props = {
  scope: DeviceSyncScope
  savedScope: DeviceSyncScope
  onChange: (scope: DeviceSyncScope) => void
  disabled: boolean
  t: TFunction
}

export default function DeviceSyncScopeEditor({ scope, savedScope, onChange, disabled, t }: Props) {
  const [skills, setSkills] = useState<DeviceSyncScopeSkill[]>([])
  const [loading, setLoading] = useState(false)
  const [failure, setFailure] = useState<'local' | 'remote' | null>(null)
  const [query, setQuery] = useState('')
  const [selectedTags, setSelectedTags] = useState(new Map<string, string>())
  const [showTags, setShowTags] = useState(false)
  const tagPanelId = useId()
  const tagButton = useRef<HTMLButtonElement>(null)
  const activeRequest = useRef<Promise<DeviceSyncScopeSkill[]> | null>(null)
  const cachedRead = useRef<Promise<DeviceSyncScopeSkill[]> | null>(null)
  const selective = scope.mode !== 'all'

  const load = useCallback(async (refreshRemote: boolean) => {
    // Share an in-flight cache read when React replays the mount effect.
    const request = (!refreshRemote && cachedRead.current) ||
      invoke<DeviceSyncScopeSkill[]>('list_device_sync_scope_skills', { refreshRemote })
    if (!refreshRemote) cachedRead.current = request
    activeRequest.current = request
    setLoading(true)
    setFailure(null)
    try {
      const rows = await request
      if (activeRequest.current === request) setSkills(rows)
    } catch {
      if (activeRequest.current === request) setFailure(refreshRemote ? 'remote' : 'local')
    } finally {
      if (cachedRead.current === request) cachedRead.current = null
      if (activeRequest.current === request) setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (selective) void load(false)
    return () => { activeRequest.current = null }
  }, [load, selective])

  const aliases = new Map(skills.flatMap(skill => (skill.aliases ?? []).map(id => [id, skill.id] as const)))
  const selection = (ids: string[]) => new Set(ids.map(id => aliases.get(id) ?? id))
  const selected = selection(scope.mode === 'all' ? [] : scope[scope.mode])
  const listsChanged = (['include', 'exclude'] as const).some(mode => {
    const saved = selection(savedScope[mode])
    const draft = selection(scope[mode])
    return draft.size !== saved.size || [...draft].some(id => !saved.has(id))
  })
  const availableIds = new Set(skills.map(({ id }) => id))
  const rows = [...skills, ...[...selected].filter(id => !availableIds.has(id)).map(id => ({
    id, name: id, local: false, remote: false, tags: [],
  }))]
  const names = new Set<string>()
  const duplicates = new Set<string>()
  for (const { name } of rows) {
    if (names.has(name)) duplicates.add(name)
    names.add(name)
  }
  const search = query.trim().toLocaleLowerCase()
  const tagNames = new Map<string, string>()
  for (const skill of skills) {
    for (const tag of skill.tags ?? []) tagNames.set(tag.toLowerCase(), tag)
  }
  // A selected tag stays removable even after a refresh removes its last Skill.
  for (const [key, name] of selectedTags) {
    if (key) tagNames.set(key, name)
  }
  const tagOptions = [['', t('untagged')], ...[...tagNames].sort(([, a], [, b]) => a.localeCompare(b))]
  const toggleTag = (key: string, name: string) => setSelectedTags(current => {
    const next = new Map(current)
    if (next.has(key)) next.delete(key)
    else next.set(key, name)
    return next
  })
  const tagSummary = selectedTags.size ? t('tagsSelected', { count: selectedTags.size }) : t('deviceSync.scopeAllTags')
  const visible = rows.filter(({ name, id, tags = [], local, remote }) => {
    if (!name.toLocaleLowerCase().includes(search) && !id.toLocaleLowerCase().includes(search)) return false
    if (!selectedTags.size) return true
    if (!tags.length) return (local || remote) && selectedTags.has('')
    return tags.some(tag => selectedTags.has(tag.toLowerCase()))
  })

  return (
    <section className="device-sync-scope-editor" aria-labelledby="device-sync-scope-title"
      onKeyDown={event => {
        if (event.key === 'Escape' && selective && showTags) {
          event.stopPropagation()
          setShowTags(false)
          tagButton.current?.focus()
        }
      }}>
      <header>
        <h3 id="device-sync-scope-title">{t('deviceSync.scopeTitle')}</h3>
        <span role="status">{[
          selective && t(`deviceSync.scopeCount.${scope.mode}`, { count: selected.size }),
          listsChanged && scope.mode === savedScope.mode && t('deviceSync.scopeUnsaved'),
        ].filter(Boolean).join(' · ')}</span>
      </header>
      <div className="settings-segmented device-sync-scope-modes" role="group" aria-labelledby="device-sync-scope-title">
        {(['all', 'exclude', 'include'] as const).map(mode => (
          <button key={mode} type="button" disabled={disabled} aria-pressed={scope.mode === mode}
            aria-current={savedScope.mode === mode || undefined}
            className={scope.mode === mode ? 'active' : undefined}
            onClick={() => onChange({ ...scope, mode })}>
            <span>{scope.mode === mode && <Check size={14} aria-hidden="true" />}{t(`deviceSync.scopeMode.${mode}`)}</span>
            {mode === savedScope.mode ? <small>{t('deviceSync.scopeInEffect')}</small>
              : mode === scope.mode && <small>{t('deviceSync.scopeAfterSave')}</small>}
          </button>
        ))}
      </div>
      <p className="device-sync-scope-hint">{t(`deviceSync.scopeHelp.${scope.mode}`)}</p>
      {selective && <>
        <div className="device-sync-scope-controls">
          <label className="device-sync-repository-search">
            <Search size={14} aria-hidden="true" />
            <input type="search" aria-label={t('deviceSync.scopeSearch')} placeholder={t('deviceSync.scopeSearch')}
              value={query} onChange={event => setQuery(event.target.value)} />
          </label>
          <button ref={tagButton} type="button" className={`btn btn-secondary tag-filter-btn${selectedTags.size ? ' active' : ''}`}
            aria-label={`${t('deviceSync.scopeTagFilter')} · ${tagSummary}`} aria-expanded={showTags} aria-controls={tagPanelId}
            onClick={() => setShowTags(open => !open)}>
            <Tags size={14} aria-hidden="true" />{tagSummary}<ChevronDown size={13} aria-hidden="true" />
          </button>
          <button className="btn btn-secondary" type="button" disabled={disabled || loading}
            onClick={() => void load(failure !== 'local')}>
            {loading ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />}
            {t(loading ? 'deviceSync.scopeLoading' : failure ? 'deviceSync.retry' : 'deviceSync.scopeRefresh')}
          </button>
        </div>
        <div id={tagPanelId} className="device-sync-scope-tag-panel" hidden={!showTags} role="group" aria-label={t('deviceSync.scopeTagFilter')}>
          <div className="device-sync-scope-tag-heading">
            <span>{t('matchAny')}</span>
            <button type="button" disabled={!selectedTags.size} onClick={() => setSelectedTags(new Map())}>{t('clearAll')}</button>
          </div>
          <div className="device-sync-scope-tag-options">
            {tagOptions.map(([key, name]) => (
              <button key={key} type="button" aria-pressed={selectedTags.has(key)}
                className={`add-tag-pill${selectedTags.has(key) ? ' selected' : ''}`} onClick={() => toggleTag(key, name)}>
                <span className="add-tag-check" aria-hidden="true">{selectedTags.has(key) && <Check size={12} />}</span>
                {name}
              </button>
            ))}
          </div>
        </div>
        {failure && <p className="device-sync-scope-error" role="alert">
          <AlertCircle size={14} aria-hidden="true" />
          {t(failure === 'local' ? 'deviceSync.scopeLocalFailed' : 'deviceSync.scopeLoadFailed')}
        </p>}
        {visible.length > 0 && <div className="device-sync-scope-list">
          {visible.map(skill => (
            <label key={skill.id}>
              <input type="checkbox" disabled={disabled} checked={selected.has(skill.id)} onChange={event => {
                if (event.target.checked) selected.add(skill.id)
                else selected.delete(skill.id)
                onChange({ ...scope, [scope.mode]: [...selected] })
              }} />
              <span className="device-sync-scope-name">{skill.name}
                {duplicates.has(skill.name) && skill.id !== skill.name && <small>{skill.id}</small>}
              </span>
              <span className="device-sync-scope-origin">{t(`deviceSync.scopeLocation.${skill.local ? (skill.remote ? 'both' : 'local') : skill.remote ? 'remote' : 'missing'}`)}</span>
            </label>
          ))}
        </div>}
        {!loading && !failure && !visible.length && <p className="device-sync-scope-empty">
          {t(search || selectedTags.size ? 'deviceSync.scopeNoMatch' : 'deviceSync.scopeEmpty')}
        </p>}
      </>}
    </section>
  )
}
