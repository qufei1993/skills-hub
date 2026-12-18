import ContentReview from './components/skills/workspace/ContentReview'
import { useUpdateCheck } from './components/skills/workspace/useUpdateCheck'
import type { CheckSources, ContentCheckProgress, ContentCheckRunResult } from './components/skills/workspace/contentCheck'
import SourceRepair from './components/skills/workspace/SourceRepair'
import SourceConflictDialog from './components/skills/workspace/SourceConflictDialog'
import { open as openDirectoryDialog } from '@tauri-apps/plugin-dialog'
import PresetPage from './components/skills/workspace/PresetPage'
import type { WorkspaceIntent, WorkspaceScope } from './components/skills/types'
import CollectionInstallModal from './components/skills/modals/CollectionInstallModal'
import { useCollectionInstallLink } from './components/skills/useCollectionInstallLink'
import { hasUnboundLocalSource } from './components/skills/skillSourceState'
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type MutableRefObject,
  type SetStateAction,
} from 'react'
import { AlertTriangle, ArrowRight, ArrowLeft, X } from 'lucide-react'
import type { DownloadOptions, Update } from '@tauri-apps/plugin-updater'
import './App.css'
import './figma.css'
import './components/skills/skills-library-toolbar.css'
import { useTranslation } from 'react-i18next'
import { Toaster, toast } from 'sonner'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import ExplorePage from './components/skills/ExplorePage'
import DeviceSyncPage from './components/skills/DeviceSyncPage'
import RecycleBinPage from './components/skills/RecycleBinPage'
import ConfirmActionModal from './components/skills/modals/ConfirmActionModal'
import FilterBar from './components/skills/FilterBar'
import ProjectPicker from './components/skills/ProjectPicker'
import { getSkillsView, type SkillStatusFilter } from './components/skills/skillsView'
import SkillDetailView from './components/skills/SkillDetailView'
import Header from './components/skills/Header'
import LoadingOverlay from './components/skills/LoadingOverlay'
import SkillsList from './components/skills/SkillsList'
import AiManagementNotice from './components/skills/AiManagementNotice'
import DiscoveryNotice from './components/skills/DiscoveryNotice'
import TagsPage from './components/skills/TagsPage'
import AddInstallSettings from './components/skills/modals/AddInstallSettings'
import AddSkillModal from './components/skills/modals/AddSkillModal'
import BulkDeleteModal from './components/skills/modals/BulkDeleteModal'
import BulkSyncModal from './components/skills/modals/BulkSyncModal'
import BulkTagsModal from './components/skills/modals/BulkTagsModal'
import DeleteModal from './components/skills/modals/DeleteModal'
import DiscoveryScanModal from './components/skills/modals/DiscoveryScanModal'
import EditSkillTagsModal from './components/skills/modals/EditSkillTagsModal'
import GitPickModal from './components/skills/modals/GitPickModal'
import LocalPickModal from './components/skills/modals/LocalPickModal'
import ImportModal from './components/skills/modals/ImportModal'
import NewToolsModal from './components/skills/modals/NewToolsModal'
import RenameTagModal from './components/skills/modals/RenameTagModal'
import ScopeSyncModal from './components/skills/modals/ScopeSyncModal'
import SharedDirModal from './components/skills/modals/SharedDirModal'
import StoragePathMigrationModal from './components/skills/modals/StoragePathMigrationModal'
import SettingsPage from './components/skills/SettingsPage'
import ToolsPage from './components/skills/ToolsPage'
import UpdatesPage from './components/skills/UpdatesPage'
import { useSkillStatusRefresh } from './components/skills/useSkillStatusRefresh'
import WindowResizeHandles from './components/WindowResizeHandles'
import {
  getAutoUpdateCheckProgress,
  getAutoUpdateRunningReset,
  isOperationBusyError,
  getAutoUpdateToastKey,
  shouldKeepWaitingForTriggeredAutoUpdate,
} from './components/skills/autoUpdateSettings'
import { selectLocalizedReleaseNotes } from './components/skills/releaseNotes'
import {
  requiresStorageMigrationConfirmation,
} from './components/skills/storagePathChange'
import {
  buildGithubTokenSaveRequest,
  githubTokenSettingsReducer,
  githubTokenStatusErrorMessage,
  initialGithubTokenSettingsState,
} from './components/skills/githubTokenSettings'
import {
  getSkillSyncState,
  getToolSyncState,
  isActiveSkillTarget,
} from './components/skills/skillSyncStatus'
import {
  buildInstallSyncJobs,
  filterTargetsForScope,
  getAddedProjectPaths,
  isLatestSaveBatch,
  normalizeProjectSharedTargets,
  normalizeProjectPaths,
  resolveProjectPathsUpdate,
  selectInstallToolIds,
  type InstallScope,
} from './components/skills/installScope'
import type {
  AutoUpdateConfigDto,
  AutoUpdateRuntimeDto,
  DiscoveryScanSettingsDto,
  GitSkillCandidate,
  GithubProxyConfigDto,
  GithubTokenStatusDto,
  InstallResultDto,
  DiscoveredSkillImportResultDto,
  LocalSkillCandidate,
  ManagedSkill,
  AgentAccessStatusDto,
  OnboardingPlan,
  OnlineSkillDto,
  StoragePathChangePreview,
  TagWithCountDto,
  ToolConfigDto,
  ToolOption,
  ToolStatusDto,
  UpdateResultDto,
  RecycleBinItem,
} from './components/skills/types'

type SkillScopeState = Record<
  string,
  {
    scope: 'global' | 'project'
    projects: string[]
  }
>

type ActiveView =
  | 'presets'
  | 'myskills'
  | 'explore'
  | 'detail'
  | 'settings'
  | 'manage'
  | 'device-sync'
  | 'recycle-bin'
type ManagementTab = 'tags' | 'tools' | 'updates'
type BulkUpdateResult = {
  updated: number
  unchanged: number
  skipped: number
  failed: number
  cancelled: boolean
  remaining: number
  errors: { name: string; message: string }[]
  pending: { name: string; count: number }[]
}
type UpdaterProxyOptions = { proxy?: string }
type UpdaterDownloadOptions = DownloadOptions & UpdaterProxyOptions

const buildUpdaterProxyOptions = (
  enabled: boolean,
  url: string,
): UpdaterProxyOptions | undefined => {
  const proxy = enabled ? url.trim() : ''
  return proxy ? { proxy } : undefined
}

function App() {
  const [focusAiManagement, setFocusAiManagement] = useState(false)
  const [aiManagementStatus, setAiManagementStatus] = useState<AgentAccessStatusDto | null>(null)
  const { t, i18n } = useTranslation()
  const language = i18n.resolvedLanguage ?? i18n.language ?? 'en'
  const languageStorageKey = 'skills-language'
  const themeStorageKey = 'skills-theme'
  const skillScopeStorageKey = 'skills-project-scope-state-v1'
  const skillViewModeStorageKey = 'skills-view-mode'
  const sidebarCollapsedStorageKey = 'skills-sidebar-collapsed'
  const changeLanguage = useCallback((nextLanguage: string) => {
    void i18n.changeLanguage(nextLanguage)
  }, [i18n])

  useEffect(() => {
    document.documentElement.lang = language.startsWith('zh')
      ? 'zh-CN'
      : language.startsWith('ko')
        ? 'ko-KR'
        : 'en'
  }, [language])
  const [themePreference, setThemePreference] = useState<'system' | 'light' | 'dark'>(
    'system',
  )
  const [appVersion, setAppVersion] = useState('')
  const [systemTheme, setSystemTheme] = useState<'light' | 'dark'>('light')
  const [plan, setPlan] = useState<OnboardingPlan | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sourceConflictPath, setSourceConflictPath] = useState<string | null>(null)
  const [sourceConflictDialogPath, setSourceConflictDialogPath] = useState<string | null>(null)
  const [selected, setSelected] = useState<Record<string, boolean>>({})
  const [variantChoice, setVariantChoice] = useState<Record<string, string>>({})
  const [syncTargets, setSyncTargets] = useState<Record<string, boolean>>({})
  const [actionMessage, setActionMessage] = useState<string | null>(null)
  const [successToastMessage, setSuccessToastMessage] = useState<string | null>(
    null,
  )
  const [managedSkills, setManagedSkills] = useState<ManagedSkill[]>([])
  const [managedSkillsReady, setManagedSkillsReady] = useState(false)
  const [localPath, setLocalPath] = useState('')
  const [localName, setLocalName] = useState('')
  const [gitUrl, setGitUrl] = useState('')
  const [gitDetectionError, setGitDetectionError] = useState<string | null>(null)
  const [gitName, setGitName] = useState('')
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null)
  const [gitCandidates, setGitCandidates] = useState<GitSkillCandidate[]>([])
  const [gitCandidatesRepoUrl, setGitCandidatesRepoUrl] = useState<string>('')
  const [showGitPickModal, setShowGitPickModal] = useState(false)
  const [gitCandidateSelected, setGitCandidateSelected] = useState<
    Record<string, boolean>
  >({})
  const [localCandidates, setLocalCandidates] = useState<LocalSkillCandidate[]>([])
  const [localCandidatesBasePath, setLocalCandidatesBasePath] = useState('')
  const [showLocalPickModal, setShowLocalPickModal] = useState(false)
  const [localInstallErrors, setLocalInstallErrors] = useState<string[]>([])
  const [localCandidateSelected, setLocalCandidateSelected] = useState<
    Record<string, boolean>
  >({})
  const [loadingStartAt, setLoadingStartAt] = useState<number | null>(null)
  const [toolStatus, setToolStatus] = useState<ToolStatusDto | null>(null)
  const [toolConfig, setToolConfig] = useState<ToolConfigDto | null>(null)
  const [discoveryScanSettings, setDiscoveryScanSettings] =
    useState<DiscoveryScanSettingsDto | null>(null)
  const [showDiscoveryScanModal, setShowDiscoveryScanModal] = useState(false)
  const [discoveryScanSaving, setDiscoveryScanSaving] = useState(false)
  const [showNewToolsModal, setShowNewToolsModal] = useState(false)
  const [showAddModal, setShowAddModal] = useState(false)
  const [showImportModal, setShowImportModal] = useState(false)
  const [pendingSharedToggle, setPendingSharedToggle] = useState<{
    skill: ManagedSkill
    toolId: string
    affectedToolIds?: string[]
  } | null>(null)
  const [updateAvailableVersion, setUpdateAvailableVersion] = useState<string | null>(null)
  const [updateBody, setUpdateBody] = useState<string | null>(null)
  const [updateChecking, setUpdateChecking] = useState(false)
  const [updateInstalling, setUpdateInstalling] = useState(false)
  const [updateDone, setUpdateDone] = useState(false)
  const [showAppUpdateModal, setShowAppUpdateModal] = useState(false)
  const updateObjRef = useRef<Update | null>(null) as MutableRefObject<Update | null>
  const localizedUpdateBody = useMemo(
    () => selectLocalizedReleaseNotes(updateBody, language),
    [language, updateBody],
  )
  const [searchQuery, setSearchQuery] = useState('')
  const [issuesOnly, setIssuesOnly] = useState(false)
  const [sortBy, setSortBy] = useState<'updated' | 'name'>('updated')
  const [scopeFilter, setScopeFilter] = useState<'all' | 'global' | 'project'>('all')
  const [skillViewMode, setSkillViewMode] = useState<'list' | 'cards'>(() =>
    typeof window !== 'undefined' && window.localStorage.getItem(skillViewModeStorageKey) === 'cards'
      ? 'cards'
      : 'list',
  )
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() =>
    typeof window !== 'undefined' && window.localStorage.getItem(sidebarCollapsedStorageKey) === 'true',
  )
  const [activeView, setActiveView] = useState<ActiveView>('myskills')
  const [projectFilter, setProjectFilter] = useState('')
  const [contentRequest, setContentRequest] = useState<({ skills: ManagedSkill[]; restore: true } | { skills: ManagedSkill[]; restore: false; updateCheckSelection: Record<string, string> }) | null>(null)
  const [repairSourceSkill, setRepairSourceSkill] = useState<ManagedSkill | null>(null)
  const [recoverableIds, setRecoverableIds] = useState<string[]>([])
  const [recoveriesFailed, setRecoveriesFailed] = useState(false)
  const [recoveriesAttempt, setRecoveriesAttempt] = useState(0)

  const [workspaceIntent, setWorkspaceIntent] = useState<WorkspaceIntent | undefined>()
  const [libraryActionIntent, setLibraryActionIntent] = useState<WorkspaceIntent | null>(null)
  const libraryActionReturnFocus = useRef<HTMLElement | null>(null)
  const [workspaceKey, setWorkspaceKey] = useState(0)
  const [workspaceReturn, setWorkspaceReturn] = useState(false)
  const workspaceDirty = useRef(false)
  const [workspaceNavigation, setWorkspaceNavigation] = useState<{ action: () => void } | null>(null)
  const navigateWorkspace = useCallback((action: () => void) => {
    if (activeView === 'presets' && workspaceDirty.current) setWorkspaceNavigation({ action })
    else action()
  }, [activeView])

  const enterWorkspace = useCallback((intent: WorkspaceIntent) => {
    if (intent.mode === 'select') {
      libraryActionReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      setLibraryActionIntent(intent)
      return
    }
    setWorkspaceIntent(intent); setWorkspaceKey(k => k + 1); setActiveView('presets')
  }, [])

  const handleRepairTargets = (skill: ManagedSkill) => {
    const targets = skill.targets.filter(target => target.status !== 'ok' && target.status !== 'disabled')
    const scopes = new Map<string, WorkspaceScope>()
    for (const target of targets) {
      if (target.scope === 'project') {
        if (target.project_path) scopes.set(target.project_path, { kind: 'project', path: target.project_path })
      } else scopes.set('global', { kind: 'global' })
    }
    enterWorkspace({
      mode: 'select', operation: 'repair',
      members: [{ skillId: skill.id, tools: [...new Set(targets.map(target => target.tool))] }],
      scope: scopes.size === 1 && targets.every(target => target.scope !== 'project' || target.project_path) ? [...scopes.values()][0] : undefined,
    })
  }

  const [managementTab, setManagementTab] = useState<ManagementTab>('tags')
  const openManagementTab = useCallback((tab: ManagementTab) => {
    setShowAddModal(false)
    setManagementTab(tab)
    setActiveView('manage')
  }, [])
  const [deviceSyncConflictCount, setDeviceSyncConflictCount] = useState(0)
  const [recycleBinCount, setRecycleBinCount] = useState(0)
  const [detailSkill, setDetailSkill] = useState<ManagedSkill | null>(null)
  const [tags, setTags] = useState<TagWithCountDto[]>([])
  const [selectedTagIds, setSelectedTagIds] = useState<number[]>([])
  const [includeUntagged, setIncludeUntagged] = useState(false)
  const [statusFilter, setStatusFilter] = useState<SkillStatusFilter>('all')
  const [selectedToolIds, setSelectedToolIds] = useState<string[]>([])
  const [tagEditorSkill, setTagEditorSkill] = useState<ManagedSkill | null>(null)
  const [pendingRenameTag, setPendingRenameTag] = useState<TagWithCountDto | null>(null)
  const [pendingDeleteTag, setPendingDeleteTag] = useState<TagWithCountDto | null>(null)
  const [pendingSyncTargetChange, setPendingSyncTargetChange] = useState<{
    toolId: string
    checked: boolean
    affected: string[]
    shared: string[]
  } | null>(null)
  const [addModalTab, setAddModalTab] = useState<'local' | 'git'>('git')
  const [addModalTagIds, setAddModalTagIds] = useState<number[]>([])
  const [exploreFilter, setExploreFilter] = useState('')
  const [searchResults, setSearchResults] = useState<OnlineSkillDto[]>([])
  const [searchLoading, setSearchLoading] = useState(false)
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [autoSelectSkillName, setAutoSelectSkillName] = useState<string | null>(null)
  const [scopeModalSkill, setScopeModalSkill] = useState<ManagedSkill | null>(null)
  const [recentProjects, setRecentProjects] = useState<string[]>([])
  const [installScope, setInstallScope] = useState<InstallScope>('global')
  const [installProjects, setInstallProjects] = useState<string[]>([])
  const installProjectsRef = useRef<string[]>([])
  const installProjectsSaveSequenceRef = useRef(0)
  const [skillScopeState, setSkillScopeState] = useState<SkillScopeState>({})
  const [bulkMode, setBulkMode] = useState(false)
  const [bulkSelectedIds, setBulkSelectedIds] = useState<string[]>([])
  const [bulkUpdateResult, setBulkUpdateResult] = useState<BulkUpdateResult | null>(null)
  const [bulkUpdating, setBulkUpdating] = useState(false)
  const bulkUpdateRunRef = useRef<{ cancelled: boolean } | null>(null)
  const [showBulkSyncModal, setShowBulkSyncModal] = useState(false)
  const [showBulkDeleteModal, setShowBulkDeleteModal] = useState(false)
  const [showBulkTagsModal, setShowBulkTagsModal] = useState(false)
  const [bulkSyncToolIds, setBulkSyncToolIds] = useState<string[]>([])

  const isTauri =
    typeof window !== 'undefined' &&
    Boolean(
      (window as { __TAURI__?: unknown }).__TAURI__ ||
        (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__,
    )

  useEffect(() => {
    try {
      window.localStorage.setItem(skillViewModeStorageKey, skillViewMode)
    } catch {
      // ignore storage failures
    }
  }, [skillViewMode])

  useEffect(() => {
    try {
      window.localStorage.setItem(sidebarCollapsedStorageKey, String(sidebarCollapsed))
    } catch {
      // ignore storage failures
    }
  }, [sidebarCollapsed])

  useEffect(() => {
    if (!isTauri) return
    let active = true
    void import('@tauri-apps/api/app')
      .then(({ getVersion }) => getVersion())
      .then((version) => {
        if (active) setAppVersion(version)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [isTauri])

  const invokeTauri = useCallback(
    async <T,>(command: string, args?: Record<string, unknown>) => {
      if (!isTauri) {
        throw new Error('Tauri API is not available')
      }
      const { invoke } = await import('@tauri-apps/api/core')
      return invoke<T>(command, args)
    },
    [isTauri],
  )
  const checkSources = useCallback<CheckSources>(async (checkId, skillIds, onProgress) => {
    const { Channel } = await import('@tauri-apps/api/core')
    const channel = new Channel<ContentCheckProgress>()
    channel.onmessage = onProgress
    return invokeTauri<ContentCheckRunResult>('workspace_content_check', {
      checkId, skillIds, onProgress: channel,
    })
  }, [invokeTauri])
  const refreshRecycleBinCount = useCallback(async () => {
    if (!isTauri) return
    try {
      const items = await invokeTauri<RecycleBinItem[]>('get_recycle_bin_items')
      setRecycleBinCount(items.length)
    } catch {
      // The recycle bin page reports load errors when the user opens it.
    }
  }, [invokeTauri, isTauri])

  useEffect(() => { void refreshRecycleBinCount() }, [refreshRecycleBinCount])

  const openSourceConflict = useCallback((path: string) => {
    setSourceConflictPath(path)
    setSourceConflictDialogPath(path)
  }, [])

  useEffect(() => {
    if (isTauri) void invokeTauri('set_tray_language', { language }).catch(error => console.warn('Tray language could not be updated', error))
  }, [invokeTauri, isTauri, language])

  const formatErrorMessage = useCallback(
    (raw: string) => {
      if (raw.includes('CANCELLED|')) {
        return '' // Silently ignore cancelled operations
      }
      if (raw.startsWith('CENTRAL_SKILL_MANAGED|')) {
        return t('errors.centralSkillManaged', { path: raw.slice('CENTRAL_SKILL_MANAGED|'.length) })
      }
      if (raw.startsWith('CENTRAL_SKILL_UNMANAGED|')) {
        return t('errors.centralSkillUnmanaged', { path: raw.slice('CENTRAL_SKILL_UNMANAGED|'.length) })
      }
      if (raw.includes('skill already exists in central repo')) {
        // Extract skill name from path like: skill already exists in central repo: "/path/to/react-best-practices"
        const pathMatch = raw.match(/central repo:\s*"?([^"]+)"?/)
        if (pathMatch) {
          const skillName = pathMatch[1].split(/[\\/]/).pop() ?? ''
          if (skillName) {
            return t('errors.skillExistsInHubNamed', { name: skillName })
          }
        }
        return t('errors.skillExistsInHub')
      }
      if (raw === 'GIT_LFS_ERROR') return t('errors.gitLfsFailed')
      if (raw.startsWith('TARGET_EXISTS|')) {
        return t('errors.targetExists')
      }
      if (raw.startsWith('TOOL_NOT_INSTALLED|')) {
        return t('errors.toolNotInstalled')
      }
      if (raw.startsWith('TOOL_PATH_CHANGED|')) {
        const parts = raw.split('|')
        const tool = t(`tools.${parts[1]}`, { defaultValue: parts[1] ?? '' })
        return t('errors.toolPathChanged', { tool, path: parts[2] ?? '' })
      }
      if (raw.startsWith('TOOL_NOT_WRITABLE|')) {
        const parts = raw.split('|')
        return t('errors.toolNotWritable', { tool: parts[1] ?? '', path: parts[2] ?? '' })
      }
      if (raw.startsWith('SKILL_TARGET_OVERLAPS_SOURCE|')) {
        const path = raw.split('|')[1] ?? ''
        return t('errors.targetOverlapsSource', { path })
      }
      if (raw.startsWith('DELETE_TARGET_MODIFIED|')) {
        return t('errors.deleteTargetModified', { path: raw.slice('DELETE_TARGET_MODIFIED|'.length) })
      }
      if (raw.startsWith('SKILL_SOURCE_TARGET_DIFFERS|')) {
        const path = raw.slice('SKILL_SOURCE_TARGET_DIFFERS|'.length)
        return t('errors.sourceTargetDiffers', { path })
      }
      if (raw.startsWith('TARGET_MODIFIED|')) {
        const path = raw.slice('TARGET_MODIFIED|'.length)
        return t('errors.targetModified', { path })
      }
      if (raw.startsWith('UPDATE_HELD_BACK|')) {
        return t('gitInstall.heldBack')
      }
      if (raw.startsWith('UPDATE_IN_PROGRESS|')) {
        return t('errors.updateInProgress')
      }
      if (isOperationBusyError(raw)) return t('updatesWorkflow.operationBusy')
      if (raw.startsWith('CENTRAL_MODIFIED|')) {
        const path = raw.slice('CENTRAL_MODIFIED|'.length)
        return t('errors.centralModified', { path })
      }
      if (raw.startsWith('ROLLBACK_CONFLICT|')) {
        try {
          const detail = JSON.parse(raw.slice('ROLLBACK_CONFLICT|'.length)) as {
            target?: string
            recovery?: string
          }
          return t('errors.rollbackConflict', {
            target: detail.target ?? '',
            recovery: detail.recovery ?? '',
          })
        } catch {
          return t('errors.rollbackConflictUnknown')
        }
      }
      if (raw.startsWith('PROJECT_SCOPE_UNSUPPORTED|')) {
        const tool = raw.split('|')[1] ?? ''
        return t('projectSync.unsupportedTool', { tool })
      }
      if (raw.includes('未在该仓库中发现可导入的 Skills')) {
        return t('errors.noSkillsFoundInRepo')
      }
      return raw
    },
    [t],
  )
  const showActionErrors = useCallback(
    (errors: { title: string; message: string }[]) => {
      if (errors.length === 0) return
      const sourceConflict = errors.find(item => item.message.startsWith('SKILL_SOURCE_TARGET_DIFFERS|'))
      if (sourceConflict) openSourceConflict(sourceConflict.message.slice('SKILL_SOURCE_TARGET_DIFFERS|'.length))
      const otherErrors = errors.filter(item => item.message !== sourceConflict?.message)
      if (otherErrors.length === 0) return
      if (otherErrors.every(item => isOperationBusyError(item.message))) {
        setError(otherErrors[0].message)
        return
      }
      const head = otherErrors[0]
      const more =
        otherErrors.length > 1
          ? t('errors.moreCount', { count: otherErrors.length - 1 })
          : ''
      const message = formatErrorMessage(head.message)
      if (!message) return
      toast.error(head.title, {
        description: `${message}${more}`,
        duration: 3200,
      })
    },
    [formatErrorMessage, openSourceConflict, t],
  )
  const formatRelative = (ms: number | null | undefined) => {
    if (!ms) return t('relative.empty')
    const diff = Date.now() - ms
    if (diff < 0) return t('relative.empty')
    const minutes = Math.floor(diff / 60000)
    if (minutes < 1) return t('relative.justNow')
    if (minutes < 60) {
      return t('relative.minutesAgo', { minutes })
    }
    const hours = Math.floor(minutes / 60)
    if (hours < 24) {
      return t('relative.hoursAgo', { hours })
    }
    const days = Math.floor(hours / 24)
    return t('relative.daysAgo', { days })
  }

  const getSkillSourceLabel = (skill: ManagedSkill) => {
    if (hasUnboundLocalSource(skill)) return t('deviceSync.unboundSource')
    const key = skill.source_type.toLowerCase()
    if (key.includes('git') && skill.source_ref) {
      return skill.source_ref
    }
    return skill.source_ref?.trim() || skill.central_path
  }

  const getGithubInfo = (url: string | null | undefined) => {
    if (!url) return null
    const normalized = url.replace(/^git\+/, '')
    try {
      const parsed = new URL(normalized)
      if (!parsed.hostname.includes('github.com')) return null
      const parts = parsed.pathname.split('/').filter(Boolean)
      const owner = parts[0]
      const repo = parts[1]?.replace(/\.git$/, '')
      if (!owner || !repo) return null
      return {
        label: `${owner}/${repo}`,
        href: `https://github.com/${owner}/${repo}`,
      }
    } catch {
      const match = normalized.match(/github\.com\/([^/]+)\/([^/#?]+)/i)
      if (!match) return null
      const owner = match[1]
      const repo = match[2].replace(/\.git$/, '')
      return {
        label: `${owner}/${repo}`,
        href: `https://github.com/${owner}/${repo}`,
      }
    }
  }

  const loadPlan = useCallback(async (showLoading = true) => {
    if (showLoading) {
      setLoading(true)
      setLoadingStartAt(Date.now())
    }
    setError(null)
    try {
      const result = await invokeTauri<OnboardingPlan>('get_onboarding_plan')
      setPlan(result)
      const defaultSelected: Record<string, boolean> = {}
      const defaultChoice: Record<string, string> = {}
      result.groups.forEach((group) => {
        defaultSelected[group.name] = true
        const first = group.variants[0]
        if (first) {
          defaultChoice[group.name] = first.path
        }
      })
      setSelected(defaultSelected)
      setVariantChoice(defaultChoice)
      return result
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      return null
    } finally {
      if (showLoading) {
        setLoading(false)
        setLoadingStartAt(null)
      }
    }
  }, [invokeTauri])

  const loadDiscoveryScanSettings = useCallback(async () => {
    if (!isTauri) return null
    try {
      const result = await invokeTauri<DiscoveryScanSettingsDto>(
        'get_discovery_scan_settings',
      )
      setDiscoveryScanSettings(result)
      return result
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      return null
    }
  }, [invokeTauri, isTauri])

  const skillsReadSequence = useRef(0)
  const tagsReadSequence = useRef(0)
  const readManagedSkills = useCallback(async () => {
    const sequence = ++skillsReadSequence.current
    try {
      const result = await invokeTauri<ManagedSkill[]>('get_managed_skills')
      if (sequence !== skillsReadSequence.current) return
      setManagedSkills(result)
      setSourceConflictPath(current => current && result.some(skill => skill.source_ref === current) ? current : null)
      setManagedSkillsReady(true)
      setDetailSkill(current => current ? result.find(skill => skill.id === current.id) ?? null : null)
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      return false
    }
  }, [invokeTauri])

  const loadManagedSkills = useCallback(async () => {
    await readManagedSkills()
  }, [readManagedSkills])

  const reloadAfterContentUpdate = useCallback(async () => {
    if (await readManagedSkills() === false) throw new Error('Managed Skills reload failed')
  }, [readManagedSkills])

  const loadTags = useCallback(async () => {
    const sequence = ++tagsReadSequence.current
    try {
      const result = await invokeTauri<TagWithCountDto[]>('get_tags')
      if (sequence !== tagsReadSequence.current) return
      setTags(result)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [invokeTauri])

  const handleDeviceSyncSkillsChanged = useCallback(async () => {
    await Promise.all([loadManagedSkills(), loadTags()])
  }, [loadManagedSkills, loadTags])

  const refreshLibrary = useCallback(() => {
    if (isTauri) void Promise.all([loadManagedSkills(), loadTags()])
  }, [isTauri, loadManagedSkills, loadTags])

  useEffect(() => {
    if (activeView === 'myskills' || (activeView === 'manage' && managementTab === 'tags')) refreshLibrary()
  }, [activeView, managementTab, refreshLibrary])

  useEffect(() => {
    window.addEventListener('focus', refreshLibrary)
    return () => window.removeEventListener('focus', refreshLibrary)
  }, [refreshLibrary])

  useEffect(() => {
    if (typeof window === 'undefined') return
    try {
      const raw = window.localStorage.getItem(skillScopeStorageKey)
      if (raw) {
        setSkillScopeState(JSON.parse(raw) as SkillScopeState)
      }
    } catch {
      setSkillScopeState({})
    }
  }, [skillScopeStorageKey])

  useEffect(() => {
    if (typeof window === 'undefined') return
    try {
      window.localStorage.setItem(
        skillScopeStorageKey,
        JSON.stringify(skillScopeState),
      )
    } catch {
      // ignore storage failures
    }
  }, [skillScopeState, skillScopeStorageKey])

  useEffect(() => {
    if (!isTauri) return
    invokeTauri<string[]>('get_recent_projects')
      .then((projects) => setRecentProjects(projects))
      .catch(() => {})
  }, [invokeTauri, isTauri])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const stored = window.localStorage.getItem(themeStorageKey)
    if (stored === 'light' || stored === 'dark' || stored === 'system') {
      setThemePreference(stored)
    }
  }, [themeStorageKey])

  useEffect(() => {
    if (typeof window === 'undefined') return
    if (language !== 'en' && language !== 'zh' && language !== 'ko') return
    try {
      window.localStorage.setItem(languageStorageKey, language)
    } catch {
      // ignore storage failures
    }
  }, [language, languageStorageKey])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const update = () => {
      setSystemTheme(media.matches ? 'dark' : 'light')
    }
    update()
    if (media.addEventListener) {
      media.addEventListener('change', update)
    } else {
      media.addListener(update)
    }
    return () => {
      if (media.removeEventListener) {
        media.removeEventListener('change', update)
      } else {
        media.removeListener(update)
      }
    }
  }, [])

  useEffect(() => {
    if (typeof document === 'undefined') return
    const resolvedTheme =
      themePreference === 'system' ? systemTheme : themePreference
    document.documentElement.dataset.theme = resolvedTheme
    document.documentElement.style.colorScheme = resolvedTheme
    try {
      window.localStorage.setItem(themeStorageKey, themePreference)
    } catch {
      // ignore storage failures
    }
  }, [systemTheme, themePreference, themeStorageKey])

  useEffect(() => {
    if (!isTauri) return
    invokeTauri<string>('get_central_repo_path')
      .then((path) => setStoragePath(path))
      .catch((err) => {
        setError(err instanceof Error ? err.message : String(err))
      })
  }, [isTauri, invokeTauri])

  useEffect(() => {
    if (!isTauri) return
    invokeTauri<number>('get_git_cache_cleanup_days')
      .then((days) => setGitCacheCleanupDays(days))
      .catch((err) => {
        setError(err instanceof Error ? err.message : String(err))
      })
  }, [isTauri, invokeTauri])

  useEffect(() => {
    if (!isTauri) return
    invokeTauri<number>('get_git_cache_ttl_secs')
      .then((secs) => setGitCacheTtlSecs(secs))
      .catch((err) => {
        setError(err instanceof Error ? err.message : String(err))
      })
  }, [isTauri, invokeTauri])

  useEffect(() => {
    if (!isTauri) return
    invokeTauri<GithubTokenStatusDto>('get_github_token_status')
      .then((status) => {
        dispatchGithubToken({ type: 'status_loaded', hasToken: status.has_token })
      })
      .catch((err) => {
        setError(githubTokenStatusErrorMessage(err))
      })
  }, [isTauri, invokeTauri])

  useEffect(() => {
    if (!isTauri) return
    invokeTauri<GithubProxyConfigDto>('get_github_proxy_config')
      .then((config) => setGithubProxyConfig(config))
      .catch((err) => {
        setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => setGithubProxyConfigLoaded(true))
  }, [isTauri, invokeTauri])

  const autoUpdateConfigSequence = useRef(0)
  const updatesOpen = activeView === 'manage' && managementTab === 'updates'
  useEffect(() => {
    if (!isTauri || (!updatesOpen && autoUpdateConfigSequence.current > 0)) return
    const sequence = ++autoUpdateConfigSequence.current
    invokeTauri<AutoUpdateConfigDto>('get_auto_update_config')
      .then((config) => {
        if (sequence === autoUpdateConfigSequence.current) setAutoUpdateConfig(config)
      })
      .catch((err) => {
        if (sequence === autoUpdateConfigSequence.current) setError(err instanceof Error ? err.message : String(err))
      })
  }, [isTauri, invokeTauri, updatesOpen])

  useEffect(() => {
    if (!isTauri) return
    invokeTauri<ToolConfigDto>('get_tool_config')
      .then((config) => setToolConfig(config))
      .catch((err) => {
        setError(err instanceof Error ? err.message : String(err))
      })
  }, [isTauri, invokeTauri])

  useEffect(() => {
    void loadDiscoveryScanSettings()
  }, [loadDiscoveryScanSettings])

  useEffect(() => {
    if (isTauri) {
      void loadPlan(false)
    }
  }, [isTauri, loadPlan])

  const handleDismissUpdate = useCallback(() => {
    setShowAppUpdateModal(false)
  }, [])

  const handleOpenUpdate = useCallback(() => {
    if (updateAvailableVersion) setShowAppUpdateModal(true)
  }, [updateAvailableVersion])

  const handleRestartApp = useCallback(async () => {
    try {
      const { relaunch } = await import('@tauri-apps/plugin-process')
      await relaunch()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err), { duration: 3200 })
    }
  }, [])

  const handleDismissUpdateForever = useCallback(() => {
    if (updateAvailableVersion) {
      localStorage.setItem('skills-ignored-update-version', updateAvailableVersion)
    }
    updateObjRef.current = null
    setShowAppUpdateModal(false)
    setUpdateAvailableVersion(null)
    setUpdateBody(null)
  }, [updateAvailableVersion])

  useEffect(() => {
    if (!successToastMessage) return
    toast.success(successToastMessage, { duration: 1800 })
    setSuccessToastMessage(null)
  }, [successToastMessage])

  const readAutoUpdateStatus = useCallback(
    () => invokeTauri<AutoUpdateRuntimeDto>('get_auto_update_runtime'),
    [invokeTauri],
  )
  const showBusyNotice = useCallback(async (message: string) => {
    const runtime = await readAutoUpdateStatus().catch(() => null)
    const id = 'skills-operation-busy'
    if (runtime?.last_status !== 'running') {
      toast.info(formatErrorMessage(message), { id, duration: 3800, description: undefined, action: undefined })
      return
    }
    const { completed, total } = getAutoUpdateCheckProgress(runtime)
    const name = runtime.progress?.running?.name
    toast.info(total > 0
      ? t('autoUpdateBusyProgress', { completed, total })
      : t('updatesLayout.currentRun'), {
      id,
      duration: 6000,
      descriptionClassName: 'whitespace-pre-line',
      description: [name && t('autoUpdateBusyItem', { name }), t('autoUpdateBusyRetry')].filter(Boolean).join('\n'),
      action: {
        label: t('autoUpdateViewProgress'),
        onClick: () => navigateWorkspace(() => openManagementTab('updates')),
      },
    })
  }, [formatErrorMessage, navigateWorkspace, openManagementTab, readAutoUpdateStatus, t])

  useEffect(() => {
    if (!error) return
    if (isOperationBusyError(error)) {
      void showBusyNotice(error)
    } else if (error.startsWith('SKILL_SOURCE_TARGET_DIFFERS|')) {
      openSourceConflict(error.slice('SKILL_SOURCE_TARGET_DIFFERS|'.length))
    } else {
      const msg = formatErrorMessage(error)
      if (msg) toast.error(msg, { duration: 2600 })
    }
    setError(null)
    setActionMessage(null)
  }, [error, formatErrorMessage, openSourceConflict, showBusyNotice])

  const toolInfos = useMemo(() => toolStatus?.tools ?? [], [toolStatus])
  const enabledToolInfos = useMemo(
    () => toolInfos.filter((info) => info.enabled),
    [toolInfos],
  )

  const tools: ToolOption[] = useMemo(() => {
    return enabledToolInfos.map((info) => ({
      id: info.key,
      // Prefer i18n label if present; fallback to backend label.
      label: t(`tools.${info.key}`, { defaultValue: info.label }),
      avatar: info.avatar,
      supports_project_scope: info.supports_project_scope,
    }))
  }, [t, enabledToolInfos])

  const toolLabelById = useMemo(() => {
    const out: Record<string, string> = {}
    for (const tool of tools) out[tool.id] = tool.label
    return out
  }, [tools])

  const sharedToolIdsByToolId = useMemo(() => {
    // toolId -> all toolIds that share the same skills_dir.
    const byDir: Record<string, string[]> = {}
    for (const info of enabledToolInfos) {
      const dir = info.skills_dir
      if (!byDir[dir]) byDir[dir] = []
      byDir[dir].push(info.key)
    }
    const out: Record<string, string[]> = {}
    for (const dir of Object.keys(byDir)) {
      const ids = byDir[dir]
      if (ids.length <= 1) continue
      for (const id of ids) out[id] = ids
    }
    return out
  }, [enabledToolInfos])

  const sharedProjectToolIdsByToolId = useMemo(() => {
    const byDir: Record<string, string[]> = {}
    for (const info of enabledToolInfos) {
      const dir = info.project_skills_dir
      if (!byDir[dir]) byDir[dir] = []
      byDir[dir].push(info.key)
    }
    const out: Record<string, string[]> = {}
    for (const ids of Object.values(byDir)) {
      if (ids.length <= 1) continue
      for (const id of ids) out[id] = ids
    }
    return out
  }, [enabledToolInfos])

  const uniqueToolIdsBySkillsDir = useCallback(
    (toolIds: string[]) => {
      // Preserve UI order (tools array order), de-dupe by skills_dir.
      const wanted = new Set(toolIds)
      const seen = new Set<string>()
      const out: string[] = []
      for (const tool of enabledToolInfos) {
        if (!wanted.has(tool.key)) continue
        if (seen.has(tool.skills_dir)) continue
        seen.add(tool.skills_dir)
        out.push(tool.key)
      }
      return out
    },
    [enabledToolInfos],
  )

  const uniqueToolIdsByProjectSkillsDir = useCallback(
    (toolIds: string[]) => {
      const wanted = new Set(toolIds)
      const seen = new Set<string>()
      const out: string[] = []
      for (const tool of enabledToolInfos) {
        if (!wanted.has(tool.key)) continue
        if (seen.has(tool.project_skills_dir)) continue
        seen.add(tool.project_skills_dir)
        out.push(tool.key)
      }
      return out
    },
    [enabledToolInfos],
  )

  const installedToolIds = useMemo(
    () => toolStatus?.installed ?? [],
    [toolStatus],
  )
  const isInstalled = useCallback(
    (id: string) => installedToolIds.includes(id),
    [installedToolIds],
  )
  const collectionInstall = useCollectionInstallLink(isTauri, invokeTauri, () => setShowAddModal(false))

  const installedTools = useMemo(
    () => tools.filter((tool) => installedToolIds.includes(tool.id)),
    [tools, installedToolIds],
  )
  const workspaceProjects = useMemo(() => [...new Set([...recentProjects, ...managedSkills.flatMap(skill => skill.targets.map(target => target.project_path).filter((path): path is string => Boolean(path)))])], [recentProjects, managedSkills])
  const toolSupportsProjectScope = useCallback(
    (toolId: string) =>
      tools.find((tool) => tool.id === toolId)?.supports_project_scope ?? true,
    [tools],
  )

  const installedProjectToolIds = useMemo(
    () => installedToolIds.filter((toolId) => toolSupportsProjectScope(toolId)),
    [installedToolIds, toolSupportsProjectScope],
  )

  const syncInstalledSkill = useCallback(
    async (
      created: InstallResultDto,
    ): Promise<{ title: string; message: string }[]> => {
      const toolIds = selectInstallToolIds(
        tools,
        syncTargets,
        installedToolIds,
        installScope,
        uniqueToolIdsBySkillsDir,
        uniqueToolIdsByProjectSkillsDir,
      )
      const jobs = buildInstallSyncJobs(
        toolIds,
        installScope,
        installProjects,
      )

      if (jobs.length === 0) {
        return [
          {
            title: t('errors.unsyncedTitle', { name: created.name }),
            message:
              installScope === 'project' &&
              normalizeProjectPaths(installProjects).length === 0
                ? t('projectSync.projectRequired')
                : t('errors.noSyncTargets'),
          },
        ]
      }

      const collectedErrors: { title: string; message: string }[] = []
      for (let index = 0; index < jobs.length; index++) {
        const job = jobs[index]
        const toolLabel = toolLabelById[job.toolId] ?? job.toolId
        setActionMessage(
          t('actions.syncStep', {
            index: index + 1,
            total: jobs.length,
            name: created.name,
            tool: toolLabel,
          }),
        )
        try {
          await invokeTauri('sync_skill_to_tool', {
            sourcePath: created.central_path,
            skillId: created.skill_id,
            tool: job.toolId,
            name: created.name,
            scope: job.scope,
            ...(job.scope === 'project'
              ? { projectPath: job.projectPath }
              : {}),
            overwriteIfSameContent: true,
          })
        } catch (err) {
          collectedErrors.push({
            title: t('errors.syncFailedTitle', {
              name: created.name,
              tool: toolLabel,
            }),
            message: err instanceof Error ? err.message : String(err),
          })
        }
      }

      return collectedErrors
    },
    [
      installProjects,
      installScope,
      installedToolIds,
      invokeTauri,
      syncTargets,
      t,
      toolLabelById,
      tools,
      uniqueToolIdsBySkillsDir,
      uniqueToolIdsByProjectSkillsDir,
    ],
  )

  const resetInstallScope = useCallback(() => {
    setInstallScope('global')
    installProjectsRef.current = []
    installProjectsSaveSequenceRef.current += 1
    setInstallProjects([])
  }, [])

  const getSkillProjects = useCallback(
    (skill: ManagedSkill) => {
      const projects = new Set<string>()
      for (const target of skill.targets) {
        if ((target.scope ?? 'global') === 'project' && target.project_path) {
          projects.add(target.project_path)
        }
      }
      return Array.from(projects)
    },
    [],
  )

  const getSkillScope = useCallback(
    (skill: ManagedSkill): 'global' | 'project' => {
      const hasGlobalTarget = skill.targets.some(
        (target) => (target.scope ?? 'global') === 'global',
      )
      const hasProjectTarget = skill.targets.some(
        (target) => (target.scope ?? 'global') === 'project',
      )
      if (hasGlobalTarget && !hasProjectTarget) return 'global'
      if (hasProjectTarget && !hasGlobalTarget) return 'project'
      const stored = skillScopeState[skill.id]?.scope
      if (stored === 'global' || stored === 'project') return stored
      return hasProjectTarget ? 'project' : 'global'
    },
    [skillScopeState],
  )

  const { visibleSkills, filterTags, filterUntaggedCount, statusCounts, toolCounts, bulkSelectedSkills } = useMemo(
    () => getSkillsView({
      managedSkills, tags, scopeFilter, searchQuery, selectedTagIds,
      includeUntagged, sortBy, bulkSelectedIds, getSkillScope, issuesOnly, projectPath: projectFilter,
      statusFilter, selectedToolIds,
    }),
    [managedSkills, tags, scopeFilter, searchQuery, selectedTagIds,
      includeUntagged, sortBy, bulkSelectedIds, getSkillScope, issuesOnly, projectFilter,
      statusFilter, selectedToolIds],
  )
  const hasListFilters = issuesOnly || scopeFilter !== 'all' || searchQuery.trim() !== '' ||
    selectedTagIds.length > 0 || includeUntagged || statusFilter !== 'all' || selectedToolIds.length > 0
  const untaggedCount = useMemo(
    () => managedSkills.filter((skill) => skill.tags.length === 0).length,
    [managedSkills],
  )

  const bulkSelectedNames = useMemo(
    () => bulkSelectedSkills.map((skill) => skill.name),
    [bulkSelectedSkills],
  )
  const bulkHasDisabledSelected = useMemo(
    () => bulkSelectedSkills.some((skill) => skill.enabled === false),
    [bulkSelectedSkills],
  )
  const bulkShouldEnable = useMemo(
    () =>
      bulkSelectedSkills.length > 0 &&
      bulkSelectedSkills.every((skill) => skill.enabled === false),
    [bulkSelectedSkills],
  )
  const bulkUpdatableSkills = useMemo(
    () => bulkSelectedSkills.filter(skill => skill.enabled !== false && !hasUnboundLocalSource(skill)),
    [bulkSelectedSkills],
  )
  const allVisibleBulkSelected = useMemo(() => {
    if (visibleSkills.length === 0) return false
    const selectedSet = new Set(bulkSelectedIds)
    return visibleSkills.every((skill) => selectedSet.has(skill.id))
  }, [bulkSelectedIds, visibleSkills])

  useEffect(() => {
    const existingIds = new Set(managedSkills.map((skill) => skill.id))
    setBulkSelectedIds((current) => current.filter((id) => existingIds.has(id)))
  }, [managedSkills])

  const [storagePath, setStoragePath] = useState<string>(t('notAvailable'))
  const [pendingStoragePathChange, setPendingStoragePathChange] =
    useState<StoragePathChangePreview | null>(null)
  const [storagePathChanging, setStoragePathChanging] = useState(false)
  const [gitCacheCleanupDays, setGitCacheCleanupDays] = useState<number>(30)
  const [gitCacheTtlSecs, setGitCacheTtlSecs] = useState<number>(60)
  const [githubToken, dispatchGithubToken] = useReducer(
    githubTokenSettingsReducer,
    false,
    initialGithubTokenSettingsState,
  )
  const [githubProxyConfig, setGithubProxyConfig] =
    useState<GithubProxyConfigDto>({
      enabled: false,
      port: 7890,
      url: '',
      auto_detected: false,
    })
  const [githubProxyConfigLoaded, setGithubProxyConfigLoaded] = useState(false)
  const [autoUpdateConfig, setAutoUpdateConfig] =
    useState<AutoUpdateConfigDto | null>(null)
  const [autoUpdateSaving, setAutoUpdateSaving] = useState(false)
  const [autoUpdateTriggering, setAutoUpdateTriggering] = useState(false)
  const updaterProxyOptions = useMemo(
    () => buildUpdaterProxyOptions(githubProxyConfig.enabled, githubProxyConfig.url),
    [githubProxyConfig.enabled, githubProxyConfig.url],
  )

  useEffect(() => {
    if (!isTauri || !githubProxyConfigLoaded) return
    let cancelled = false
    const ignoredVersion = localStorage.getItem('skills-ignored-update-version')
    setUpdateChecking(true)
    void import('@tauri-apps/plugin-updater')
      .then(({ check }) => check(updaterProxyOptions))
      .then(async (update) => {
        if (cancelled) return
        if (update && update.version !== ignoredVersion) {
          updateObjRef.current = update
          setUpdateAvailableVersion(update.version)
          setUpdateDone(false)
          try {
            const body = await invokeTauri<string | null>('get_github_release_notes', {
              version: update.version,
            })
            if (cancelled) return
            setUpdateBody(body ?? update.body ?? null)
          } catch {
            if (cancelled) return
            setUpdateBody(update.body ?? null)
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setUpdateChecking(false)
      })
    return () => {
      cancelled = true
    }
  }, [githubProxyConfigLoaded, invokeTauri, isTauri, updaterProxyOptions])

  const handleUpdateNow = useCallback(async () => {
    const update = updateObjRef.current
    if (!update) return
    setUpdateInstalling(true)
    try {
      await update.downloadAndInstall(
        undefined,
        updaterProxyOptions as UpdaterDownloadOptions | undefined,
      )
      setUpdateInstalling(false)
      setUpdateDone(true)
    } catch (err) {
      setUpdateInstalling(false)
      toast.error(err instanceof Error ? err.message : String(err), { duration: 3200 })
    }
  }, [updaterProxyOptions])

  const receiveAutoUpdateStatus = useCallback((runtime: AutoUpdateRuntimeDto) => {
    setAutoUpdateConfig((current) => current ? { ...current, ...runtime } : current)
  }, [])
  useSkillStatusRefresh(
    isTauri,
    readAutoUpdateStatus,
    receiveAutoUpdateStatus,
    loadManagedSkills,
  )

  const handlePickStoragePath = useCallback(async () => {
    try {
      if (!isTauri) {
        throw new Error(t('errors.notTauri'))
      }
      const { open } = await import('@tauri-apps/plugin-dialog')
      const selected = await open({
        directory: true,
        multiple: false,
        title: t('selectStoragePath'),
      })
      if (!selected || Array.isArray(selected)) return
      const preview = await invokeTauri<StoragePathChangePreview>(
        'preview_central_repo_path_change',
        { path: selected },
      )
      if (requiresStorageMigrationConfirmation(preview)) {
        setPendingStoragePathChange(preview)
        return
      }
      const newPath = await invokeTauri<string>('set_central_repo_path', {
        path: selected,
        confirmed: true,
      })
      setStoragePath(newPath)
      await loadManagedSkills()
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err)
      const parts = raw.split('|')
      setError(
        raw.startsWith('UNSAFE_STORAGE_PATH|')
          ? t(`storageMigration.errors.${parts[1] ?? 'unknown'}`, {
              path: parts[2] ?? '',
            })
          : raw,
      )
    }
  }, [invokeTauri, isTauri, loadManagedSkills, t])

  const handleConfirmStoragePathChange = useCallback(async () => {
    if (!pendingStoragePathChange || storagePathChanging) return
    setStoragePathChanging(true)
    setError(null)
    try {
      const newPath = await invokeTauri<string>('set_central_repo_path', {
        path: pendingStoragePathChange.new_path,
        confirmed: true,
      })
      setStoragePath(newPath)
      setPendingStoragePathChange(null)
      await loadManagedSkills()
      setSuccessToastMessage(t('storageMigration.success'))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setStoragePathChanging(false)
    }
  }, [
    invokeTauri,
    loadManagedSkills,
    pendingStoragePathChange,
    storagePathChanging,
    t,
  ])
  const handleGitCacheCleanupDaysChange = useCallback(
    async (nextDays: number) => {
      const normalized = Math.max(0, Math.min(nextDays, 3650))
      setGitCacheCleanupDays(normalized)
      if (!isTauri) return
      try {
        const updated = await invokeTauri<number>('set_git_cache_cleanup_days', {
          days: normalized,
        })
        setGitCacheCleanupDays(updated)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    },
    [invokeTauri, isTauri],
  )
  const handleGitCacheTtlSecsChange = useCallback(
    async (nextSecs: number) => {
      const normalized = Math.max(0, Math.min(nextSecs, 3600))
      setGitCacheTtlSecs(normalized)
      if (!isTauri) return
      try {
        const updated = await invokeTauri<number>('set_git_cache_ttl_secs', {
          secs: normalized,
        })
        setGitCacheTtlSecs(updated)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    },
    [invokeTauri, isTauri],
  )
  const handleGithubTokenDraftChange = useCallback((draft: string) => {
    dispatchGithubToken({ type: 'draft_changed', draft })
  }, [])
  const handleGithubTokenSave = useCallback(async () => {
    const request = buildGithubTokenSaveRequest(githubToken.draft)
    if (!request) return
    if (!isTauri) {
      dispatchGithubToken({ type: 'save_succeeded' })
      return
    }
    try {
      await invokeTauri('set_github_token', request)
      dispatchGithubToken({ type: 'save_succeeded' })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [githubToken.draft, invokeTauri, isTauri])
  const handleGithubTokenRemove = useCallback(async () => {
    if (!isTauri) {
      dispatchGithubToken({ type: 'remove_succeeded' })
      return
    }
    try {
      await invokeTauri('set_github_token', { token: '' })
      dispatchGithubToken({ type: 'remove_succeeded' })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [invokeTauri, isTauri])
  const handleGithubProxyConfigChange = useCallback(
    async (enabled: boolean, port: number) => {
      const normalizedPort = Math.max(1, Math.min(Math.round(port), 65535))
      setGithubProxyConfig((prev) => ({
        ...prev,
        enabled,
        port: normalizedPort,
        url: enabled ? `http://127.0.0.1:${normalizedPort}` : '',
        auto_detected: false,
      }))
      if (!isTauri) return
      try {
        const saved = await invokeTauri<GithubProxyConfigDto>(
          'set_github_proxy_config',
          {
            enabled,
            port: normalizedPort,
          },
        )
        setGithubProxyConfig(saved)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
        void invokeTauri<GithubProxyConfigDto>('get_github_proxy_config')
          .then((config) => setGithubProxyConfig(config))
          .catch(() => {})
      }
    },
    [invokeTauri, isTauri],
  )
  const handleToolConfigChange = useCallback(
    async (nextConfig: ToolConfigDto) => {
      setToolConfig(nextConfig)
      if (!isTauri) return true
      try {
        const saved = await invokeTauri<ToolConfigDto>('set_tool_config', {
          config: nextConfig,
        })
        setToolConfig(saved)
        const status = await invokeTauri<ToolStatusDto>('get_tool_status')
        setToolStatus(status)
        setSyncTargets((prev) => {
          const installed = new Set(status.installed)
          const next: Record<string, boolean> = {}
          for (const info of status.tools) {
            next[info.key] = Boolean(prev[info.key]) && installed.has(info.key)
          }
          return next
        })
        toast.success(t('toolManagement.saved'), { duration: 1600 })
        return true
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
        try {
          const [config, status] = await Promise.all([
            invokeTauri<ToolConfigDto>('get_tool_config'),
            invokeTauri<ToolStatusDto>('get_tool_status'),
          ])
          setToolConfig(config)
          setToolStatus(status)
        } catch {
          // Preserve the original save error.
        }
        return false
      }
    },
    [invokeTauri, isTauri, t],
  )
  const handleAutoUpdateConfigChange = useCallback(
    async (
      enabled: boolean,
      schedule: {
        scheduleType: 'interval' | 'daily'
        intervalValue: number
        intervalUnit: 'minutes' | 'hours'
        dailyTime: string
      },
    ) => {
      const normalizedIntervalValue = schedule.intervalUnit === 'minutes'
        ? Math.max(15, Math.min(schedule.intervalValue, 24 * 30 * 60))
        : Math.max(1, Math.min(schedule.intervalValue, 24 * 30))
      const normalizedDailyTime = /^\d{2}:\d{2}$/.test(schedule.dailyTime)
        ? schedule.dailyTime
        : '03:00'
      const normalizedIntervalHours = schedule.scheduleType === 'daily'
        ? 24
        : schedule.intervalUnit === 'minutes'
          ? Math.max(1, Math.ceil(normalizedIntervalValue / 60))
          : normalizedIntervalValue
      const previousEnabled = autoUpdateConfig?.enabled
      if (!isTauri) setAutoUpdateConfig((prev) => ({
        enabled,
        interval_hours: normalizedIntervalHours,
        schedule_type: schedule.scheduleType,
        interval_value: normalizedIntervalValue,
        interval_unit: schedule.intervalUnit,
        daily_time: normalizedDailyTime,
        local_skill_count: prev?.local_skill_count ?? 0,
        protected_local_skill_count: prev?.protected_local_skill_count ?? 0,
        task_registered: prev?.task_registered ?? false,
        task_status_detail: prev?.task_status_detail ?? '',
        last_run_at: prev?.last_run_at ?? null,
        last_started_at: prev?.last_started_at ?? null,
        last_finished_at: prev?.last_finished_at ?? null,
        last_status: prev?.last_status ?? null,
        last_error: prev?.last_error ?? null,
        last_checked: prev?.last_checked ?? 0,
        last_unchanged: prev?.last_unchanged ?? 0,
        last_updated: prev?.last_updated ?? 0,
        last_failed: prev?.last_failed ?? 0,
        progress: prev?.progress ?? {
          total: 0,
          succeeded: [],
          failed: [],
          running: null,
          pending: [],
        },
      }))
      if (!isTauri || autoUpdateSaving) return
      ++autoUpdateConfigSequence.current
      setAutoUpdateSaving(true)
      try {
        const updated = await invokeTauri<AutoUpdateConfigDto>(
          'set_auto_update_config',
          {
            enabled,
            intervalHours: normalizedIntervalHours,
            scheduleType: schedule.scheduleType,
            intervalValue: normalizedIntervalValue,
            intervalUnit: schedule.intervalUnit,
            dailyTime: normalizedDailyTime,
          },
        )
        ++autoUpdateConfigSequence.current
        setAutoUpdateConfig(updated)
        if (updated.task_registered !== enabled) {
          setError(t(enabled ? 'autoUpdateTaskNeedsAttentionHint' : 'autoUpdateTaskUnexpectedHint'))
        } else {
          setSuccessToastMessage(t(getAutoUpdateToastKey(previousEnabled, enabled)))
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
        await invokeTauri<AutoUpdateConfigDto>('get_auto_update_config')
          .then((config) => setAutoUpdateConfig(config))
          .catch(() => {})
      } finally {
        setAutoUpdateSaving(false)
      }
    },
    [autoUpdateConfig?.enabled, autoUpdateSaving, invokeTauri, isTauri, t],
  )
  const handleTriggerAutoUpdateTaskNow = useCallback(async () => {
    if (!isTauri || autoUpdateTriggering) return
    const triggeredAt = Date.now()
    setAutoUpdateTriggering(true)
    setError(null)
    setAutoUpdateConfig((prev) => prev ? {
      ...prev,
      last_run_at: triggeredAt,
      last_started_at: triggeredAt,
      last_finished_at: null,
      last_status: 'running',
      last_error: null,
      ...getAutoUpdateRunningReset(),
      progress: {
        total: 0,
        succeeded: [],
        failed: [],
        running: null,
        pending: [],
      },
    } : prev)
    try {
      await invokeTauri('trigger_auto_update_task_now_cmd')
      setSuccessToastMessage(t('autoUpdateTaskTriggered'))
      let sawRunning = false
      for (let attempt = 0; attempt < 30; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 2000))
        const latestRuntime = await invokeTauri<AutoUpdateRuntimeDto>(
          'get_auto_update_runtime',
        )
        if (latestRuntime.last_status === 'running') {
          sawRunning = true
        }
        const keepWaiting = shouldKeepWaitingForTriggeredAutoUpdate(
          latestRuntime,
          triggeredAt,
          sawRunning,
        )
        if (keepWaiting && latestRuntime.last_status !== 'running') {
          continue
        }
        receiveAutoUpdateStatus(latestRuntime)
        if (!keepWaiting) {
          await loadManagedSkills()
          break
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setAutoUpdateTriggering(false)
    }
  }, [autoUpdateTriggering, invokeTauri, isTauri, loadManagedSkills, receiveAutoUpdateStatus, t])
  const handleClearGitCacheNow = useCallback(async (): Promise<boolean> => {
    if (!isTauri) {
      setError(t('errors.notTauri'))
      return false
    }
    try {
      const removed = await invokeTauri<number>('clear_git_cache_now')
      setSuccessToastMessage(t('status.gitCacheCleared', { count: removed }))
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      return false
    }
  }, [invokeTauri, isTauri, t])
  const handlePickLocalPath = useCallback(async () => {
    try {
      if (!isTauri) {
        throw new Error(t('errors.notTauri'))
      }
      const { open } = await import('@tauri-apps/plugin-dialog')
      const selected = await open({
        directory: true,
        multiple: false,
        title: t('selectLocalFolder'),
      })
      if (!selected || Array.isArray(selected)) return
      setLocalPath(selected)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }, [isTauri, t])
  const pendingDeleteSkill = useMemo(
    () => managedSkills.find((skill) => skill.id === pendingDeleteId) ?? null,
    [managedSkills, pendingDeleteId],
  )
  const newlyInstalledToolsText = useMemo(() => {
    if (!toolStatus || toolStatus.newly_installed.length === 0) return ''
    return toolStatus.newly_installed
      .map((id) => tools.find((t) => t.id === id)?.label ?? id)
      .join('、')
  }, [toolStatus, tools])

  const handleOpenSettings = useCallback(() => {
    setFocusAiManagement(false)
    setShowAddModal(false)
    setActiveView('settings')
  }, [])

  const handleOpenDiscoveryScanSettings = useCallback(() => {
    setShowDiscoveryScanModal(true)
    void loadDiscoveryScanSettings()
  }, [loadDiscoveryScanSettings])

  const handleCloseDiscoveryScanSettings = useCallback(() => {
    if (!discoveryScanSaving) setShowDiscoveryScanModal(false)
  }, [discoveryScanSaving])

  const handleSaveDiscoveryScanSettings = useCallback(
    async (disabledSourceKeys: string[]) => {
      if (!isTauri) return
      setDiscoveryScanSaving(true)
      try {
        const saved = await invokeTauri<DiscoveryScanSettingsDto>(
          'set_discovery_scan_config',
          {
            config: { disabled_source_keys: disabledSourceKeys },
          },
        )
        setDiscoveryScanSettings(saved)
        await loadPlan(false)
        setShowDiscoveryScanModal(false)
        toast.success(t('discoveryScan.saved'), { duration: 1600 })
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setDiscoveryScanSaving(false)
      }
    },
    [invokeTauri, isTauri, loadPlan, t],
  )

  const handleViewChange = useCallback(
    (view: 'myskills' | 'presets' | 'explore' | 'manage' | 'device-sync' | 'recycle-bin') => {
      setShowAddModal(false)
      setActiveView(view)
      if (view === 'presets') { setWorkspaceIntent(undefined); setWorkspaceKey(k => k + 1) }
      if (view !== 'myskills') {
        setBulkMode(false)
        setBulkSelectedIds([])
        setShowBulkSyncModal(false)
        setShowBulkDeleteModal(false)
        setShowBulkTagsModal(false)
      }
      if (view === 'manage') {
        setManagementTab('tags')
      }
      if (view === 'myskills') {
        if (activeView === view) refreshLibrary()
        setDetailSkill(null)
      }
    },
    [activeView, refreshLibrary],
  )

  const handleOpenDetail = useCallback((skill: ManagedSkill) => {
    setBulkMode(false)
    setBulkSelectedIds([])
    setDetailSkill(skill)
    setActiveView('detail')
  }, [])

  const handleBackToList = useCallback(() => {
    setDetailSkill(null)
    setActiveView('myskills')
  }, [])

  const handleExploreFilterChange = useCallback(
    (value: string) => {
      setExploreFilter(value)
      if (searchTimerRef.current) {
        clearTimeout(searchTimerRef.current)
        searchTimerRef.current = null
      }
      if (value.trim().length < 2) {
        setSearchResults([])
        setSearchLoading(false)
        return
      }
      setSearchLoading(true)
      searchTimerRef.current = setTimeout(async () => {
        try {
          const results = await invokeTauri<OnlineSkillDto[]>(
            'search_skills_online',
            { query: value.trim(), limit: 20 },
          )
          setSearchResults(results)
        } catch {
          toast.error(t('searchError'))
          setSearchResults([])
        } finally {
          setSearchLoading(false)
        }
      }, 500)
    },
    [invokeTauri, t],
  )


  const handleOpenAdd = useCallback((tab: 'git' | 'local' = 'git') => {
    setGitDetectionError(null)
    setGitCandidatesRepoUrl('')
    setLocalCandidatesBasePath('')
    setPendingSyncTargetChange(null)
    resetInstallScope()
    setAddModalTab(tab)
    setShowAddModal(true)
    setAddModalTagIds([])
  }, [resetInstallScope])

  const applySelectedAddModalTags = useCallback(
    async (skillId: string, skillName: string) => {
      if (addModalTagIds.length === 0) return
      try {
        await invokeTauri('set_skill_tags', {
          skillId,
          tagIds: addModalTagIds,
        })
      } catch {
        toast.error(t('tagsApplyFailed', { name: skillName }))
      }
    },
    [addModalTagIds, invokeTauri, t],
  )

  const sourceDetectionRequest = useRef(0)
  const handleCancelLoading = useCallback(() => {
    if (bulkUpdateRunRef.current) {
      bulkUpdateRunRef.current.cancelled = true
      setActionMessage(t('bulk.updateCancelling'))
      return
    }
    sourceDetectionRequest.current += 1
    void invokeTauri('cancel_current_operation').catch(() => {})
    setLoading(false)
    setLoadingStartAt(null)
    setActionMessage(null)
  }, [invokeTauri, t])

  const handleCloseAdd = useCallback(() => {
    if (!loading) {
      setGitDetectionError(null)
      setShowAddModal(false)
      setAddModalTagIds([])
      resetInstallScope()
    }
  }, [loading, resetInstallScope])

  const handleCloseImport = useCallback(() => {
    if (!loading) setShowImportModal(false)
  }, [loading])

  const handleCloseSettings = useCallback(() => {
    setActiveView('myskills')
  }, [])

  const handleThemeChange = useCallback(
    (nextTheme: 'system' | 'light' | 'dark') => {
      setThemePreference(nextTheme)
    },
    [],
  )

  const handleCloseNewTools = useCallback(() => {
    if (!loading) setShowNewToolsModal(false)
  }, [loading])

  const handleCloseDelete = useCallback(() => {
    if (!loading) setPendingDeleteId(null)
  }, [loading])

  const handleCloseGitPick = useCallback(() => {
    if (!loading) setPendingSyncTargetChange(null)
    if (!loading) setShowGitPickModal(false)
  }, [loading])

  const handleCancelGitPick = useCallback(() => {
    if (loading) return
    setPendingSyncTargetChange(null)
    setShowGitPickModal(false)
    setShowAddModal(true)
  }, [loading])

  const handleCloseLocalPick = useCallback(() => {
    if (!loading) setPendingSyncTargetChange(null)
    if (!loading) setShowLocalPickModal(false)
  }, [loading])

  const handleCancelLocalPick = useCallback(() => {
    if (loading) return
    setPendingSyncTargetChange(null)
    setShowLocalPickModal(false)
    setShowAddModal(true)
  }, [loading])

  const handleSortChange = useCallback((value: 'updated' | 'name') => {
    setSortBy(value)
  }, [])

  const handleSearchChange = useCallback((value: string) => {
    setSearchQuery(value)
  }, [])

  const handleScopeFilterChange = useCallback(
    (value: 'all' | 'global' | 'project') => {
      setScopeFilter(value)
    },
    [],
  )

  const handleToggleAddModalTag = useCallback((tagId: number) => {
    setAddModalTagIds((current) =>
      current.includes(tagId)
        ? current.filter((id) => id !== tagId)
        : [...current, tagId],
    )
  }, [])

  const handleToggleTagFilter = useCallback((tagId: number) => {
    setSelectedTagIds((current) =>
      current.includes(tagId)
        ? current.filter((id) => id !== tagId)
        : [...current, tagId],
    )
  }, [])

  const handleToggleUntaggedFilter = useCallback(() => {
    setIncludeUntagged((current) => !current)
  }, [])

  const handleClearTagFilters = useCallback(() => {
    setSelectedTagIds([])
    setIncludeUntagged(false)
  }, [])

  const handleToggleToolFilter = useCallback((toolId: string) => {
    setSelectedToolIds((current) =>
      current.includes(toolId)
        ? current.filter((id) => id !== toolId)
        : [...current, toolId],
    )
  }, [])

  const handleClearSkillFilters = useCallback(() => {
    setStatusFilter('all')
    setSelectedToolIds([])
  }, [])

  const handleOpenTagsPage = useCallback(() => {
    if (activeView === 'manage' && managementTab === 'tags') refreshLibrary()
    setManagementTab('tags')
    setActiveView('manage')
  }, [activeView, managementTab, refreshLibrary])

  const handleClearListFilters = useCallback(() => {
    setIssuesOnly(false)
    setScopeFilter('all')
    setProjectFilter('')
    setSearchQuery('')
    setSelectedTagIds([])
    setIncludeUntagged(false)
    setStatusFilter('all')
    setSelectedToolIds([])
  }, [])

  const handleReviewUntagged = useCallback(() => {
    setScopeFilter('all')
    setProjectFilter('')
    setSearchQuery('')
    setSelectedTagIds([])
    setIncludeUntagged(true)
    setStatusFilter('all')
    setSelectedToolIds([])
    setActiveView('myskills')
  }, [])

  const handleViewTag = useCallback((tagId: number) => {
    handleClearListFilters()
    setSelectedTagIds([tagId])
    setActiveView('myskills')
  }, [handleClearListFilters])

  const handleToggleBulkMode = useCallback(() => {
    setBulkMode((current) => {
      const next = !current
      if (!next) {
        setBulkSelectedIds([])
        setShowBulkSyncModal(false)
        setShowBulkDeleteModal(false)
        setShowBulkTagsModal(false)
      }
      return next
    })
  }, [])

  const handleToggleBulkSelection = useCallback((skillId: string) => {
    setBulkSelectedIds((current) =>
      current.includes(skillId)
        ? current.filter((id) => id !== skillId)
        : [...current, skillId],
    )
  }, [])

  const handleSelectVisibleSkills = useCallback(() => {
    setBulkMode(true)
    setBulkSelectedIds((current) => {
      const visibleIds = visibleSkills.map((skill) => skill.id)
      const visibleSet = new Set(visibleIds)
      const allVisibleSelected =
        visibleIds.length > 0 && visibleIds.every((id) => current.includes(id))
      if (allVisibleSelected) {
        return current.filter((id) => !visibleSet.has(id))
      }
      return Array.from(new Set([...current, ...visibleIds]))
    })
  }, [visibleSkills])

  const handleOpenBulkSync = useCallback(() => {
    if (bulkSelectedSkills.length === 0) return
    if (bulkSelectedSkills.some((skill) => skill.enabled === false)) {
      toast.error(t('bulk.enableBeforeSync'))
      return
    }
    const installedToolSet = new Set(installedToolIds)
    const selectedToolSet = new Set<string>()
    for (const skill of bulkSelectedSkills) {
      const skillScope = getSkillScope(skill)
      for (const target of skill.targets) {
        if ((target.scope ?? 'global') !== skillScope) continue
        if (!installedToolSet.has(target.tool)) continue
        selectedToolSet.add(target.tool)
      }
    }
    setBulkSyncToolIds(
      installedTools
        .map((tool) => tool.id)
        .filter((toolId) => selectedToolSet.has(toolId)),
    )
    setShowBulkSyncModal(true)
  }, [
    bulkSelectedSkills,
    getSkillScope,
    installedToolIds,
    installedTools,
    t,
  ])

  const handleToggleBulkSyncTool = useCallback((toolId: string) => {
    setBulkSyncToolIds((current) =>
      current.includes(toolId)
        ? current.filter((id) => id !== toolId)
        : [...current, toolId],
    )
  }, [])

  const handleCloseBulkSync = useCallback(() => {
    if (!loading) setShowBulkSyncModal(false)
  }, [loading])

  const handleOpenBulkDelete = useCallback(() => {
    if (bulkSelectedSkills.length === 0) return
    setShowBulkDeleteModal(true)
  }, [bulkSelectedSkills.length])

  const handleCloseBulkDelete = useCallback(() => {
    if (!loading) setShowBulkDeleteModal(false)
  }, [loading])

  const handleOpenBulkTags = useCallback(() => {
    if (bulkSelectedSkills.length === 0) return
    setShowBulkTagsModal(true)
  }, [bulkSelectedSkills.length])

  const handleCloseBulkTags = useCallback(() => {
    if (!loading) setShowBulkTagsModal(false)
  }, [loading])

  const handleConfirmBulkTags = useCallback(
    async (addTagIds: number[], removeTagIds: number[]) => {
      if (bulkSelectedSkills.length === 0) return
      if (addTagIds.length === 0 && removeTagIds.length === 0) return

      const addSet = new Set(addTagIds)
      const removeSet = new Set(removeTagIds)
      const errors: { title: string; message: string }[] = []
      setLoading(true)
      setLoadingStartAt(Date.now())
      setError(null)
      try {
        for (let index = 0; index < bulkSelectedSkills.length; index++) {
          const skill = bulkSelectedSkills[index]
          setActionMessage(
            t('bulk.tagsProgress', {
              current: index + 1,
              total: bulkSelectedSkills.length,
              name: skill.name,
            }),
          )
          const nextTagIds = new Set<number>()
          for (const tag of skill.tags) {
            if (!removeSet.has(tag.id)) nextTagIds.add(tag.id)
          }
          for (const tagId of addSet) nextTagIds.add(tagId)

          try {
            await invokeTauri('set_skill_tags', {
              skillId: skill.id,
              tagIds: Array.from(nextTagIds),
            })
          } catch (err) {
            errors.push({
              title: t('bulk.tagsFailedTitle', { name: skill.name }),
              message: err instanceof Error ? err.message : String(err),
            })
          }
        }

        await loadManagedSkills()
        await loadTags()
        setShowBulkTagsModal(false)
        if (errors.length > 0) {
          showActionErrors(errors)
        } else {
          setBulkSelectedIds([])
          setBulkMode(false)
          setSuccessToastMessage(
            t('bulk.tagsSuccess', { count: bulkSelectedSkills.length }),
          )
        }
      } finally {
        setLoading(false)
        setLoadingStartAt(null)
        setActionMessage(null)
      }
    },
    [
      bulkSelectedSkills,
      invokeTauri,
      loadManagedSkills,
      loadTags,
      showActionErrors,
      t,
    ],
  )

  const restoreSkillSavedTargets = useCallback(
    async (skill: ManagedSkill) => {
      const errors: { title: string; message: string }[] = []
      const seen = new Set<string>()
      for (const target of skill.targets) {
        const scope = target.scope === 'project' ? 'project' : 'global'
        const projectPath = target.project_path ?? undefined
        const key = `${target.tool}|${scope}|${projectPath ?? ''}`
        if (seen.has(key)) continue
        seen.add(key)

        const tool = tools.find((tool) => tool.id === target.tool)
        if (!tool) continue
        if (scope === 'global' && !installedToolIds.includes(target.tool)) continue
        if (scope === 'project') {
          if (!projectPath) continue
          if (!toolSupportsProjectScope(target.tool)) continue
        }

        try {
          await invokeTauri('sync_skill_to_tool', {
            sourcePath: skill.central_path,
            skillId: skill.id,
            tool: target.tool,
            name: skill.name,
            overwriteIfSameContent: true,
            scope,
            ...(scope === 'project' ? { projectPath } : {}),
          })
        } catch (err) {
          errors.push({
            title: t('errors.syncFailedTitle', { name: skill.name, tool: tool.label }),
            message: err instanceof Error ? err.message : String(err),
          })
        }
      }
      return errors
    },
    [installedToolIds, invokeTauri, toolSupportsProjectScope, tools, t],
  )

  const handleToggleSkillEnabled = useCallback(
    async (skill: ManagedSkill) => {
      const nextEnabled = skill.enabled === false
      setLoading(true)
      setLoadingStartAt(Date.now())
      setError(null)
      setActionMessage(
        nextEnabled
          ? t('bulk.enableProgress', { current: 1, total: 1, name: skill.name })
          : t('bulk.disableProgress', { current: 1, total: 1, name: skill.name }),
      )
      try {
        await invokeTauri('set_skill_enabled', {
          skillId: skill.id,
          enabled: nextEnabled,
        })
        const errors = nextEnabled ? await restoreSkillSavedTargets(skill) : []
        if (errors.length > 0) {
          showActionErrors(errors)
        } else {
          setSuccessToastMessage(
            nextEnabled
              ? t('skillEnabled', { name: skill.name })
              : t('skillDisabled', { name: skill.name }),
          )
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        await loadManagedSkills()
        setLoading(false)
        setLoadingStartAt(null)
        setActionMessage(null)
      }
    },
    [invokeTauri, loadManagedSkills, restoreSkillSavedTargets, showActionErrors, t],
  )

  const handleToggleBulkEnabled = useCallback(async () => {
    if (bulkSelectedSkills.length === 0) return
    const nextEnabled = bulkShouldEnable
    const affectedSkills = bulkSelectedSkills.filter(
      (skill) => (skill.enabled !== false) !== nextEnabled,
    )
    if (affectedSkills.length === 0) return

    const errors: { title: string; message: string }[] = []
    setLoading(true)
    setLoadingStartAt(Date.now())
    setError(null)
    try {
      for (let index = 0; index < affectedSkills.length; index++) {
        const skill = affectedSkills[index]
        setActionMessage(
          nextEnabled
            ? t('bulk.enableProgress', {
                current: index + 1,
                total: affectedSkills.length,
                name: skill.name,
              })
            : t('bulk.disableProgress', {
                current: index + 1,
                total: affectedSkills.length,
                name: skill.name,
              }),
        )
        try {
          await invokeTauri('set_skill_enabled', {
            skillId: skill.id,
            enabled: nextEnabled,
          })
          if (nextEnabled) {
            errors.push(...(await restoreSkillSavedTargets(skill)))
          }
        } catch (err) {
          errors.push({
            title: nextEnabled
              ? t('bulk.enableFailedTitle', { name: skill.name })
              : t('bulk.disableFailedTitle', { name: skill.name }),
            message: err instanceof Error ? err.message : String(err),
          })
        }
      }
      await loadManagedSkills()
      if (errors.length > 0) {
        showActionErrors(errors)
      } else {
        setBulkSelectedIds([])
        setBulkMode(false)
        setSuccessToastMessage(
          nextEnabled
            ? t('bulk.enableSuccess', { count: affectedSkills.length })
            : t('bulk.disableSuccess', { count: affectedSkills.length }),
        )
      }
    } finally {
      setLoading(false)
      setLoadingStartAt(null)
      setActionMessage(null)
    }
  }, [
    bulkSelectedSkills,
    bulkShouldEnable,
    invokeTauri,
    loadManagedSkills,
    restoreSkillSavedTargets,
    showActionErrors,
    t,
  ])

  const handleConfirmBulkSync = useCallback(async () => {
    if (bulkSelectedSkills.length === 0) return

    const errors: { title: string; message: string }[] = []
    setLoading(true)
    setLoadingStartAt(Date.now())
    setError(null)
    try {
      let completed = 0
      const selectedBaseToolSet = new Set(bulkSyncToolIds)
      const total = Math.max(1, bulkSelectedSkills.length * installedToolIds.length)
      for (const skill of bulkSelectedSkills) {
        const skillScope = getSkillScope(skill)
        const projects = getSkillProjects(skill)
        const sharedByToolId =
          skillScope === 'project'
            ? sharedProjectToolIdsByToolId
            : sharedToolIdsByToolId
        const selectedToolSet = new Set<string>()
        for (const toolId of selectedBaseToolSet) {
          const shared = sharedByToolId[toolId] ?? [toolId]
          for (const id of shared) selectedToolSet.add(id)
        }

        const activeInstalledToolIds =
          skillScope === 'project' ? installedProjectToolIds : installedToolIds

        const targetsToRemove = skill.targets.filter(
          (target) =>
            (target.scope ?? 'global') === skillScope &&
            activeInstalledToolIds.includes(target.tool) &&
            !selectedToolSet.has(target.tool),
        )

        const seenRemoveKeys = new Set<string>()
        for (const target of targetsToRemove) {
          const key = `${target.tool}|${target.scope}|${target.project_path ?? ''}`
          if (seenRemoveKeys.has(key)) continue
          seenRemoveKeys.add(key)
          completed += 1
          const toolLabel = toolLabelById[target.tool] ?? target.tool
          setActionMessage(
            t('bulk.unsyncProgress', {
              current: Math.min(completed, total),
              total,
              name: skill.name,
              tool: toolLabel,
            }),
          )
          try {
            await invokeTauri('unsync_skill_from_tool', {
              skillId: skill.id,
              tool: target.tool,
              scope: skillScope,
              projectPath: target.project_path ?? undefined,
            })
          } catch (err) {
            errors.push({
              title: t('errors.syncFailedTitle', {
                name: skill.name,
                tool: toolLabel,
              }),
              message: err instanceof Error ? err.message : String(err),
            })
          }
        }

        for (const toolId of Array.from(selectedToolSet).filter((id) =>
          activeInstalledToolIds.includes(id),
        )) {
          completed += 1
          const toolLabel = toolLabelById[toolId] ?? toolId
          setActionMessage(
            t('bulk.syncProgress', {
              current: Math.min(completed, total),
              total,
              name: skill.name,
              tool: toolLabel,
            }),
          )
          try {
            if (skillScope === 'project') {
              if (!toolSupportsProjectScope(toolId)) {
                throw new Error(t('projectSync.unsupportedTool', { tool: toolLabel }))
              }
              if (projects.length === 0) {
                throw new Error(t('projectSync.noProjectsForSync'))
              }
              for (const projectPath of projects) {
                await invokeTauri('sync_skill_to_tool', {
                  sourcePath: skill.central_path,
                  skillId: skill.id,
                  tool: toolId,
                  name: skill.name,
                  overwriteIfSameContent: true,
                  scope: 'project',
                  projectPath,
                })
              }
            } else {
              await invokeTauri('sync_skill_to_tool', {
                sourcePath: skill.central_path,
                skillId: skill.id,
                tool: toolId,
                name: skill.name,
                overwriteIfSameContent: true,
                scope: 'global',
              })
            }
          } catch (err) {
            errors.push({
              title: t('errors.syncFailedTitle', {
                name: skill.name,
                tool: toolLabel,
              }),
              message: err instanceof Error ? err.message : String(err),
            })
          }
        }
      }
      await loadManagedSkills()
      setShowBulkSyncModal(false)
      setBulkSyncToolIds([])
      if (errors.length > 0) {
        showActionErrors(errors)
      } else {
        setBulkSelectedIds([])
        setBulkMode(false)
        setSuccessToastMessage(
          t('bulk.syncSuccess', {
            count: bulkSelectedSkills.length,
            tools: bulkSyncToolIds.length,
          }),
        )
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
      setLoadingStartAt(null)
      setActionMessage(null)
    }
  }, [
    bulkSelectedSkills,
    bulkSyncToolIds,
    getSkillProjects,
    getSkillScope,
    installedProjectToolIds,
    installedToolIds,
    invokeTauri,
    loadManagedSkills,
    sharedProjectToolIdsByToolId,
    sharedToolIdsByToolId,
    showActionErrors,
    t,
    toolLabelById,
    toolSupportsProjectScope,
  ])

  const handleConfirmBulkDelete = useCallback(async () => {
    if (bulkSelectedSkills.length === 0) return

    const errors: { title: string; message: string }[] = []
    setLoading(true)
    setLoadingStartAt(Date.now())
    setError(null)
    try {
      for (let index = 0; index < bulkSelectedSkills.length; index++) {
        const skill = bulkSelectedSkills[index]
        setActionMessage(
          t('bulk.deleteProgress', {
            current: index + 1,
            total: bulkSelectedSkills.length,
            name: skill.name,
          }),
        )
        try {
          await invokeTauri('delete_managed_skill', { skillId: skill.id })
        } catch (err) {
          errors.push({
            title: skill.name,
            message: err instanceof Error ? err.message : String(err),
          })
        }
      }
      await loadManagedSkills()
      await loadTags()
      await refreshRecycleBinCount()
      setShowBulkDeleteModal(false)
      if (errors.length > 0) {
        showActionErrors(errors)
      } else {
        setBulkSelectedIds([])
        setBulkMode(false)
        setSuccessToastMessage(
          t(bulkSelectedSkills.some(skill => skill.source_error === 'SKILL_ISSUE|centralMissing') ? 'bulk.deleteRecordsSuccess' : 'bulk.deleteSuccess', { count: bulkSelectedSkills.length }),
        )
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
      setLoadingStartAt(null)
      setActionMessage(null)
    }
  }, [
    bulkSelectedSkills,
    invokeTauri,
    loadManagedSkills,
    loadTags,
    refreshRecycleBinCount,
    showActionErrors,
    t,
  ])

  const handleCreateTag = useCallback(
    async (name: string) => {
      try {
        await invokeTauri('create_tag', { name })
        await loadTags()
        setSuccessToastMessage(t('tagCreated'))
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    },
    [invokeTauri, loadTags, t],
  )

  const handleRenameTag = useCallback(
    async (tagId: number, name: string) => {
      try {
        const renamed = await invokeTauri<{ id: number; name: string }>('rename_tag', {
          tagId,
          name,
        })
        setSelectedTagIds((current) =>
          current.includes(tagId) ? current.map((id) => (id === tagId ? renamed.id : id)) : current,
        )
        await loadManagedSkills()
        await loadTags()
        setPendingRenameTag(null)
        setSuccessToastMessage(t('tagRenamed'))
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      }
    },
    [invokeTauri, loadManagedSkills, loadTags, t],
  )

  const handleCloseRenameTag = useCallback(() => {
    if (!loading) setPendingRenameTag(null)
  }, [loading])

  const handleDeleteTag = useCallback((tag: TagWithCountDto) => {
    setPendingDeleteTag(tag)
  }, [])

  const handleCloseDeleteTag = useCallback(() => {
    if (!loading) setPendingDeleteTag(null)
  }, [loading])

  const handleConfirmDeleteTag = useCallback(async () => {
    if (!pendingDeleteTag) return
    try {
      setLoading(true)
      setLoadingStartAt(Date.now())
      setActionMessage(t('actions.deletingTag', { name: pendingDeleteTag.name }))
      await invokeTauri('delete_tag', { tagId: pendingDeleteTag.id })
      setSelectedTagIds((current) => current.filter((id) => id !== pendingDeleteTag.id))
      await loadManagedSkills()
      await loadTags()
      setPendingDeleteTag(null)
      setSuccessToastMessage(t('tagDeleted'))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
      setLoadingStartAt(null)
      setActionMessage(null)
    }
  }, [invokeTauri, loadManagedSkills, loadTags, pendingDeleteTag, t])

  const handleOpenEditTags = useCallback((skill: ManagedSkill) => {
    setTagEditorSkill(skill)
  }, [])

  const handleCloseEditTags = useCallback(() => {
    if (!loading) setTagEditorSkill(null)
  }, [loading])

  const handleSaveSkillTags = useCallback(
    async (skill: ManagedSkill, tagIds: number[]) => {
      try {
        setLoading(true)
        setLoadingStartAt(Date.now())
        setActionMessage(t('actions.updatingTags', { name: skill.name }))
        await invokeTauri('set_skill_tags', { skillId: skill.id, tagIds })
        await loadManagedSkills()
        await loadTags()
        setTagEditorSkill(null)
        setSuccessToastMessage(t('tagsUpdated'))
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setLoading(false)
        setLoadingStartAt(null)
        setActionMessage(null)
      }
    },
    [invokeTauri, loadManagedSkills, loadTags, t],
  )

  const applySyncTargetChange = useCallback(
    (checked: boolean, affected: string[], shared: string[]) => {
      setSyncTargets((prev) => {
        const next = { ...prev }
        for (const id of affected) next[id] = checked
        if (installScope === 'project') {
          for (const id of shared) {
            if (!toolSupportsProjectScope(id)) next[id] = false
          }
        }
        return next
      })
    },
    [installScope, toolSupportsProjectScope],
  )

  const handleSyncTargetChange = useCallback(
    (toolId: string, checked: boolean) => {
      const sharedByToolId =
        installScope === 'project'
          ? sharedProjectToolIdsByToolId
          : sharedToolIdsByToolId
      const shared = sharedByToolId[toolId] ?? [toolId]
      const affected =
        installScope === 'project'
          ? shared.filter(
              (id) => isInstalled(id) && toolSupportsProjectScope(id),
            )
          : shared
      if (affected.length > 1) {
        setPendingSyncTargetChange({ toolId, checked, affected, shared })
        return
      }
      applySyncTargetChange(checked, affected, shared)
    },
    [
      applySyncTargetChange,
      installScope,
      isInstalled,
      sharedProjectToolIdsByToolId,
      sharedToolIdsByToolId,
      toolSupportsProjectScope,
    ],
  )

  const handleSyncTargetChangeCancel = useCallback(() => {
    if (!loading) setPendingSyncTargetChange(null)
  }, [loading])

  const handleSyncTargetChangeConfirm = useCallback(() => {
    if (!pendingSyncTargetChange) return
    const { checked, affected, shared } = pendingSyncTargetChange
    setPendingSyncTargetChange(null)
    applySyncTargetChange(checked, affected, shared)
  }, [applySyncTargetChange, pendingSyncTargetChange])

  const pendingSyncTargetLabels = useMemo(() => {
    if (!pendingSyncTargetChange) return null
    const others = pendingSyncTargetChange.affected.filter(
      (id) => id !== pendingSyncTargetChange.toolId,
    )
    return {
      toolLabel:
        toolLabelById[pendingSyncTargetChange.toolId] ??
        pendingSyncTargetChange.toolId,
      otherLabels: others.map((id) => toolLabelById[id] ?? id).join(', '),
    }
  }, [pendingSyncTargetChange, toolLabelById])

  const handleInstallScopeChange = useCallback(
    (nextScope: InstallScope) => {
      setPendingSyncTargetChange(null)
      setInstallScope(nextScope)
      if (nextScope === 'project') {
        setSyncTargets((current) => {
          const filtered = filterTargetsForScope(
            current,
            installedTools,
            nextScope,
          )
          return normalizeProjectSharedTargets(
            filtered,
            installedTools,
            sharedProjectToolIdsByToolId,
          )
        })
      }
    },
    [installedTools, sharedProjectToolIdsByToolId],
  )

  const handleInstallProjectsChange = useCallback(
    async (nextProjects: SetStateAction<string[]>) => {
      const normalizedProjects = resolveProjectPathsUpdate(
        installProjectsRef.current,
        nextProjects,
      )
      const addedProjects = getAddedProjectPaths(
        installProjectsRef.current,
        normalizedProjects,
      )
      installProjectsRef.current = normalizedProjects
      setInstallProjects(normalizedProjects)
      if (addedProjects.length === 0) return

      const saveSequence = installProjectsSaveSequenceRef.current + 1
      installProjectsSaveSequenceRef.current = saveSequence
      try {
        let savedProjects: string[] | null = null
        for (const projectPath of addedProjects) {
          savedProjects = await invokeTauri<string[]>('save_recent_project', {
            projectPath,
          })
        }
        if (
          savedProjects &&
          isLatestSaveBatch(
            saveSequence,
            installProjectsSaveSequenceRef.current,
          )
        ) {
          setRecentProjects(savedProjects)
        }
      } catch (err) {
        if (
          isLatestSaveBatch(
            saveSequence,
            installProjectsSaveSequenceRef.current,
          )
        ) {
          setError(err instanceof Error ? err.message : String(err))
        }
      }
    },
    [invokeTauri],
  )

  const handleDeletePrompt = useCallback((skillId: string) => {
    setPendingDeleteId(skillId)
  }, [])

  const handleToggleGitCandidate = useCallback(
    (subpath: string, checked: boolean) => {
      setGitCandidateSelected((prev) => ({
        ...prev,
        [subpath]: checked,
      }))
    },
    [],
  )

  const handleToggleLocalCandidate = useCallback(
    (subpath: string, checked: boolean) => {
      setLocalCandidateSelected((prev) => ({
        ...prev,
        [subpath]: checked,
      }))
    },
    [],
  )

  const handleToggleGroup = useCallback((groupName: string, checked: boolean) => {
    setSelected((prev) => ({
      ...prev,
      [groupName]: checked,
    }))
  }, [])

  const handleSelectVariant = useCallback((groupName: string, path: string) => {
    setVariantChoice((prev) => ({
      ...prev,
      [groupName]: path,
    }))
  }, [])

  const handleReviewImport = useCallback(async () => {
    if (plan) {
      setShowImportModal(true)
      return
    }
    const result = await loadPlan()
    if (result) {
      setShowImportModal(true)
    }
  }, [loadPlan, plan])

  useEffect(() => {
    const load = async () => {
      if (!isTauri) return
      try {
        const status = await invokeTauri<ToolStatusDto>('get_tool_status')
        setToolStatus(status)

        // Default-select installed tools for sync targets if user hasn't toggled yet.
        setSyncTargets((prev) => {
          if (Object.keys(prev).length > 0) return prev
          const next: Record<string, boolean> = {}
          for (const t of status.tools) {
            next[t.key] = status.installed.includes(t.key)
          }
          return next
        })

        if (status.newly_installed.length > 0) {
          setShowNewToolsModal(true)
        }
      } catch (err) {
        // Non-fatal; app can still work without detection.
        console.warn(err)
      }
    }
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isTauri])

  const handleImport = async () => {
    if (!plan) return
    if (!plan.groups.some((group) => selected[group.name])) {
      setError(t('errors.selectAtLeastOneSkill'))
      return
    }
    setLoading(true)
    setLoadingStartAt(Date.now())
    setActionMessage(null)
    setError(null)
    try {
      const collectedErrors: { title: string; message: string }[] = []
      let successCount = 0
      let managedSkipCount = 0
      let sourceSkipCount = 0
      for (const group of plan.groups) {
        if (!selected[group.name]) continue
        const chosenPath = variantChoice[group.name] ?? group.variants[0]?.path
        if (!chosenPath) continue
        const chosenVariant = group.variants.find((v) => v.path === chosenPath)
        const chosenVariantTool = chosenVariant?.tool ?? null
        const chosenFingerprint = chosenVariant?.fingerprint ?? null

        let installResult: DiscoveredSkillImportResultDto

        try {
          setActionMessage(t('actions.importExisting', { name: group.name }))
          installResult = await invokeTauri<DiscoveredSkillImportResultDto>('import_existing_skill', {
            sourcePath: chosenPath,
            name: group.name,
          })
          if (installResult === null) {
            managedSkipCount += 1
            continue
          }
          successCount += 1
        } catch (err) {
          collectedErrors.push({
            title: t('errors.importFailedTitle', { name: group.name }),
            message: err instanceof Error ? err.message : String(err),
          })
          continue
        }

        const selectedInstalledIds = tools
          .filter((tool) => syncTargets[tool.id] && isInstalled(tool.id))
          .map((t) => t.id)
        const targets = uniqueToolIdsBySkillsDir(selectedInstalledIds)
          .map((id) => tools.find((t) => t.id === id))
          .filter(Boolean) as ToolOption[]
        for (const tool of targets) {
          setActionMessage(
            t('actions.syncing', { name: group.name, tool: tool.label }),
          )
          try {
            const sharedToolIds = sharedToolIdsByToolId[tool.id] ?? [tool.id]
            const hasSameContentVariant = Boolean(
              chosenFingerprint &&
                group.variants.some(
                  (variant) =>
                    sharedToolIds.includes(variant.tool) &&
                    variant.fingerprint === chosenFingerprint,
                ),
            )
            const overwrite = Boolean(
              (chosenVariantTool &&
                (chosenVariantTool === tool.id || sharedToolIds.includes(chosenVariantTool))) ||
                hasSameContentVariant,
            )
            await invokeTauri('sync_skill_to_tool', {
              sourcePath: installResult.central_path,
              skillId: installResult.skill_id,
              tool: tool.id,
              name: group.name,
              // 自动接管：来源目录或内容一致的已发现目录可安全替换为 Hub 管理的同步目标。
              overwrite,
              overwriteIfSameContent: true,
            })
          } catch (err) {
            const raw = err instanceof Error ? err.message : String(err)
            if (raw.startsWith('SKILL_TARGET_OVERLAPS_SOURCE|')) {
              sourceSkipCount += 1
              continue
            }
            if (raw.startsWith('TARGET_EXISTS|')) {
              const targetPath = raw.split('|')[1] ?? ''
              collectedErrors.push({
                title: t('errors.syncFailedTitle', {
                  name: group.name,
                  tool: tool.label,
                }),
                message: t('errors.syncTargetExistsMessage', {
                  path: targetPath,
                }),
              })
            } else {
              collectedErrors.push({
                title: t('errors.syncFailedTitle', {
                  name: group.name,
                  tool: tool.label,
                }),
                message: raw,
              })
            }
          }
        }
      }

      setActionMessage(t('status.importCompleted'))
      setActionMessage(null)
      await loadManagedSkills()
      await loadPlan()
      if (collectedErrors.length > 0) {
        showActionErrors(collectedErrors)
      } else if (successCount > 0 || managedSkipCount > 0) {
        setSuccessToastMessage(
          managedSkipCount > 0 || sourceSkipCount > 0
            ? t('status.importCompletedWithSkipped', {
                imported: successCount,
                managed: managedSkipCount,
                sources: sourceSkipCount,
              })
            : t('status.importCompleted'),
        )
      }
      setShowImportModal(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
      setLoadingStartAt(null)
    }
  }

  const handleCreateLocal = async () => {
    if (!localPath.trim()) {
      setError(t('errors.requireLocalPath'))
      return
    }
    const request = ++sourceDetectionRequest.current
    setLoading(true)
    setLoadingStartAt(Date.now())
    setError(null)
    setActionMessage(t('installFlow.detecting'))
    try {
      const basePath = localPath.trim()
      const candidates = await invokeTauri<LocalSkillCandidate[]>(
        'list_local_skills_cmd',
        { basePath },
      )
      if (request !== sourceDetectionRequest.current) return
      if (candidates.length === 0) {
        throw new Error(t('errors.noSkillsFoundLocal'))
      }
      setAddModalTab('local')
      setLocalCandidatesBasePath(basePath)
      setLocalInstallErrors([])
      setLocalCandidates(candidates)
      setLocalCandidateSelected(Object.fromEntries(candidates.map(c => [c.subpath, c.valid && (basePath === localCandidatesBasePath ? localCandidateSelected[c.subpath] ?? true : true)])))
      setShowAddModal(false)
      setShowLocalPickModal(true)
      setActionMessage(null)
    } catch (err) {
      if (request !== sourceDetectionRequest.current) return
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (request === sourceDetectionRequest.current) {
      setLoading(false)
      setLoadingStartAt(null)
      }
    }
  }

  const finishGitInstall = async (result: InstallResultDto) => {
    if (!result.action || result.action === 'installed') {
      await applySelectedAddModalTags(result.skill_id, result.name)
      return syncInstalledSkill(result)
    }
    return result.pending_targets?.length ? [{
      title: result.name,
      message: t('deviceSync.skillUpdatedToolsPending', {
        name: result.name, count: result.pending_targets.length,
      }),
    }] : []
  }

  const handleCreateGit = async () => {
    if (!gitUrl.trim()) {
      setError(t('errors.requireGitUrl'))
      return
    }
    const request = ++sourceDetectionRequest.current
    setLoading(true)
    setLoadingStartAt(Date.now())
    setError(null)
    setGitDetectionError(null)
    setActionMessage(t('installFlow.detecting'))
    try {
      const url = gitUrl.trim()
      const candidates = await invokeTauri<GitSkillCandidate[]>('list_git_skills_cmd', {
        repoUrl: url, name: gitName.trim() || undefined,
      })
      if (request !== sourceDetectionRequest.current) return
      if (candidates.length === 0) throw new Error(t('errors.noSkillsFoundWithHint'))
      let selected = candidates
      if (autoSelectSkillName) {
        const target = autoSelectSkillName.toLowerCase()
        const containMatches = candidates.filter((c) => {
          const name = c.name.toLowerCase()
          return target.includes(name) || name.includes(target)
        })
        const match = candidates.find((c) => c.name.toLowerCase() === target)
          ?? (containMatches.length === 1 ? containMatches[0] : undefined)
        if (match) selected = [match]
        setAutoSelectSkillName(null)
      }
      setAddModalTab('git')
      setGitCandidatesRepoUrl(url)
      setGitCandidates(candidates)
      setGitCandidateSelected(Object.fromEntries(candidates.map(c => [
        c.subpath, c.status !== 'conflict' && (url === gitCandidatesRepoUrl && !autoSelectSkillName ? gitCandidateSelected[c.subpath] ?? selected.includes(c) : selected.includes(c)),
      ])))
      setShowAddModal(false)
      setShowGitPickModal(true)
    } catch (err) {
      if (request !== sourceDetectionRequest.current) return
      const message = err instanceof Error ? err.message : String(err)
      if (!message.includes('CANCELLED|')) {
        setGitDetectionError(message)
        setAddModalTab('git')
        setShowAddModal(true)
      }
    } finally {
      if (request === sourceDetectionRequest.current) {
      setActionMessage(null)
      setLoading(false)
      setLoadingStartAt(null)
      }
    }
  }

  const [exploreInstallTrigger, setExploreInstallTrigger] = useState(0)
  const exploreInstallUrlRef = useRef<string | null>(null)

  const handleExploreInstall = useCallback(
    (sourceUrl: string, skillName?: string) => {
      resetInstallScope()
      setGitUrl(sourceUrl)
      if (skillName) setAutoSelectSkillName(skillName)
      if (toolStatus) {
        const targets: Record<string, boolean> = {}
        for (const id of toolStatus.installed) {
          targets[id] = true
        }
        setSyncTargets(targets)
      }
      exploreInstallUrlRef.current = sourceUrl
      setExploreInstallTrigger((n) => n + 1)
    },
    [resetInstallScope, toolStatus],
  )

  useEffect(() => {
    if (exploreInstallTrigger > 0 && exploreInstallUrlRef.current && !loading) {
      exploreInstallUrlRef.current = null
      void handleCreateGit()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exploreInstallTrigger])

  const handleInstallSelectedLocalCandidates = async (subpaths: string[]) => {
    setLocalInstallErrors([])
    const requestedSubpaths = new Set(subpaths)
    const selected = localCandidates.filter(
      (c) => c.valid && localCandidateSelected[c.subpath] && requestedSubpaths.has(c.subpath),
    )
    if (selected.length === 0) {
      setError(t('errors.selectAtLeastOneSkill'))
      return
    }
    if (selected.length > 1 && localName.trim()) {
      setError(t('errors.multiSelectNoCustomName'))
      return
    }
    if (selected.length > 1) {
      const seen = new Set<string>()
      const dup = selected.find((c) => {
        if (seen.has(c.name)) return true
        seen.add(c.name)
        return false
      })
      if (dup) {
        setError(t('errors.duplicateSelectedSkills', { name: dup.name }))
        return
      }
    }
    const desiredName =
      selected.length === 1 && localName.trim()
        ? localName.trim()
        : selected[0].name
    const existing = managedSkills.find(skill => selected.some(candidate =>
      skill.name.toLowerCase() === (selected.length === 1 ? desiredName : candidate.name).toLowerCase(),
    ))
    if (existing) {
      setLocalInstallErrors([t('errors.centralSkillManaged', { path: existing.central_path })])
      return
    }

    setLoading(true)
    setLoadingStartAt(Date.now())
    setError(null)
    try {
      let installedCount = 0
      const collectedErrors: { title: string; message: string }[] = []
      for (let i = 0; i < selected.length; i++) {
        const candidate = selected[i]
        setActionMessage(
          t('actions.importStep', {
            index: i + 1,
            total: selected.length,
            name: candidate.name,
          }),
        )
        try {
          const created = await invokeTauri<InstallResultDto>(
            'install_local_selection',
            {
              basePath: localCandidatesBasePath,
              subpath: candidate.subpath,
              name: localName.trim() || undefined,
            },
          )
          installedCount += 1
          await applySelectedAddModalTags(created.skill_id, created.name)
          const syncErrors = await syncInstalledSkill(created)
          collectedErrors.push(...syncErrors)
        } catch (err) {
          const raw = err instanceof Error ? err.message : String(err)
          collectedErrors.push({
            title: t('errors.importFailedTitle', { name: candidate.name }),
            message: raw,
          })
        }
      }

      setLocalInstallErrors(collectedErrors.map(error => error.message))
      if (installedCount === 0 && collectedErrors.length > 0) {
        setActionMessage(null)
        return
      }
      setShowLocalPickModal(false)
      setLocalCandidates([])
      setLocalCandidateSelected({})
      setLocalCandidatesBasePath('')
      setLocalPath('')
      setLocalName('')
      setActionMessage(t('status.selectedSkillsInstalled'))
      setSuccessToastMessage(t('status.selectedSkillsInstalled'))
      setActionMessage(null)
      resetInstallScope()
      setShowAddModal(false)
      await loadManagedSkills()
      await loadTags()
      if (collectedErrors.length > 0) showActionErrors(collectedErrors)
    } finally {
      setLoading(false)
      setLoadingStartAt(null)
    }
  }

  const handleInstallSelectedCandidates = async (subpaths: string[]) => {
    const requestedSubpaths = new Set(subpaths)
    const selected = gitCandidates.filter(
      (c) => c.status !== 'conflict' && gitCandidateSelected[c.subpath] && requestedSubpaths.has(c.subpath),
    )
    if (selected.length === 0) {
      setError(t('errors.selectAtLeastOneSkill'))
      return
    }
    if (selected.length > 1 && gitName.trim()) {
      setError(t('errors.multiSelectNoCustomName'))
      return
    }

    setLoading(true)
    setLoadingStartAt(Date.now())
    setError(null)
    try {
      const collectedErrors: { title: string; message: string }[] = []
      let cancelled = false
      const totals = { installed: 0, updated: 0, unchanged: 0, failed: 0 }
      for (let i = 0; i < selected.length; i++) {
        const candidate = selected[i]
        setActionMessage(
          t('actions.importStep', {
            index: i + 1,
            total: selected.length,
            name: candidate.name,
          }),
        )
        try {
          const created = await invokeTauri<InstallResultDto>(
            'install_git_selection',
            {
              repoUrl: gitCandidatesRepoUrl,
              subpath: candidate.subpath,
              name: gitName.trim() || undefined,
            },
          )
          totals[created.action ?? 'installed'] += 1
          const syncErrors = await finishGitInstall(created)
          collectedErrors.push(...syncErrors)
        } catch (err) {
          const raw = err instanceof Error ? err.message : String(err)
          if (raw.includes('CANCELLED|')) {
            cancelled = true
            break
          }
          totals.failed += 1
          collectedErrors.push({
            title: t('errors.importFailedTitle', { name: candidate.name }),
            message: raw,
          })
        }
      }

      if (!cancelled && totals.failed > 0 && totals.installed + totals.updated + totals.unchanged === 0) {
        showActionErrors(collectedErrors)
        setActionMessage(null)
        return
      }
      setShowGitPickModal(false)
      setGitCandidates([])
      setGitCandidateSelected({})
      setGitCandidatesRepoUrl('')
      setGitUrl('')
      setGitName('')
      const summary = t(cancelled ? 'gitInstall.cancelled' : 'gitInstall.result', totals)
      if (cancelled || collectedErrors.length > 0) toast.warning(summary)
      else setSuccessToastMessage(summary)
      setActionMessage(null)
      resetInstallScope()
      setShowAddModal(false)
      await loadManagedSkills()
      await loadTags()
      if (collectedErrors.length > 0) showActionErrors(collectedErrors)
    } finally {
      setLoading(false)
      setLoadingStartAt(null)
    }
  }

  const handleDeleteManaged = async (skill: ManagedSkill) => {
    setLoading(true)
    setLoadingStartAt(Date.now())
    setActionMessage(t('actions.removing', { name: skill.name }))
    setError(null)
    try {
      await invokeTauri('delete_managed_skill', { skillId: skill.id })
      setActionMessage(t('status.skillRemoved'))
      setSuccessToastMessage(t('status.skillRemoved'))
      setActionMessage(null)
      setSkillScopeState((prev) => {
        const next = { ...prev }
        delete next[skill.id]
        return next
      })
      await loadManagedSkills()
      await loadTags()
      setPendingDeleteId(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      await refreshRecycleBinCount()
      setLoading(false)
      setLoadingStartAt(null)
    }
  }

  const handleSyncAllManagedToTools = useCallback(
    async (toolIds: string[]) => {
      if (managedSkills.length === 0) return
      const installedIds = uniqueToolIdsBySkillsDir(
        toolIds.filter((id) => isInstalled(id)),
      )
      if (installedIds.length === 0) return

      setLoading(true)
      setLoadingStartAt(Date.now())
      setError(null)
      try {
        const collectedErrors: { title: string; message: string }[] = []
        for (let si = 0; si < managedSkills.length; si++) {
          const skill = managedSkills[si]
          const skillScope = getSkillScope(skill)
          const projects = getSkillProjects(skill)
          for (let ti = 0; ti < installedIds.length; ti++) {
            const toolId = installedIds[ti]
            const toolLabel = tools.find((t) => t.id === toolId)?.label ?? toolId
            if (skillScope === 'project') {
              if (!toolSupportsProjectScope(toolId)) continue
              if (projects.length === 0) continue
            }
            setActionMessage(
              t('actions.syncStep', {
                index: si + 1,
                total: managedSkills.length,
                name: skill.name,
                tool: toolLabel,
              }),
            )
            try {
              if (skillScope === 'project') {
                for (const projectPath of projects) {
                  await invokeTauri('sync_skill_to_tool', {
                    sourcePath: skill.central_path,
                    skillId: skill.id,
                    tool: toolId,
                    name: skill.name,
                    overwriteIfSameContent: true,
                    scope: 'project',
                    projectPath,
                  })
                }
              } else {
                await invokeTauri('sync_skill_to_tool', {
                  sourcePath: skill.central_path,
                  skillId: skill.id,
                  tool: toolId,
                  name: skill.name,
                  overwriteIfSameContent: true,
                  scope: 'global',
                })
              }
            } catch (err) {
              const raw = err instanceof Error ? err.message : String(err)
              collectedErrors.push({
                title: t('errors.syncFailedTitle', {
                  name: skill.name,
                  tool: toolLabel,
                }),
                message: raw.startsWith('TOOL_NOT_INSTALLED|')
                  ? t('errors.toolNotInstalled')
                  : raw.startsWith('TOOL_NOT_WRITABLE|')
                    ? t('errors.toolNotWritable', {
                        tool: raw.split('|')[1] ?? toolLabel,
                        path: raw.split('|')[2] ?? '',
                      })
                    : raw,
              })
            }
          }
        }
        await loadManagedSkills()
        if (collectedErrors.length > 0) {
          showActionErrors(collectedErrors)
        } else {
          setSuccessToastMessage(t('status.syncCompleted'))
        }
        setActionMessage(null)
      } finally {
        setLoading(false)
        setLoadingStartAt(null)
      }
    },
    [
      invokeTauri,
      getSkillProjects,
      getSkillScope,
      isInstalled,
      loadManagedSkills,
      managedSkills,
      showActionErrors,
      t,
      tools,
      toolSupportsProjectScope,
      uniqueToolIdsBySkillsDir,
    ],
  )

  const handleSyncAllNewTools = useCallback(() => {
    if (!toolStatus) return
    setSyncTargets((prev) => {
      const next = { ...prev }
      for (const id of toolStatus.newly_installed) {
        const shared = sharedToolIdsByToolId[id] ?? [id]
        for (const sid of shared) next[sid] = true
      }
      return next
    })
    setShowNewToolsModal(false)
    void handleSyncAllManagedToTools(toolStatus.newly_installed)
  }, [handleSyncAllManagedToTools, sharedToolIdsByToolId, toolStatus])


  const handleCloseScope = useCallback(() => {
    if (!loading) setScopeModalSkill(null)
  }, [loading])


  const handleScopeChange = useCallback(
    async (nextScope: 'global' | 'project', nextProjects: string[]) => {
      const skill = scopeModalSkill
      if (!skill) return
      enterWorkspace({ mode: 'select', members: [{ skillId: skill.id, tools: [...new Set(skill.targets.map(target => target.tool))] }], scope: nextScope === 'global' ? { kind: 'global' } : nextProjects[0] ? { kind: 'project', path: nextProjects[0] } : undefined })
      setScopeModalSkill(null)
    }, [scopeModalSkill, enterWorkspace],
  )

  const handlePickProject = useCallback(async () => {
    try {
      if (!isTauri) throw new Error(t('errors.notTauri'))
      const { open } = await import('@tauri-apps/plugin-dialog')
      const selected = await open({
        directory: true,
        multiple: false,
        title: t('projectSync.selectProjectTitle'),
      })
      if (!selected || Array.isArray(selected)) return undefined
      return selected
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      return undefined
    }
  }, [isTauri, t])

  const runToggleToolForSkill = useCallback(
    async (skill: ManagedSkill, toolId: string, affectedToolIds?: string[]) => {
      if (loading) return
      if (skill.enabled === false) {
        toast.error(t('bulk.enableBeforeSync'))
        return
      }
      const toolLabel = tools.find((t) => t.id === toolId)?.label ?? toolId
      const skillScope = getSkillScope(skill)
      const projects = getSkillProjects(skill)
      if (skillScope === 'project') {
        if (!toolSupportsProjectScope(toolId)) {
          setError(t('projectSync.unsupportedTool', { tool: toolLabel }))
          return
        }
        if (projects.length === 0) {
          setError(t('projectSync.noProjectsForSync'))
          setScopeModalSkill(skill)
          return
        }
      }
      const matchingTargets = skill.targets.filter(
        (target) =>
          target.tool === toolId &&
          (target.scope ?? 'global') === skillScope &&
          isActiveSkillTarget(target),
      )
      const synced = getToolSyncState(skill, toolId, skillScope) === 'synced'
      const sharedArgs = affectedToolIds && affectedToolIds.length > 1 ? { sharedTools: affectedToolIds } : {}

      setLoading(true)
      setLoadingStartAt(Date.now())
      setError(null)
      try {
        if (synced) {
          setActionMessage(
            t('actions.unsyncing', { name: skill.name, tool: toolLabel }),
          )
          if (skillScope === 'project') {
            const targetProjects = Array.from(
              new Set(
                matchingTargets
                  .map((target) => target.project_path)
                  .filter((path): path is string => Boolean(path)),
              ),
            )
            for (const projectPath of targetProjects) {
              await invokeTauri('unsync_skill_from_tool', {
                skillId: skill.id,
                tool: toolId,
                ...sharedArgs,
                scope: 'project',
                projectPath,
              })
            }
          } else {
            await invokeTauri('unsync_skill_from_tool', {
              skillId: skill.id,
              tool: toolId,
              ...sharedArgs,
              scope: 'global',
            })
          }
        } else {
          setActionMessage(
            t('actions.syncing', { name: skill.name, tool: toolLabel }),
          )
          if (skillScope === 'project') {
            for (const projectPath of projects) {
              await invokeTauri('sync_skill_to_tool', {
                sourcePath: skill.central_path,
                skillId: skill.id,
                tool: toolId,
                ...sharedArgs,
                name: skill.name,
                overwriteIfSameContent: true,
                scope: 'project',
                projectPath,
              })
            }
          } else {
            await invokeTauri('sync_skill_to_tool', {
              sourcePath: skill.central_path,
              skillId: skill.id,
              tool: toolId,
              ...sharedArgs,
              name: skill.name,
              overwriteIfSameContent: true,
              scope: 'global',
            })
          }
        }
        const statusText = synced
          ? t('status.syncDisabled')
          : t('status.syncEnabled')
        setActionMessage(statusText)
        setSuccessToastMessage(statusText)
        setActionMessage(null)
        await loadManagedSkills()
      } catch (err) {
        const raw = err instanceof Error ? err.message : String(err)
        if (raw.startsWith('TARGET_EXISTS|')) {
          const targetPath = raw.split('|')[1] ?? ''
          setError(t('errors.targetExistsDetail', { path: targetPath }))
        } else if (raw.startsWith('TOOL_NOT_INSTALLED|')) {
          setError(t('errors.toolNotInstalled'))
        } else if (raw.startsWith('TOOL_NOT_WRITABLE|')) {
          const parts = raw.split('|')
          setError(t('errors.toolNotWritable', { tool: parts[1] ?? '', path: parts[2] ?? '' }))
        } else {
          setError(raw)
        }
        await loadManagedSkills()
      } finally {
        setLoading(false)
        setLoadingStartAt(null)
      }
    },
    [
      getSkillProjects,
      getSkillScope,
      invokeTauri,
      loadManagedSkills,
      loading,
      t,
      tools,
      toolSupportsProjectScope,
    ],
  )


  const handleToggleToolForSkill = useCallback(
    (skill: ManagedSkill, toolId: string) => {
      if (loading) return
      const skillScope = getSkillScope(skill)
      const currentTarget = skill.targets.find(
        target => target.tool === toolId && (target.scope ?? 'global') === skillScope,
      )
      const configured = (skillScope === 'project' ? sharedProjectToolIdsByToolId : sharedToolIdsByToolId)[toolId] ?? []
      const shared = [...new Set([
        toolId,
        ...configured.filter(id => installedTools.some(tool => tool.id === id && (skillScope === 'global' || tool.supports_project_scope !== false))),
        ...skill.targets.filter(target => currentTarget && isActiveSkillTarget(target) &&
          (target.scope ?? 'global') === skillScope && target.target_path === currentTarget.target_path,
        ).map(target => target.tool),
      ])]
      if (shared && shared.length > 1) {
        setPendingSharedToggle({ skill, toolId, affectedToolIds: shared })
        return
      }
      void runToggleToolForSkill(skill, toolId)
    },
    [getSkillScope, installedTools, loading, runToggleToolForSkill, sharedProjectToolIdsByToolId, sharedToolIdsByToolId],
  )

  const handleUpdateManaged = useCallback(
    async (skill: ManagedSkill) => {
    if (loading || bulkUpdateRunRef.current) return
    if (hasUnboundLocalSource(skill)) {
      toast.info(t('deviceSync.unboundSourceHelp'))
      return
    }
    setLoading(true)
    setLoadingStartAt(Date.now())
    setError(null)
    try {
      setActionMessage(t('actions.updating', { name: skill.name }))
      const result = await invokeTauri<UpdateResultDto>('update_managed_skill', { skillId: skill.id })
      const updatedText = t(result.changed ? 'status.updated' : 'status.unchanged', { name: skill.name })
      setActionMessage(updatedText)
      if (result.pending_targets?.length) {
        toast.warning(t('deviceSync.skillUpdatedToolsPending', { name: skill.name, count: result.pending_targets.length }))
      } else {
        setSuccessToastMessage(updatedText)
      }
      setActionMessage(null)
      await loadManagedSkills()
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err)
      setError(raw)
      await loadManagedSkills()
    } finally {
      setLoading(false)
      setLoadingStartAt(null)
    }
    },
    [invokeTauri, loadManagedSkills, loading, t],
  )

  const handleUpdateSkill = useCallback(
    (skill: ManagedSkill) => {
      void handleUpdateManaged(skill)
    },
    [handleUpdateManaged],
  )

  const handleUpdateBulkSkills = useCallback(async () => {
    if (loading || bulkUpdateRunRef.current || bulkUpdatableSkills.length === 0) return
    const run = { cancelled: false }
    bulkUpdateRunRef.current = run
    const outcome: BulkUpdateResult = {
      updated: 0, unchanged: 0,
      skipped: bulkSelectedSkills.length - bulkUpdatableSkills.length,
      failed: 0, cancelled: false, remaining: 0, errors: [], pending: [],
    }
    const retryIds: string[] = []
    let completed = 0
    setBulkUpdateResult(null)
    setBulkUpdating(true)
    setLoading(true)
    setLoadingStartAt(Date.now())
    setError(null)
    try {
      for (let index = 0; index < bulkUpdatableSkills.length; index++) {
        if (run.cancelled) break
        const skill = bulkUpdatableSkills[index]
        setActionMessage(t('bulk.updateProgress', {
          current: index + 1, total: bulkUpdatableSkills.length, name: skill.name,
        }))
        try {
          const result = await invokeTauri<UpdateResultDto>('update_managed_skill', { skillId: skill.id })
          if (result.changed) outcome.updated += 1
          else outcome.unchanged += 1
          if (result.pending_targets?.length) {
            outcome.pending.push({ name: skill.name, count: result.pending_targets.length })
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          if (message.includes('CANCELLED|')) {
            run.cancelled = true
            break
          }
          outcome.failed += 1
          outcome.errors.push({ name: skill.name, message })
          retryIds.push(skill.id)
        }
        completed += 1
      }
    } finally {
      await loadManagedSkills()
      outcome.cancelled = run.cancelled
      outcome.remaining = bulkUpdatableSkills.length - completed
      retryIds.push(...bulkUpdatableSkills.slice(completed).map(skill => skill.id))
      setBulkSelectedIds(retryIds)
      setBulkMode(retryIds.length > 0)
      if (outcome.failed > 0 || outcome.skipped > 0 || outcome.cancelled || outcome.remaining > 0 || outcome.pending.length > 0) {
        setBulkUpdateResult(outcome)
      } else {
        setSuccessToastMessage(t('bulk.updateResult', outcome))
      }
      bulkUpdateRunRef.current = null
      setBulkUpdating(false)
      setLoading(false)
      setLoadingStartAt(null)
      setActionMessage(null)
    }
  }, [bulkSelectedSkills.length, bulkUpdatableSkills, invokeTauri, loadManagedSkills, loading, t])

  const handleSharedCancel = useCallback(() => {
    if (loading) return
    setPendingSharedToggle(null)
  }, [loading])

  const handleSharedConfirm = useCallback(() => {
    if (!pendingSharedToggle) return
    const payload = pendingSharedToggle
    setPendingSharedToggle(null)
    void runToggleToolForSkill(payload.skill, payload.toolId, payload.affectedToolIds)
  }, [pendingSharedToggle, runToggleToolForSkill])

  const pendingSharedLabels = useMemo(() => {
    if (!pendingSharedToggle) return null
    const toolId = pendingSharedToggle.toolId
    const shared = pendingSharedToggle.affectedToolIds ?? sharedToolIdsByToolId[toolId] ?? []
    const others = shared.filter((id) => id !== toolId)
    return {
      toolLabel: toolLabelById[toolId] ?? toolId,
      otherLabels: others.map((id) => toolLabelById[id] ?? id).join(', '),
    }
  }, [pendingSharedToggle, sharedToolIdsByToolId, toolLabelById])

  const currentScopeModalSkill = useMemo(() => {
    if (!scopeModalSkill) return null
    return managedSkills.find((skill) => skill.id === scopeModalSkill.id) ?? scopeModalSkill
  }, [managedSkills, scopeModalSkill])

  const globalSkillCount = managedSkills.filter(
    (skill) => skill.targets.some(target => (target.scope || 'global') === 'global') || !skill.targets.length,
  ).length
  const projectSkillCount = managedSkills.filter(skill => skill.targets.some(target => target.scope === 'project')).length
  const syncIssueCount = managedSkills.filter((skill) => {
    const state = getSkillSyncState(skill)
    return state === 'source-error' || state === 'partial' || state === 'failed'
  }).length
  const updateCheck = useUpdateCheck({ skills: managedSkills, ready: managedSkillsReady, invokeTauri, checkSources, onReload: reloadAfterContentUpdate })
  const notifiedUpdateCheck = useRef<string | null>(null)
  useEffect(() => {
    const result = updateCheck.state.lastCheck
    if (!result || notifiedUpdateCheck.current === result.checkId) return
    notifiedUpdateCheck.current = result.checkId
    const title = t(`updatesWorkflow.${result.cancelled ? 'checkStopped' : result.failed === result.total ? 'checkAllFailed' : result.failed ? 'checkPartial' : 'checkCompleted'}`)
    const description = t('updatesWorkflow.checkBreakdown', result) + (result.failed ? ` · ${t('updatesWorkflow.checkFailureCount', { count: result.failed })}` : '')
    const notify = result.cancelled || result.failed ? toast.warning : toast.success
    notify(title, { id: 'skills-update-check-result', description, duration: 3500, position: 'bottom-right' })
  }, [updateCheck.state.lastCheck, t])
  const pendingUpdateCount = updateCheck.state.plans.length
  useEffect(() => {
    if (activeView !== 'manage' || managementTab !== 'updates') return
    let cancelled = false
    invokeTauri<string[]>('workspace_recoveries').then(ids => { if (!cancelled) { setRecoverableIds(ids); setRecoveriesFailed(false) } }).catch(() => { if (!cancelled) setRecoveriesFailed(true) })
    return () => { cancelled = true }
  }, [activeView, managementTab, invokeTauri, managedSkills, recoveriesAttempt])


  const handleRecycleBinChanged = useCallback((count?: number) => {
    if (typeof count === 'number') {
      setRecycleBinCount(count)
      return
    }
    void refreshRecycleBinCount()
    void loadManagedSkills()
    void loadTags()
  }, [loadManagedSkills, loadTags, refreshRecycleBinCount])

  const handleManagementTabChange = (tab: ManagementTab) => {
    if (tab === 'tags' && activeView === 'manage' && managementTab === 'tags') refreshLibrary()
    openManagementTab(tab)
  }

  const installationSettings = <AddInstallSettings
    sharedConfirmation={pendingSyncTargetLabels && <div className="install-shared-confirm" role="alert">
      <p>{t('sharedDirConfirm', { tool: pendingSyncTargetLabels.toolLabel, others: pendingSyncTargetLabels.otherLabels })}</p>
      <div><button type="button" className="btn btn-secondary" onClick={handleSyncTargetChangeCancel}>{t('cancel')}</button>
      <button type="button" className="btn btn-primary" onClick={handleSyncTargetChangeConfirm}>{t('confirm')}</button></div>
    </div>}
    loading={loading}
        tags={tags}
        selectedTagIds={addModalTagIds}
        syncTargets={syncTargets}
        installedTools={installedTools}
        toolStatus={toolStatus}
        installScope={installScope}
        installProjects={installProjects}
        recentProjects={recentProjects}
        onToggleTag={handleToggleAddModalTag}
        onSyncTargetChange={handleSyncTargetChange}
        onInstallScopeChange={handleInstallScopeChange}
        onInstallProjectsChange={handleInstallProjectsChange}
        onPickProject={handlePickProject}
    t={t}
  />
  const installationProjectRequired = installScope === 'project' && normalizeProjectPaths(installProjects).length === 0

  return (
    <div className={`skills-app${isTauri ? ' is-tauri' : ''}${sidebarCollapsed ? ' sidebar-collapsed' : ''}`}>
      {collectionInstall.manifest && (
        <CollectionInstallModal open={!loading && !showAddModal && !showGitPickModal && !showLocalPickModal
        && !showImportModal && !showBulkSyncModal && !showBulkDeleteModal && !showBulkTagsModal
        && !showDiscoveryScanModal && !showNewToolsModal && !showAppUpdateModal
        && !tagEditorSkill && !pendingSharedToggle && !pendingSyncTargetChange && !pendingRenameTag
        && !currentScopeModalSkill && !pendingDeleteId && !pendingStoragePathChange && !pendingDeleteTag && !libraryActionIntent} manifest={collectionInstall.manifest} tools={installedTools} tags={tags} recentProjects={recentProjects}
          onPickProject={handlePickProject} sharedTools={sharedToolIdsByToolId} sharedProjectTools={sharedProjectToolIdsByToolId} invoke={invokeTauri}
          onClose={collectionInstall.dismiss} onComplete={async () => { await loadManagedSkills(); await loadTags() }} />
      )}
      {contentRequest ? <ContentReview skills={contentRequest.skills} restore={contentRequest.restore} invokeTauri={invokeTauri} onClose={() => setContentRequest(null)} t={t} onConfirm={async plans => {
        if (!contentRequest.restore) { setContentRequest(null); await updateCheck.apply(plans, contentRequest.updateCheckSelection); return }
        for (const id of Object.values(plans)) {
          const result = await invokeTauri<UpdateResultDto>('workspace_content_execute', { id })
          if (result.pending_targets?.length) setError(t('workspace110.restorePending'))
        }
        await loadManagedSkills()
      }} /> : null}
      {repairSourceSkill ? <SourceRepair skill={repairSourceSkill} invokeTauri={invokeTauri} onChanged={loadManagedSkills} onClose={() => setRepairSourceSkill(null)} t={t} /> : null}
      {sourceConflictDialogPath ? <SourceConflictDialog key={sourceConflictDialogPath} sourcePath={sourceConflictDialogPath} invokeTauri={invokeTauri} onChanged={reloadAfterContentUpdate} onClose={() => setSourceConflictDialogPath(null)} t={t} /> : null}
      <ConfirmActionModal open={workspaceNavigation !== null} loading={false} title={t('workspace110.discard')} body={t('workspace110.discardHint')} cancelLabel={t('workspace110.cancel')} confirmLabel={t('workspace110.confirm')} onRequestClose={() => setWorkspaceNavigation(null)} onConfirm={() => { workspaceDirty.current = false; setWorkspaceIntent(undefined); setWorkspaceKey(key => key + 1); workspaceNavigation?.action(); setWorkspaceNavigation(null) }} />
      <Toaster
        position="top-right"
        richColors
        toastOptions={{ duration: 1800 }}
      />
      <LoadingOverlay
        loading={loading && !showAddModal && !showGitPickModal && !showLocalPickModal}
        title={bulkUpdating ? t('bulk.updateTitle') : undefined}
        actionMessage={actionMessage}
        loadingStartAt={loadingStartAt}
        onCancel={handleCancelLoading}
        t={t}
      />

      <Header
        activeView={activeView}
        managementTab={managementTab}
        skillCount={managedSkills.length}
        tagCount={tags.length}
        toolCount={toolStatus?.tools.length ?? 0}
        updateCount={pendingUpdateCount}
        syncConflictCount={deviceSyncConflictCount}
        recycleBinCount={recycleBinCount}
        appVersion={appVersion}
        updateAvailableVersion={updateAvailableVersion}
        updateChecking={updateChecking}
        updateInstalling={updateInstalling}
        updateDone={updateDone}
        collapsed={sidebarCollapsed}
        onToggleCollapsed={() => setSidebarCollapsed((collapsed) => !collapsed)}
        onOpenSettings={() => navigateWorkspace(handleOpenSettings)}
        onOpenUpdate={handleOpenUpdate}
        onRestart={handleRestartApp}
        onViewChange={view => navigateWorkspace(() => handleViewChange(view))}
        onManagementTabChange={tab => navigateWorkspace(() => handleManagementTabChange(tab))}
        t={t}
      />
      <WindowResizeHandles enabled={isTauri} />

      {libraryActionIntent ? <PresetPage overlayOnly returnFocusRef={libraryActionReturnFocus} onDirtyChange={() => {}} active intent={libraryActionIntent} skills={managedSkills} tools={installedTools} projects={workspaceProjects} invokeTauri={invokeTauri} onChanged={loadManagedSkills} onRemoved={() => setSuccessToastMessage(t('workspace110.removeComplete'))} onBack={() => setLibraryActionIntent(null)} onProject={scope => { setScopeFilter(scope.kind); setProjectFilter(scope.kind === 'project' ? scope.path : ''); setLibraryActionIntent(null); setActiveView('myskills') }} t={t} /> : null}
      <main className="skills-main" inert={Boolean(libraryActionIntent)}>
        <PresetPage onDirtyChange={dirty => { workspaceDirty.current = dirty }} key={workspaceKey} active={activeView === 'presets'} intent={workspaceIntent} skills={managedSkills} tools={installedTools} projects={workspaceProjects} invokeTauri={invokeTauri} onChanged={loadManagedSkills} onBack={() => setActiveView('myskills')} onProject={scope => { setWorkspaceReturn(true); setScopeFilter(scope.kind); setProjectFilter(scope.kind === 'project' ? scope.path : ''); setActiveView('myskills') }} t={t} />

        <RecycleBinPage
          installedTools={installedTools}
          active={activeView === 'recycle-bin'}
          isTauri={isTauri}
          invokeTauri={invokeTauri}
          onChanged={handleRecycleBinChanged}
          t={t}
        />
        <DeviceSyncPage
          active={activeView === 'device-sync'}
          isTauri={isTauri}
          onSkillsChanged={handleDeviceSyncSkillsChanged}
              onOpenToolIssues={() => setActiveView('myskills')}
              toolLabels={Object.fromEntries(tools.map((tool) => [tool.id, tool.label]))}
          onConflictCountChange={setDeviceSyncConflictCount}
          t={t}
        />
        {activeView === 'presets' || activeView === 'device-sync' || activeView === 'recycle-bin' ? null : activeView === 'detail' && detailSkill ? (
          <SkillDetailView
            skill={detailSkill}
            onRepairSource={() => setRepairSourceSkill(detailSkill)}
            onRepairTargets={() => handleRepairTargets(detailSkill)}
            onBack={handleBackToList}
            invokeTauri={invokeTauri}
            formatRelative={formatRelative}
            tools={installedTools}
            scope={getSkillScope(detailSkill)}
            projects={getSkillProjects(detailSkill)}
            t={t}
          />
        ) : activeView === 'myskills' ? (
          <div className="dashboard-stack skills-library">
            <section className="skills-overview" aria-label={t('navMySkills')}>
              <div className="skills-scope-tabs" role="group" aria-label={t('scope.filterLabel')}>
                {(['all', 'global', 'project'] as const).map((scope) => (
                  <button
                    key={scope}
                    type="button"
                    className={`skills-scope-tab${scopeFilter === scope ? ' active' : ''}`}
                    aria-pressed={scopeFilter === scope}
                    onClick={() => { setProjectFilter(''); handleScopeFilterChange(scope) }}
                  >
                    {t(`scope.${scope}`)}
                    <span>{scope === 'all' ? managedSkills.length : scope === 'global' ? globalSkillCount : projectSkillCount}</span>
                  </button>
                ))}
              </div>
              {workspaceReturn || syncIssueCount > 0 ? <div className="skills-overview-actions">
                {workspaceReturn ? <button className="btn btn-secondary" onClick={() => { setWorkspaceReturn(false); setActiveView('presets') }}><ArrowLeft size={15} aria-hidden="true" />{t('workspace110.back')}</button> : null}
              {syncIssueCount > 0 ? (
                <button
                  className="skills-sync-issue"
                  type="button"
                  aria-pressed={issuesOnly}
                  onClick={() => { handleClearListFilters(); setIssuesOnly(!issuesOnly) }}
                >
                  <AlertTriangle size={16} aria-hidden="true" />
                  <span>{t('stats.syncIssues', { count: syncIssueCount })}</span>
                  <span className="skills-sync-issue-action">
                    {t('stats.viewIssues')}
                    <ArrowRight size={15} aria-hidden="true" />
                  </span>
                </button>
              ) : null}
              </div> : null}
            </section>
            {scopeFilter === 'project' ? <div className="skills-project-toolbar">
              <ProjectPicker
                projects={[...new Set([...recentProjects, ...managedSkills.flatMap(skill => skill.targets.map(target => target.project_path).filter((path): path is string => Boolean(path))), ...(projectFilter ? [projectFilter] : [])])]}
                value={projectFilter}
                onChange={setProjectFilter}
                onBrowse={async () => { const path = await openDirectoryDialog({ directory: true, multiple: false }); if (typeof path === 'string') setProjectFilter(path) }}
                t={t}
              />
            </div> : null}
            <div className="skills-library-notices">
              {sourceConflictPath ? <div className="library-notice source-takeover-conflict" role="alert">
                <span className="library-notice-icon"><AlertTriangle size={18} aria-hidden="true" /></span>
                <div className="library-notice-copy"><p>{t('errors.sourceTargetDiffers', { path: sourceConflictPath })}</p></div>
                <button className="library-notice-action" type="button" disabled={loading} onClick={() => openSourceConflict(sourceConflictPath)}>{t('sourceConflict.title')}</button>
                <button className="library-notice-close" type="button" aria-label={t('close')} onClick={() => setSourceConflictPath(null)}><X size={16} aria-hidden="true" /></button>
              </div> : null}
              <AiManagementNotice isTauri={isTauri} invokeTauri={invokeTauri} skills={managedSkills} onStatusChanged={setAiManagementStatus} onOpen={() => {
                setFocusAiManagement(true)
                setActiveView('settings')
              }} t={t} />
              <DiscoveryNotice count={plan?.total_skills_found ?? 0} loading={loading} onReviewImport={handleReviewImport} onOpenScanSettings={handleOpenDiscoveryScanSettings} t={t} />
            </div>
            <FilterBar
              sortBy={sortBy}
              searchQuery={searchQuery}
              tags={filterTags}
              selectedTagIds={selectedTagIds}
              includeUntagged={includeUntagged}
              untaggedCount={filterUntaggedCount}
              statusFilter={statusFilter}
              statusCounts={statusCounts}
              tools={installedTools}
              toolCounts={toolCounts}
              selectedToolIds={selectedToolIds}
              bulkMode={bulkMode}
              bulkSelectedCount={bulkSelectedSkills.length}
              viewMode={skillViewMode}
              onSortChange={handleSortChange}
              onSearchChange={handleSearchChange}
              onToggleTag={handleToggleTagFilter}
              onToggleUntagged={handleToggleUntaggedFilter}
              onClearTags={handleClearTagFilters}
              onStatusFilterChange={setStatusFilter}
              onToggleTool={handleToggleToolFilter}
              onClearSkillFilters={handleClearSkillFilters}
              onManageTags={handleOpenTagsPage}
              onOpenTags={refreshLibrary}
              onToggleBulkMode={handleToggleBulkMode}
              onViewModeChange={setSkillViewMode}
              t={t}
            />
            {hasListFilters ? (
              <div className="skills-filter-summary" role="status">
                <span>{issuesOnly ? t('deviceSync.currentIssuesFilter') + ' · ' : ''}{t('filters.resultCount', { count: visibleSkills.length })}</span>
                <button type="button" onClick={handleClearListFilters}>{t('filters.clear')}</button>
              </div>
            ) : null}
            <SkillsList
              hasManagedSkills={managedSkills.length > 0}
              hasFilters={hasListFilters}
              onClearFilters={handleClearListFilters}
              visibleSkills={visibleSkills}
              installedTools={installedTools}
              loading={loading}
              bulkMode={bulkMode}
              selectedSkillIds={bulkSelectedIds}
              viewMode={skillViewMode}
              getGithubInfo={getGithubInfo}
              getSkillSourceLabel={getSkillSourceLabel}
              formatRelative={formatRelative}
              onUpdateSkill={handleUpdateSkill}
              onDeleteSkill={handleDeletePrompt}
              onToggleSkillEnabled={handleToggleSkillEnabled}
              onToggleTool={handleToggleToolForSkill}
              onOpenScope={skill => {
                const scope = getSkillScope(skill)
                const projects = getSkillProjects(skill)
                enterWorkspace({
                  mode: 'select', operation: 'targets',
                  members: [{ skillId: skill.id, tools: [...new Set(skill.targets.filter(target => (target.scope ?? 'global') === scope).map(target => target.tool))] }],
                  scope: scope === 'global' ? { kind: 'global' } : projects[0] ? { kind: 'project', path: projects[0] } : undefined,
                  projects,
                })
              }}
              onRepairTargets={handleRepairTargets}
              onRepairSource={setRepairSourceSkill}
              onOpenDetail={skill => handleOpenDetail(managedSkills.find(s => s.id === skill.id) ?? skill)}
              onEditTags={handleOpenEditTags}
              onToggleBulkSelection={handleToggleBulkSelection}
              getSkillScope={getSkillScope}
              getSkillProjects={getSkillProjects}
              t={t}
            />
            {bulkUpdateResult ? (
              <section className="bulk-update-result" aria-label={t('bulk.updateResultTitle')}>
                <div className="bulk-update-result-heading">
                  <div>
                    <strong>{t('bulk.updateResultTitle')}</strong>
                    <p role="status">{t('bulk.updateResult', bulkUpdateResult)}</p>
                  </div>
                  <button className="btn btn-secondary" type="button" onClick={() => setBulkUpdateResult(null)}>
                    {t('close')}
                  </button>
                </div>
                {bulkUpdateResult.cancelled ? <p>{t('bulk.updateCancelled', { count: bulkUpdateResult.remaining })}</p> : null}
                {bulkUpdateResult.skipped > 0 ? <p>{t('bulk.updateSkippedHelp')}</p> : null}
                {bulkUpdateResult.failed > 0 || bulkUpdateResult.remaining > 0 ? <p>{t('bulk.updateRetryHint')}</p> : null}
                {bulkUpdateResult.errors.length > 0 || bulkUpdateResult.pending.length > 0 ? (
                  <details open>
                    <summary>{t('bulk.updateDetails')}</summary>
                    <ul>
                      {bulkUpdateResult.errors.map((error, index) => (
                        <li key={`error-${index}`}>
                          <strong>{t('bulk.updateFailedTitle', { name: error.name })}</strong>
                          <p>{formatErrorMessage(error.message)}</p>
                        </li>
                      ))}
                      {bulkUpdateResult.pending.map((pending, index) => (
                        <li key={`pending-${index}`}>{t('deviceSync.skillUpdatedToolsPending', pending)}</li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </section>
            ) : null}
            {bulkMode ? (
              <div className="bulk-action-bar">
                <div className="bulk-action-copy">{projectFilter ? <span>{t('workspace110.assetActions')}</span> : null}
                  <strong>{t('bulk.selected', { count: bulkSelectedSkills.length })}</strong>
                  <span>{t('bulk.helper')}</span>
                </div>
                <div className="bulk-action-buttons">
                  <button
                    className="btn btn-secondary"
                    type="button"
                    onClick={handleSelectVisibleSkills}
                    disabled={loading || visibleSkills.length === 0}
                  >
                    {allVisibleBulkSelected
                      ? t('bulk.unselectVisible')
                      : t('bulk.selectVisible')}
                  </button>
                  <button
                    className="btn btn-secondary"
                    type="button"
                    onClick={handleOpenBulkTags}
                    disabled={loading || bulkSelectedSkills.length === 0}
                  >
                    {t('bulk.tags')}
                  </button>
                  <button
                    className="btn btn-secondary"
                    type="button"
                    onClick={handleOpenBulkSync}
                    disabled={
                      loading ||
                      bulkSelectedSkills.length === 0 ||
                      bulkHasDisabledSelected
                    }
                  >
                    {t('bulk.sync')}
                  </button>
                  <button
                    className="btn btn-secondary"
                    type="button"
                    onClick={() => void handleUpdateBulkSkills()}
                    disabled={loading || bulkUpdatableSkills.length === 0}
                    title={t('bulk.updateHelp')}
                  >
                    {t('bulk.update')}
                  </button>
                  <button
                    className="btn btn-secondary"
                    type="button"
                    onClick={() => void handleToggleBulkEnabled()}
                    disabled={loading || bulkSelectedSkills.length === 0}
                  >
                    {bulkShouldEnable ? t('bulk.enable') : t('bulk.disable')}
                  </button>
                  <button
                    className="btn btn-danger"
                    type="button"
                    onClick={handleOpenBulkDelete}
                    disabled={loading || bulkSelectedSkills.length === 0}
                  >
                    {t('bulk.delete')}
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        ) : activeView === 'manage' ? (
          <div className="management-page">
            <div className="management-header">
              <div className="management-heading">
                <h1>{t('manageCenterTitle')}</h1>
                <p>{t('manageCenterHelp')}</p>
              </div>
              <div className="management-tab-list" role="tablist" aria-label={t('manageCenterTitle')}>
                <button
                  className={`management-tab${managementTab === 'tags' ? ' active' : ''}`}
                  type="button"
                  role="tab"
                  aria-selected={managementTab === 'tags'}
                  onClick={() => setManagementTab('tags')}
                >
                  {t('manageTabs.tags')}
                </button>
                <button
                  className={`management-tab${managementTab === 'tools' ? ' active' : ''}`}
                  type="button"
                  role="tab"
                  aria-selected={managementTab === 'tools'}
                  onClick={() => setManagementTab('tools')}
                >
                  {t('manageTabs.tools')}
                </button>
                <button
                  className={`management-tab${managementTab === 'updates' ? ' active' : ''}`}
                  type="button"
                  role="tab"
                  aria-selected={managementTab === 'updates'}
                  onClick={() => setManagementTab('updates')}
                >
                  {t('manageTabs.updates')}
                </button>
              </div>
            </div>
            <div className="management-panel">
              {managementTab === 'tags' ? (
                <TagsPage
                  embedded
                  tags={tags}
                  untaggedCount={untaggedCount}
                  loading={loading}
                  formatRelative={formatRelative}
                  onReviewUntagged={handleReviewUntagged}
                  onViewTag={handleViewTag}
                  onCreateTag={handleCreateTag}
                  onRenameTag={setPendingRenameTag}
                  onDeleteTag={handleDeleteTag}
                  t={t}
                />
              ) : managementTab === 'tools' ? (
                <ToolsPage
                  embedded
                  toolStatus={toolStatus}
                  toolConfig={toolConfig}
                  onToolConfigChange={handleToolConfigChange}
                  t={t}
                />
              ) : (
                <UpdatesPage
                  recoverableIds={recoverableIds}
                  updateCheck={updateCheck}
                  onReview={plans => setContentRequest({ skills: plans.flatMap(plan => managedSkills.filter(skill => skill.id === plan.skillId)), restore: false, updateCheckSelection: Object.fromEntries(plans.map(plan => [plan.skillId, plan.id])) })}
                  recoveryError={recoveriesFailed}
                  onRetryRecoveries={() => setRecoveriesAttempt(attempt => attempt + 1)}
                  onRestore={skill => setContentRequest({ skills: [skill], restore: true })}
                  skills={managedSkills}
                  autoUpdateConfig={autoUpdateConfig}
                  onAutoUpdateConfigChange={handleAutoUpdateConfigChange}
                  onRunAutoUpdateNow={handleTriggerAutoUpdateTaskNow}
                  autoUpdateSaving={autoUpdateSaving}
                  autoUpdateTriggering={autoUpdateTriggering}
                  t={t}
                />
              )}
            </div>
          </div>
        ) : activeView === 'settings' ? (
          <SettingsPage
            focusAiManagement={focusAiManagement}
            aiManagementStatus={aiManagementStatus}
            onAiManagementStatusChanged={setAiManagementStatus}
            isTauri={isTauri}
            invokeTauri={invokeTauri}
            onAiManagementChanged={loadManagedSkills}
            onOpenOfficialSkill={async (id) => {
              try {
                const skills = await invokeTauri('get_managed_skills') as ManagedSkill[]
                const skill = skills.find(item => item.id === id)
                if (skill) handleOpenDetail(skill)
                else { await loadManagedSkills(); setActiveView('myskills') }
              } catch { toast.error(t('aiManagement.errors.read')) }
            }}
            language={language}
            storagePath={storagePath}
            gitCacheCleanupDays={gitCacheCleanupDays}
            gitCacheTtlSecs={gitCacheTtlSecs}
            themePreference={themePreference}
            onPickStoragePath={handlePickStoragePath}
            onLanguageChange={changeLanguage}
            onThemeChange={handleThemeChange}
            onGitCacheCleanupDaysChange={handleGitCacheCleanupDaysChange}
            onGitCacheTtlSecsChange={handleGitCacheTtlSecsChange}
            onClearGitCacheNow={handleClearGitCacheNow}
            githubTokenDraft={githubToken.draft}
            githubTokenConfigured={githubToken.hasToken}
            onGithubTokenDraftChange={handleGithubTokenDraftChange}
            onGithubTokenSave={handleGithubTokenSave}
            onGithubTokenRemove={handleGithubTokenRemove}
            githubProxyConfig={githubProxyConfig}
            onGithubProxyConfigChange={handleGithubProxyConfigChange}
            discoveryScanEnabledCount={
              discoveryScanSettings?.sources.filter((source) => source.enabled).length ?? 0
            }
            discoveryScanSourceCount={discoveryScanSettings?.sources.length ?? 0}
            onOpenDiscoveryScanSettings={handleOpenDiscoveryScanSettings}
            onBack={handleCloseSettings}
            t={t}
          />
        ) : (
          <ExplorePage
            invoke={invokeTauri}
            onInstallCollection={collectionInstall.openManifest}
            exploreFilter={exploreFilter}
            searchResults={searchResults}
            searchLoading={searchLoading}
            managedSkills={managedSkills}
            loading={loading}
            onExploreFilterChange={handleExploreFilterChange}
            onInstallSkill={handleExploreInstall}
            onOpenManualAdd={handleOpenAdd}
            discoveredCount={plan?.total_skills_found ?? 0}
            onReviewDiscovered={handleReviewImport}
            t={t}
          />
        )}
      </main>

      <AddSkillModal
        open={showAddModal}
        loading={loading}
        canClose={!loading}
        onCancelOperation={handleCancelLoading}
        addModalTab={addModalTab}
        localPath={localPath}
        gitUrl={gitUrl}
        error={addModalTab === 'git' && gitDetectionError ? formatErrorMessage(gitDetectionError) : undefined}
        onRequestClose={handleCloseAdd}
        onTabChange={tab => { setGitDetectionError(null); setAddModalTab(tab) }}
        onLocalPathChange={setLocalPath}
        onPickLocalPath={handlePickLocalPath}
        onGitUrlChange={value => { setGitDetectionError(null); setGitUrl(value) }}
        onSubmit={addModalTab === 'local' ? handleCreateLocal : handleCreateGit}
        t={t}
      />

      <EditSkillTagsModal
        key={
          tagEditorSkill
            ? `${tagEditorSkill.id}-${tagEditorSkill.tags.map((tag) => tag.id).join('-')}`
            : 'edit-tags'
        }
        open={Boolean(tagEditorSkill)}
        loading={loading}
        skill={
          tagEditorSkill
            ? managedSkills.find((skill) => skill.id === tagEditorSkill.id) ?? tagEditorSkill
            : null
        }
        tags={tags}
        onRequestClose={handleCloseEditTags}
        onSave={handleSaveSkillTags}
        t={t}
      />

      <BulkSyncModal
        open={showBulkSyncModal}
        loading={loading}
        selectedCount={bulkSelectedSkills.length}
        installedTools={installedTools}
        selectedToolIds={bulkSyncToolIds}
        onToggleTool={handleToggleBulkSyncTool}
        onRequestClose={handleCloseBulkSync}
        onConfirm={handleConfirmBulkSync}
        t={t}
      />

      <BulkTagsModal
        open={showBulkTagsModal}
        loading={loading}
        selectedSkills={bulkSelectedSkills}
        tags={tags}
        onRequestClose={handleCloseBulkTags}
        onConfirm={handleConfirmBulkTags}
        t={t}
      />

      <BulkDeleteModal
        open={showBulkDeleteModal}
        loading={loading}
        skillNames={bulkSelectedNames}
        missingCentralCount={bulkSelectedSkills.filter(skill => skill.source_error === 'SKILL_ISSUE|centralMissing').length}
        onRequestClose={handleCloseBulkDelete}
        onConfirm={handleConfirmBulkDelete}
        t={t}
      />

      {showImportModal && plan ? (
        <ImportModal
          open={showImportModal}
          loading={loading}
          plan={plan}
          selected={selected}
          variantChoice={variantChoice}
          onRequestClose={handleCloseImport}
          onToggleGroup={handleToggleGroup}
          onSelectVariant={handleSelectVariant}
          onImport={handleImport}
          t={t}
        />
      ) : null}

      <DiscoveryScanModal
        open={showDiscoveryScanModal}
        saving={discoveryScanSaving}
        settings={discoveryScanSettings}
        onRequestClose={handleCloseDiscoveryScanSettings}
        onSave={handleSaveDiscoveryScanSettings}
        t={t}
      />

      <SharedDirModal
        open={Boolean(pendingSharedToggle)}
        loading={loading}
        toolLabel={pendingSharedLabels?.toolLabel ?? ''}
        otherLabels={pendingSharedLabels?.otherLabels ?? ''}
        onRequestClose={handleSharedCancel}
        onConfirm={handleSharedConfirm}
        t={t}
      />

      <SharedDirModal
        open={Boolean(pendingSyncTargetChange) && !showGitPickModal && !showLocalPickModal}
        loading={loading}
        toolLabel={pendingSyncTargetLabels?.toolLabel ?? ''}
        otherLabels={pendingSyncTargetLabels?.otherLabels ?? ''}
        onRequestClose={handleSyncTargetChangeCancel}
        onConfirm={handleSyncTargetChangeConfirm}
        t={t}
      />

      <RenameTagModal
        key={pendingRenameTag?.id ?? 'rename-tag-modal'}
        open={Boolean(pendingRenameTag)}
        loading={loading}
        tag={pendingRenameTag}
        onRequestClose={handleCloseRenameTag}
        onSave={(tagId, name) => void handleRenameTag(tagId, name)}
        t={t}
      />

      <ScopeSyncModal
        key={
          currentScopeModalSkill
            ? `${currentScopeModalSkill.id}-${getSkillScope(currentScopeModalSkill)}`
            : 'scope-modal'
        }
        open={Boolean(currentScopeModalSkill)}
        loading={loading}
        skill={currentScopeModalSkill}
        scope={
          currentScopeModalSkill ? getSkillScope(currentScopeModalSkill) : 'global'
        }
        projects={
          currentScopeModalSkill ? getSkillProjects(currentScopeModalSkill) : []
        }
        recentProjects={recentProjects}
        onRequestClose={handleCloseScope}
        onScopeChange={handleScopeChange}
        onPickProject={handlePickProject}
        t={t}
      />

      <NewToolsModal
        open={Boolean(showNewToolsModal && newlyInstalledToolsText)}
        loading={loading}
        toolsLabelText={newlyInstalledToolsText}
        onLater={handleCloseNewTools}
        onSyncAll={handleSyncAllNewTools}
        t={t}
      />

      <DeleteModal
        open={Boolean(pendingDeleteId)}
        loading={loading}
        skillName={pendingDeleteSkill?.name ?? null}
        centralMissing={pendingDeleteSkill?.source_error === 'SKILL_ISSUE|centralMissing'}
        onRequestClose={handleCloseDelete}
        onConfirm={() => {
          if (pendingDeleteSkill) void handleDeleteManaged(pendingDeleteSkill)
        }}
        t={t}
      />

      <StoragePathMigrationModal
        preview={pendingStoragePathChange}
        loading={storagePathChanging}
        onRequestClose={() => setPendingStoragePathChange(null)}
        onConfirm={() => void handleConfirmStoragePathChange()}
        t={t}
      />

      <ConfirmActionModal
        open={Boolean(pendingDeleteTag)} loading={loading}
        title={t('deleteTagTitle')}
        body={t('deleteTagConfirm', { name: pendingDeleteTag?.name ?? '', count: pendingDeleteTag?.skill_count ?? 0 })}
        cancelLabel={t('cancel')} confirmLabel={t('deleteAction')}
        onRequestClose={handleCloseDeleteTag} onConfirm={() => void handleConfirmDeleteTag()}
      />

      {showLocalPickModal ? (
        <LocalPickModal
          actionMessage={actionMessage}
          onCancelOperation={handleCancelLoading}
          settings={installationSettings}
          source={localCandidatesBasePath}
          installDisabled={installationProjectRequired || Boolean(pendingSyncTargetChange)}
          installDisabledReason={installationProjectRequired ? t('projectSync.projectRequired') : t('installFlow.confirmTools')}
          open={showLocalPickModal}
          loading={loading}
          errors={localInstallErrors.map(formatErrorMessage)}
          localCandidates={localCandidates}
          localCandidateSelected={localCandidateSelected}
          onRequestClose={handleCloseLocalPick}
          onCancel={handleCancelLocalPick}
          onToggleCandidate={handleToggleLocalCandidate}
          onInstall={handleInstallSelectedLocalCandidates}
          t={t}
        />
      ) : null}

      {showGitPickModal ? (
        <GitPickModal
          actionMessage={actionMessage}
          onCancelOperation={handleCancelLoading}
          settings={installationSettings}
          source={gitCandidatesRepoUrl}
          installDisabled={installationProjectRequired || Boolean(pendingSyncTargetChange)}
          installDisabledReason={installationProjectRequired ? t('projectSync.projectRequired') : t('installFlow.confirmTools')}
          open={showGitPickModal}
          loading={loading}
          gitCandidates={gitCandidates}
          gitCandidateSelected={gitCandidateSelected}
          onRequestClose={handleCloseGitPick}
          onCancel={handleCancelGitPick}
          onToggleCandidate={handleToggleGitCandidate}
          onInstall={handleInstallSelectedCandidates}
          t={t}
        />
      ) : null}

      {showAppUpdateModal && updateAvailableVersion && (
        <div className="modal-backdrop" onClick={updateInstalling ? undefined : handleDismissUpdate}>
          <div
            className="modal update-modal"
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            {!updateInstalling && (
              <button
                className="modal-close update-modal-close"
                type="button"
                onClick={handleDismissUpdate}
                aria-label={t('close')}
              >
                ✕
              </button>
            )}
            <div className="update-modal-body">
              <div className="update-modal-title">
                {updateDone ? t('updateInstalledRestart') : t('updateAvailable')}
              </div>
              {!updateDone && (
                <div className="update-modal-text">
                  {t('updateBannerText', { version: updateAvailableVersion })}
                </div>
              )}
              {!updateDone && localizedUpdateBody && (
                <div className="update-modal-notes">
                  <Markdown remarkPlugins={[remarkGfm]}>{localizedUpdateBody}</Markdown>
                </div>
              )}
            </div>
            <div className="update-modal-actions">
              {updateDone ? (
                <button
                  className="btn btn-primary"
                  type="button"
                  onClick={handleRestartApp}
                >
                  {t('restartNow')}
                </button>
              ) : (
                <>
                  <button
                    className="btn btn-primary"
                    type="button"
                    disabled={updateInstalling}
                    onClick={handleUpdateNow}
                  >
                    {updateInstalling ? t('installingUpdate') : t('updateNow')}
                  </button>
                  {!updateInstalling && (
                    <button
                      className="btn btn-secondary"
                      type="button"
                      onClick={handleDismissUpdateForever}
                    >
                      {t('updateBannerDismiss')}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
      </div>
  )
}

export default App
