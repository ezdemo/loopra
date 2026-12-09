import { useEffect, useRef, useState } from 'react';
import { Check, ChevronRight, FolderClosed, FolderOpen, FolderPlus, Inbox, MessageCirclePlus, Pencil, RefreshCw, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { PersonaIcon } from '../components/AgentIcon';
import { IconButton, LoadingSkeleton } from '../components/ui';
import { Collapse, SelectionIndicator } from '../components/Motion';
import { errorText } from '../components/RemoteControls';
import type { CustomAgent, LoopraClient } from '../backend';
import { officeExpertName } from '../custom-agents';
import { useLocalState, type Session } from '../lib';
import type { StoredUIPreferences } from '../ui-preferences';
import { addOfficeSessionProject, assignOfficeSession, emptyOfficeSessionProjects, normalizeOfficeSessionProjects, removeOfficeSessionProject, renameOfficeSessionProject, type OfficeSessionProject, type OfficeSessionProjects } from '../office-session-projects';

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

export default function OfficeSidebar({ api, loading, activeId, experts, sessions, onNew, onSession, onRefreshSession, onDeleteSession }: {
  api: LoopraClient;
  loading: boolean;
  activeId?: string | null;
  experts: Map<string, CustomAgent>;
  sessions: Session[];
  onNew: () => void;
  onSession: (id: string) => void;
  onRefreshSession: (session: Session) => void;
  onDeleteSession: (session: Session) => void;
}) {
  const { t } = useTranslation();
  const projects = useOfficeSessionProjects(api);
  const [collapsedProjects, setCollapsedProjects] = useLocalState<string[]>('office-session-project-collapsed', []);
  const [editor, setEditor] = useState<{ id: string; value: string } | null>(null);
  const [draggingSession, setDraggingSession] = useState('');
  const [dropTarget, setDropTarget] = useState('');
  const ungroupedKey = '__ungrouped__';

  const sessionsByProject = new Map(projects.state.projects.map(project => [project.id, [] as Session[]]));
  const ungrouped = [] as Session[];
  for (const session of sessions) {
    const projectId = projects.state.assignments[session.id];
    const group = projectId ? sessionsByProject.get(projectId) : undefined;
    if (group) group.push(session);
    else ungrouped.push(session);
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

  function assignDraggedSession(target: string) {
    if (!draggingSession) return;
    const sessionId = draggingSession;
    projects.update(current => assignOfficeSession(current, sessionId, target === ungroupedKey ? undefined : target));
    setDraggingSession('');
    setDropTarget('');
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
        assignDraggedSession(target);
      },
    };
  }

  function renderSession(session: Session) {
    const expert = experts.get(session.workspaceHash || '');
    if (!expert) return null;
    const active = activeId === session.id;
    const expertName = officeExpertName(expert, t);
    return <div key={session.id} className={`session-row office-session-row${draggingSession === session.id ? ' dragging' : ''}`} draggable={!projects.loading}
      onDragStart={event => {
        event.stopPropagation();
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', session.id);
        setDraggingSession(session.id);
      }}
      onDragEnd={() => { setDraggingSession(''); setDropTarget(''); }}>
      <button type="button" className={`session-item${active ? ' selected' : ''}`} aria-current={active ? 'page' : undefined}
        title={`${session.title} · ${expertName}`} onClick={() => onSession(session.id)}>
        {active && <SelectionIndicator />}
        <PersonaIcon icon={expert.icon} size="0.875rem" />
        <span>{session.title}</span>
        <small>{expertName}</small>
      </button>
      <span className="session-row-tools">
        <IconButton label={t('nav.refreshSession', { title: session.title })} onClick={() => onRefreshSession(session)}><RefreshCw size="0.75rem" /></IconButton>
        <IconButton label={t('nav.deleteSession', { title: session.title })} onClick={() => onDeleteSession(session)}><Trash2 size="0.75rem" /></IconButton>
      </span>
    </div>;
  }

  function projectEditor(initial: string, id: string) {
    return <OfficeProjectEditor key={id || 'new'} initial={initial} label={id ? t('office.renameProject') : t('office.newProject')} onSubmit={submitProject} onCancel={() => setEditor(null)} />;
  }

  function renderProject(project: OfficeSessionProject) {
    const own = sessionsByProject.get(project.id) || [];
    const open = !collapsedProjects.includes(project.id);
    const editing = editor?.id === project.id;
    return <div key={project.id} className={`workspace-group office-project-group${dropTarget === project.id ? ' drag-over' : ''}`} {...dropProps(project.id)}>
      {editing ? projectEditor(project.name, project.id) : <div className="workspace-heading-row">
        <button type="button" className="workspace-heading office-project-heading" aria-expanded={open} aria-label={`${open ? t('nav.collapse') : t('nav.expand')} ${project.name}`} onClick={() => toggleProject(project.id)}>
          <ChevronRight className="workspace-chevron" aria-hidden="true" />{open ? <FolderOpen aria-hidden="true" /> : <FolderClosed aria-hidden="true" />}<span>{project.name}</span>
        </button>
        <span className="workspace-tools office-project-tools">
          <IconButton label={t('office.renameProject')} onClick={() => setEditor({ id: project.id, value: project.name })}><Pencil size="0.75rem" /></IconButton>
          <IconButton label={t('office.deleteProject')} title={t('office.deleteProjectHint')} onClick={() => projects.update(current => removeOfficeSessionProject(current, project.id))}><Trash2 size="0.75rem" /></IconButton>
        </span>
      </div>}
      <Collapse open={open} className="workspace-sessions office-project-sessions">
        {!own.length && draggingSession && <p className="no-conversation office-project-empty">{t('office.dropSessionsHere')}</p>}
        {own.map(renderSession)}
      </Collapse>
    </div>;
  }

  const ungroupedOpen = !collapsedProjects.includes(ungroupedKey);
  return <>
    <div className="sidebar-actions">
      <button type="button" onClick={onNew}><MessageCirclePlus aria-hidden="true" />{t('office.newChat')}</button>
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
          {ungrouped.map(renderSession)}
        </Collapse>
      </div>
      {projects.state.projects.map(renderProject)}
    </nav>
  </>;
}
