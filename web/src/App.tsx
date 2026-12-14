import { SessionImageSourceProvider } from './components/ChatImage';
import { MediaPreviewProvider, SessionMediaSourceProvider } from './components/MediaPreview';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Input, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader } from '@nextui-org/react';
import { Check } from 'lucide-react';
import { applyDocumentAccent, applyDocumentTheme, bootTheme, documentThemeIsDark } from './document-theme';
import { getSessionMessages, useLocalState } from './lib';
import { useProjectPanel } from './useProjectPanel';
import type { Provider, Session } from './lib';
import Sidebar from './layout/Sidebar';
import { copyText } from './components/Markdown';
import WorkbenchSidebar from './layout/WorkbenchSidebar';
import ProfileEditor from './components/LocalProfile';
import { normalizeProfile, useLocalProfile } from './local-profile';
import Header from './layout/Header';
import HomeView from './layout/HomeView';
import { OfficeHome } from './layout/OfficeWorkbench';
import OfficeSidebar from './layout/OfficeSidebar';
import OfficeExpertsPage from './components/OfficeExpertsPage';
import OfficeDiaryPage from './components/OfficeDiaryPage';
import KnowledgeBasePage from './components/KnowledgeBasePage';
import IsolationSwitch from './layout/IsolationSwitch';
import ChatDock from './layout/ChatDock';
import { Messages } from './components/Conversation';
import SessionHistoryState from './components/SessionHistoryState';
import ChangesPanel from './components/Panels';
import BackgroundTasks from './components/BackgroundTasks';
import ShellDock from './components/ShellDock';
import AgentTui from './components/AgentTui';
import { canUseTui, tuiDisabledReason, tuiSessionBody } from './agent-tui';
import type { ShellSession } from './shell-terminal';
import Settings, { defaultPreferences } from './components/Settings';
import SkillsAndPluginsPage from './components/SkillsAndPluginsPage';
import { capabilitiesTabForSection, type CapabilitiesTab } from './capabilities-navigation';
import SchedulesPage from './components/SchedulesPage';
import BotsPage from './components/BotsPage';
import { PluginFrame } from './components/PluginFrame';
import type { PluginIconRef } from './components/plugin-icons';
import { CoreServiceUpdateDialog, useCoreServiceUpdate } from './components/CoreServiceUpdate';
import { DesktopUpdateDialog, useDesktopUpdate } from './components/DesktopUpdate';
import type { Preferences } from './components/Settings';
import { mergeStoredSettings, toStoredSettings, type ClientSettings, type StoredUIPreferences } from './ui-preferences';
import Search from './components/Search';
import type { FileChange, Message, MessageDocument } from './chat';
import { attachPendingChoices, chatNearBottom, chatScrollState, chatShouldFollowMessages, pinChatScroller, collectPendingChoices, isAskChoice, markChoices, runningBackgroundTools, unresolvedChoices, userMessageDock } from './chat';
import Composer, { type ComposerMenu } from './components/Composer';
import SessionOccupiedNotice from './components/SessionOccupiedNotice';
import type { AcpCommand, AcpPlanEntry, AgentEngine } from './backend';
import type { AgentConfigOption } from './agent-config';
import { defaultAgentSettings, type AgentSettings } from './settings-data';
import { appendPreset, composeOutgoing, defaultOptions, emptyContext, getModelCatalog, largeInputReference, parseSolonCodeQueueCommand, withoutWorkspaceContext, type ComposerContext, type ComposerOptions, type QueuedMessage } from './composer';
import { LARGE_PASTE_THRESHOLD_CHARS } from './documents';
import { enqueue, moveQueued, nextQueued, promoteQueued, removeQueued, restoreQueuedDraft, type MessageQueue } from './message-queue';
import { acpStopMessage, applyEvent, CHAT_WORKSPACE, LoopraApiError, DEFAULT_SERVER, historyMessages, isSessionOccupiedError, permissionLabel, permissionValue, providerChannels, remoteSession, serverAddress, sessionQuery, sessionRoute, type CustomAgent, type HistoryMessage, type RemoteSession, type StreamEvent, type Workspace } from './backend';
import { isAgentWorkspace, isChatScoped, isProjectWorkspace, officeExpertName, validDraftAgentId } from './custom-agents';
import { connectorRequestOf } from './connectors';
import useLoopra from './useLoopra';
import { AppMotion, Enter, Toast, usePresence } from './components/Motion';
import { prepareCompletionSound, playCompletionSound } from './notifications';
import usePets from './usePets';
import { petActivity, petReplyPreview, petScale, type PetReply } from './pets';
import { useNativePet } from './pet-desktop';
import SessionDetails, { SessionProgress } from './components/SessionDetails';
import { ConfirmAction } from './components/RemoteControls';
import RollbackMessageDialog from './components/RollbackMessageDialog';
import SessionBranchDialog from './components/SessionBranchDialog';
import ProjectSessions from './components/ProjectSessions';
import ProjectManager from './components/ProjectManager';
import AgentEditor from './components/AgentEditor';
import Help from './components/Help';
import SessionsManager from './components/SessionsManager';
import RequirementBoard from './components/RequirementBoard';
import ChoicePopup, { type ChoiceAnswer } from './components/ChoicePopup';
import ElicitationForm from './components/ElicitationForm';
import ConnectorRequestCard from './components/ConnectorRequestCard';
import type { ElicitationRequest } from './elicitation';
import type { InteractionDraftCache } from './useInteractionDraft';
import { chatExportText, downloadText } from './chat-export';
import ChatLogs, { useChatLogs } from './components/ChatLogs';
import DesktopTitleBar from './components/DesktopTitleBar';
import ActivityRail, { type ActivityRailMode } from './layout/ActivityRail';
import { DEFAULT_RAIL_WIDTH } from './panel-resize';
import { desktopPlatform, isDesktopWindow, syncDesktopTheme, usesNativeWindowControls } from './desktop-shell';
import { fetchAvailableApplications, launchWorkspace, visibleApplications } from './workspace-launcher';
import { notifyWorkspaceChanged, watchWorkspaceChanges } from './workspace-events';
import WorkspaceTabs from './components/WorkspaceTabs';
import { closeSubAgentTab, closeWorkspaceFile, emptyWorkspaceTabs, ensureSubAgentTab, openWorkspaceFile, tabsForSession, updateWorkspaceFilePath, type WorkspaceFile, type WorkspaceTabs as WorkspaceTabsState } from './workspace-tabs';
import { useSubAgentTabs } from './useSubAgentTabs';
import { SessionRuns, sessionRunKey, draftRunKey, isRunView } from './session-runs';
import { orderWithNewSessionFirst } from './session-order';
import { useWorkspaceSelection } from './useWorkspaceSelection';
import { initialOpenWorkspace } from './workspace-open';
import { languageFromPreference, setAppLanguage } from './i18n';
import { LoopraMark } from './components/ui';
import WelcomeGlyphs from './layout/WelcomeGlyphs';

type ClientSettingsLoad = { key: string; status: 'loading' | 'ready' | 'error'; error?: string };

function StartupLoading({ error, onRetry }: { error: string; onRetry: () => void }) {
  const { t } = useTranslation();
  return <main className="app-startup">
    <WelcomeGlyphs startup />
    <div className="app-startup-center">
      <h1 className="app-startup-brand"><LoopraMark animated={false} /><span className="welcome-wordmark">Loopra</span></h1>
      {error
        ? <div className="app-startup-error" role="alert"><span>{error}</span><Button size="sm" variant="flat" onPress={onRetry}>{t('common.retry')}</Button></div>
        : <div className="app-startup-status" role="status" aria-live="polite" aria-atomic="true">
          <span className="app-startup-steps" aria-hidden="true"><i /><i /><i /><i /><i /><i /><i /></span>
          {t('app.startupLoading')}
        </div>}
    </div>
  </main>;
}

export default function App({ startupPending = false, initialServer }: { startupPending?: boolean; initialServer?: string } = {}) {
  const { t } = useTranslation();
  const [server, setServer] = useLocalState('backend-server', DEFAULT_SERVER);
  const [appliedInitialServer, setAppliedInitialServer] = useState<string>();
  const backend = useLoopra(server, !startupPending && initialServer === appliedInitialServer);
  useEffect(() => { if (initialServer) { setServer(initialServer); setAppliedInitialServer(initialServer); } }, [initialServer, setServer]);
  const workspaceLoading = startupPending || (backend.status === 'connecting' && !backend.config);
  const { api, sessions, setSessions, providers, workspaces } = backend;
  const [clientSettingsLoad, setClientSettingsLoad] = useState<ClientSettingsLoad>({ key: '', status: 'loading' });
  const [clientSettingsRetry, setClientSettingsRetry] = useState(0);
  const [officeMode, setOfficeMode] = useLocalState('office-mode', false);
  const officeModeRef = useRef(officeMode);
  officeModeRef.current = officeMode;
  const [officeSelection, setOfficeSelectionState] = useState<{ server: string; hash: string }>();
  const officeSelectionRef = useRef(officeSelection);
  const officeExpertSaves = useRef({ server: '', queue: Promise.resolve(), saved: null as string | null, requested: null as string | null });
  function setOfficeSelection(selection: { server: string; hash: string } | undefined) {
    officeSelectionRef.current = selection;
    setOfficeSelectionState(selection);
  }
  const codingAgents = useMemo(() => backend.agents.filter(agent => !agent.officePreset), [backend.agents]);
  const codingWorkspaces = useMemo(() => workspaces.filter(item => !item.agent?.officePreset), [workspaces]);
  const officeExperts = useMemo(() => backend.agents.filter(agent => !agent.projectHash), [backend.agents]);
  const officeExpertsByID = useMemo(() => new Map(officeExperts.map(agent => [agent.id, agent])), [officeExperts]);
  const officeWorkspaces = useMemo(() => workspaces.filter(item => isAgentWorkspace(item) && !item.agent?.projectHash), [workspaces]);
  const officeSessions = useMemo(() => sessions
    .filter(item => item.workspaceHash && officeExpertsByID.has(item.workspaceHash) && item.mode !== 'tui')
    .sort((a, b) => (b.mtime || 0) - (a.mtime || 0)), [sessions, officeExpertsByID]);
  const visibleSessions = officeMode ? officeSessions : sessions.filter(item => !item.office && (!item.workspaceHash || !officeExpertsByID.get(item.workspaceHash)?.officePreset));
  const pets = usePets(api, backend.status === 'connected');
  const initialTheme = bootTheme();
  const [preferences, setPreferences] = useLocalState<Preferences>('preferences', initialTheme ? { ...defaultPreferences, theme: initialTheme } : defaultPreferences);
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;
  useEffect(() => { void setAppLanguage(languageFromPreference(preferences.language)); }, [preferences.language]);
  const uiPreferenceSave = useRef(0);
  const uiPreferenceDirty = useRef(false);
  const { profile, ready: profileReady, saveProfile: writeProfileLocal } = useLocalProfile();
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const [profileOpen, setProfileOpen] = useState(false);
  const [composerOptions, setComposerOptions] = useLocalState<ComposerOptions>('composer-options', defaultOptions);
  const [defaultModel, setDefaultModel] = useLocalState('default-model', defaultOptions.modelId);
  const [agentSettings, setAgentSettings] = useLocalState<AgentSettings>('agent-settings', defaultAgentSettings);
  const agentSettingsRef = useRef(agentSettings);
  agentSettingsRef.current = agentSettings;
  const [availableApplications, setAvailableApplications] = useState<string[] | null>(null);
  const [petReply, setPetReply] = useState<PetReply | null>(null);
  const [composerContext, setComposerContext] = useState<ComposerContext>(emptyContext);
  const [activeId, setActiveId] = useState<string | null>(null);
  const session = sessions.find(item => item.id === activeId);
  const officeSessionName = officeMode && session?.office ? session.name : undefined;
  const { workspace: codingWorkspace, select: selectCodingWorkspace, receive: receiveLastWorkspace, fail: failLastWorkspace } =
    useWorkspaceSelection(server, api, codingWorkspaces, backend.config?.workspace);
  const defaultOfficeWorkspace = officeExperts.find(expert => expert.officePreset === 'general')?.id ?? officeExperts[0]?.id ?? '';
  const officeWorkspace = officeSelection?.server === api.base && officeExpertsByID.has(officeSelection.hash)
    ? officeSelection.hash : defaultOfficeWorkspace;
  const workspace = officeMode ? officeWorkspace : codingWorkspace;
  function persistOfficeExpert(hash: string) {
    if (!hash.startsWith('agent_')) return;
    const key = api.base;
    let saves = officeExpertSaves.current;
    if (saves.server !== key) {
      saves = { server: key, queue: Promise.resolve(), saved: null, requested: null };
      officeExpertSaves.current = saves;
    }
    if (hash === (saves.requested ?? saves.saved)) return;
    saves.requested = hash;
    // Keep the newest expert last even when earlier writes are slow.
    saves.queue = saves.queue.then(async () => {
      if (saves.requested !== hash) return;
      await api.request('/ui-preferences', 'PUT', { lastOfficeExpert: hash });
      saves.saved = hash;
    }).catch(error => {
      if (saves.requested === hash) saves.requested = saves.saved;
      console.warn('[office] Failed to save the selected expert:', error);
    });
  }
  function setWorkspace(hash: string, inOffice = officeMode) {
    if (inOffice) {
      const previous = officeSelectionRef.current;
      const next = { server: api.base, hash };
      setOfficeSelection(next);
      if (previous?.server !== api.base || previous.hash !== hash) persistOfficeExpert(hash);
    } else selectCodingWorkspace(hash);
  }
  const [sidebar, setSidebar] = useState(() => window.innerWidth > 760);
  const [railMode, setRailMode] = useLocalState<ActivityRailMode>('activity-rail-mode', 'icons');
  const [railWidth, setRailWidth] = useLocalState<number>('activity-rail-width', DEFAULT_RAIL_WIDTH);
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 760px)').matches);
  const [expandedWorkspaces, setExpandedWorkspaces] = useState<string[]>([]);
  const openedSelectedWorkspace = useRef(false);
  useLayoutEffect(() => {
    const next = initialOpenWorkspace(expandedWorkspaces, workspace, workspaces, openedSelectedWorkspace.current);
    openedSelectedWorkspace.current = next.applied;
    if (next.expanded.length !== expandedWorkspaces.length || next.expanded.some((hash, index) => hash !== expandedWorkspaces[index])) setExpandedWorkspaces(next.expanded);
  }, [expandedWorkspaces, workspace, workspaces]);
  // Keep the shared sidebar mounted until its exit slide ends.
  const sidebarMounted = usePresence(sidebar);
  const [sessionDetails, setSessionDetails] = useState(false);
  const [sessionDetailsTab, setSessionDetailsTab] = useState('events');
  const [deleteSession, setDeleteSession] = useState<Session>();
  const [rollbackMessage, setRollbackMessage] = useState<Message>();
  const [progressRevision, setProgressRevision] = useState(0);
  const [workspaceEditors, setWorkspaceEditors] = useState<Record<string, WorkspaceTabsState>>({});
  const editorKey = `${server}/${workspace}${officeSessionName ? `/${officeSessionName}` : ''}`;
  const editorTabs = workspaceEditors[editorKey] || emptyWorkspaceTabs;
  const [projectDialog, setProjectDialog] = useState<Workspace>();
  // 'new' = 新建；否则携带正在编辑的智能体。
  const [agentEditor, setAgentEditor] = useState<'new' | CustomAgent>();
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [requirementsOpen, setRequirementsOpen] = useState(false);
  const [terminal, setTerminal] = useState(false);
  const [shellOpen, setShellOpen] = useState(false);
  const tuiCreating = useRef(false);
  const [homeTaskToolbar, setHomeTaskToolbar] = useState<HTMLDivElement | null>(null);
  const [homeShortcuts, setHomeShortcuts] = useState<HTMLDivElement | null>(null);
  const [gitBranch, setGitBranch] = useState('工作区');
  const [searchOpen, setSearchOpen] = useState(false);
  const [expertsOpen, setExpertsOpen] = useState(false);
  const [diaryOpen, setDiaryOpen] = useState(false);
  const [knowledgeOpen, setKnowledgeOpen] = useState(false);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const [capabilitiesTab, setCapabilitiesTab] = useState<CapabilitiesTab>('plugins');
  const [schedulesOpen, setSchedulesOpen] = useState(false);
  const [botsOpen, setBotsOpen] = useState(false);
  const [pluginPage, setPluginPage] = useState('');
  const [pluginNav, setPluginNav] = useState<{ id: string; title: string; icon?: PluginIconRef }[]>([]);
  const [pluginPanels, setPluginPanels] = useState<{ id: string; title: string; icon?: PluginIconRef }[]>([]);
  const [pluginNavRevision, setPluginNavRevision] = useState(0);
  const [officePromptsRevision, setOfficePromptsRevision] = useState(0);
  const [settingsTab, setSettingsTab] = useState('通用');
  const [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => { setPluginPanels([]); setPluginNav([]); }, [api]);
  useEffect(() => {
    if (!settingsOpen || backend.status !== 'connected') return;
    const controller = new AbortController();
    void backend.refreshProviders(controller.signal).catch(() => {});
    return () => controller.abort();
  }, [settingsOpen, backend.status, backend.refreshProviders]);
  useEffect(() => {
    if (backend.status !== 'connected') return;
    const controller = new AbortController();
    void api.request<{ id: string; sidebar?: { title?: string; icon?: PluginIconRef }; panel?: { title?: string; icon?: PluginIconRef } }[]>('/plugins', 'GET', undefined, controller.signal)
      .then(items => {
        if (controller.signal.aborted) return;
        setPluginNav(items.flatMap(item => item.sidebar?.title ? [{ id: item.id, title: item.sidebar.title, icon: item.sidebar.icon }] : []));
        setPluginPanels(items.flatMap(item => item.panel?.title ? [{ id: item.id, title: item.panel.title, icon: item.panel.icon }] : []));
      })
      .catch(() => {});
    return () => controller.abort();
  }, [api, backend.status, settingsOpen, pluginNavRevision]);
  useEffect(() => {
    if (pluginPage && !pluginNav.some(item => item.id === pluginPage)) setPluginPage('');
  }, [pluginNav, pluginPage]);
  const [menu, setMenu] = useState<string | { composer: ComposerMenu } | null>(null);
  const [draft, setDraft] = useState('');
  const modeViews = useRef<Partial<Record<'office' | 'coding', {
    server: string; workspace: string; activeId: string | null; draft: string; context: ComposerContext;
  }>>>({});
  const [newAgentId, setNewAgentId] = useLocalState('agent-engine', 'native');
  // 新项目会话绑定的自定义智能体角色；仅项目工作区 + 内置引擎生效。
  const [newCustomAgentId, setNewCustomAgentId] = useLocalState('agent-persona', '');
  const [agentPreferencesServer, setAgentPreferencesServer] = useState<string>();
  const [agentPreferencesRevision, setAgentPreferencesRevision] = useState(0);
  const [agentPreferencesError, setAgentPreferencesError] = useState('');
  const [agentSelectionBusy, setAgentSelectionBusy] = useState(false);
  const [engines, setEngines] = useState<AgentEngine[]>([]);
  const [acpPlans, setAcpPlans] = useState<Record<string, AcpPlanEntry[]>>({});
  const [acpCommands, setAcpCommands] = useState<Record<string, AcpCommand[]>>({});
  const [pendingInputs, setPendingInputs] = useState<Record<string, ElicitationRequest[]>>({});
  const choiceDrafts = useRef<InteractionDraftCache<ChoiceAnswer>>(new Map());
  const elicitationDrafts = useRef<InteractionDraftCache<unknown>>(new Map());
  // The backend re-detects installed Agent runtimes on every request; bump this to refresh
  // after the user installs a missing runtime outside the app.
  const [enginesRevision, setEnginesRevision] = useState(0);
  const [enginesError, setEnginesError] = useState('');
  const [enginesLoading, setEnginesLoading] = useState(true);
  const [agentConfigs, setAgentConfigs] = useState<Record<string, AgentConfigOption[]>>({});
  // Home has no session yet, but its composer still advertises the selected
  // Agent's options. The prepared backend session is reused by the first send.
  const [newAgentConfig, setNewAgentConfig] = useState<{ key: string; options: AgentConfigOption[] } | null>(null);
  // Read synchronously when the prepared draft becomes a conversation.
  const newAgentConfigRef = useRef<{ key: string; options: AgentConfigOption[] } | null>(null);
  function storeNewAgentConfig(next: { key: string; options: AgentConfigOption[] } | null) {
    newAgentConfigRef.current = next;
    setNewAgentConfig(next);
  }
  // Last known option list per backend and Agent. The home composer shows it
  // (disabled) while the Agent reconnects instead of collapsing into a spinner.
  const [agentConfigCache, setAgentConfigCache] = useLocalState<Record<string, AgentConfigOption[]>>('agent-config-cache', {});
  const preparedNewSession = useRef<{ key: string; target: Session } | null>(null);
  const agentConfigRequest = useRef(0);
  const [agentDraftRevision, setAgentDraftRevision] = useState(0);
  // A draft's Agent choices are already authoritative when it becomes a real
  // session. Remember the id briefly so selecting it does not fire a redundant
  // configuration read that would race (and lose to) the first prompt.
  const seededConfigAt = useRef<Record<string, number>>({});
  const [agentConfigBusy, setAgentConfigBusy] = useState<string>();
  const [agentConfigError, setAgentConfigError] = useState('');
  const [agentConfigRevision, setAgentConfigRevision] = useState(0);
  const [occupiedSessions, setOccupiedSessions] = useState<Set<string>>(() => new Set());
  const forkRequest = useRef<string>();
  const [forkBusy, setForkBusy] = useState<string>();
  const [branchTarget, setBranchTarget] = useState<{ source: Session; messageCount: number; server: string }>();
  const occupiedSessionsRef = useRef(occupiedSessions);
  const composerViewRef = useRef({ server, activeId, draft, draftKey: '' });
  const runs = useMemo(() => new SessionRuns(), []);
  useSyncExternalStore(runs.subscribe, runs.getSnapshot);
  const [toast, setToast] = useState('');
  const [rename, setRename] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [systemDark, setSystemDark] = useState(window.matchMedia('(prefers-color-scheme: dark)').matches);
  const sendingQueued = useRef(new Set<string>());
  const sendMessageRef = useRef(sendMessage);
  sendMessageRef.current = sendMessage;
  const [queuedMessages, setQueuedMessages] = useState<Record<string, QueuedMessage[]>>({});
  const queuedRef = useRef(queuedMessages);
  useEffect(() => { queuedRef.current = queuedMessages; }, [queuedMessages]);
  // Live sessions for async senders: a resumed turn must find the bubble it is
  // continuing even while several choice answers are sent back to back.
  const sessionsRef = useRef(sessions);
  useEffect(() => { sessionsRef.current = sessions; }, [sessions]);
  const [remoteRun, setRemoteRun] = useState<{ id: string; requestId?: string | null } | null>(null);
  const remoteRunRef = useRef<string | null>(null);
  const sessionStatusRevision = useRef(0);
  const historyRequest = useRef<AbortController>();
  const [historyState, setHistoryState] = useState<{ id: string; error?: string }>();
  const toastTimer = useRef<ReturnType<typeof setTimeout>>();
  const notifiedUpdate = useRef('');
  const textarea = useRef<HTMLTextAreaElement>(null);
  const scrollArea = useRef<HTMLDivElement>(null);
  // Legacy Chat.vue scroll state: programmatic follow only while the user has
  // not scrolled away, and a floating "back to bottom" button otherwise.
  const userScrolledAway = useRef(false);
  const lastScrollTop = useRef(0);
  const scrollCorrection = useRef<number | null>(null);
  const lastUpWheelAt = useRef(0);
  // Legacy `Chat.vue` virtualWindow offsets, published by the message list so the
  // thumbnail dock can jump to a message that is currently unmounted.
  const messageOffsets = useRef<number[]>([]);
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  // Legacy Chat.vue floating log stack (SSE `log`, `copy-success`, `app-notify`).
  const chatLogs = useChatLogs();
  const settingsQueue = useRef(Promise.resolve());
  const composerHistory = useMemo(() => session ? getSessionMessages(session).map(message => message.text) : [], [session?.messages, session?.kind]);
  const sessionTabs = useMemo(() => tabsForSession(editorTabs, session?.name), [editorTabs, session?.name]);
  const isHome = !session;
  const workspaceEntry = workspaces.find(item => item.hash === workspace);
  const sessionWorkspaceEntry = session ? workspaces.find(item => item.hash === session.workspaceHash) : undefined;
  // 聊天域（纯聊天与未绑定项目的智能体）不带项目上下文：隐藏文件/Git 面板、@ 引用、MCP 透传、关联项目与隔离分支。
  const chatMode = officeMode || isChatScoped(workspaceEntry) || isChatScoped(sessionWorkspaceEntry)
    || workspace === CHAT_WORKSPACE.hash || session?.workspaceHash === CHAT_WORKSPACE.hash;
  // 自定义智能体只支持内置引擎，绑定项目的也一样。
  const agentLocked = isAgentWorkspace(workspaceEntry) || isAgentWorkspace(sessionWorkspaceEntry);
  const [panelOpen, setChanges, changesTab, setChangesTab] = useProjectPanel(server, officeMode ? '::office' : session?.workspaceHash || workspace);
  const surfaceOpen = expertsOpen || diaryOpen || skillsOpen || schedulesOpen || botsOpen || !!pluginPage || settingsOpen || knowledgeOpen;
  const changes = panelOpen && !surfaceOpen;
  const changesMounted = usePresence(changes);
  const requestedAgentId = session?.agentId || (session ? 'native' : newAgentId);
  // External ACP engines own their own toolset, so chat-scoped workspaces and
  // custom agents stay on Native.
  const agentId = chatMode || agentLocked ? 'native' : requestedAgentId;
  const externalAgent = agentId !== 'native';
  // 草稿角色只在新会话首页参与装配：项目工作区 + Loopra Native，
  // 已有会话一律沿用自身 .meta 绑定，不吃首页草稿。
  const draftAgentId = !session && !chatMode && !agentLocked && agentId === 'native' ? newCustomAgentId : '';
  // 草稿角色持久化在本地，指向的智能体可能已删除；列表加载完成后清空失效草稿。
  useEffect(() => {
    if (!validDraftAgentId(newCustomAgentId, codingAgents, backend.agentsLoaded)) setNewCustomAgentId('');
  }, [newCustomAgentId, codingAgents, backend.agentsLoaded, setNewCustomAgentId]);
  const agentPersonaId = session?.customAgentId || draftAgentId;
  const selectedEngineAvailable = engines.find(item => item.id === agentId)?.available;
  const agentConfigKey = `${server}::${workspace}::${agentId}::${agentPersonaId}${officeMode ? '::office' : ''}`;
  const homeRunKey = draftRunKey(server, workspace, agentId, agentDraftRevision);
  const currentRunKey = session ? sessionRunKey(server, session.id) : homeRunKey;
  composerViewRef.current = { server, activeId, draft, draftKey: homeRunKey };
  const currentRun = runs.get(currentRunKey);
  const generatingId = currentRun ? session?.id || 'creating' : null;
  const liveSpeed = runs.speed(currentRunKey);
  const anyGenerating = runs.hasActive(server);
  const runningIds = runs.runningIds(server);
  const unreadIds = runs.unreadIds(server, sessions);
  useEffect(() => { if (session) runs.markRead(server, session.id); }, [runs, server, session?.id]);
  const agentPreferencesReady = agentPreferencesServer === server;
  const composerConfigBusy = !!agentConfigBusy || (!session && (!agentPreferencesReady || agentSelectionBusy || newAgentConfig?.key !== agentConfigKey));
  const tuiOn = session?.mode === 'tui';
  const tuiVisible = canUseTui(agentId, { chatMode, surface: surfaceOpen, session: !!session });
  const tuiReason = tuiDisabledReason(agentId, { chatMode, surface: surfaceOpen, session: !!session, busy: !!generatingId || !!remoteRun });
  useEffect(() => {
    if (backend.status !== 'connected') return;
    const controller = new AbortController();
    setAgentPreferencesServer(undefined);
    setAgentPreferencesError('');
    agentConfigRequest.current++;
    preparedNewSession.current = null;
    storeNewAgentConfig(null);
    void (async () => {
      const saved = await api.request<{ selectedAgent: string | null }>('/agent-engines/preferences', 'GET', undefined, controller.signal);
      // Migrate the local selection only on the first run. Afterwards the backend
      // is authoritative, including when the desktop core starts on another port.
      const selected = saved.selectedAgent || newAgentId;
      if (!saved.selectedAgent) await api.request('/agent-engines/preferences', 'PUT', { selectedAgent: selected }, controller.signal);
      if (controller.signal.aborted) return;
      setNewAgentId(selected);
      setAgentPreferencesError('');
      setAgentPreferencesServer(server);
    })().catch(error => {
      if (!controller.signal.aborted) setAgentPreferencesError(`读取 Agent 偏好失败：${error instanceof Error ? error.message : String(error)}`);
    });
    return () => controller.abort();
  }, [api, backend.status, agentPreferencesRevision]);
  useEffect(() => {
    setAgentConfigError('');
    if (!session?.name || !session.workspaceHash || session.mode === 'tui' || backend.status !== 'connected') return;
    if (runs.get(sessionRunKey(server, session.id))) { setAgentConfigBusy(undefined); return; }
    // Just converted from a preconfigured draft: the Agent already holds these
    // choices, so a read here only competes with the first prompt for the process.
    const seededAt = seededConfigAt.current[session.id];
    if (seededAt && Date.now() - seededAt < 5000 && !isSessionOccupied(session.id)) return;
    const controller = new AbortController();
    const id = session.id;
    const busyKey = `${id}:${++agentConfigRequest.current}`;
    setAgentConfigBusy(busyKey);
    void api.request<{ configOptions: AgentConfigOption[] }>(`/agent-engines/config?${sessionQuery(session)}`, 'GET', undefined, controller.signal)
      .then(result => {
        if (controller.signal.aborted) return;
        setAgentConfigs(current => ({ ...current, [id]: result.configOptions }));
        cacheAgentConfig(session.agentId || 'native', result.configOptions);
        recordSessionOccupancy(id, false);
        if (queuedRef.current[id]?.length) void sendQueuedMessage(id);
      })
      .catch(error => {
        if (controller.signal.aborted) return;
        if (isSessionOccupiedError(error)) recordSessionOccupancy(id, true);
        else if (isSessionOccupied(id)) notify(`检查失败：${error instanceof Error ? error.message : String(error)}`);
        else setAgentConfigError(error instanceof Error ? error.message : String(error));
      })
      .finally(() => setAgentConfigBusy(current => current === busyKey ? undefined : current));
    return () => controller.abort();
  }, [api, session?.id, backend.status, agentConfigRevision, generatingId]);
  useEffect(() => {
    if (backend.status !== 'connected') return;
    const controller = new AbortController();
    setEnginesLoading(true);
    setEnginesError('');
    void api.request<AgentEngine[]>('/agent-engines', 'GET', undefined, controller.signal)
      .then(result => { if (!controller.signal.aborted) { setEngines(result); setEnginesError(''); } })
      .catch(error => {
        if (controller.signal.aborted) return;
        setEngines([]);
        setEnginesError(`检测 Agent 运行环境失败：${error instanceof Error ? error.message : String(error)}`);
      }).finally(() => { if (!controller.signal.aborted) setEnginesLoading(false); });
    return () => controller.abort();
  }, [api, backend.status, enginesRevision]);
  // Pending HITL/ask_choice cards drive the composer popup. Read from the live
  // session messages (not demo history) so mock/offline sessions never pop it.
  const pendingChoices = useMemo(() => collectPendingChoices(session?.messages || []), [session?.messages]);
  const currentWorkspace = workspaces.find(item => item.hash === workspace);
  const pluginContext = useMemo(() => ({ workspaceHash: currentWorkspace?.hash, workspaceDir: currentWorkspace?.path,
    sessionId: session?.id, filePath: editorTabs.files.find(file => file.path === editorTabs.active)?.path,
  }), [currentWorkspace?.hash, currentWorkspace?.path, session?.id, editorTabs.files, editorTabs.active]);
  const projectWorkspaces = useMemo(() => workspaces.filter(isProjectWorkspace), [workspaces]);
  // 分支对话框的引擎候选项按源会话所在工作区判定：纯聊天与智能体
  // 工作区只允许 Loopra Native。
  const branchWorkspace = branchTarget ? workspaces.find(item => item.hash === branchTarget.source.workspaceHash) : undefined;
  const branchEngines = branchWorkspace && !isProjectWorkspace(branchWorkspace) ? engines.filter(engine => engine.id === 'native') : engines;
  const selectedExpert = officeMode ? officeExpertsByID.get(workspace) : undefined;
  const workspaceName = selectedExpert ? officeExpertName(selectedExpert, t) : currentWorkspace?.name || '选择工作区';
  useEffect(() => {
    setTerminal(false);
    setShellOpen(false);
  }, [workspace]);
  // A new chat has no session yet, but the Agent's choices are already known:
  // prepare them in the background so the composer never asks for a manual step.
  useEffect(() => {
    if (session || !currentWorkspace || backend.status !== 'connected' || !backend.ready || !agentPreferencesReady || agentSelectionBusy) return;
    if (newAgentConfig?.key === agentConfigKey || preparedNewSession.current?.key === agentConfigKey) return;
    // Wait for installation detection, and depend on its boolean result. A
    // second catalog response must not cancel an ACP process already opening.
    if (selectedEngineAvailable !== true) return;
    const controller = new AbortController();
    // Debounce so StrictMode's throwaway first effect (and rapid Agent toggles)
    // never spawns a backend session that nobody asked for.
    const timer = setTimeout(() => void loadNewAgentConfig(currentWorkspace.hash, agentId, controller.signal, officeMode), 120);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [session, agentConfigKey, currentWorkspace?.hash, backend.status, backend.ready, newAgentConfig?.key, selectedEngineAvailable, agentId, agentPreferencesReady, agentSelectionBusy, agentDraftRevision]);

  useLayoutEffect(() => {
    // Root tokens also reach NextUI menus, modals and tooltips rendered in portals.
    const root = document.documentElement;
    root.style.setProperty('--ui-scale', String(preferences.fontScale / 100));
    return () => { root.style.removeProperty('--ui-scale'); };
  }, [preferences.fontScale]);

  function notify(message: string) { setToast(message); clearTimeout(toastTimer.current); toastTimer.current = setTimeout(() => setToast(''), 2600); }
  // 智能体列表加载失败不拖垮连接，错误只提示一次（内容变化时再次提示）。
  useEffect(() => { if (backend.agentsError) notify(`加载智能体失败：${backend.agentsError}`); }, [backend.agentsError]);
  async function agentSaved(saved: CustomAgent) {
    await backend.refreshWorkspaces();
    notify(`智能体「${saved.name}」已保存`);
    // 新建后直接选中新智能体的主页；编辑停留原处。
    if (agentEditor === 'new') newSession(saved.id);
  }
  async function agentDeleted(deleted: CustomAgent) {
    await backend.refreshWorkspaces();
    notify(`智能体「${deleted.name}」已删除`);
    clearDeletedAgentSelection(deleted);
  }
  function clearDeletedAgentSelection(deleted: CustomAgent) {
    // 当前停留在被删智能体（或其会话）时回到纯聊天主页。
    if (workspace === deleted.id || session?.workspaceHash === deleted.id) {
      setActiveId(null); setWorkspace(CHAT_WORKSPACE.hash);
    }
  }
  function currentClientSettings(): ClientSettings {
    return { preferences: preferencesRef.current, profile: profileRef.current, petEnabled: agentSettingsRef.current.petEnabled, officeMode: officeModeRef.current };
  }
  function persistClientSettings(settings: ClientSettings, reportError: boolean) {
    uiPreferenceDirty.current = true;
    const seq = ++uiPreferenceSave.current;
    void api.request('/ui-preferences', 'PUT', toStoredSettings(settings))
      .then(() => { if (seq === uiPreferenceSave.current) uiPreferenceDirty.current = false; })
      .catch(error => { if (reportError && seq === uiPreferenceSave.current) notify(`设置保存失败：${error instanceof Error ? error.message : error}`); });
  }
  function applyClientSettings(settings: ClientSettings) {
    preferencesRef.current = settings.preferences;
    profileRef.current = settings.profile;
    agentSettingsRef.current = { ...agentSettingsRef.current, petEnabled: settings.petEnabled };
    officeModeRef.current = settings.officeMode;
    setOfficeMode(settings.officeMode);
    setPreferences(settings.preferences);
    setAgentSettings(current => ({ ...current, petEnabled: settings.petEnabled }));
    void writeProfileLocal(settings.profile);
  }
  function savePreferences(next: Preferences) {
    preferencesRef.current = next;
    setPreferences(next);
    persistClientSettings({ ...currentClientSettings(), preferences: next }, true);
  }
  async function changePetVisibility(visible: boolean) {
    if (pets.loading) return;
    try {
      const ready = !visible || await pets.ensureActive();
      if (composerViewRef.current.server !== server) return;
      if (!ready) { openSettings('宠物'); return; }
      await saveAgentSettings({ ...agentSettingsRef.current, petEnabled: visible });
    } catch (error) {
      if (composerViewRef.current.server === server) notify(t('nav.petFailed', { error: error instanceof Error ? error.message : String(error) }));
    }
  }
  async function saveProfile(value: Parameters<typeof writeProfileLocal>[0]) {
    const next = normalizeProfile(value);
    await writeProfileLocal(next);
    profileRef.current = next;
    persistClientSettings({ ...currentClientSettings(), profile: next }, true);
  }
  useEffect(() => {
    if (backend.status !== 'connected' || !profileReady) return;
    const key = api.base;
    setClientSettingsLoad(current => current.key === key ? current : { key, status: 'loading' });
    const controller = new AbortController();
    const readSeq = uiPreferenceSave.current;
    void api.request<StoredUIPreferences>('/ui-preferences', 'GET', undefined, controller.signal)
      .then(saved => {
        if (controller.signal.aborted) return;
        receiveLastWorkspace(typeof saved.lastWorkspace === 'string' ? saved.lastWorkspace : '');
        const lastOfficeExpert = typeof saved.lastOfficeExpert === 'string' ? saved.lastOfficeExpert : '';
        if (officeSelectionRef.current?.server !== key) setOfficeSelection(lastOfficeExpert ? { server: key, hash: lastOfficeExpert } : undefined);
        if (readSeq === uiPreferenceSave.current) {
          if (!saved.persisted || uiPreferenceDirty.current) {
            persistClientSettings(currentClientSettings(), false);
          } else {
            const merged = mergeStoredSettings(saved, currentClientSettings());
            applyClientSettings(merged.settings);
            if (!merged.complete) persistClientSettings(merged.settings, false);
          }
        }
        setClientSettingsLoad({ key, status: 'ready' });
      })
      .catch(cause => {
        if (controller.signal.aborted) return;
        failLastWorkspace();
        setClientSettingsLoad(current => current.key === key && current.status === 'ready' ? current : { key, status: 'error', error: cause instanceof Error ? cause.message : String(cause) });
      });
    return () => controller.abort();
  }, [api, backend.status, profileReady, clientSettingsRetry, setPreferences, setAgentSettings, receiveLastWorkspace, failLastWorkspace]);
  const coreUpdate = useCoreServiceUpdate(api, notify, () => { setSettingsOpen(false); setMenu(null); }, settingsOpen && !isDesktopWindow());
  const desktopUpdate = useDesktopUpdate(anyGenerating || remoteRun ? '任务正在运行，请在任务结束后重启安装。'
    : coreUpdate.update?.running || coreUpdate.startingUpdate ? '核心服务正在更新，请在完成后重启安装。' : '',
    () => { setSettingsOpen(false); setMenu(null); });
  useEffect(() => {
    const check = backend.updateCheck;
    if (desktopUpdate.available || !check?.hasNewVersion || !check.latestVersion || notifiedUpdate.current === check.latestVersion) return;
    notifiedUpdate.current = check.latestVersion;
    notify(`发现新版本 v${check.latestVersion}，点击顶栏版本查看`);
  }, [backend.updateCheck, desktopUpdate.available]);
  function selectMainTab(path: string | null, key = editorKey) { setWorkspaceEditors(current => ({ ...current, [key]: { ...(current[key] || emptyWorkspaceTabs), active: path } })); }
  function openFile(file: WorkspaceFile) { setWorkspaceEditors(current => ({ ...current, [editorKey]: openWorkspaceFile(current[editorKey] || emptyWorkspaceTabs, file, currentWorkspace?.path) })); if (narrow) setChanges(false); }
  function changeFilePath(from: string, to?: string) { setWorkspaceEditors(current => ({ ...current, [editorKey]: updateWorkspaceFilePath(current[editorKey] || emptyWorkspaceTabs, from, to) })); }
  function closeFile(path: string) { setWorkspaceEditors(current => ({ ...current, [editorKey]: closeWorkspaceFile(current[editorKey] || emptyWorkspaceTabs, path) })); }
  function closeSubAgent(subSessionId: string) { setWorkspaceEditors(current => ({ ...current, [editorKey]: closeSubAgentTab(current[editorKey] || emptyWorkspaceTabs, subSessionId) })); }
  useSubAgentTabs(api, server, session, backend.status === 'connected' && !chatMode, generatingId, setWorkspaceEditors);
  function mutation(task: () => Promise<void>, scope: 'global' | 'session' = 'global') {
    const result = settingsQueue.current.then(async () => {
      if (scope === 'global' ? runs.hasActive(server) : runs.get(currentRunKey)) throw new Error('请等待当前回复结束后再修改运行配置');
      if (backend.status !== 'connected') throw new Error('尚未连接 Loopra');
      await task();
    });
    settingsQueue.current = result.catch(error => { notify(`保存失败：${error instanceof Error ? error.message : error}`); });
    return result;
  }
  function isSessionOccupied(id: string) { return occupiedSessionsRef.current.has(`${server}::${id}`); }
  function recordSessionOccupancy(id: string, occupied: boolean) {
    const key = `${server}::${id}`;
    const next = new Set(occupiedSessionsRef.current);
    if (occupied) next.add(key); else next.delete(key);
    occupiedSessionsRef.current = next;
    setOccupiedSessions(next);
  }
  // 端口每次启动都会变，缓存不能带 origin，否则刷新后工具栏只能干等 ACP 握手。
  function cachedAgentOptions(agent: string) {
    const id = agent || 'native';
    const exact = agentConfigCache[id];
    if (exact?.length) return exact;
    const suffix = `::${id}`;
    for (const [key, options] of Object.entries(agentConfigCache)) {
      if (key.endsWith(suffix) && options.length) return options;
    }
    return undefined;
  }
  function cacheAgentConfig(agent: string, options: AgentConfigOption[]) {
    const id = agent || 'native';
    // fusionSidekick* 是按会话的选择，不进入按引擎缓存的默认值。
    setAgentConfigCache(current => ({ ...current, [id]: id === 'native' ? options.filter(option => option.id !== 'fusionSidekick' && option.id !== 'fusionSidekickEffort') : options }));
  }
  const composerAgentOptions = session
    ? (Object.prototype.hasOwnProperty.call(agentConfigs, session.id) ? agentConfigs[session.id] : cachedAgentOptions(session.agentId || 'native'))
    : newAgentConfig?.key === agentConfigKey ? newAgentConfig.options : cachedAgentOptions(agentId);
  function saveOptions(next: ComposerOptions) {
    if (externalAgent) { setComposerOptions(next); return Promise.resolve(); }
    return mutation(async () => {
      const prepared = preparedNewSession.current;
      const target = session || (prepared?.key === agentConfigKey ? prepared.target : undefined) || await prepareAgentConfig();
      if (!target) return;
      const changes: [string, string][] = [];
      if (next.modelId !== composerOptions.modelId) changes.push(['model', next.modelId]);
      if (next.mode !== composerOptions.mode) changes.push(['mode', permissionValue(next.mode)]);
      if (next.effort !== composerOptions.effort) changes.push(['effort', next.effort]);
      if (next.fast !== composerOptions.fast) changes.push(['fast', next.fast ? 'on' : 'off']);
      for (const [configId, value] of changes) {
        const result = await api.request<{ configOptions: AgentConfigOption[] }>('/agent-engines/config', 'PUT',
          { workspaceHash: target.workspaceHash, sessionName: target.name, configId, value });
        if (session) setAgentConfigs(current => ({ ...current, [target.id]: result.configOptions }));
        else {
          const draft = newAgentConfigRef.current;
          if (draft?.key === agentConfigKey) storeNewAgentConfig({ ...draft, options: result.configOptions });
        }
        cacheAgentConfig(target.agentId || agentId, result.configOptions);
      }
      if (composerViewRef.current.server === server && composerViewRef.current.activeId === (session?.id || null) && (session || composerViewRef.current.draftKey === homeRunKey)) setComposerOptions(next);
    }, 'session').catch(() => {});
  }
  /**
   * Fetch the selected Agent's defaults for the home composer. The returned
   * session name is kept only as a draft: it becomes visible when the first
   * message is sent, so browsing the home page never adds empty sessions.
   */
  async function loadNewAgentConfig(workspaceHash: string, requestedAgent: string, signal?: AbortSignal, inOffice = false) {
    const key = `${server}::${workspaceHash}::${requestedAgent}::${draftAgentId}${inOffice ? '::office' : ''}`;
    const request = ++agentConfigRequest.current;
    const busyId = `new:${key}:${request}`;
    setAgentConfigBusy(busyId); setAgentConfigError('');
    try {
      const prepared = await api.request<{ sessionName: string; agentId: string; customAgentId?: string; configOptions: AgentConfigOption[]; office?: boolean }>('/agent-engines/prepare', 'POST',
        { workspaceHash, sessionName: undefined, agentId: requestedAgent, customAgentId: draftAgentId || undefined, office: inOffice || undefined }, signal);
      if (signal?.aborted || request !== agentConfigRequest.current) return;
      const project = workspaces.find(item => item.hash === workspaceHash);
      if (!project) return;
      const target = remoteSession({ name: prepared.sessionName, agentId: prepared.agentId, customAgentId: prepared.customAgentId || draftAgentId || undefined, title: '新会话', messageCount: 0, mtime: Date.now(), office: prepared.office }, project);
      preparedNewSession.current = { key, target };
      // Preparation restores the backend's per-Agent defaults before returning.
      storeNewAgentConfig({ key, options: prepared.configOptions });
      cacheAgentConfig(prepared.agentId, prepared.configOptions);
    } catch (error) {
      if (signal?.aborted || request !== agentConfigRequest.current) return;
      const message = error instanceof Error ? error.message : String(error);
      setAgentConfigError(message); notify(message);
    } finally {
      setAgentConfigBusy(current => current === busyId ? undefined : current);
    }
  }
  async function prepareAgentConfig() {
    if (!currentWorkspace) { notify('请先选择工作区'); return; }
    setAgentConfigBusy(session?.id || 'new'); setAgentConfigError('');
    try {
      const prepared = await api.request<{ sessionName: string; agentId: string; customAgentId?: string; configOptions: AgentConfigOption[]; office?: boolean }>('/agent-engines/prepare', 'POST',
        { workspaceHash: currentWorkspace.hash, sessionName: session?.name, agentId, customAgentId: session?.customAgentId || draftAgentId || undefined, office: !session && officeMode || undefined });
      const options = prepared.configOptions;
      const target = session || remoteSession({ name: prepared.sessionName, agentId: prepared.agentId, customAgentId: prepared.customAgentId || draftAgentId || undefined, title: '新会话', messageCount: 0, mtime: Date.now(), office: prepared.office }, currentWorkspace);
      if (!session) cacheAgentConfig(prepared.agentId, options);
      setAgentConfigs(current => ({ ...current, [target.id]: options }));
      // A fresh session goes to the top, matching the server's newest-first list.
      if (!session) { setSessions(current => [target, ...current]); setActiveId(target.id); pinNewSession(currentWorkspace.hash, target.name); }
      return target;
    } catch (error) { const message = error instanceof Error ? error.message : String(error); setAgentConfigError(message); notify(message); }
    finally { setAgentConfigBusy(undefined); }
  }
  function retryAgentConfig() {
    if (!session && !agentPreferencesReady) { setAgentPreferencesRevision(value => value + 1); return; }
    if (!session && (enginesError || selectedEngineAvailable !== true)) { setEnginesRevision(value => value + 1); return; }
    if (session) { setAgentConfigRevision(value => value + 1); return; }
    if (currentWorkspace) void loadNewAgentConfig(currentWorkspace.hash, agentId, undefined, officeMode);
  }
  async function changeAgentConfig(configId: string, value: string | boolean) {
    const prepared = preparedNewSession.current;
    const target = session || (prepared?.key === agentConfigKey ? prepared.target : undefined);
    if (!target) return;
    setAgentConfigBusy(target.id);
    try {
      const result = await api.request<{ configOptions: AgentConfigOption[] }>('/agent-engines/config', 'PUT',
        { workspaceHash: target.workspaceHash, sessionName: target.name, configId, value });
      if (session) setAgentConfigs(current => ({ ...current, [target.id]: result.configOptions }));
      else {
        const draft = newAgentConfigRef.current;
        if (draft?.key === agentConfigKey) storeNewAgentConfig({ ...draft, options: result.configOptions });
      }
      cacheAgentConfig(target.agentId || agentId, result.configOptions);
      if ((target.agentId === 'native' || !target.agentId) && composerViewRef.current.server === server && composerViewRef.current.activeId === (session?.id || null) && (session || composerViewRef.current.draftKey === homeRunKey)) {
        // Native choices also feed the settings page, so
        // mirror the Agent's authoritative config back into composer options.
        setComposerOptions(current => {
          const next = { ...current };
          const model = result.configOptions.find(option => option.id === 'model');
          const mode = result.configOptions.find(option => option.id === 'mode');
          const effort = result.configOptions.find(option => option.id === 'effort');
          const fast = result.configOptions.find(option => option.id === 'fast');
          if (model && typeof model.currentValue === 'string') next.modelId = model.currentValue;
          if (mode && typeof mode.currentValue === 'string') next.mode = permissionLabel(mode.currentValue);
          // An omitted effort option means the model sends no effort at all;
          // keep the mirror empty instead of reviving the previous choice.
          next.effort = effort && typeof effort.currentValue === 'string' ? effort.currentValue : '';
          if (fast) next.fast = fast.currentValue === true || fast.currentValue === 'on';
          return next;
        });
      }
    } catch (error) {
      if (isSessionOccupiedError(error)) recordSessionOccupancy(target.id, true);
      else notify(`保存失败：${error instanceof Error ? error.message : String(error)}`);
    }
    finally { setAgentConfigBusy(current => current === target.id ? undefined : current); }
  }
  function saveDefaultModel(id: string) {
    void mutation(async () => {
      const model = getModelCatalog(providers).find(item => item.id === id);
      if (!model) throw new Error('请选择有效模型');
      await api.request('/config', 'PUT', { model: model.name, modelChannelId: model.providerId }); setDefaultModel(id); notify('默认模型已保存到 Loopra');
    }).catch(() => {});
  }
  async function saveProviders(next: Provider[]) {
    await mutation(async () => {
      const catalog = getModelCatalog(next);
      if (!catalog.length) throw new Error('至少保留一个可用模型');
      const fallback = catalog.find(model => model.id === defaultModel) || catalog[0];
      await api.request('/config', 'PUT', { modelChannels: providerChannels(next), model: fallback.name, modelChannelId: fallback.providerId });
      await backend.refresh(); notify('模型渠道已保存到 Loopra');
      // Per-model effort catalogs change the advertised options: re-read the
      // active Native session and refresh the prepared native home draft.
      if (session && (session.agentId || 'native') === 'native') setAgentConfigRevision(value => value + 1);
      const prepared = preparedNewSession.current;
      if (!session && prepared && (prepared.target.agentId || 'native') === 'native') {
        try {
          const result = await api.request<{ configOptions: AgentConfigOption[] }>(`/agent-engines/config?${sessionQuery(prepared.target)}`, 'GET');
          if (preparedNewSession.current === prepared) {
            const draft = newAgentConfigRef.current;
            if (draft?.key === prepared.key) storeNewAgentConfig({ ...draft, options: result.configOptions });
            cacheAgentConfig(prepared.target.agentId || 'native', result.configOptions);
          }
        } catch {
          // A stale draft refresh is best-effort; the next home view re-fetches.
        }
      }
    });
  }
  async function saveAgentSettings(next: AgentSettings) {
    if (next.serverUrl !== server) {
      setServer(serverAddress(next.serverUrl));
      setActiveId(null);
      return;
    }
    if (next.petEnabled !== agentSettings.petEnabled) {
      agentSettingsRef.current = { ...agentSettingsRef.current, petEnabled: next.petEnabled };
      persistClientSettings(currentClientSettings(), true);
    }
    const changed = <K extends keyof AgentSettings>(key: K) => JSON.stringify(next[key]) !== JSON.stringify(agentSettings[key]);
    const localOnly = !(['systemPrompt', 'tools', 'imageModel', 'toolModel'] as const).some(changed);
    if (localOnly) { setAgentSettings(next); return; }
    await mutation(async () => {
      const patch: Record<string, unknown> = {};
      if (changed('tools')) patch.disabledTools = next.tools.filter(tool => !tool.enabled).map(tool => tool.name);
      for (const [key, modelKey, channelKey] of [['imageModel', 'imageUnderstandingModel', 'imageUnderstandingModelChannelId'], ['toolModel', 'toolModel', 'toolModelChannelId']] as const) {
        if (changed(key)) { const model = getModelCatalog(providers).find(item => item.id === next[key]); patch[modelKey] = model?.name || ''; patch[channelKey] = model?.providerId || ''; }
      }
      if (Object.keys(patch).length) await api.request('/config', 'PUT', patch);
      if (changed('systemPrompt')) await api.request('/loopra-md', 'PUT', next.systemPrompt);
      setAgentSettings(next); notify('配置已保存到 Loopra');
    });
  }
  function beginRenameSession(target: Session) {
    setRename(target.id);
    setRenameValue(target.title);
    setMenu(null);
  }
  async function renameSession() {
    if (!renameValue.trim()) return;
    const target = sessions.find(item => item.id === rename); if (!target) return;
    try { await api.request(sessionRoute(target, '/title'), 'PUT', { title: renameValue.trim() }); setSessions(current => current.map(item => item.id === rename ? { ...item, title: renameValue.trim() } : item)); setRename(null); notify('会话已重命名'); }
    catch (error) { notify(`重命名失败：${error instanceof Error ? error.message : error}`); }
  }
  /** Switching the Agent always starts a new conversation, and never mid-run. */
  async function switchAgent(id: string) {
    if (id === agentId && !draftAgentId) return;
    if (generatingId || remoteRun) { notify('任务运行中，结束后才能切换 Agent'); return; }
    if (!agentPreferencesReady || agentSelectionBusy) return;
    setAgentSelectionBusy(true);
    try {
      await api.request('/agent-engines/preferences', 'PUT', { selectedAgent: id });
      setNewAgentId(id);
      // 引擎行同时代表默认角色：选引擎即清除草稿上绑定的自定义智能体。
      setNewCustomAgentId('');
      newSession();
    } catch (error) { notify(`保存 Agent 失败：${error instanceof Error ? error.message : String(error)}`); }
    finally { setAgentSelectionBusy(false); }
  }
  /** 自定义智能体依附内置引擎：选择角色时在需要时先切回 Loopra Native。 */
  async function selectCustomAgent(id: string) {
    if (id === draftAgentId && (agentId === 'native' || !id)) return;
    if (generatingId || remoteRun) { notify('任务运行中，结束后才能切换 Agent'); return; }
    if (!agentPreferencesReady || agentSelectionBusy) return;
    setAgentSelectionBusy(true);
    try {
      if (agentId !== 'native') {
        await api.request('/agent-engines/preferences', 'PUT', { selectedAgent: 'native' });
        setNewAgentId('native');
      }
      setNewCustomAgentId(id);
      // 角色只影响下一次会话草稿：丢弃已准备的草稿，让装配效果重新生效。
      agentConfigRequest.current++;
      preparedNewSession.current = null;
      storeNewAgentConfig(null);
      setAgentDraftRevision(value => value + 1);
    } catch (error) { notify(`保存智能体失败：${error instanceof Error ? error.message : String(error)}`); }
    finally { setAgentSelectionBusy(false); }
  }
  function newSession(nextWorkspace = officeMode ? workspace || defaultOfficeWorkspace : workspace || codingWorkspaces[0]?.hash || '',
    inOffice = officeMode, { preserveSidebar = false, preserveSurface = false } = {}) {
    if (!preserveSurface) closeSurface();
    agentConfigRequest.current++;
    setAgentDraftRevision(value => value + 1);
    preparedNewSession.current = null;
    storeNewAgentConfig(null);
    selectMainTab(null, `${server}/${nextWorkspace}`);
    if (narrow && !preserveSidebar) setSidebar(false);
    historyRequest.current?.abort();
    setHistoryState(undefined);
    if (getModelCatalog(providers).some(model => model.id === defaultModel))
      setComposerOptions(value => ({ ...value, modelId: defaultModel }));
    setActiveId(null); setWorkspace(nextWorkspace, inOffice); setDraft('');
    setComposerContext(emptyContext);
    userScrolledAway.current = false; lastScrollTop.current = 0; setShowScrollBtn(false);
    if (!preserveSurface) setTimeout(() => textarea.current?.focus(), 50);
  }
  function updateOfficeMode(nextOffice: boolean) {
    officeModeRef.current = nextOffice;
    setOfficeMode(nextOffice);
    persistClientSettings({ ...currentClientSettings(), officeMode: nextOffice }, true);
  }
  function switchWorkbenchMode(nextOffice: boolean) {
    if (nextOffice === officeMode) return;
    modeViews.current[officeMode ? 'office' : 'coding'] = { server, workspace, activeId, draft, context: composerContext };
    const previous = modeViews.current[nextOffice ? 'office' : 'coding'];
    const nextWorkspace = nextOffice ? officeWorkspace : codingWorkspace;
    const saved = previous?.server === server && previous.workspace === nextWorkspace ? previous : undefined;
    const previousSession = saved && sessions.find(item => item.id === saved.activeId);
    updateOfficeMode(nextOffice);
    if (!nextOffice) { setDiaryOpen(false); setExpertsOpen(false); }
    setShellOpen(false);
    setTerminal(false);
    const navigation = { preserveSidebar: true, preserveSurface: true };
    if (previousSession) void selectSession(previousSession.id, previousSession, nextOffice, navigation);
    else newSession(nextWorkspace, nextOffice, navigation);
    if (saved) {
      setDraft(saved.draft);
      setComposerContext(saved.context);
    }
  }
  // 会话的 GUI/TUI 模式在创建时固定；点顶栏图标立即建一个 TUI 会话并选中。
  async function createTuiSession() {
    if (tuiCreating.current || !currentWorkspace || backend.status !== 'connected') return;
    tuiCreating.current = true;
    try {
      const created = await api.request<ShellSession & { sessionName: string }>('/shell-terminal/sessions', 'POST', tuiSessionBody(currentWorkspace.hash, agentId, ''));
      const target = remoteSession({ name: created.sessionName, title: created.title || '新会话', mtime: Date.now(), messageCount: 0, agentId, mode: 'tui' }, currentWorkspace);
      setSessions(current => [target, ...current.filter(item => item.id !== target.id)]);
      pinNewSession(currentWorkspace.hash, target.name);
      void backend.refresh();
      await selectSession(target.id, target);
    } catch (error) { notify(`创建 TUI 会话失败：${error instanceof Error ? error.message : String(error)}`); }
    finally { tuiCreating.current = false; }
  }
  // 连接器卡片“去对话”：开一个带该连接器开关的新会话。
  function startConnectorChat(connectorId: string) {
    newSession();
    setComposerContext(current => ({ ...current, connectors: { ...(current.connectors || {}), [connectorId]: true } }));
  }
  async function forkOccupiedSession() {
    if (!session || composerConfigBusy) return;
    await createSessionBranch(session);
  }
  async function createSessionBranch(source: Session, messageCount?: number, targetAgentId?: string): Promise<boolean> {
    if (forkRequest.current || backend.status !== 'connected' || !backend.ready) return false;
    const label = messageCount === undefined ? '分叉' : '分支';
    const key = `${server}::${source.id}`;
    forkRequest.current = key;
    setForkBusy(key);
    try {
      const query = targetAgentId ? `&agentId=${encodeURIComponent(targetAgentId)}` : '';
      const route = messageCount === undefined ? `${sessionRoute(source, '/fork')}${query}`
        : `${sessionRoute(source, '/branch')}&messageCount=${messageCount}${query}`;
      const result = await api.request<{ sessionName: string; agentId?: string; customAgentId?: string }>(route, 'POST', undefined, AbortSignal.timeout(65000));
      if (!result.sessionName || result.sessionName === source.name) throw new Error('未能创建独立的分叉会话');
      if (composerViewRef.current.server !== server) return true;
      const branchAgentId = result.agentId || targetAgentId || source.agentId || 'native';
      const next: Session = { ...source, id: `${source.workspaceHash}/${result.sessionName}`, name: result.sessionName,
        title: `${messageCount === undefined ? '[分支]' : '[复刻]'}${source.title}`, worktreeMode: false, mtime: Date.now(),
        agentId: branchAgentId,
        customAgentId: result.customAgentId ?? (branchAgentId === 'native' && (source.agentId || 'native') === 'native' ? source.customAgentId : undefined),
        messages: messageCount === undefined ? source.messages
          : source.messages.filter(message => message.historyCount !== undefined && message.historyCount <= messageCount) };
      // The fork already exists. Keep it visible even if the history refresh fails.
      setSessions(current => [next, ...current.filter(item => item.id !== next.id)]);
      pinNewSession(next.workspaceHash, next.name);
      let historyError = false;
      try {
        const history = await api.request<HistoryMessage[]>(`/agent/history?${sessionQuery(next)}`);
        if (composerViewRef.current.server !== server) return true;
        setSessions(current => current.map(item => item.id === next.id ? { ...item, messages: historyMessages(history) } : item));
      } catch { historyError = true; }
      const view = composerViewRef.current;
      if (view.server !== server || view.activeId !== source.id) return true;
      historyRequest.current?.abort();
      selectMainTab(null, `${server}/${next.workspaceHash || ''}`);
      setActiveId(next.id); setWorkspace(next.workspaceHash || '');
      setMenu(null);
      userScrolledAway.current = false; lastScrollTop.current = 0; setShowScrollBtn(false);
      notify(historyError ? `${label}已创建，历史刷新失败，可重新打开此会话加载`
        : messageCount === undefined ? '已保留历史并创建独立会话' : '已从所选回复创建独立分支会话');
      return true;
    } catch (error) {
      const view = composerViewRef.current;
      if (view.server === server && view.activeId === source.id) {
        notify(`创建${label}失败：${error instanceof Error ? error.message : String(error)}`);
      }
      return false;
    } finally {
      forkRequest.current = undefined;
      setForkBusy(undefined);
    }
  }
  function selectWorkspace(hash: string) {
    if (hash !== workspace) setComposerContext(withoutWorkspaceContext);
    setWorkspace(hash);
    setMenu(null);
  }
  // Legacy Chat.vue 清空按钮：后端 /new 命令已移除，改为在当前工作区新建空白会话。
  function clearChat() { if (generatingId) { notify('生成中无法清空，请先停止生成'); return; } newSession(officeMode ? undefined : workspace || workspaces[0]?.hash || ''); notify('已新建空白会话'); }
  async function selectSession(id: string, provided?: Session, inOffice = officeMode, { preserveSidebar = false, preserveSurface = false } = {}) {
    if (!preserveSurface) closeSurface();
    const selected = provided || sessions.find(item => item.id === id); if (!selected) return;
    const selectedHash = selected.workspaceHash || '';
    if (inOffice && !officeExpertsByID.has(selectedHash)) {
      inOffice = false;
      updateOfficeMode(false);
    }
    selectMainTab(null, `${server}/${selected.workspaceHash || ''}${inOffice && selected.office ? `/${selected.name}` : ''}`);
    if (narrow && !preserveSidebar) setSidebar(false);
    historyRequest.current?.abort(); const controller = new AbortController(); historyRequest.current = controller;
    setActiveId(id); setWorkspace(selectedHash, inOffice); setDraft(''); setComposerContext(emptyContext);
    // Opening a session always jumps to the newest message.
    userScrolledAway.current = false; lastScrollTop.current = 0; setShowScrollBtn(false);
    setHistoryState(undefined);
    runs.markRead(server, id);
    // TUI 会话没有消息历史和 ACP 进程：选中即打开终端视图。
    if (selected.mode === 'tui') return;
    const localRunning = !!runs.get(sessionRunKey(server, id));
    if (!localRunning) setHistoryState({ id });
    // History is independently useful; slow Agent configuration must not hold it back.
    await Promise.all([
      (localRunning ? Promise.resolve() : api.request<HistoryMessage[]>(`/agent/history?${sessionQuery(selected)}`, 'GET', undefined, controller.signal))
        .then(history => {
          if (controller.signal.aborted || !history) return;
          if (runs.get(sessionRunKey(server, id))) { setHistoryState(undefined); return; }
          const messages = historyMessages(history);
          setSessions(current => current.map(item => item.id === id ? {
            ...item, messages: attachPendingChoices(messages, collectPendingChoices(item.messages).filter(choice => !choice.permissionRequestId)), messageCount: history.length,
          } : item));
          setHistoryState(undefined);
        }).catch(error => {
          if (controller.signal.aborted) return;
          setHistoryState({ id, error: error instanceof Error ? error.message : String(error) });
        }),
      api.request<{ model: string; modelChannelId: string; reasoningEffort: string }>(sessionRoute(selected, '/settings'), 'GET', undefined, controller.signal)
        .then(settings => {
          if (!controller.signal.aborted) setComposerOptions(current => ({ ...current, ...(selected.agentId && selected.agentId !== 'native' ? {} : { modelId: `${settings.modelChannelId}:${settings.model}` }), effort: settings.reasoningEffort }));
        }).catch(error => { if (!controller.signal.aborted) notify(`加载会话模型设置失败：${error instanceof Error ? error.message : error}`); }),
    ]);
  }
  async function openScheduledSession(hash: string, name: string) {
    const project = workspaces.find(item => item.hash === hash);
    if (!project) throw new Error('项目不存在');
    const remote = await api.request<RemoteSession[]>(`/sessions?workspaceHash=${encodeURIComponent(hash)}`);
    const found = remote.find(item => item.name === name);
    if (!found) throw new Error('该执行记录的会话不存在，可能尚未创建或已被删除');
    const target = remoteSession(found, project);
    setSessions(current => current.some(item => item.id === target.id) ? current : [target, ...current]);
    await selectSession(target.id, target);
  }
  function toggleMenu(name: string) { setMenu(current => current === name ? null : name); }
  function changeAgentMenu(open: boolean) {
    setMenu(current => open ? 'agent' : current === 'agent' ? null : current);
  }
  function changeComposerMenu(next: ComposerMenu | null) {
    if (next) setTerminal(false);
    setMenu(current => next ? { composer: next } : typeof current === 'string' ? current : null);
  }
  function closeSurface() {
    setExpertsOpen(false); setDiaryOpen(false); setKnowledgeOpen(false); setSkillsOpen(false); setSchedulesOpen(false); setBotsOpen(false); setPluginPage(''); setSettingsOpen(false); setMenu(null);
  }
  function openKnowledge() {
    closeSurface();
    setKnowledgeOpen(true);
  }
  function openSettings(tab = '通用') {
    closeSurface();
    const capabilities = capabilitiesTabForSection(tab);
    if (capabilities) {
      setCapabilitiesTab(capabilities); setSkillsOpen(true);
      return;
    }
    setSettingsTab(tab); setSettingsOpen(true);
  }
  function openCoreUpdate() {
    if (isDesktopWindow()) { desktopUpdate.show(); return; }
    if (coreUpdate.update?.running || coreUpdate.startingUpdate) coreUpdate.show();
    else coreUpdate.prepare(backend.version || backend.updateCheck?.currentVersion || '-', backend.updateCheck);
  }
  function openSessionsManager() { setSessionsOpen(true); setMenu(null); if (narrow) setSidebar(false); }
  // Legacy Chat.vue onScroll(): upward movement away from the bottom counts as
  // leaving; being pushed up or clamped at the bottom keeps auto-follow active.
  function onChatWheel(event: React.WheelEvent<HTMLElement>) {
    const element = scrollArea.current;
    if (!element || event.deltaY >= 0 || element.scrollTop <= 0) return;
    lastUpWheelAt.current = Date.now();
  }
  function onChatScroll() {
    const element = scrollArea.current;
    if (!element) return;
    const corrected = scrollCorrection.current === element.scrollTop;
    scrollCorrection.current = null;
    const deliberateUp = Date.now() - lastUpWheelAt.current < 500;
    const next = chatScrollState(element, corrected ? element.scrollTop : lastScrollTop.current, userScrolledAway.current, deliberateUp);
    userScrolledAway.current = next.away;
    setShowScrollBtn(next.showScrollButton);
    lastScrollTop.current = element.scrollTop;
  }
  // Composer and virtual-message layout changes reshape the transcript; a
  // reader who is already at the bottom stays there instead of drifting up.
  // One frame is enough — a drag or measurement pass can fire per move.
  const followFrame = useRef(0);
  function keepChatPinned() {
    if (followFrame.current) return;
    followFrame.current = requestAnimationFrame(() => {
      followFrame.current = 0;
      const area = scrollArea.current;
      if (!area || !pinChatScroller(area, userScrolledAway.current)) return;
      lastScrollTop.current = area.scrollTop;
      setShowScrollBtn(false);
    });
  }
  useEffect(() => () => { if (followFrame.current) cancelAnimationFrame(followFrame.current); }, []);
  function correctChatScroll(delta: number) {
    const element = scrollArea.current;
    if (!element) return;
    const before = element.scrollTop;
    element.scrollTop += delta;
    if (!userScrolledAway.current) element.scrollTop = element.scrollHeight;
    scrollCorrection.current = element.scrollTop === before ? null : element.scrollTop;
  }
  function scrollToBottom() {
    userScrolledAway.current = false;
    lastUpWheelAt.current = 0;
    const element = scrollArea.current;
    if (element) {
      pinChatScroller(element, false);
      lastScrollTop.current = element.scrollTop;
    }
    setShowScrollBtn(false);
  }
  // Legacy collapseAllBlocks(): fold every open block and let mounted blocks reset.
  function collapseAllBlocks() {
    window.dispatchEvent(new CustomEvent('loopra:collapse-all-blocks'));
    requestAnimationFrame(() => {
      const element = scrollArea.current;
      if (element && !userScrolledAway.current) element.scrollTo({ top: element.scrollHeight, behavior: 'auto' });
    });
  }
  function jumpToMessage(id: string) {
    const element = scrollArea.current;
    if (!element) return;
    const target = element.querySelector(`[data-message-id="${CSS.escape(id)}"]`);
    if (target) { target.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    // The message is outside the virtual window: fall back to its known offset.
    const list = session ? getSessionMessages(session) : [];
    const index = list.findIndex(message => message.id === id);
    const offsets = messageOffsets.current;
    if (index >= 0 && offsets.length === list.length + 1) element.scrollTo({ top: offsets[index], behavior: 'smooth' });
  }
  async function refreshSessionChat(target: Session) {
    if (runs.get(sessionRunKey(server, target.id))) { notify('会话正在运行，消息会实时更新'); return; }
    try {
      const history = await api.request<HistoryMessage[]>(`/agent/history?${sessionQuery(target)}`, 'GET');
      if (composerViewRef.current.server !== server || runs.get(sessionRunKey(server, target.id))) return;
      setSessions(current => current.map(item => item.id === target.id ? { ...item, messages: historyMessages(history), messageCount: history.length } : item));
      notify(`${target.title} 已刷新`);
    } catch (error) { notify(`刷新失败：${error instanceof Error ? error.message : error}`); }
  }
  async function removeSession(target: Session) {
    if (runs.get(sessionRunKey(server, target.id))) throw new Error('请先停止该会话，再删除');
    await api.request(sessionRoute(target), 'DELETE');
    if (activeId === target.id) newSession();
    await backend.refreshSessions(workspaces);
    notify('会话已从 Loopra 删除');
  }
  async function refreshProject(hash: string) {
    try { await backend.refreshSessions(workspaces); notify(`${workspaces.find(item => item.hash === hash)?.name || '项目'}的会话已刷新`); }
    catch (error) { notify(`刷新失败：${error instanceof Error ? error.message : error}`); }
  }
  // Legacy Sidebar.vue drag-reorder: persist the new project order to the backend.
  function reorderWorkspaces(from: string, to: string) {
    if (!from || !to || from === to) return;
    const next = [...workspaces];
    const source = next.findIndex(item => item.hash === from);
    const target = next.findIndex(item => item.hash === to);
    if (source < 0 || target < 0) return;
    const [moved] = next.splice(source, 1);
    next.splice(target, 0, moved);
    void api.request('/workspaces/order', 'PUT', next.map(item => item.hash)).then(() => backend.refresh()).catch(error => notify(`调整项目顺序失败：${error instanceof Error ? error.message : error}`));
  }
  // A saved drag order otherwise leaves a new name at the bottom on the next refresh.
  function pinNewSession(workspaceHash: string | undefined, name: string | undefined) {
    if (!workspaceHash || !name) return;
    const names = sessionsRef.current.filter(item => item.workspaceHash === workspaceHash && item.name && item.name !== name).map(item => item.name!);
    void api.request(`/sessions/order?workspaceHash=${encodeURIComponent(workspaceHash)}`, 'PUT', orderWithNewSessionFirst(names, name)).catch(() => {});
  }
  // Session drag-reorder inside one project. The backend stores the order so the
  // list keeps it after a refresh and for other clients.
  function reorderSessions(workspaceHash: string, from: string, to: string) {
    if (!from || !to || from === to) return;
    const own = sessions.filter(item => item.workspaceHash === workspaceHash);
    const source = own.findIndex(item => item.id === from);
    const target = own.findIndex(item => item.id === to);
    if (source < 0 || target < 0) return;
    const next = [...own];
    const [moved] = next.splice(source, 1);
    next.splice(target, 0, moved);
    let index = 0;
    setSessions(current => current.map(item => item.workspaceHash === workspaceHash ? next[index++] : item));
    const order = next.map(item => item.name).filter((name): name is string => !!name);
    void api.request(`/sessions/order?workspaceHash=${encodeURIComponent(workspaceHash)}`, 'PUT', order)
      .catch(error => { notify(`调整会话顺序失败：${error instanceof Error ? error.message : error}`); void backend.refresh(); });
  }
  function projectMaintained(kind: 'refresh' | 'clear-all' | 'clear-old' | 'delete', item: Workspace, deletedSessionNames: string[] = []) {
    const activeSessionName = activeId?.startsWith(`${item.hash}/`) ? activeId.slice(item.hash.length + 1) : '';
    if (activeSessionName && (kind === 'clear-all' || kind === 'delete' || deletedSessionNames.includes(activeSessionName))) setActiveId(null);
    if (kind === 'delete' && workspace === item.hash) setWorkspace(workspaces.find(entry => entry.hash !== item.hash)?.hash || '');
  }
  function initPet() {
    // Legacy ran `npx petdex install boba` in a fresh session automatically.
    // Keep the install explicit: the user confirms the command in the composer.
    newSession(workspace || workspaces[0]?.hash || '');
    setDraft('调用 npx petdex@latest install boba 初始化一个宠物');
    notify('已新建会话，确认后发送即可初始化宠物');
  }
  function openShell() { if (!officeMode) setShellOpen(true); setMenu(null); }
  async function openWorkspace(application = preferences.openWith) {
    setMenu(null);
    try { await launchWorkspace(api, currentWorkspace?.hash || '', application); }
    catch (error) { notify(`打开失败：${error instanceof Error ? error.message : error}`); }
  }
  function copyFromMenu(text: string) { setMenu(null); void copyText(text, notify); }
  async function stopGeneration(id = session?.id) {
    const request = runs.get(id ? sessionRunKey(server, id) : homeRunKey); if (!request) return;
    if (request.stopPromise) return request.stopPromise;
    request.stopping = true;
    request.stopPromise = api.request('/chat/abort', 'POST', { requestId: request.requestId, workspaceHash: request.session?.workspaceHash || request.workspaceHash, sessionName: request.session?.name })
      .then(() => { request.controller.abort(); })
      .catch(error => { request.stopping = false; request.stopPromise = undefined; notify(`停止失败：${error instanceof Error ? error.message : error}`); });
    await request.stopPromise;
  }
  // Legacy Chat.vue polls /agent/session-status so a reply started elsewhere
  // (another window, or a reload mid-run) is visible and its history stays fresh.
  async function syncSessionRun(target: Session, controller: AbortController, observe: { running: boolean }) {
    const revision = ++sessionStatusRevision.current;
    const current = () => !controller.signal.aborted && sessionStatusRevision.current === revision
      && composerViewRef.current.server === server && composerViewRef.current.activeId === target.id;
    const previousTitle = sessionsRef.current.find(item => item.id === target.id)?.title;
    const status = await api.request<{ running?: boolean; requestId?: string; title?: string }>(`/agent/session-status?${sessionQuery(target)}`, 'GET', undefined, controller.signal);
    if (!current()) return;
    if (status?.title) setSessions(current => current.map(item =>
      item.id === target.id && item.title === previousTitle && item.title !== status.title ? { ...item, title: status.title! } : item));
    if (runs.get(sessionRunKey(server, target.id))) return;
    const running = !!status?.running;
    remoteRunRef.current = running ? target.id : null;
    setRemoteRun(running ? { id: target.id, requestId: status?.requestId } : null);
    if (running || observe.running) {
      const history = await api.request<HistoryMessage[]>(`/agent/history?${sessionQuery(target)}`, 'GET', undefined, controller.signal);
      if (!current()) return;
      const permissions = running ? await api.request<StreamEvent[]>(`/chat/permissions?${sessionQuery(target)}`, 'GET', undefined, controller.signal) : [];
      if (!current()) return;
      const inputs = running ? await api.request<ElicitationRequest[]>(`/chat/elicitations?${sessionQuery(target)}`, 'GET', undefined, controller.signal) : [];
      if (!current()) return;
      if (!runs.get(sessionRunKey(server, target.id))) setPendingInputs(current => ({ ...current, [target.id]: inputs }));
      if (!runs.get(sessionRunKey(server, target.id)) && (history.length || permissions.length)) setSessions(current => current.map(item => {
        if (item.id !== target.id) return item;
        const messages = historyMessages(history);
        for (const permission of permissions) {
          const last = messages.at(-1);
          if (!last || last.role !== 'assistant') messages.push({ id: `permission-${permission.permissionRequestId}`, role: 'assistant', text: '', blocks: [] });
          messages[messages.length - 1] = applyEvent(messages[messages.length - 1], { ...permission, type: 'choice' });
        }
        return { ...item, messages: attachPendingChoices(messages, collectPendingChoices(item.messages).filter(choice => !choice.permissionRequestId)) };
      }));
    }
    if (observe.running && !running) {
      notifyWorkspaceChanged(target.workspaceHash);
      if (queuedRef.current[target.id]?.length) void sendQueuedMessage(target.id);
    }
    observe.running = running;
  }
  async function stopRemoteRun() {
    if (!session || !remoteRun) return;
    const target = session;
    try {
      const result = await api.request<{ status?: string }>('/chat/abort', 'POST', { requestId: remoteRun.requestId || undefined, workspaceHash: target.workspaceHash, sessionName: target.name });
      notify(result?.status === 'not_running' ? '该任务已结束' : '已请求停止后台任务');
      if (composerViewRef.current.server === server && composerViewRef.current.activeId === target.id)
        await syncSessionRun(target, new AbortController(), { running: true }).catch(() => {});
    }
    catch (error) { notify(`停止失败：${error instanceof Error ? error.message : error}`); }
  }
  // Legacy `openStoredDiff`: a message's file list carries the diff saved with
  // that turn, so show it directly instead of re-reading the live working tree.
  function openDiff(path: string, storedDiff?: string) { openFile({ path, mode: 'diff', diff: storedDiff }); }
  function addFileContext(path: string, selection?: string) {
    selectMainTab(null);
    setComposerContext(current => ({ ...current, files: [...new Set([...current.files, path])] }));
    if (selection) setDraft(current => `${current}${current ? '\n\n' : ''}来自 ${path}：\n${selection}`);
    notify('已加入消息上下文'); requestAnimationFrame(() => textarea.current?.focus());
  }
  async function refreshCurrentSession(text?: string) {
    if (session) await selectSession(session.id);
    if (text) setDraft(text);
    setProgressRevision(value => value + 1);
  }
  useEffect(() => {
    setProgressRevision(value => value + 1);
    if (!generatingId) return;
    const timer = setInterval(() => setProgressRevision(value => value + 1), 4000);
    return () => clearInterval(timer);
  }, [generatingId, activeId]);
  useEffect(() => {
    // Local streams own their messages; status polling still refreshes async titles.
    if (!session || backend.status !== 'connected') { remoteRunRef.current = null; setRemoteRun(null); return; }
    const target = session;
    const controller = new AbortController();
    const observe = { running: false };
    const tick = () => { void syncSessionRun(target, controller, observe).catch(() => {}); };
    const timer = setInterval(tick, 2500);
    tick();
    return () => { controller.abort(); clearInterval(timer); remoteRunRef.current = null; setRemoteRun(null); };
  }, [api, session?.id, generatingId, backend.status]);
  async function revertChanges(changes: FileChange[]) { await mutation(async () => { await api.request('/sessions/file-changes/revert', 'POST', { workspaceHash: workspace, changes }); }); }
  function fillDraft(text: string, documents?: MessageDocument[]) {
    setDraft(text);
    if (documents?.length) setComposerContext(current => ({
      ...current,
      files: [...new Set([...current.files, ...documents.map(file => file.name)])],
      attachments: [...(current.attachments || []).filter(file => !documents.some(document => document.name === file.name)), ...documents],
    }));
    textarea.current?.focus();
  }
  function applyOfficePrompt(text: string) {
    setDraft(current => appendPreset(current, text));
    textarea.current?.focus({ preventScroll: true });
  }
  const markSessionChoices = (key: string, ids: string[], label: string | undefined) => setSessions(current => current.map(item => item.id === key ? { ...item, messages: markChoices(item.messages, ids, label) } : item));
  // Answering a pending choice auto-sends silently: normal choices (HITL 同意/拒绝
  // and ask_choice) go out as control messages — no user bubble — while sub-agent
  // approvals post to their own endpoint. Each answer resumes the suspended turn
  // in place (same bubble, one running timer); the final reload only reconciles it.
  function submitChoices(answers: ChoiceAnswer[]) {
    if (!session) return;
    const key = session.id;
    for (const answer of answers) markSessionChoices(key, [answer.id], answer.label);
    const outgoing: ChoiceAnswer[] = [];
    for (const answer of answers) {
      if (answer.permissionRequestId) void api.request('/chat/permission', 'POST', { workspaceHash: session.workspaceHash, sessionName: session.name, permissionRequestId: answer.permissionRequestId, optionId: answer.value }).catch(error => {
        markSessionChoices(key, [answer.id], undefined);
        notify(error instanceof Error ? error.message : '审批失败');
      });
      else if (answer.subId) void api.request(`/chat/sub-hitl/${encodeURIComponent(answer.subId)}`, 'POST', { action: answer.value === '/agree' || answer.value === 'approve' ? 'approve' : 'deny' }).then(() => notify('子代理审批已发送')).catch(error => notify(error instanceof Error ? error.message : '审批失败'));
      else if (answer.value) outgoing.push(answer);
    }
    if (!outgoing.length) return;
    void (async () => {
      for (const [position, answer] of outgoing.entries()) {
        if (await sendMessage(answer.value, undefined, false, true)) continue;
        markSessionChoices(key, outgoing.slice(position).map(item => item.id), undefined);
        return;
      }
    })();
  }
  function dismissChoices(ids: string[]) {
    if (!session) return;
    markSessionChoices(session.id, ids, '已关闭');
  }
  async function answerElicitation(request: ElicitationRequest, action: 'accept' | 'decline' | 'cancel', content: Record<string, unknown>) {
    if (!session) return;
    const target = session;
    try {
      await api.request('/chat/elicitation', 'POST', { workspaceHash: target.workspaceHash, sessionName: target.name,
        elicitationRequestId: request.elicitationRequestId, action, content });
    } catch (cause) {
      // 已被解决或取消的提问返回 409，卡片应随之消失而不是报错。
      if (!(cause instanceof LoopraApiError && cause.status === 409)) throw cause;
    }
    setPendingInputs(current => ({ ...current, [target.id]: (current[target.id] || []).filter(input => input.elicitationRequestId !== request.elicitationRequestId) }));
  }
  function branchSession(messageId: string) {
    if (!session || generatingId) return;
    const messages = getSessionMessages(session);
    const index = messages.findIndex(message => message.id === messageId);
    if (index < 0) return;
    const count = messages[index].historyCount;
    if (!count) { notify('请重新打开会话后再创建分支'); return; }
    setBranchTarget({ source: session, messageCount: count, server });
  }
  // 切换后端、工作区或会话后，未确认的分支选择不能带进新上下文。
  useEffect(() => {
    if (branchTarget && (branchTarget.server !== server || branchTarget.source.id !== session?.id)) setBranchTarget(undefined);
  }, [branchTarget, server, session?.id]);

  // Legacy Chat.vue queued messages per session: sending while a reply is
  // streaming appends to the session queue instead of being dropped.
  function replaceQueue(next: MessageQueue) { queuedRef.current = next; setQueuedMessages(next); }
  function queueMessage(text = agentId === 'native' ? draft.trim() : draft): boolean {
    if (!session) return false;
    if (!text.trim() && !composerContext.files.length) return false;
    replaceQueue(enqueue(queuedRef.current, session.id, { id: crypto.randomUUID(), text, context: composerContext }));
    setDraft(''); setComposerContext(emptyContext); setMenu(null);
    notify('已加入队列，当前回复结束后自动发送');
    return true;
  }
  // SolonCode 的 /queue 别名走工作台自己的排队：列表、撤回、清空都只读本会话队列。
  function sendComposerDraft() {
    const command = agentId === 'soloncode' ? parseSolonCodeQueueCommand(draft) : undefined;
    if (!command) { void sendMessage(); return; }
    if (command.type === 'enqueue') {
      if (session) {
        if (queueMessage(command.text)) void sendQueuedMessage(session.id);
      } else {
        void sendMessage(command.text);
      }
      return;
    }
    const items = session ? queuedRef.current[session.id] || [] : [];
    if (command.type === 'invalid') { notify(t('composer.solonCode.queueUsage')); return; }
    if (command.type === 'cancel') {
      const item = items.find(entry => entry.id === command.target)
        || (/^[1-9]\d*$/.test(command.target) ? items[Number(command.target) - 1] : undefined);
      if (!item) { notify(t('composer.solonCode.queueNotFound')); return; }
      removeQueuedMessage(item.id);
    } else if (command.type === 'clear') {
      if (session && items.length) {
        const next = { ...queuedRef.current };
        delete next[session.id];
        replaceQueue(next);
      }
      notify(t('composer.solonCode.queueCleared'));
    } else {
      notify(t('composer.solonCode.queueCount', { count: items.length }));
    }
    setDraft('');
  }
  function removeQueuedMessage(id: string) {
    if (!session) return;
    replaceQueue(removeQueued(queuedRef.current, session.id, id));
    notify('已撤回排队消息');
  }
  function editQueuedMessage(id: string): boolean {
    if (!session) return false;
    const item = queuedRef.current[session.id]?.find(entry => entry.id === id);
    if (!item) return false;
    const restored = restoreQueuedDraft(item, draft, composerContext);
    replaceQueue(removeQueued(queuedRef.current, session.id, id));
    setDraft(restored.draft);
    setComposerContext(restored.context);
    setMenu(null);
    return true;
  }
  function moveQueuedMessage(id: string, targetId: string) {
    if (session) replaceQueue(moveQueued(queuedRef.current, session.id, id, targetId));
  }
  async function sendQueuedMessage(key: string) {
    if (composerViewRef.current.server !== server || isSessionOccupied(key) || sendingQueued.current.has(key) || runs.get(sessionRunKey(server, key)) || remoteRunRef.current === key) return;
    const target = sessionsRef.current.find(item => item.id === key);
    if (!target || !nextQueued(queuedRef.current, key)) return;
    sendingQueued.current.add(key);
    let sent = false;
    let attempted: QueuedMessage | undefined;
    try {
      // An abort response only acknowledges cancellation. Wait for the backend
      // task to leave its finally blocks before submitting the next turn.
      const deadline = Date.now() + 10000;
      while (true) {
        const status = await api.request<{ running: boolean }>(`/agent/session-status?${sessionQuery(target)}`);
        if (!status.running) { if (remoteRunRef.current === key) remoteRunRef.current = null; break; }
        if (Date.now() >= deadline) throw new Error('上一条回复仍在停止，消息已保留在队列中');
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      if (composerViewRef.current.server !== server || runs.get(sessionRunKey(server, key))) return;
      const next = nextQueued(queuedRef.current, key);
      if (!next) return;
      attempted = next;
      // Resolve the latest sender, and pass the queue's owner explicitly: the
      // old stream callback may have captured Home or another selected session.
      sent = await sendMessageRef.current(next.text, next.context, false, false, target, next.id);
    } catch (error) { notify(error instanceof Error ? error.message : '队列发送失败'); }
    finally {
      sendingQueued.current.delete(key);
      const next = nextQueued(queuedRef.current, key);
      if ((sent || (attempted && next && next !== attempted)) && !runs.get(sessionRunKey(server, key)) && next) void sendQueuedMessage(key);
    }
  }
  function guideQueuedMessage(id: string) {
    if (!session) return;
    const key = session.id;
    if (!nextQueued(queuedRef.current, key) || !queuedRef.current[key]?.some(item => item.id === id)) return;
    replaceQueue(promoteQueued(queuedRef.current, key, id));
    if (runs.get(sessionRunKey(server, key))) void stopGeneration(key);
    else if (remoteRunRef.current === key) void stopRemoteRun();
    else void sendQueuedMessage(key);
  }

  async function sendMessage(override?: string, overrideContext?: ComposerContext, fresh = false, autoAnswer = false, queuedSession?: Session, queuedMessageId?: string): Promise<boolean> {
    if (!queuedSession && composerConfigBusy) return false;
    const queuedItem = queuedSession && queuedMessageId ? nextQueued(queuedRef.current, queuedSession.id) : undefined;
    if (queuedSession && queuedMessageId && queuedItem?.id !== queuedMessageId) return false;
    const sendSession = queuedSession || session;
    if (sendSession && isSessionOccupied(sendSession.id)) return false;
    const sendWorkspace = queuedSession ? workspaces.find(item => item.hash === queuedSession.workspaceHash) : currentWorkspace;
    const sendAgentId = sendWorkspace && !isProjectWorkspace(sendWorkspace) ? 'native' : queuedSession ? queuedSession.agentId || 'native' : agentId;
    // 会话级角色沿用会话绑定；只有新建会话（无会话或 fresh 重开）才携带首页草稿角色，且只在项目 + Native 下生效。
    const sendCustomAgentId = fresh || !sendSession ? (sendAgentId === 'native' && sendWorkspace && isProjectWorkspace(sendWorkspace) ? newCustomAgentId : '') : sendSession.customAgentId || '';
    const requestKey = sendSession && !fresh ? sessionRunKey(server, sendSession.id) : homeRunKey;
    if (runs.get(requestKey) || remoteRunRef.current === (sendSession?.id ?? '')) { if (override === undefined) queueMessage(); return false; }
    if (override === undefined && !draft.trim() && !composerContext.files.length) return false;
    if (backend.status !== 'connected' || !backend.ready || !sendWorkspace) { notify('请先连接 Loopra 并选择工作区'); return false; }
    if (runs.count(server) >= runs.limit) { if (!queuedSession) notify(`已有 ${runs.limit} 个会话正在运行，请等待其中一个结束后再发送`); return false; }
    let prompt = override ?? (sendAgentId === 'native' ? draft.trim() : draft);
    if (sendAgentId === 'native' && !prompt) prompt = '请查看附件';
    const titleSource = prompt;
    // Oversized directly-typed bodies are saved into the project and replaced by
    // a reference block before sending, matching legacy ChatInput.vue. The paste
    // handler already externalizes clipboard text; this covers typed/edited text.
    let savedInput: string | undefined;
    if (sendAgentId === 'native' && !isChatScoped(sendWorkspace) && prompt.length > LARGE_PASTE_THRESHOLD_CHARS) {
      try {
        const saved = await api.request<{ path: string; chars?: number }>('/files/paste', 'POST', { workspaceHash: sendWorkspace.hash, content: prompt });
        if (!saved?.path) throw new Error('服务端未返回文件路径');
        savedInput = largeInputReference(saved.path, Number(saved.chars) || prompt.length);
        prompt = '';
      } catch (error) {
        notify(`大段输入内容保存失败：${error instanceof Error ? error.message : String(error)}，本次未发送`);
        return false;
      }
    }
    if (composerViewRef.current.server !== server) return false;
    // File preparation can yield to editing, withdrawal, or reordering.
    if (queuedSession && queuedMessageId && nextQueued(queuedRef.current, queuedSession.id) !== queuedItem) {
      return false;
    }
    if (preferences.sound) prepareCompletionSound();
    const sourceContext = overrideContext || composerContext;
    const context = isChatScoped(sendWorkspace) ? {
      ...withoutWorkspaceContext(sourceContext),
      skills: [...sourceContext.skills],
      connectors: sendWorkspace.agent?.connectors?.length ? sourceContext.connectors : undefined,
      knowledgeBaseIds: sourceContext.knowledgeBaseIds,
    } : { ...sourceContext };
    let text = composeOutgoing(prompt, context, savedInput);
    const controller = new AbortController(); const requestId = crypto.randomUUID();
    const request = runs.claim(requestKey, { controller, requestId, server, workspaceHash: sendWorkspace.hash, session: fresh ? undefined : sendSession });
    if (!request) { if (!queuedSession && !runs.get(requestKey)) notify(`已有 ${runs.limit} 个会话正在运行，请稍后发送`); return false; }
    const visible = () => isRunView(request, composerViewRef.current);
    const sameServer = () => composerViewRef.current.server === server;
    // A fresh send ignores the selected session so the prompt opens a new one.
    let target = fresh ? undefined : sendSession;
    // An auto-answered choice resumes the suspended assistant turn in place:
    // reusing its id lands the resumed stream in the same bubble, so approving
    // adds no second turn, bubble or timer and reads exactly like a plain run.
    const source = sessionsRef.current.find(item => item.id === sendSession?.id) || sendSession;
    const resumed = autoAnswer ? source?.messages.filter(entry => entry.role === 'assistant').at(-1) : undefined;
    const answerId = resumed?.id || crypto.randomUUID();
    const now = Date.now();
    const time = new Date(now).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    // Legacy Chat.vue attached the outgoing images to the local user bubble so
    // they render before any history reload (which may be skipped on a choice).
    const message = { id: crypto.randomUUID(), role: 'user' as const, text, time, images: (context.attachments || []).flatMap(file => file.image ? [file.image] : []) };
    // Automatic choice answers are control replies and do not add a user bubble.
    const silent = autoAnswer;
    let completed = false;
    let occupiedFailure = false;
    let agentStopReason: string | undefined;
    const assistant: Message = { id: answerId, role: 'assistant', text: '', time, startedAt: now, blocks: [] };
    let petAnswer = assistant;
    try {
      const starting = !target;
      if (!target) {
        // Reuse the draft prepared for the home composer so its Agent choices
        // (model, permission mode, effort…) survive into the first real turn.
        const prepared = preparedNewSession.current;
        if (prepared?.key === agentConfigKey) {
          const draft = newAgentConfigRef.current;
          target = { ...prepared.target, title: titleSource.slice(0, 60) };
          const options = draft?.key === agentConfigKey ? draft.options : undefined;
          if (options) {
            setAgentConfigs(current => ({ ...current, [target!.id]: options }));
            cacheAgentConfig(target!.agentId || agentId, options);
            seededConfigAt.current[target!.id] = Date.now();
          }
        } else {
          const created = await api.request<{ sessionName: string; agentId: string; customAgentId?: string; configOptions: AgentConfigOption[]; office?: boolean }>('/agent-engines/prepare', 'POST',
            { workspaceHash: sendWorkspace.hash, agentId: sendAgentId, customAgentId: sendCustomAgentId || undefined, office: officeMode || undefined }, controller.signal);
          target = remoteSession({ name: created.sessionName, title: titleSource.slice(0, 60), messageCount: 0, mtime: now, agentId: created.agentId, customAgentId: created.customAgentId || sendCustomAgentId || undefined, office: created.office }, sendWorkspace);
          setAgentConfigs(current => ({ ...current, [target!.id]: created.configOptions }));
          seededConfigAt.current[target.id] = Date.now();
        }
      }
      if (target.office) {
        const paths: string[] = [];
        try {
          for (const file of context.attachments || []) {
            if (!file.original) continue;
            const route = `${sessionRoute(target, '/office-attachments')}&name=${encodeURIComponent(file.name)}`;
            const saved = await api.request<{ path: string }>(route, 'POST', file.original, controller.signal);
            paths.push(saved.path);
          }
        } catch (error) {
          if (!controller.signal.aborted) notify(t('office.uploadFailed', { error: error instanceof Error ? error.message : String(error) }));
          return false;
        }
        if (paths.length) {
          text = composeOutgoing(prompt, context, savedInput, paths);
          message.text = text;
        }
      }
      if (queuedSession && queuedMessageId && nextQueued(queuedRef.current, queuedSession.id) !== queuedItem) return false;
      if (starting) {
        if (controller.signal.aborted || !runs.bind(request, target)) throw new Error('会话创建已取消');
        if (preparedNewSession.current?.target.id === target.id) {
          preparedNewSession.current = null;
          storeNewAgentConfig(null);
        }
        // Keep the optimistic title local so the backend can generate the first title.
        // The server lists newest first; mirror that optimistically instead of appending.
        if (sameServer()) {
          setSessions(current => [target!, ...current.filter(item => item.id !== target!.id)]);
          pinNewSession(sendWorkspace.hash, target!.name);
        }
        if (visible()) setActiveId(target.id);
      }
      if (controller.signal.aborted || !runs.owns(request) || !sameServer()) throw new Error('会话请求已取消');
      if (queuedSession && queuedMessageId) replaceQueue(removeQueued(queuedRef.current, queuedSession.id, queuedMessageId));
      const id = target.id;
      // A continued turn already owns its bubble: reopen it (so its timer ticks
      // again) instead of inserting a second one.
      if (resumed) setSessions(current => current.map(item => item.id === id ? { ...item, messages: item.messages.map(entry => entry.id === answerId ? { ...entry, finishedAt: undefined } : entry) } : item));
      else setSessions(current => current.map(item => item.id === id ? { ...item, messages: silent ? [...item.messages, assistant] : [...markChoices(item.messages, collectPendingChoices(item.messages).filter(isAskChoice).map(choice => choice.id), '已关闭'), message, assistant] } : item));
      if (!autoAnswer && !queuedSession && visible() && composerViewRef.current.draft === draft) { setDraft(''); setComposerContext(emptyContext); setMenu(null); }
      // A new prompt always returns to the newest message (legacy scroll(true)).
      if (visible()) {
        userScrolledAway.current = false;
        const scroller = scrollArea.current;
        if (scroller) scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'auto' });
        setShowScrollBtn(false);
      }
      const attachments = context.attachments || [];
      await api.stream({ message: text, requestId, workspaceHash: target.workspaceHash!, sessionName: target.name!, agentId: sendAgentId, customAgentId: target.customAgentId || sendCustomAgentId || undefined, images: attachments.flatMap(file => file.image ? [file.image] : []), linkedProjectHashes: isChatScoped(workspaces.find(item => item.hash === target?.workspaceHash)) ? [] : projectWorkspaces.filter(project => context.projects.includes(project.name)).map(project => project.hash), connectors: sendAgentId === 'native' && context.connectors && Object.keys(context.connectors).length ? context.connectors : undefined,
        knowledgeBaseIds: sendAgentId === 'native' ? context.knowledgeBaseIds : undefined }, event => {
        if (!runs.owns(request) || controller.signal.aborted || !sameServer()) return;
        if (event.type === 'complete') agentStopReason = event.stopReason;
        if (event.type === 'config_options' && event.configOptions) { setAgentConfigs(current => ({ ...current, [id]: event.configOptions! })); return; }
        if (event.type === 'elicitation' && event.elicitationRequestId && event.schema) {
          const input: ElicitationRequest = { elicitationRequestId: event.elicitationRequestId, message: event.message || '请回答以下问题', schema: event.schema, meta: event.meta };
          setPendingInputs(current => ({ ...current, [id]: [...(current[id] || []).filter(item => item.elicitationRequestId !== input.elicitationRequestId), input] }));
          return;
        }
        if (event.type === 'elicitation_resolved') {
          setPendingInputs(current => ({ ...current, [id]: (current[id] || []).filter(input => input.elicitationRequestId !== event.elicitationRequestId) })); return;
        }
        if (event.type === 'acp_plan') { setAcpPlans(current => ({ ...current, [id]: event.entries || [] })); return; }
        if (event.type === 'acp_commands') { setAcpCommands(current => ({ ...current, [id]: event.commands || [] })); return; }
        if (event.type === 'snapshot' && event.msgId) setSessions(current => current.map(item => item.id === id ? { ...item, messages: item.messages.map(entry => entry.id === message.id ? { ...entry, rollbackId: event.msgId, ...(event.hasCodeSnapshot ? { snapshotId: event.msgId } : {}) } : entry) } : item));
        if (event.type === 'usage' && sendAgentId === 'native') { runs.recordUsage(request, event.lastPromptTokens); return; }
        if (event.type === 'token_speed') { runs.setSpeed(request, { tokensPerSecond: event.tokensPerSecond, avgTokensPerSecond: event.avgTokensPerSecond, done: !!event.done, completionTokens: event.completionTokens }); return; }
        // Legacy `log` events only surface as floating INFO/WARN/ERROR bars.
        if (event.type === 'log') { if (visible()) chatLogs.push({ level: event.level, message: event.message, content: event.content }); return; }
        // Legacy Chat.vue opened the right panel's command tab when the agent
        // started a background shell, so the running process is visible.
        if (visible() && (event.type === 'tool_call' || event.type === 'sub_tool_call') && /^(bash|zsh|sh|powershell|CMD)_start$/.test(event.name || '')) window.dispatchEvent(new CustomEvent('loopra:bash-start'));
        // Every sub-agent run gets its own tab next to the conversation and files.
        // Opening it without selecting keeps the answer the user is watching in view.
        if (event.type === 'sub_start' && event.subSessionId && target?.name) {
          const label = event.name && event.title ? `${event.name}：${event.title}` : event.name || event.title || event.task || '子代理';
          const targetEditorKey = `${server}/${target.workspaceHash}`;
          setWorkspaceEditors(current => ({ ...current, [targetEditorKey]: ensureSubAgentTab(current[targetEditorKey] || emptyWorkspaceTabs,
            { subSessionId: event.subSessionId!, sessionName: target!.name!, label }) }));
        }
        petAnswer = applyEvent(petAnswer, event);
        setSessions(current => current.map(item => item.id === id ? { ...item, messages: item.messages.map(entry => entry.id === answerId ? applyEvent(entry, event) : entry) } : item));
      }, controller.signal);
      completed = true;
      const preview = petReplyPreview(petAnswer);
      if (preview && visible()) setPetReply({ id: answerId, text: preview });
      const stopped = acpStopMessage(agentStopReason);
      if (sameServer() && (stopped || preferences.notifications)) notify(`${visible() ? '' : `${target.title || target.name}：`}${stopped || '回复已完成'}`);
      if (!stopped && preferences.sound) playCompletionSound();
    } catch (error) {
      occupiedFailure = !!target && sameServer() && !controller.signal.aborted && !request.stopping && isSessionOccupiedError(error);
      if (occupiedFailure && target) {
        const id = target.id;
        recordSessionOccupancy(id, true);
        if (!resumed) setSessions(current => current.map(item => item.id === id
          ? { ...item, messages: item.messages.filter(entry => entry.id !== answerId && entry.id !== message.id) } : item));
        if (queuedItem) replaceQueue({ ...queuedRef.current, [target.id]: [queuedItem, ...(queuedRef.current[target.id] || [])] });
        const view = composerViewRef.current;
        if (!silent && !queuedSession && view.server === server && view.activeId === target.id && !view.draft) {
          setDraft(draft);
          setComposerContext(sourceContext);
        }
      } else if (sameServer()) {
        const stopped = controller.signal.aborted || request.stopping;
        const content = stopped ? '本次回复已停止。' : `请求失败：${error instanceof Error ? error.message : error}`;
        if (visible()) setPetReply({ id: answerId, text: content, activity: stopped ? 'idle' : 'failed' });
        const replyEvent: StreamEvent = stopped && sendAgentId === 'native'
          ? { type: 'native_reply_stopped' } : { type: 'content', content: `\n\n> ${content}` };
        setSessions(current => current.map(item => item.id === target?.id ? { ...item, messages: item.messages.map(entry => entry.id === answerId ? applyEvent(entry, replyEvent) : entry) } : item));
        notify(`${visible() ? '' : `${target?.title || target?.name || '会话'}：`}${content}`);
      }
    } finally {
      // Do not let a late abort handler cancel the queued replacement turn.
      await request.stopPromise;
      if (target && sameServer()) {
        const id = target.id;
        setPendingInputs(current => ({ ...current, [id]: [] }));
        notifyWorkspaceChanged(target.workspaceHash);
        setSessions(current => current.map(item => item.id === id ? { ...item, messages: item.messages.map(entry => entry.id === answerId ? { ...entry, finishedAt: Date.now() } : entry) } : item));
        try {
          const history = await api.request<HistoryMessage[]>(`/agent/history?${sessionQuery(target)}`);
          // The reload is authoritative: the server folds the whole approval loop
          // (prompt → approve ×N) into one assistant turn and never stores the
          // "/agree" command, so this drops the extra bubbles and merges the AI
          // replies for free. A suspended choice is client-only, so reattach it.
          if (sameServer() && (occupiedFailure || (completed && !controller.signal.aborted && history.length))) {
            const messages = attachPendingChoices(historyMessages(history), unresolvedChoices(petAnswer.blocks).filter(choice => !choice.permissionRequestId));
            setSessions(current => current.map(item => item.id === id ? { ...item, messages } : item));
          }
        } catch { /* Keep the already received stream if history reload fails. */ }
      }
      const released = runs.finish(request, !!target && !visible() && !occupiedFailure);
      if (released && sameServer()) {
        for (const key of Object.keys(queuedRef.current)) {
          if (queuedRef.current[key]?.length) void sendQueuedMessage(key);
        }
      }
    }
    return !occupiedFailure;
  }

  useEffect(() => {
    setGitBranch('工作区');
  }, [api, workspace]);
  useEffect(() => {
    if (backend.status !== 'connected' || !workspace || isChatScoped(workspaceEntry)) return;
    const controller = new AbortController();
    let request = 0;
    const refresh = () => {
      const current = ++request;
      void api.request<{ branch: string; initialized: boolean }>(`/git/status?workspaceHash=${encodeURIComponent(workspace)}`, 'GET', undefined, controller.signal)
        .then(data => { if (!controller.signal.aborted && current === request) setGitBranch(data.initialized ? data.branch || 'HEAD' : '未初始化'); }).catch(() => {});
    };
    refresh();
    const unwatch = watchWorkspaceChanges(workspace, refresh);
    return () => { controller.abort(); unwatch(); };
  }, [api, workspace, workspaceEntry, backend.status]);
  useEffect(() => {
    const config = backend.config; if (!config) return;
    const modelId = `${config.modelChannelId}:${config.model}`;
    setDefaultModel(modelId);
    // model/effort belong to the *session*: the picker writes them to that session's settings
    // and selectSession loads them back. Re-deriving them from the global config here (which
    // the picker never updates) silently undid the user's pick on every backend.refresh(),
    // which is triggered by ordinary things like refreshing projects or opening the session
    // manager. Keep them seeded from the config only when no session owns them yet — that is
    // the only place the configured default reaches an empty composer.
    setComposerOptions(current => session
      ? { ...current, mode: permissionLabel(config.hitl), fast: config.fastMode }
      : { ...current, modelId, effort: config.reasoningEffort || 'max', mode: permissionLabel(config.hitl), fast: config.fastMode });
    setAgentSettings(current => ({ ...current, serverUrl: server, projectPath: config.workspace, defaultWorkspace: backend.workspaces.find(item => item.path === config.workspace)?.name || backend.workspaces[0]?.name || '', tools: backend.tools, skills: backend.skills, systemPrompt: backend.prompt, imageModel: config.imageUnderstandingModel ? `${config.imageUnderstandingModelChannelId}:${config.imageUnderstandingModel}` : '', toolModel: config.toolModel ? `${config.toolModelChannelId}:${config.toolModel}` : '' }));
  }, [backend.config, backend.tools, backend.skills, backend.prompt, backend.workspaces, server, session?.id]);
  // The host is what actually launches these, and only it knows what exists there (Git Bash is
  // Windows-only, PowerShell needs pwsh installed), so ask it instead of offering a fixed list.
  const refreshApplications = useCallback(() => {
    void fetchAvailableApplications(api).then(ids => setAvailableApplications(ids));
  }, [api]);
  useEffect(() => { if (backend.status === 'connected') refreshApplications(); }, [backend.status, refreshApplications]);
  // Ask again whenever the menu opens. The first attempt can land while the service is restarting,
  // or against a service too old to have the inventory, and that answer must not stick for the
  // whole session — otherwise the menu keeps offering launchers the host cannot run.
  useEffect(() => { if (menu === 'folder') refreshApplications(); }, [menu, refreshApplications]);
  // A backend change detaches only its local streams; server tasks keep running.
  useEffect(() => () => { runs.detach(server); }, [runs, server]);
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setSystemDark(media.matches);
    media.addEventListener('change', onChange); return () => media.removeEventListener('change', onChange);
  }, []);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 760px)');
    const onChange = () => { setNarrow(media.matches); setSidebar(!media.matches); };
    media.addEventListener('change', onChange); return () => media.removeEventListener('change', onChange);
  }, []);
  useLayoutEffect(() => {
    applyDocumentTheme(preferences.theme, systemDark);
    void syncDesktopTheme(preferences.theme).catch(error => console.warn('[desktop-theme] sync failed:', error));
  }, [preferences.theme, systemDark]);
  useLayoutEffect(() => {
    applyDocumentAccent(preferences.accentColor, documentThemeIsDark(preferences.theme, systemDark));
  }, [preferences.accentColor, preferences.theme, systemDark]);
  useEffect(() => {
    const catalog = getModelCatalog(providers);
    if (!catalog.some(model => model.id === composerOptions.modelId) && catalog.length) setComposerOptions(value => ({ ...value, modelId: catalog[0].id }));
    if (!catalog.some(model => model.id === defaultModel) && catalog.length) setDefaultModel(catalog[0].id);
  }, [providers, composerOptions.modelId, defaultModel, setComposerOptions, setDefaultModel]);
  useEffect(() => {
    const catalog = getModelCatalog(providers);
    if ((agentSettings.toolModel && !catalog.some(model => model.id === agentSettings.toolModel)) || (agentSettings.imageModel && !catalog.some(model => model.id === agentSettings.imageModel && model.imageInput))) {
      setAgentSettings(current => ({ ...current, toolModel: catalog.some(model => model.id === current.toolModel) ? current.toolModel : '', imageModel: catalog.some(model => model.id === current.imageModel && model.imageInput) ? current.imageModel : '' }));
    }
  }, [providers, agentSettings.imageModel, agentSettings.toolModel, setAgentSettings]);
  useEffect(() => {
    const names = ['编程助手', '通用助手', '代码审查助手', ...agentSettings.agents.filter(agent => agent.enabled).map(agent => agent.name)];
    if (!names.includes(agentSettings.agentName)) setAgentSettings(current => ({ ...current, agentName: '编程助手' }));
  }, [agentSettings.agents, agentSettings.agentName, setAgentSettings]);
  useEffect(() => {
    setComposerContext(current => ({ ...current, skills: current.skills.filter(name => agentSettings.skills.some(skill => skill.name === name && skill.enabled)) }));
  }, [agentSettings.skills]);
  // Legacy `scroll()`: follow streaming output unless the user scrolled away.
  // Run before paint: completion reloads merge and collapse large turns, and a
  // passive effect lets the clamped scroll event mark the user as "away" first.
  useLayoutEffect(() => {
    const element = scrollArea.current;
    if (!element || !session?.messages.length) return;
    if (chatShouldFollowMessages(userScrolledAway.current)) element.scrollTo({ top: element.scrollHeight, behavior: 'instant' });
    setShowScrollBtn(!chatNearBottom(element));
  }, [session?.messages, session?.id]);
  useEffect(() => {
    function onPointer(event: PointerEvent) {
      if (typeof menu !== 'string') return;
      const owner = event.target instanceof Element ? event.target.closest('[data-popover]')?.getAttribute('data-popover') : null;
      if (owner !== menu) setMenu(null);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') { setMenu(null); if (!surfaceOpen && !event.defaultPrevented && !(event.target as HTMLElement).closest('[role="dialog"]')) { setChanges(false); if (narrow) setSidebar(false); } return; }
      if (event.ctrlKey || event.metaKey) {
        if (event.key.toLowerCase() === 'k') { event.preventDefault(); setSearchOpen(true); setMenu(null); }
        if (event.key.toLowerCase() === 'n') { event.preventDefault(); newSession(); }
        if (event.key.toLowerCase() === 'b') { event.preventDefault(); if (!surfaceOpen) setSidebar(value => !value); }
        if (event.key === ',') { event.preventDefault(); openSettings(); }
      }
    }
    document.addEventListener('pointerdown', onPointer); window.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onPointer); window.removeEventListener('keydown', onKey); };
  });
  useEffect(() => () => { runs.detach(); historyRequest.current?.abort(); clearTimeout(toastTimer.current); }, [runs]);

  const activeInput = session ? pendingInputs[session.id]?.[0] : undefined;
  const choiceDraftKey = JSON.stringify([server, session?.id, pendingChoices.map(choice => choice.permissionRequestId || choice.id)]);
  const elicitationDraftKey = JSON.stringify([server, session?.id, activeInput?.elicitationRequestId]);
  const nativePet = useNativePet({
    api,
    connected: backend.status === 'connected',
    enabled: agentSettings.petEnabled && !!pets.active,
    name: pets.active?.name,
    label: pets.active?.displayName || pets.active?.name,
    scale: pets.active ? petScale(pets.active) : 0.55,
    activity: petActivity(!!generatingId && generatingId === activeId, session?.messages.at(-1)?.blocks),
    reply: petReply,
    latest: petReplyPreview(session?.messages.filter(message => message.role === 'assistant').at(-1)),
    onDismiss: () => { void saveAgentSettings({ ...agentSettingsRef.current, petEnabled: false }); },
  });
  const asyncTools = session && (generatingId === session.id || remoteRun?.id === session.id) ? runningBackgroundTools(session.messages.at(-1)) : [];
  const openSearch = () => { setSearchOpen(true); setMenu(null); if (narrow && !surfaceOpen) setSidebar(false); };
  const codingHome = isHome && !officeMode;
  // A home draft has no background tasks, so it keeps one identity across
  // workspaces: keying it by the workspace remounted the whole composer on every
  // switch, which dropped the caret and refetched its menus. Sessions keep their
  // own identity so one conversation never inherits another's task state.
  const composer = <BackgroundTasks key={session?.id || 'home'} api={api} workspaceHash={session?.workspaceHash || workspace} sessionName={session?.name} connected={backend.status === 'connected' && backend.ready} open={terminal} onOpenChange={setTerminal} notify={notify} asyncTools={asyncTools} toolbarTarget={codingHome ? homeTaskToolbar : null} actions={!chatMode && !isHome && session ? <SessionProgress api={api} session={session} revision={progressRevision} externalPlan={generatingId === session.id ? acpPlans[session.id] : undefined} streaming={!!generatingId && generatingId === session.id} /> : undefined}>{session && isSessionOccupied(session.id)
    ? <SessionOccupiedNotice busy={composerConfigBusy} forking={forkBusy === `${server}::${session.id}`} disabled={backend.status !== 'connected' || !backend.ready} onRetry={retryAgentConfig} onFork={() => void forkOccupiedSession()} />
    : <Composer home={codingHome} shortcutsTarget={homeShortcuts} office={officeMode} officeConnectors={!!selectedExpert?.connectors?.length} loading={workspaceLoading} customAgentId={agentPersonaId || undefined} draft={draft} onDraft={setDraft} inputRef={textarea}
    agentConfig={{ options: composerAgentOptions, busy: composerConfigBusy, error: (!session && (agentPreferencesError || enginesError || (selectedEngineAvailable === false ? engines.find(item => item.id === agentId)?.detail || '所选 Agent 不可用，请检查安装与模型配置' : ''))) || agentConfigError, onPrepare: retryAgentConfig, onChange: changeAgentConfig }}
    agentId={agentId} agentName={agentPersonaId ? backend.agents.find(item => item.id === agentPersonaId)?.name : undefined} engines={engines} acpCommands={session ? acpCommands[session.id] : undefined}
    options={composerOptions} onOptions={saveOptions} context={composerContext} onContext={setComposerContext}
    providers={providers} api={api} workspaceHash={workspace} chatMode={chatMode} sessionName={session?.name || (externalAgent && preparedNewSession.current?.key === agentConfigKey ? preparedNewSession.current.target.name : undefined)} workspaces={projectWorkspaces} connected={backend.status === 'connected'} skillOptions={agentSettings.skills.filter(skill => skill.enabled)} systemPrompt={agentSettings.systemPrompt} petEnabled={agentSettings.petEnabled && !surfaceOpen && !changes && !searchOpen && !helpOpen && !sessionsOpen && !requirementsOpen} desktopPet={nativePet.native} pets={pets} petReply={petReply} latestPetReply={petReplyPreview(session?.messages.filter(message => message.role === 'assistant').at(-1))} onPetClose={() => { void saveAgentSettings({ ...agentSettings, petEnabled: false }); }} petActivity={petActivity(!!generatingId && generatingId === activeId, session?.messages.at(-1)?.blocks)} defaultModel={defaultModel} onDefaultModel={saveDefaultModel}
    history={composerHistory}
    busy={!!generatingId || backend.status !== 'connected' || !backend.ready || (officeMode && !selectedExpert)} generating={!!generatingId}
    // Legacy `continueChat` sent the literal `/continue` command so the backend
    // resumes from the existing context (and approves pending HITL) without
    // appending a user message.
    onSend={sendComposerDraft} onStop={() => void stopGeneration()} onContinue={() => sendMessage(externalAgent ? '请继续完成刚才的任务。' : '/continue')}
    onNew={() => newSession()} onClear={() => clearChat()} onTerminal={() => openShell()} onManage={() => openSettings('模型供应商')} onOpenConnectors={() => openSettings('连接器')} onInputResize={keepChatPinned}
    onOpenKnowledge={openKnowledge} knowledgeOpen={knowledgeOpen}
    onExport={() => { if (!session) { notify('请先开始一个会话'); return; } downloadText(`chat-${new Date().toISOString().slice(0, 10)}.txt`, chatExportText(getSessionMessages(session))); notify('对话已导出'); }}
    onSearch={openSearch} onSessions={() => setSessionsOpen(true)}
    queue={session ? (queuedMessages[session.id] || []) : []} onRemoveQueued={removeQueuedMessage} onGuideQueued={guideQueuedMessage}
    onEditQueued={editQueuedMessage} onMoveQueued={moveQueuedMessage}
    remoteRunning={!!session && remoteRun?.id === session.id} onStopRemote={stopRemoteRun}
    liveSpeed={liveSpeed} usageRevision={currentRun?.usageRevision}
    menu={typeof menu === 'object' ? menu?.composer ?? null : null} otherMenuOpen={typeof menu === 'string'} onMenuChange={changeComposerMenu} notify={notify} />}</BackgroundTasks>;

  const showHome = () => {
    if (!isHome) { newSession(); return; }
    closeSurface();
    if (editorTabs.active) selectMainTab(null);
    if (narrow && !surfaceOpen) setSidebar(false);
  };
  const desktopShell = isDesktopWindow();
  const nativeWindowControls = desktopShell && usesNativeWindowControls(desktopPlatform());
  const clientSettingsReady = clientSettingsLoad.key === api.base && clientSettingsLoad.status === 'ready';
  const startupLoading = startupPending || !clientSettingsReady;
  const startupError = startupPending ? ''
    : backend.status === 'error' ? t('app.backendError', { error: backend.error })
    : clientSettingsLoad.key === api.base && clientSettingsLoad.status === 'error'
      ? t('app.startupSettingsError', { error: clientSettingsLoad.error || '' })
      : '';
  const retryStartup = () => {
    setClientSettingsLoad({ key: api.base, status: 'loading' });
    if (backend.status === 'error') void backend.refresh();
    else setClientSettingsRetry(value => value + 1);
  };
  if (startupLoading) {
    return <AppMotion enabled={preferences.animations}><div className={`desktop-app${desktopShell ? ' is-desktop-shell' : ''}${nativeWindowControls ? ' is-native-controls' : ''}`}>
      {desktopShell && <DesktopTitleBar />}
      <StartupLoading error={startupError} onRetry={retryStartup} />
    </div></AppMotion>;
  }
  return <AppMotion enabled={preferences.animations}><MediaPreviewProvider><div className={`desktop-app${desktopShell ? ' is-desktop-shell' : ''}${nativeWindowControls ? ' is-native-controls' : ''}${officeMode ? ' office-workbench' : ''}`} data-sidebar={sidebar && !surfaceOpen ? 'open' : 'closed'} data-panel={changes ? 'open' : 'closed'}>
    {desktopShell && <DesktopTitleBar />}
    <div className="workbench-shell">
    <ActivityRail mode={railMode} onModeChange={setRailMode} width={railWidth} onWidthChange={setRailWidth} narrow={narrow} home={!surfaceOpen} utilityOpen={schedulesOpen || botsOpen || !!pluginPage} skillsOpen={skillsOpen} settingsOpen={settingsOpen} profile={profile} api={api} plugins={pluginNav}
      theme={preferences.theme} onThemeChange={theme => savePreferences({ ...preferencesRef.current, theme })}
      officeMode={officeMode} onWorkbenchModeChange={switchWorkbenchMode}
      petVisible={agentSettings.petEnabled && !!pets.active} petLoading={pets.loading} onPetVisibilityChange={changePetVisibility}
      onHome={showHome} onSearch={openSearch}
      experts={officeMode ? { open: expertsOpen, onOpen: () => { closeSurface(); setExpertsOpen(true); } } : undefined}
      diary={officeMode ? { open: diaryOpen, onOpen: () => { closeSurface(); setDiaryOpen(true); } } : undefined}
      knowledge={{ open: knowledgeOpen, onOpen: openKnowledge }}
      onSkills={() => openSettings('技能与插件')}
      onSchedules={() => { closeSurface(); setSchedulesOpen(true); }}
      onBots={() => { closeSurface(); setBotsOpen(true); }}
      onPlugin={id => { closeSurface(); setPluginPage(id); }}
      onHelp={() => setHelpOpen(true)} onSettings={() => openSettings()} onProfile={() => setProfileOpen(true)} />
    <div className="app-body" data-surface={surfaceOpen ? 'utility' : undefined}>
      {narrow && !surfaceOpen && <button className="sidebar-backdrop" data-open={sidebar} aria-label={t('nav.collapseSidebar')} onClick={() => setSidebar(false)} />}
      {sidebarMounted && <WorkbenchSidebar open={sidebar} onClose={() => setSidebar(false)} label={officeMode ? t('office.office') : undefined}>
        {officeMode ? <OfficeSidebar api={api} loading={startupPending || backend.sessionsLoading} activeId={activeId} experts={officeExpertsByID} sessions={officeSessions}
          onRenameSession={beginRenameSession} onCopy={copyFromMenu}
          onNew={() => newSession()} onSession={id => void selectSession(id)} onRefreshSession={entry => void refreshSessionChat(entry)} onDeleteSession={setDeleteSession} />
        : <Sidebar workspacesLoading={workspaceLoading} sessionsLoading={startupPending || backend.sessionsLoading} workspaces={codingWorkspaces} sessions={visibleSessions} runningIds={runningIds} unreadIds={unreadIds} activeId={surfaceOpen ? '' : activeId ?? ''} workspace={workspace} isHome={!surfaceOpen && isHome} expanded={expandedWorkspaces} onExpanded={setExpandedWorkspaces}
          onNewSession={hash => newSession(hash)}
          onRenameSession={beginRenameSession} onCopy={copyFromMenu}
          onRefreshAll={() => void backend.refresh()} onRefreshProject={hash => void refreshProject(hash)} onRefreshSession={entry => void refreshSessionChat(entry)} onManageProject={setProjectDialog}
          onManageProjects={() => { setMenu(null); setProjectsOpen(true); if (narrow) setSidebar(false); }}
          onSelectSession={selectSession} onDeleteSession={setDeleteSession} onReorder={reorderWorkspaces} onReorderSessions={reorderSessions}
          onNewAgent={() => setAgentEditor('new')} onEditAgent={item => { if (item.agent) setAgentEditor(item.agent); }} />}
      </WorkbenchSidebar>}
      <main className={`main-area ${changes ? 'has-changes' : ''}`}>
        <Header sidebarOpen={sidebar} onOpenSidebar={() => setSidebar(true)} isHome={surfaceOpen || isHome} workspaceName={workspaceName} session={session} menu={typeof menu === 'string' ? menu : null} onToggleMenu={toggleMenu}
          chatMode={chatMode} officeMode={officeMode} panelAvailable={!surfaceOpen} workspaceActions={!surfaceOpen && !officeMode}
          returnToChat={surfaceOpen ? { label: t('header.backToChat'), onClick: closeSurface } : undefined}
          backend={{ status: backend.status, ready: backend.ready, error: backend.error, version: backend.version }} server={server} onStatus={() => openSettings('服务器')}
          latestVersion={backend.updateCheck?.latestVersion} desktopUpdate={desktopUpdate.state}
          onVersion={desktopUpdate.available ? desktopUpdate.show : openCoreUpdate}
          gitBranch={gitBranch} changesOpen={changes} onToggleChanges={() => setChanges(!changes)} onShowChanges={() => { setChangesTab('git'); setChanges(true); setMenu(null); }}
          shellOpen={shellOpen} onToggleShell={() => setShellOpen(open => !open)}
          applications={visibleApplications(availableApplications)} onOpenWorkspace={application => void openWorkspace(application)} onCopyPath={() => { if (currentWorkspace?.path) copyFromMenu(currentWorkspace.path); }}
          onRename={() => { if (session) beginRenameSession(session); }}
          onRecords={() => { setSessionDetailsTab('events'); setSessionDetails(true); setMenu(null); }}
          onOfficeFolder={session?.office ? () => {
            setMenu(null);
            void api.request(sessionRoute(session, '/office-folder'), 'POST')
              .catch(error => notify(error instanceof Error ? error.message : String(error)));
          } : undefined}
          onClear={() => { setMenu(null); clearChat(); }}
          onExport={() => { if (!session) return; setMenu(null); downloadText(`chat-${new Date().toISOString().slice(0, 10)}.txt`, chatExportText(getSessionMessages(session))); notify('对话已导出'); }}
          onDelete={() => { if (!session) return; setDeleteSession(session); setMenu(null); }}
          onCopyTitle={() => { if (session) copyFromMenu(session.title); }} />
        {knowledgeOpen && <KnowledgeBasePage key={server} api={api} providers={providers} connected={backend.status === 'connected'} />}
        {diaryOpen && <OfficeDiaryPage key={server} api={api} connected={backend.status === 'connected'} providers={providers} notify={notify}
          onOpenSession={(hash, name) => { closeSurface(); void openScheduledSession(hash, name).catch(cause => notify(`打开会话失败：${cause instanceof Error ? cause.message : String(cause)}`)); }}
          onStartCareChat={prompt => { closeSurface(); applyOfficePrompt(prompt); }} />}
        {expertsOpen && <OfficeExpertsPage key={server} api={api} experts={officeExperts}
          loading={startupPending || backend.status === 'connecting' || (!backend.agentsLoaded && !backend.agentsError && backend.status !== 'error')}
          connected={backend.status === 'connected'} error={backend.agentsError || backend.error}
          onRefresh={() => backend.status === 'connected' ? backend.refreshWorkspaces() : backend.refresh()}
          onPromptsChanged={() => setOfficePromptsRevision(value => value + 1)}
          sessionCount={id => sessions.filter(item => item.workspaceHash === id).length}
          onStartChat={id => newSession(id)} onDeleted={clearDeletedAgentSelection} />}
        {skillsOpen && <SkillsAndPluginsPage api={api} notify={notify} tab={capabilitiesTab} onTabChange={setCapabilitiesTab} onStartChat={startConnectorChat} context={pluginContext} onRefresh={backend.refreshCapabilities} onPluginsChanged={() => { setPluginNavRevision(value => value + 1); void backend.refreshCapabilities().catch(cause => notify(`刷新能力失败：${cause instanceof Error ? cause.message : String(cause)}`)); }} onBack={() => setSkillsOpen(false)} />}
        {schedulesOpen && <SchedulesPage api={api} workspaces={projectWorkspaces} officeWorkspaces={officeWorkspaces} sessions={sessions} onBack={() => setSchedulesOpen(false)} onOpenSession={(hash, name) => void openScheduledSession(hash, name).catch(cause => notify(`打开会话失败：${cause instanceof Error ? cause.message : String(cause)}`))} />}
        {botsOpen && <BotsPage key={server} api={api} workspaces={projectWorkspaces} english={preferences.language === 'English'} onChanged={backend.refreshWorkspaces} onManageProject={setProjectDialog} onOpenSession={(hash, name) => void openScheduledSession(hash, name).catch(cause => notify(`打开会话失败：${cause instanceof Error ? cause.message : String(cause)}`))} />}
        {pluginPage && <section className="plugin-app-page" aria-label={pluginNav.find(item => item.id === pluginPage)?.title || pluginPage}><PluginFrame api={api} id={pluginPage} name={pluginNav.find(item => item.id === pluginPage)?.title || pluginPage} slot="sidebar" className="plugin-app-frame" context={pluginContext} /></section>}
        {settingsOpen && <Settings
          pluginContext={pluginContext}
          onOpenSessions={() => { setSettingsOpen(false); openSessionsManager(); }}
          onOpenConnectors={() => openSettings('连接器')}
          onOpenRequirements={() => { setSettingsOpen(false); setRequirementsOpen(true); }}
          onOpenHelp={() => { setSettingsOpen(false); setHelpOpen(true); }}
          pets={pets}
          standalonePet={nativePet.native}
          onResetPetPosition={nativePet.native ? async () => { await pets.clearDesktop(); await nativePet.reset(); } : undefined}
          onInitPet={initPet}
          onEnginesChanged={() => setEnginesRevision(value => value + 1)}
          updateCheck={backend.updateCheck}
          coreUpdate={coreUpdate}
          desktopUpdate={desktopUpdate.available ? desktopUpdate : undefined}
          onRefresh={() => backend.refresh()}
          workspaces={projectWorkspaces}
          server={server}
          availableApplications={availableApplications}
          config={agentSettings}
          onConfig={saveAgentSettings}
          options={composerOptions}
          onOptions={saveOptions}
          defaultModel={defaultModel}
          onDefaultModel={saveDefaultModel}
          initialTab={settingsTab}
          preferences={preferences}
          onPreferences={savePreferences}
          officeMode={officeMode}
          onWorkbenchModeChange={switchWorkbenchMode}
          profileReady={profileReady}
          onEditProfile={() => setProfileOpen(true)}
          providers={providers}
          onProviders={saveProviders}
          sessions={sessions}
          notify={notify}
        />}
        <div className="app-chat-workspace" hidden={surfaceOpen}>
        {/* No workspace key: `WorkspaceTabs` resets only its file views when the
            workspace changes, so switching experts updates the page in place
            instead of tearing down the whole conversation pane. */}
        <WorkspaceTabs api={api} workspaceHash={workspace} officeSessionName={officeSessionName} state={chatMode && !officeSessionName ? emptyWorkspaceTabs : sessionTabs} onSelect={selectMainTab} onClose={closeFile} onOpen={openFile} notify={notify} onCloseSubAgent={closeSubAgent}><div className="main-content">{(!!generatingId || (!!session && remoteRun?.id === session.id)) && <div className="streaming-bar" role="status" aria-label="会话正在执行"><div className="streaming-bar-inner" /></div>}
          <ChatLogs logs={chatLogs.logs} onDismiss={chatLogs.dismiss} onCopy={text => { void navigator.clipboard?.writeText(text).then(() => chatLogs.push({ text: '✅ 日志已复制' })).catch(() => chatLogs.push({ level: 'ERROR', message: '复制失败，请手动选择日志' })); }} />
          {backend.status === 'error' && <div className="backend-error" role="alert"><span>{t('app.backendError', { error: backend.error })}</span><Button size="sm" variant="flat" onPress={() => void backend.refresh()}>{t('app.reconnect')}</Button></div>}
          {tuiOn ? <AgentTui key={`${workspace}/${session.agentId}/${session.name}`} api={api} workspaceHash={session.workspaceHash || workspace} agentId={session.agentId || agentId} sessionName={session.name || ''} /> : isHome ? officeMode
            ? <OfficeHome key={api.base} api={api} connected={backend.status === 'connected'}
              selected={selectedExpert} experts={officeExperts} loading={workspaceLoading || backend.status === 'connecting' || (!backend.agentsLoaded && !backend.agentsError && backend.status !== 'error')}
              promptsRevision={officePromptsRevision}
              onSelect={selectWorkspace} onPrompt={applyOfficePrompt} onOpenDiary={() => { closeSurface(); setDiaryOpen(true); }}>{composer}</OfficeHome>
            : <HomeView workspacesLoading={workspaceLoading} enginesLoading={workspaceLoading || (enginesLoading && !engines.length)} workspaces={codingWorkspaces} workspace={workspace} workspaceName={workspaceName} chatMode={chatMode} menuOpen={menu === 'workspace'} onToggleMenu={() => toggleMenu('workspace')}
            onSelect={selectWorkspace} onManage={() => { setMenu(null); setProjectsOpen(true); }}
            engines={chatMode || agentLocked ? engines.filter(engine => engine.id === 'native') : engines} agentId={agentId} agentDisabled={!!generatingId || !!remoteRun || !agentPreferencesReady || agentSelectionBusy || chatMode || agentLocked} disabledReason={agentLocked ? '自定义智能体仅支持 Loopra Native' : undefined} onAgent={switchAgent}
            agentMenuOpen={menu === 'agent'} onAgentMenuChange={changeAgentMenu}
            agents={chatMode || agentLocked ? [] : codingAgents} customAgentId={draftAgentId} onSelectAgent={selectCustomAgent}
            tui={tuiVisible ? { disabled: !!tuiReason, disabledReason: tuiReason, onToggle: () => void createTuiSession() } : undefined}
            onTaskToolbarMount={setHomeTaskToolbar}
            onShortcutsMount={setHomeShortcuts}
            onRefreshEngines={() => setEnginesRevision(value => value + 1)}
            isolation={!chatMode ? <IsolationSwitch api={api} workspaceHash={workspace} disabled={!!generatingId || !!remoteRun} notify={notify}
              sessionName={preparedNewSession.current?.key === agentConfigKey ? preparedNewSession.current.target.name : undefined} /> : undefined}>{composer}</HomeView> : <>
            <div className="chat-transcript">
              <div className="chat-scroll" ref={scrollArea} onScroll={onChatScroll} onWheel={onChatWheel} aria-busy={historyState?.id === session.id && !historyState.error}><div className="chat-content"><Enter key={session.id} className="session-content">{historyState?.id === session.id && <SessionHistoryState loading={!historyState.error} error={historyState.error} hasMessages={!!session.messages.length} onRetry={() => void selectSession(session.id)} />}<SessionImageSourceProvider api={api} workspaceHash={session.workspaceHash || workspace} sessionName={session.name}><SessionMediaSourceProvider api={api} workspaceHash={session.workspaceHash || workspace} sessionName={session.name}><Messages key={session.id} session={session} loading={generatingId === activeId} remoteRunning={remoteRun?.id === session.id} scrollRef={scrollArea} offsetsRef={messageOffsets} onLayout={keepChatPinned} onCorrectScroll={correctChatScroll} busy={!!generatingId || !!forkBusy || backend.status !== 'connected' || !backend.ready} notify={notify} onOpenFile={path => openFile({ path, mode: 'content' })} onDiff={openDiff} onRevert={revertChanges} onEdit={fillDraft} onBranch={branchSession} onRollback={setRollbackMessage} onRawEvents={() => { setSessionDetailsTab('events'); setSessionDetails(true); }} /></SessionMediaSourceProvider></SessionImageSourceProvider></Enter></div></div>
              <ChatDock items={userMessageDock(getSessionMessages(session))} showScrollButton={showScrollBtn} hasMessages={getSessionMessages(session).length > 0} onJump={jumpToMessage} onScrollBottom={scrollToBottom} onCollapseAll={collapseAllBlocks} />
            </div>
            <div className="chat-composer-area">{pendingChoices.length > 0 && <ChoicePopup key={choiceDraftKey} draftKey={choiceDraftKey} drafts={choiceDrafts.current} choices={pendingChoices} onSubmit={submitChoices} onDismiss={dismissChoices} />}{activeInput && pendingChoices.length === 0 && (connectorRequestOf(activeInput)
              ? <ConnectorRequestCard key={activeInput.elicitationRequestId} api={api} sessionName={session?.name || ''} request={activeInput} notify={notify}
                onAnswer={(action, content) => answerElicitation(activeInput, action, content)} />
              : <ElicitationForm key={elicitationDraftKey} draftKey={elicitationDraftKey} drafts={elicitationDrafts.current} request={activeInput} onAnswer={(action, content) => answerElicitation(activeInput, action, content)} />)}{composer}</div>
          </>}
        </div></WorkspaceTabs>
        {!officeMode && <ShellDock key={JSON.stringify([api.base, workspace])} api={api} workspaceHash={workspace} open={shellOpen && !!workspace} onClose={() => setShellOpen(false)} />}
        </div>
      </main>
      {changesMounted && <button className="workbench-backdrop" data-open={changes} aria-label="关闭工作区面板遮罩" onClick={() => setChanges(false)} />}
      {changesMounted && <ChangesPanel open={changes} chatMode={chatMode} officeMode={officeMode} officeSessionName={officeSessionName} plugins={pluginPanels} context={pluginContext} api={api} workspaceHash={workspace} key={`${server}/${officeMode ? 'office' : workspace}`} initialTab={changesTab} onTabChange={setChangesTab} onOpenFile={openFile} onPathChange={changeFilePath} activeFile={editorTabs.active} sessionName={session?.name || (!officeMode && isHome ? preparedNewSession.current?.target.name : undefined)} workspaceName={selectedExpert ? workspaceName : currentWorkspace?.name} onAdd={addFileContext} onClose={() => setChanges(false)} notify={notify} />}
    </div>
    </div>
    {sessionDetails && session && <SessionDetails api={api} session={session} initialTab={sessionDetailsTab} onClose={() => setSessionDetails(false)} notify={notify} />}
    {deleteSession && <ConfirmAction title={t('app.deleteSessionTitle')} onClose={() => setDeleteSession(undefined)} action={() => removeSession(deleteSession)}><p>{t('app.deleteSessionBody', { title: deleteSession.title })}</p></ConfirmAction>}
    {projectDialog && <ProjectSessions key={`${server}/${projectDialog.hash}`} api={api} workspace={projectDialog} workspaces={projectWorkspaces} count={sessions.filter(item => item.workspaceHash === projectDialog.hash).length} sessions={sessions.filter(item => item.workspaceHash === projectDialog.hash)} onClose={() => setProjectDialog(undefined)} onRefresh={async () => { await backend.refreshWorkspaces(); }} onCompleted={(kind, sessionNames) => projectMaintained(kind, projectDialog, sessionNames)} onUpdated={(hash, links) => setProjectDialog(previous => previous?.hash === hash ? { ...previous, ...links } : previous)} onRenamed={(previous, renamed) => { setProjectDialog(renamed); setComposerContext(current => ({ ...current, projects: current.projects.map(name => name === previous.name ? renamed.name : name) })); }} notify={notify} />}
    {projectsOpen && <ProjectManager api={api} workspaces={projectWorkspaces} sessions={sessions} current={workspace} onClose={() => setProjectsOpen(false)} onRefresh={backend.refreshWorkspaces} onAdded={item => { setExpandedWorkspaces(previous => previous.includes(item.hash) ? previous : [...previous, item.hash]); newSession(item.hash); }} onDeleted={item => projectMaintained('delete', item)} notify={notify} />}
    {agentEditor && <AgentEditor api={api} agent={agentEditor === 'new' ? undefined : agentEditor} workspaces={projectWorkspaces} sessionCount={agentEditor === 'new' ? 0 : sessions.filter(item => item.workspaceHash === agentEditor.id).length} onClose={() => setAgentEditor(undefined)} onSaved={agentSaved} onDeleted={agentDeleted} />}
    {sessionsOpen && <SessionsManager api={api} sessions={visibleSessions} workspaceHash={workspace} workspaceName={workspaceName} activeId={activeId} onClose={() => setSessionsOpen(false)} onOpen={id => { setSessionsOpen(false); void selectSession(id); }} onNew={() => { setSessionsOpen(false); newSession(); }} onChanged={() => backend.refresh()} notify={notify} />}
    <Help open={helpOpen} onClose={() => setHelpOpen(false)} server={server} />
    {requirementsOpen && <RequirementBoard api={api} onClose={() => setRequirementsOpen(false)} notify={notify} />}
    {rollbackMessage && session && <RollbackMessageDialog hasSnapshot={!!rollbackMessage.snapshotId} allowRestoreCode={!chatMode} onClose={() => setRollbackMessage(undefined)} onConfirm={async rollbackCode => {
      const result = await api.request<{ success: boolean; message: string; rollbackUserText?: string }>(`/snapshots/rollback?${sessionQuery(session)}`, 'POST', { msgId: rollbackMessage.rollbackId, rollbackTimestamp: rollbackMessage.rollbackTimestamp, rollbackCode });
      if (!result.success) throw new Error(result.message);
      await refreshCurrentSession(result.rollbackUserText);
    }} />}
    {branchTarget && <SessionBranchDialog sourceAgentId={branchTarget.source.agentId || 'native'} engines={branchEngines} busy={!!forkBusy}
      onClose={() => setBranchTarget(undefined)} onConfirm={async target => {
        const captured = branchTarget;
        if (composerViewRef.current.server !== captured.server || session?.id !== captured.source.id) {
          setBranchTarget(undefined);
          throw new Error('会话已切换，请重新创建分支');
        }
        if (!await createSessionBranch(captured.source, captured.messageCount, target)) throw new Error('创建分支失败');
      }} />}
    <Search workspaces={officeMode ? workspaces.filter(item => officeExpertsByID.has(item.hash)) : codingWorkspaces} open={searchOpen} onClose={() => setSearchOpen(false)} sessions={visibleSessions} activeId={activeId} onSession={selectSession} onWorkspace={hash => newSession(hash)} />
    {profileOpen && <ProfileEditor profile={profile} english={preferences.language === 'English'} onSave={saveProfile} onClose={() => setProfileOpen(false)} />}
    {!isDesktopWindow() && <CoreServiceUpdateDialog controller={coreUpdate} notify={notify} />}
    <DesktopUpdateDialog controller={desktopUpdate} />
    <Modal isOpen={!!rename} onClose={() => setRename(null)} placement="center" scrollBehavior="inside" classNames={{ base: 'app-dialog rename-modal', wrapper: 'app-dialog-wrapper', backdrop: 'modal-backdrop', closeButton: 'app-dialog-close' }} aria-label={t('app.renameSession')}><ModalContent><form className="app-dialog-form" onSubmit={event => { event.preventDefault(); void renameSession(); }}><ModalHeader className="app-dialog-header"><h2>{t('app.renameSession')}</h2></ModalHeader><ModalBody className="app-dialog-body"><Input autoFocus aria-label={t('app.sessionName')} value={renameValue} onValueChange={setRenameValue} variant="bordered" /></ModalBody><ModalFooter className="app-dialog-footer"><Button size="sm" variant="light" onPress={() => setRename(null)}>{t('common.cancel')}</Button><Button size="sm" type="submit" color="primary" isDisabled={!renameValue.trim()}>{t('common.save')}</Button></ModalFooter></form></ModalContent></Modal>
    <Toast message={toast}><Check size="1rem" />{toast}</Toast>
  </div></MediaPreviewProvider></AppMotion>;
}
