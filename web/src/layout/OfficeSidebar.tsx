import { useEffect, useRef, useState } from 'react';
import { ArrowUpToLine, Check, ChevronRight, FolderClosed, FolderOpen, FolderPlus, Inbox, Pencil, RefreshCw, SquarePen, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { PersonaIcon } from '../components/AgentIcon';
import { IconButton, LoadingSkeleton } from '../components/ui';
import { Collapse, SelectionIndicator } from '../components/Motion';
import { ConfirmAction, errorText } from '../components/RemoteControls';
import { SidebarMenuRow, sessionMenuItems, type SessionActions } from './SidebarMenu';
import type { CustomAgent, LoopraClient } from '../backend';
import { officeExpertName } from '../custom-agents';
import { useLocalState, type Session } from '../lib';
import type { StoredUIPreferences } from '../ui-preferences';
import { addOfficeSessionProject, assignOfficeSession, emptyOfficeSessionProjects, moveOfficeSessionProject, normalizeOfficeSessionProjects, orderOfficeSessions, removeOfficeSessionProject, renameOfficeSessionProject, type OfficeSessionProject, type OfficeSessionProjects } from '../office-session-projects';

function useOfficeSessionProjects(api: LoopraClient) {
  const [state, setState] = useState<OfficeSessionProjects>(emptyOfficeSessionProjects);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const stateRef = useRef(state);
  const writeVersion = useRef(0);

  useEffect(() => {
    writeVersion.current++;
    const fresh = emptyOfficeSessionProjects();
    stateRef.current = fresh;
    setState(fresh);
    setLoading(true);
    setError('');
    const controller = new AbortController();
    let active = true;
    void api.request<StoredUIPreferences>('/ui-preferences', 'GET', undefined, controller.signal)
      .then(saved => {
        if (!active) return;
        const normalized = normalizeOfficeSessionProjects(saved.officeSessionProjects);
        stateRef.current = normalized;
        setState(normalized);
      })
      .catch(cause => { if (active) setError(errorText(cause)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [api]);

  function update(change: (current: OfficeSessionProjects) => OfficeSessionProjects) {
    const next = change(stateRef.current);
    if (next === stateRef.current) return;
    stateRef.current = next;
    setState(next);
    setError('');
    const version = ++writeVersion.current;
    void api.request<StoredUIPreferences>('/ui-preferences', 'PUT', { officeSessionProjects: next })
      .then(saved => {
        if (writeVersion.current !== version) return;
        const normalized = normalizeOfficeSessionProjects(saved.officeSessionProjects);
        stateRef.current = normalized;
        setState(normalized);
      })
      .catch(cause => { if (writeVersion.current === version) setError(errorText(cause)); });
  }

  return { state, loading, error, update };
}

function OfficeProjectEditor({ initial, label, onSubmit, onCancel }: {
  initial: string;
  label: string;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [value, setValue] = useState(initial);
  const valid = !!value.trim();
  return <form className="office-project-editor" onSubmit={event => { event.preventDefault(); if (valid) onSubmit(value.trim()); }}>
    <input autoFocus value={value} maxLength={80} aria-label={label} placeholder={t('office.projectName')} onChange={event => setValue(event.target.value)}
      onKeyDown={event => { if (event.key === 'Escape') onCancel(); }} />
    <button type="submit" disabled={!valid} aria-label={t('common.save')} title={t('common.save')}><Check size="0.875rem" aria-hidden="true" /></button>
    <button type="button" aria-label={t('common.cancel')} title={t('common.cancel')} onClick={onCancel}><X size="0.875rem" aria-hidden="true" /></button>
  </form>;
}

export default function OfficeSidebar({ api, loading, activeId, experts, sessions, onNew, onSession, ...actions }: SessionActions & {
  api: LoopraClient;
  loading: boolean;
  activeId?: string | null;
  experts: Map<string, CustomAgent>;
  sessions: Session[];
  onNew: () => void;
  onSession: (id: string) => void;
}) {
  const { t } = useTranslation();
  const projects = useOfficeSessionProjects(api);
  const [collapsedProjects, setCollapsedProjects] = useLocalState<string[]>('office-session-project-collapsed', []);
  const [editor, setEditor] = useState<{ id: string; value: string } | null>(null);
  const [deleteProject, setDeleteProject] = useState<OfficeSessionProject>();
  const [draggingProject, setDraggingProject] = useState('');
  const [dragOverProject, setDragOverProject] = useState('');
  const [draggingSession, setDraggingSession] = useState('');
  const [dragOverSession, setDragOverSession] = useState('');
  const [dropTarget, setDropTarget] = useState('');
  const ungroupedKey = '__ungrouped__';

  const sessionsById = new Map(sessions.map(session => [session.id, session]));
  const orderedSessions: Session[] = [];
  const orderedIds = new Set(projects.state.sessionOrder);
  // 与编程模式一致：还没写进手动顺序的会话视为新会话，排在已排序会话之前。
  for (const session of sessions) {
    if (!orderedIds.has(session.id)) orderedSessions.push(session);
  }
  const pushed = new Set<string>();
  for (const id of projects.state.sessionOrder) {
    const session = sessionsById.get(id);
    if (!session || pushed.has(id)) continue;
    pushed.add(id);
    orderedSessions.push(session);
  }

  const sessionsByProject = new Map(projects.state.projects.map(project => [project.id, [] as Session[]]));
  const ungrouped = [] as Session[];
  for (const session of orderedSessions) {
    const projectId = projects.state.assignments[session.id];
    const group = projectId ? sessionsByProject.get(projectId) : undefined;
    if (group) group.push(session);
    else ungrouped.push(session);
  }

  function visibleGroupSessions(key: string) {
    return key === ungroupedKey ? ungrouped : sessionsByProject.get(key) || [];
  }

  function toggleProject(key: string) {
    setCollapsedProjects(current => current.includes(key) ? current.filter(item => item !== key) : [...current, key]);
  }

  function submitProject(name: string) {
    if (!editor) return;
    const id = editor.id;
    projects.update(current => id ? renameOfficeSessionProject(current, id, name) : addOfficeSessionProject(current, name));
    setEditor(null);
  }

  function finishSessionDrag() {
    setDraggingSession('');
    setDragOverSession('');
    setDropTarget('');
  }

  function finishProjectDrag() {
    setDraggingProject('');
    setDragOverProject('');
  }

  function moveDraggedSession(targetKey: string, beforeId?: string) {
    if (!draggingSession) return;
    moveSession(draggingSession, targetKey, beforeId);
    finishSessionDrag();
  }

  function moveSession(sessionId: string, targetKey: string, beforeId?: string) {
    const remaining = orderedSessions.map(session => session.id).filter(id => id !== sessionId);
    let insertAt = remaining.length;
    if (beforeId) {
      const targetIndex = orderedSessions.findIndex(session => session.id === beforeId);
      if (targetIndex >= 0) insertAt = Math.min(targetIndex, remaining.length);
    } else {
      const targetIds = visibleGroupSessions(targetKey).map(session => session.id).filter(id => id !== sessionId);
      const lastTarget = targetIds[targetIds.length - 1];
      if (lastTarget) {
        const lastIndex = remaining.indexOf(lastTarget);
        if (lastIndex >= 0) insertAt = lastIndex + 1;
      }
    }
    remaining.splice(insertAt, 0, sessionId);
    const targetProject = targetKey === ungroupedKey ? undefined : targetKey;
    projects.update(current => orderOfficeSessions(assignOfficeSession(current, sessionId, targetProject), remaining));
    setCollapsedProjects(current => current.filter(key => key !== targetKey));
  }

  function moveDraggedProject(targetId: string) {
    if (!draggingProject || draggingProject === targetId) return;
    projects.update(current => moveOfficeSessionProject(current, draggingProject, targetId));
    finishProjectDrag();
  }

  function dropProps(target: string) {
    return {
      onDragOver: (event: React.DragEvent) => {
        if (!draggingSession) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        setDropTarget(target);
      },
      onDragLeave: () => setDropTarget(current => current === target ? '' : current),
      onDrop: (event: React.DragEvent) => {
        if (!draggingSession) return;
        event.preventDefault();
        moveDraggedSession(target);
      },
    };
  }

  function projectDropProps(project: OfficeSessionProject, editing: boolean) {
    const sessionDrop = dropProps(project.id);
    return {
      draggable: !projects.loading && !editing,
      onDragStart: (event: React.DragEvent) => {
        if (projects.loading || editing) { event.preventDefault(); return; }
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', project.id);
        finishSessionDrag();
        setDraggingProject(project.id);
      },
      onDragOver: (event: React.DragEvent) => {
        if (draggingProject) {
          if (draggingProject === project.id) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          setDragOverProject(project.id);
          return;
        }
        sessionDrop.onDragOver(event);
      },
      onDragLeave: () => {
        setDragOverProject(current => current === project.id ? '' : current);
        sessionDrop.onDragLeave();
      },
      onDrop: (event: React.DragEvent) => {
        if (draggingProject) {
          if (draggingProject === project.id) return;
          event.preventDefault();
          moveDraggedProject(project.id);
          return;
        }
        sessionDrop.onDrop(event);
      },
      onDragEnd: finishProjectDrag,
    };
  }

  function renderSession(session: Session, groupKey: string) {
    const expert = experts.get(session.workspaceHash || '');
    if (!expert) return null;
    const active = activeId === session.id;
    const expertName = officeExpertName(expert, t);
    return <SidebarMenuRow key={session.id} className={`session-row office-session-row${draggingSession === session.id ? ' dragging' : ''}${dragOverSession === session.id && draggingSession !== session.id ? ' drag-over' : ''}`} draggable={!projects.loading}
      label={session.title} items={() => {
        if (projects.loading) return sessionMenuItems(t, session, actions);
        const first = visibleGroupSessions(groupKey)[0];
        const targets = [{ id: ungroupedKey, name: t('office.ungrouped') }, ...projects.state.projects];
        return sessionMenuItems(t, session, actions, session === first ? undefined : () => moveSession(session.id, groupKey, first.id),
          targets.filter(target => target.id !== groupKey).map(target => ({
            id: target.id, label: target.name, icon: target.id === ungroupedKey ? Inbox : FolderClosed,
            run: () => moveSession(session.id, target.id),
          })));
      }}
      onDragStart={event => {
        event.stopPropagation();
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', session.id);
        finishProjectDrag();
        setDraggingSession(session.id);
      }}
      onDragOver={event => {
        if (!draggingSession || draggingSession === session.id) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = 'move';
        setDragOverSession(session.id);
      }}
      onDragLeave={() => setDragOverSession(current => current === session.id ? '' : current)}
      onDrop={event => {
        if (!draggingSession || draggingSession === session.id) return;
        event.preventDefault();
        event.stopPropagation();
        moveDraggedSession(groupKey, session.id);
      }}
      onDragEnd={finishSessionDrag}>
      <button type="button" className={`session-item${active ? ' selected' : ''}`} aria-current={active ? 'page' : undefined}
        title={`${session.title} · ${expertName}`} onClick={() => onSession(session.id)}>
        {active && <SelectionIndicator />}
        <PersonaIcon icon={expert.icon} size="0.875rem" />
        <span>{session.title}</span>
        <small>{expertName}</small>
      </button>
      <span className="session-row-tools">
        <IconButton label={t('nav.refreshSession', { title: session.title })} onClick={() => actions.onRefreshSession(session)}><RefreshCw size="0.75rem" /></IconButton>
        <IconButton label={t('nav.deleteSession', { title: session.title })} onClick={() => actions.onDeleteSession(session)}><Trash2 size="0.75rem" /></IconButton>
      </span>
    </SidebarMenuRow>;
  }

  function projectEditor(initial: string, id: string) {
    return <OfficeProjectEditor key={id || 'new'} initial={initial} label={id ? t('office.renameProject') : t('office.newProject')} onSubmit={submitProject} onCancel={() => setEditor(null)} />;
  }

  function renderProject(project: OfficeSessionProject) {
    const own = sessionsByProject.get(project.id) || [];
    const open = !collapsedProjects.includes(project.id);
    const editing = editor?.id === project.id;
    return <div key={project.id} className={`workspace-group office-project-group${draggingProject === project.id ? ' dragging' : ''}${dragOverProject === project.id && draggingProject !== project.id ? ' drag-over' : ''}${dropTarget === project.id ? ' drag-over' : ''}`} {...projectDropProps(project, editing)}>
      {editing ? projectEditor(project.name, project.id) : <SidebarMenuRow className="workspace-heading-row" label={project.name} items={() => [
        { label: t('office.renameProject'), icon: Pencil, run: () => setEditor({ id: project.id, value: project.name }) },
        project !== projects.state.projects[0] && { label: t('nav.moveFirst'), icon: ArrowUpToLine, run: () => projects.update(current => moveOfficeSessionProject(current, project.id, current.projects[0].id)) },
        { label: t('office.newProject'), icon: FolderPlus, run: () => setEditor({ id: '', value: '' }) },
        { label: t('office.deleteProject'), icon: Trash2, danger: true, run: () => setDeleteProject(project) },
      ]}>
        <button type="button" className="workspace-heading office-project-heading" aria-expanded={open} aria-label={`${open ? t('nav.collapse') : t('nav.expand')} ${project.name}`} onClick={() => toggleProject(project.id)}>
          <ChevronRight className="workspace-chevron" aria-hidden="true" />{open ? <FolderOpen aria-hidden="true" /> : <FolderClosed aria-hidden="true" />}<span>{project.name}</span>
        </button>
        <span className="workspace-tools office-project-tools">
          <IconButton label={t('office.renameProject')} onClick={() => setEditor({ id: project.id, value: project.name })}><Pencil size="0.75rem" /></IconButton>
          <IconButton label={t('office.deleteProject')} title={t('office.deleteProjectHint')} onClick={() => setDeleteProject(project)}><Trash2 size="0.75rem" /></IconButton>
        </span>
      </SidebarMenuRow>}
      <Collapse open={open} className="workspace-sessions office-project-sessions">
        {!own.length && draggingSession && <p className="no-conversation office-project-empty">{t('office.dropSessionsHere')}</p>}
        {own.map(session => renderSession(session, project.id))}
      </Collapse>
    </div>;
  }

  const ungroupedOpen = !collapsedProjects.includes(ungroupedKey);
  return <>
    <div className="sidebar-actions">
      <button type="button" onClick={onNew}><SquarePen aria-hidden="true" />{t('office.newChat')}</button>
    </div>
    <nav className="session-section office-history" aria-label={t('office.recentChats')}>
      <div className="section-label office-projects-label">
        <span>{t('office.recentChats')}</span>
        <div>
          <IconButton label={t('office.newProject')} isDisabled={projects.loading} onClick={() => setEditor({ id: '', value: '' })}><FolderPlus size="0.875rem" /></IconButton>
        </div>
      </div>
      {projects.error && <p className="office-project-error" role="alert">{t('office.projectSyncFailed', { error: projects.error })}</p>}
      {editor && !editor.id && projectEditor('', '')}
      <div className={`workspace-group office-project-group office-ungrouped${dropTarget === ungroupedKey ? ' drag-over' : ''}`} {...dropProps(ungroupedKey)}>
        <div className="workspace-heading-row">
          <button type="button" className="workspace-heading office-project-heading" aria-expanded={ungroupedOpen} aria-label={`${ungroupedOpen ? t('nav.collapse') : t('nav.expand')} ${t('office.ungrouped')}`} onClick={() => toggleProject(ungroupedKey)}>
            <ChevronRight className="workspace-chevron" aria-hidden="true" /><Inbox aria-hidden="true" /><span>{t('office.ungrouped')}</span>
          </button>
        </div>
        <Collapse open={ungroupedOpen} className="workspace-sessions office-project-sessions">
          {loading && !sessions.length && <div role="status" aria-label={t('nav.loadingSessions')}><LoadingSkeleton className="office-history-loading" /></div>}
          {!loading && !sessions.length && <p className="no-conversation">{t('office.emptyHistory')}</p>}
          {!ungrouped.length && !!sessions.length && draggingSession && <p className="no-conversation office-project-empty">{t('office.dropSessionsHere')}</p>}
          {ungrouped.map(session => renderSession(session, ungroupedKey))}
        </Collapse>
      </div>
      {projects.state.projects.map(renderProject)}
    </nav>
    {deleteProject && <ConfirmAction title={t('office.deleteProject')} onClose={() => setDeleteProject(undefined)}
      action={async () => projects.update(current => removeOfficeSessionProject(current, deleteProject.id))}>
      <p>{t('office.confirmDeleteProject', { name: deleteProject.name })}</p>
    </ConfirmAction>}
  </>;
}
