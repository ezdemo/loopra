import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Button } from '@nextui-org/react';
import { ChevronLeft, ChevronRight, FolderClosed, FolderTree, GitBranch, Maximize, Minimize, PanelRightClose, Puzzle, RefreshCw, SquareTerminal, X, type LucideIcon } from 'lucide-react';
import { IconButton } from './ui';
import type { LoopraClient } from '../backend';
import { useLocalState } from '../lib';
import { DEFAULT_PANEL_WIDTH, WIDE_PANEL_WIDTH, resizePanelWidth } from '../panel-resize';
import FilesPanel from './FilesPanel';
import GitTools from './GitTools';
import type { WorkspaceFile } from '../workspace-tabs';
import ProjectCapabilities from './ProjectCapabilities';
import EnvironmentPanel, { EnvironmentBar, useEnvironmentController } from './EnvironmentPanel';
import { bashSessionState, bashSessionSummary, formatBashUptime, runningCount } from '../bash-sessions';
import type { BackgroundToolTask } from '../chat';
import { useBashSessions, type BashSessionsState } from '../useBashSessions';
import { watchWorkspaceChanges } from '../workspace-events';
import { PluginFrame, type PluginContext } from './PluginFrame';
import { PluginGlyph, type PluginIconRef } from './plugin-icons';

type TabDef = [id: 'files' | 'git' | 'capabilities', icon: LucideIcon];
const PRIMARY_TABS: TabDef[] = [['files', FolderTree], ['git', GitBranch], ['capabilities', Puzzle]];

type PanelProps = { api: LoopraClient; workspaceHash: string; onClose: () => void };
type WorkbenchProps = PanelProps & { open: boolean; chatMode?: boolean; officeMode?: boolean; officeSessionName?: string; notify: (message: string) => void; onOpenFile: (file: WorkspaceFile) => void; activeFile?: string | null; onPathChange?: (from: string, to?: string) => void; initialTab?: string; onTabChange?: (tab: string) => void; sessionName?: string; workspaceName?: string; onAdd: (path: string, selection?: string) => void; plugins?: { id: string; title: string; icon?: PluginIconRef }[]; context?: PluginContext };
export default function ChangesPanel({ open, chatMode = false, officeMode = false, officeSessionName, api, workspaceHash, onClose, notify, onOpenFile, activeFile, onPathChange, initialTab = 'files', onTabChange, sessionName, workspaceName, onAdd, plugins = [], context }: WorkbenchProps) {
  const { t } = useTranslation();
  const panelId = useId();
  const primaryTabs = officeMode ? PRIMARY_TABS.filter(([id]) => id === 'files') : chatMode ? PRIMARY_TABS.filter(([id]) => id === 'capabilities') : PRIMARY_TABS;
  const tabs = [
    ...primaryTabs.map(([id, Icon]) => ({ id, label: t(`panel.${id}`), icon: <Icon size=".875rem" /> })),
    ...plugins.map(item => ({ id: `plugin:${item.id}`, label: item.title, icon: <PluginGlyph api={api} pluginId={item.id} icon={item.icon} size=".875rem" /> })),
  ];
  const validTab = (value: string) => tabs.some(item => item.id === value);
  const requestedTab = validTab(initialTab) ? initialTab : chatMode && !officeMode ? 'capabilities' : 'files';
  const [selectedTab, setTab] = useState(requestedTab); const [revision, setRevision] = useState(0);
  const tab = validTab(selectedTab) ? selectedTab : requestedTab;
  const selectedPlugin = plugins.find(item => `plugin:${item.id}` === tab);
  useEffect(() => chatMode && !officeSessionName ? undefined : watchWorkspaceChanges(workspaceHash, () => setRevision(value => value + 1)), [workspaceHash, chatMode, officeSessionName]);
  const [panelWidth, setPanelWidth] = useLocalState<number>('right-panel-width', DEFAULT_PANEL_WIDTH);
  const tabsRef = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  const title = officeMode && !plugins.length ? t('panel.sessionFiles') : workspaceName || t('header.workspaceFallback');
  function selectTab(id: string) {
    setTab(id);
    onTabChange?.(id);
  }
  const activeIndex = tabs.findIndex(item => item.id === tab);
  function moveTab(index: number) {
    const next = (index + tabs.length) % tabs.length;
    selectTab(tabs[next].id);
    tabsRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus({ preventScroll: true });
  }
  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    const target = new Map([['ArrowLeft', activeIndex - 1], ['ArrowRight', activeIndex + 1], ['Home', 0], ['End', tabs.length - 1]]).get(event.key);
    if (target === undefined) return;
    event.preventDefault();
    moveTab(target);
  }
  useLayoutEffect(() => {
    const strip = tabsRef.current;
    if (!strip || !open) return;
    function measure(row: HTMLDivElement) {
      // Include the arrow space when checking whether all tabs would fit.
      setOverflow(row.scrollWidth > (row.parentElement?.clientWidth ?? row.clientWidth) + 1);
      const selected = row.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!selected) return;
      // scrollIntoView also scrolls the overflow:hidden app shell during the slide.
      const bounds = row.getBoundingClientRect(), active = selected.getBoundingClientRect();
      if (active.left < bounds.left) row.scrollLeft += active.left - bounds.left;
      else if (active.right > bounds.right) row.scrollLeft += active.right - bounds.right;
    }
    measure(strip);
    const observer = new ResizeObserver(() => measure(strip));
    observer.observe(strip);
    for (const button of strip.children) observer.observe(button);
    return () => observer.disconnect();
  }, [open, tab, tabs.length, plugins]);
  const [dragging, setDragging] = useState(false);
  const resizeRef = useRef<{ pointerId: number; startX: number; startWidth: number; handle: HTMLDivElement } | null>(null);
  const [docked, setDocked] = useState(() => typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 1101px)').matches : true);
  const wide = panelWidth > DEFAULT_PANEL_WIDTH + 1;
  useEffect(() => { setTab(requestedTab); }, [requestedTab]);
  useEffect(() => { const mq = typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 1101px)') : null; if (!mq) return; const onChange = () => setDocked(mq.matches); onChange(); mq.addEventListener('change', onChange); return () => mq.removeEventListener('change', onChange); }, []);
  const stopResize = useCallback(() => {
    const drag = resizeRef.current;
    resizeRef.current = null;
    if (drag?.handle.hasPointerCapture(drag.pointerId)) drag.handle.releasePointerCapture(drag.pointerId);
    setDragging(false);
  }, []);
  useEffect(() => {
    window.addEventListener('blur', stopResize);
    return () => { window.removeEventListener('blur', stopResize); stopResize(); };
  }, [stopResize]);
  useEffect(() => { if (!open || !docked) stopResize(); }, [open, docked, stopResize]);
  // Capture the pointer and shield embedded pages: iframe events do not bubble
  // to this window, so a fast drag over a plugin would otherwise stall.
  function startResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || resizeRef.current) return;
    event.preventDefault();
    const handle = event.currentTarget;
    resizeRef.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: handle.parentElement?.getBoundingClientRect().width || panelWidth, handle };
    handle.setPointerCapture(event.pointerId);
    setDragging(true);
  }
  function moveResize(move: ReactPointerEvent<HTMLDivElement>) {
    const drag = resizeRef.current;
    if (!drag || move.pointerId !== drag.pointerId) return;
    const { startX, startWidth } = drag;
    setPanelWidth(resizePanelWidth(startWidth, move.clientX - startX, window.innerWidth));
  }
  function endResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerId === resizeRef.current?.pointerId) stopResize();
  }
  const refresh = () => setRevision(value => value + 1);
  // `--panel-width` is what the slide collapses to when closed (see `.changes-panel`
  // in styles.css); it tracks the resize handle because the inline width overrides
  // the static one.
  return <><aside className={`changes-panel ${wide ? 'wide' : ''}${dragging ? ' resizing' : ''}`} data-open={open} style={docked ? ({ width: panelWidth, flexBasis: panelWidth, '--panel-width': `${panelWidth}px` } as CSSProperties) : undefined} aria-label={t('panel.label')}>
    {docked && <div className="panel-resize-handle" role="separator" aria-orientation="vertical" aria-label="拖动调整右侧面板宽度" title="拖动调整右侧面板宽度" onPointerDown={startResize} onPointerMove={moveResize} onPointerUp={endResize} onPointerCancel={endResize} onLostPointerCapture={endResize} />}
    <header className="panel-header">
      <h2 className="panel-project" title={title}><FolderClosed size=".875rem" aria-hidden="true" /><span>{title}</span></h2>
      <div className="panel-actions">
        {tab !== 'capabilities' && <IconButton label={t('panel.refresh')} onClick={refresh}><RefreshCw size=".8125rem" /></IconButton>}
        {docked && <IconButton label={t(wide ? 'panel.restore' : 'panel.expand')} onClick={() => setPanelWidth(wide ? DEFAULT_PANEL_WIDTH : WIDE_PANEL_WIDTH)}>
          {wide ? <Minimize size=".875rem" /> : <Maximize size=".875rem" />}
        </IconButton>}
        <IconButton label={t('panel.close')} onClick={onClose}><PanelRightClose size=".875rem" /></IconButton>
      </div>
    </header>
    {tabs.length > 1 && <div className="panel-navigation">
      {overflow && <IconButton label={t('panel.previous')} onClick={() => moveTab(activeIndex - 1)}><ChevronLeft size=".875rem" /></IconButton>}
      <div className="workbench-tabs" ref={tabsRef} role="tablist" aria-label={t('panel.tools')} onKeyDown={navigate}
        onWheel={event => { if (!event.deltaX && event.deltaY) event.currentTarget.scrollLeft += event.deltaY; }}>
        {tabs.map(item => <button key={item.id} type="button" role="tab" id={panelId + item.id} aria-controls={panelId}
          aria-selected={tab === item.id} tabIndex={tab === item.id ? 0 : -1} title={item.label} onClick={() => selectTab(item.id)}>
          {item.icon}<span>{item.label}</span>
        </button>)}
      </div>
      {overflow && <IconButton label={t('panel.next')} onClick={() => moveTab(activeIndex + 1)}><ChevronRight size=".875rem" /></IconButton>}
    </div>}
    <div id={panelId} role={tabs.length > 1 ? 'tabpanel' : undefined} aria-labelledby={tabs.length > 1 ? panelId + tab : undefined}
      className={`workbench-body${selectedPlugin ? ' workbench-plugin' : ''}`} data-tab={tab}>{officeMode && tab === 'files' && !officeSessionName
      ? <p className="panel-empty">{sessionName ? '此会话没有单独的文件夹' : '发送消息后，这里会显示会话文件'}</p>
      : !workspaceHash ? <p className="panel-empty">请先选择工作区</p>
      : selectedPlugin ? <PluginFrame key={`${selectedPlugin.id}/${revision}`} api={api} id={selectedPlugin.id} name={selectedPlugin.title} slot="panel" className="plugin-panel-frame" context={context} />
      : tab === 'files' ? <FilesPanel key={`${workspaceHash}/${officeSessionName || ''}`} {...{ api, workspaceHash, revision, onAdd, officeSessionName }} activePath={activeFile} onPathChange={onPathChange} onOpen={path => onOpenFile({ path, mode: 'content' })} />
      : tab === 'git' ? <GitWorkspace key={`${workspaceHash}/${sessionName}`} {...{ api, workspaceHash, sessionName, revision, notify }} onRefresh={refresh} onOpenFile={onOpenFile} />
      : tab === 'capabilities' ? <ProjectCapabilities key={workspaceHash} {...{ api, workspaceHash, revision, notify }} />
      : <p className="panel-empty">未知的工作区工具。</p>}</div></aside>
    {dragging && createPortal(<div className="panel-resize-shield" aria-hidden="true" />, document.body)}</>;
}
// Git and the session environment share one tab: the environment strip states
// which checkout is active, and isolation mode swaps the main-project Git tools
// for the worktree-specific view (commits/history target the worktree).
function GitWorkspace({ api, workspaceHash, sessionName, revision, notify, onRefresh, onOpenFile }: Omit<PanelProps, 'onClose'> & { sessionName?: string; revision: number; notify: (message: string) => void; onRefresh: () => void; onOpenFile: (file: WorkspaceFile) => void }) {
  const controller = useEnvironmentController({ api, workspaceHash, sessionName, revision, notify, onRefresh });
  // While a session's checkout is still unknown, never fall back to the main
  // project's Git tools: that would let the user commit the wrong working tree.
  const unknownSessionCheckout = !!sessionName && (!controller.environment || (!controller.mode && (controller.loading || controller.loadError)));
  return <>
    <EnvironmentBar controller={controller} />
    {unknownSessionCheckout || controller.mode?.worktreeMode
      ? <EnvironmentPanel controller={controller} onFile={path => onOpenFile({ path, mode: 'diff', environment: sessionName })} onMainFile={path => onOpenFile({ path, mode: 'diff' })} />
      : <GitTools key={workspaceHash} {...{ api, workspaceHash, revision, notify }} showBranch={false} onRefresh={onRefresh} onFile={path => onOpenFile({ path, mode: 'diff' })} />}
  </>;
}
export function TerminalPanel({ api, workspaceHash, sessionName, onClose, state, onInspect, asyncTools = [] }: PanelProps & { notify?: (message: string) => void; sessionName?: string; state?: BashSessionsState; onInspect?: (id: string) => void; asyncTools?: readonly BackgroundToolTask[] }) {
  // 后台进程归属于会话：没有外部 state 时，自身按会话名拉取。
  const localState = useBashSessions(api, workspaceHash, sessionName, !state);
  const data = state || localState;
  const { sessions, selected, output, loading } = data;
  const [actionError, setError] = useState('');
  const error = actionError || data.error;
  async function terminate(id: string) {
    try { await data.terminate(id); setError(''); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '停止失败'); }
  }
  function inspect(id: string) { data.select(id); onInspect?.(id); }
  const summary = asyncTools.length ? `${runningCount(sessions) + asyncTools.length} 个运行中 · 共 ${sessions.length + asyncTools.length} 个任务` : bashSessionSummary(sessions);
  return <section className="terminal-panel" aria-label="终端"><header><span><SquareTerminal size="1.0625rem" />{asyncTools.length ? '后台任务' : '后台进程'}</span><small className="terminal-summary">{summary}</small><IconButton label="刷新终端" onClick={data.refresh}><RefreshCw size="1rem" /></IconButton><IconButton label="关闭终端" onClick={onClose}><X size="1.0625rem" /></IconButton></header>
    {error && <p className="settings-error" role="alert">{error}</p>}
    <ul className="bash-list">
      {asyncTools.map(task => <li key={`async:${task.callId}`} className="bash-row async-task-row">
        <div className="bash-command async-task-info">
          <span className="bash-dot running" aria-hidden="true" />
          <span className="bash-main"><strong>{task.name}</strong><span className="bash-meta"><span className="bash-state running">运行中</span></span></span>
        </div>
      </li>)}
      {sessions.map(item => <li key={`bash:${item.sessionId}`} className={`bash-row ${item.sessionId === selected ? 'selected' : ''}`}>
      <button type="button" className="bash-select bash-command" aria-label={`查看日志 ${item.sessionId}`} title="查看任务输出" onClick={() => inspect(item.sessionId)}>
        <span className={`bash-dot ${item.status}`} aria-hidden="true" />
        <span className="bash-main"><strong>{item.command}</strong>
          <span className="bash-meta"><span className={`bash-state ${item.status}`}>{bashSessionState(item)}</span><span>{formatBashUptime(item)}</span></span>
          {item.workdir && <span className="bash-workdir">{item.workdir}</span>}
        </span>
      </button>
      <div className="bash-task-actions">{item.status === 'running' ? <Button className="bash-terminate" size="sm" color="danger" variant="light" aria-label={`终止任务 ${item.sessionId}`} isLoading={data.terminating.includes(item.sessionId)} onPress={() => void terminate(item.sessionId)}>终止</Button> : <span>已结束</span>}</div>
    </li>)}</ul>
    {sessions.length === 0 && asyncTools.length === 0 && <p className="panel-empty">{loading ? '正在读取后台任务…' : '暂无后台命令。你可以在聊天中让助手运行任务，后台命令的输出会显示在这里。'}</p>}
    {sessions.length > 0 && !onInspect && <div className="terminal-output"><pre>{output ?? (loading ? '正在读取输出…' : '暂时没有输出。')}</pre></div>}
  </section>;
}
