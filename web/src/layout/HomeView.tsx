import { useRef, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, FolderClosed, FolderPlus, MessageCircle, Keyboard } from 'lucide-react';
import { Popup } from '../components/Motion';
import { LoadingSkeleton } from '../components/ui';
import type { AgentEngine, CustomAgent, Workspace } from '../backend';
import { PersonaIcon } from '../components/AgentIcon';
import AgentSwitcher from './AgentSwitcher';
import WelcomeShell from './WelcomeShell';
import { useMenuPlacement } from './menu-placement';

type HomeViewProps = {
  workspaces: Workspace[];
  workspacesLoading?: boolean;
  enginesLoading?: boolean;
  workspace: string;
  workspaceName: string;
  chatMode?: boolean;
  /** Agent 切换被锁定时的原因（例如自定义智能体只支持内置引擎）。 */
  disabledReason?: string;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onSelect: (hash: string) => void;
  onManage: () => void;
  engines: AgentEngine[];
  agentId: string;
  agentDisabled: boolean;
  agentMenuOpen: boolean;
  onAgentMenuChange: (open: boolean) => void;
  onAgent: (id: string) => void;
  /** 项目工作区可选的自定义智能体角色（绑定到新会话）。 */
  agents?: CustomAgent[];
  customAgentId?: string;
  onSelectAgent?: (id: string) => void;
  /** Re-detect Agent runtimes when the chooser opens. */
  onRefreshEngines?: () => void;
  /** Isolation switch for the prepared draft, right-aligned on the switcher row. */
  isolation?: ReactNode;
  tui?: { disabled: boolean; disabledReason?: string; onToggle: () => void };
  onTaskToolbarMount?: (element: HTMLDivElement | null) => void;
  onShortcutsMount?: (element: HTMLDivElement | null) => void;
  children: ReactNode;
};

export default function HomeView({ workspaces, workspacesLoading, enginesLoading, workspace, workspaceName, chatMode, disabledReason, menuOpen, onToggleMenu, onSelect, onManage,
  engines, agentId, agentDisabled, agentMenuOpen, onAgentMenuChange, onAgent, agents, customAgentId, onSelectAgent, onRefreshEngines, isolation, tui, onTaskToolbarMount, onShortcutsMount, children }: HomeViewProps) {
  const { t } = useTranslation();
  // The menu opens upward by default. It is capped to the room above (the list
  // scrolls inside) and only flips below the anchor when the top of the window
  // leaves too little usable height. Heading and footer stay put either way.
  const anchorRef = useRef<HTMLDivElement>(null);
  const placement = useMenuPlacement(menuOpen, anchorRef);
  const placementStyle = (placement.maxHeight ? { '--menu-max-height': `${placement.maxHeight}px` } : undefined) as CSSProperties | undefined;
  return <WelcomeShell switchers={<>
      {workspacesLoading ? <div className="welcome-selector-loading" role="status" aria-label={t('nav.loadingWorkspaces')}><LoadingSkeleton className="skeleton-selector-icon" /><LoadingSkeleton className="skeleton-selector-text" /></div> : <div ref={anchorRef} className="workspace-selector menu-anchor" data-popover="workspace" data-placement={placement.side} style={placementStyle}>
        <button type="button" aria-label={t('nav.selectWorkspace')} aria-expanded={menuOpen} onClick={onToggleMenu}>{(() => { const current = workspaces.find(item => item.hash === workspace); return current?.kind === 'chat' ? <MessageCircle size="1rem" /> : current?.kind === 'agent' ? <PersonaIcon icon={current.agent?.icon} /> : <FolderClosed size="1rem" />; })()}<span className="switcher-name" title={workspaceName}>{workspaceName}</span><ChevronDown size="0.875rem" /></button>
        <Popup open={menuOpen} className="popup workspace-menu">
          <h3>{t('nav.selectWorkspace')}</h3>
          <div className="workspace-menu-list">
            {workspaces.map(item => <button key={item.hash} onClick={() => onSelect(item.hash)}>{item.kind === 'chat' ? <MessageCircle size="1rem" /> : item.kind === 'agent' ? <PersonaIcon icon={item.agent?.icon} /> : <FolderClosed size="1rem" />}<span className="switcher-name" title={item.name}>{item.name}</span>{workspace === item.hash && <Check size="1rem" />}</button>)}
            {!workspaces.length && <p className="composer-empty">{t('nav.noProjects')}</p>}
          </div>
          <hr /><button onClick={onManage}><FolderPlus size="1rem" />{t('nav.manageProjects')}</button>
        </Popup>
      </div>}
      {enginesLoading ? <div className="welcome-selector-loading" role="status" aria-label={t('nav.loadingAgents')}><LoadingSkeleton className="skeleton-selector-icon" /><LoadingSkeleton className="skeleton-selector-text" /></div> : <AgentSwitcher engines={engines} agentId={agentId} disabled={agentDisabled} disabledReason={disabledReason || (chatMode ? t('nav.chatModeNativeOnly') : undefined)} open={agentMenuOpen} onOpenChange={onAgentMenuChange} onSelect={onAgent} onRefreshEngines={onRefreshEngines} agents={agents} customAgentId={customAgentId} onSelectAgent={onSelectAgent} />}
      <div className="welcome-task-toolbar" ref={onTaskToolbarMount} />
      {tui && <button type="button" className="isolation-switch welcome-tui" aria-label={t('nav.tuiMode')} disabled={tui.disabled} title={tui.disabledReason || t('nav.tuiNewSession')} onClick={tui.onToggle}><Keyboard size="0.875rem" /><span className="isolation-text">{t('nav.tuiMode')}</span></button>}
      {workspacesLoading ? <div className="welcome-selector-loading welcome-isolation-loading" role="status" aria-label={t('nav.loadingBranches')}><LoadingSkeleton className="skeleton-isolation" /></div> : isolation}
  </>} panel={<div className="welcome-shortcuts" ref={onShortcutsMount} />}>{children}</WelcomeShell>;
}
