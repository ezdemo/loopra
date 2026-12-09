export type OfficeSessionProject = { id: string; name: string };
export type OfficeSessionProjects = {
  projects: OfficeSessionProject[];
  assignments: Record<string, string>;
};

export function emptyOfficeSessionProjects(): OfficeSessionProjects {
  return { projects: [], assignments: {} };
}

const projectIdPattern = /^osp_[0-9a-z]{8,32}$/;
const controlChars = /[\u0000-\u001f\u007f]/u;

function validProjectName(value: string) {
  return !!value.trim() && Array.from(value.trim()).length <= 80 && !/[\r\n\0]/.test(value);
}

function validSessionId(value: string) {
  return !!value && value.length <= 512 && !controlChars.test(value);
}

/** Accepts data from ui-preferences while dropping hand-edited or outdated entries. */
export function normalizeOfficeSessionProjects(value: unknown): OfficeSessionProjects {
  if (!value || typeof value !== 'object') return emptyOfficeSessionProjects();
  const input = value as { projects?: unknown; assignments?: unknown };
  const projects: OfficeSessionProject[] = [];
  const ids = new Set<string>();
  if (Array.isArray(input.projects)) {
    for (const item of input.projects) {
      if (projects.length >= 50) break;
      if (!item || typeof item !== 'object') continue;
      const { id, name } = item as { id?: unknown; name?: unknown };
      if (typeof id !== 'string' || typeof name !== 'string') continue;
      const trimmed = name.trim();
      if (!projectIdPattern.test(id) || !validProjectName(trimmed) || ids.has(id)) continue;
      ids.add(id);
      projects.push({ id, name: trimmed });
    }
  }
  const assignments: Record<string, string> = {};
  let assignmentCount = 0;
  if (input.assignments && typeof input.assignments === 'object') {
    for (const [sessionId, projectId] of Object.entries(input.assignments)) {
      if (assignmentCount >= 2000) break;
      if (typeof projectId === 'string' && ids.has(projectId) && validSessionId(sessionId)) {
        assignments[sessionId] = projectId;
        assignmentCount++;
      }
    }
  }
  return { projects, assignments };
}

export function newOfficeSessionProjectId() {
  if (globalThis.crypto?.getRandomValues) {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(8));
    return `osp_${Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')}`;
  }
  let suffix = '';
  while (suffix.length < 16) suffix += Math.random().toString(16).slice(2);
  return `osp_${suffix.slice(0, 16)}`;
}

export function addOfficeSessionProject(state: OfficeSessionProjects, name: string, id = newOfficeSessionProjectId()): OfficeSessionProjects {
  const trimmed = name.trim();
  if (!trimmed || state.projects.some(project => project.id === id)) return state;
  return { ...state, projects: [...state.projects, { id, name: trimmed }] };
}

export function renameOfficeSessionProject(state: OfficeSessionProjects, id: string, name: string): OfficeSessionProjects {
  const trimmed = name.trim();
  if (!trimmed) return state;
  let changed = false;
  const projects = state.projects.map(project => {
    if (project.id !== id || project.name === trimmed) return project;
    changed = true;
    return { ...project, name: trimmed };
  });
  return changed ? { ...state, projects } : state;
}

export function removeOfficeSessionProject(state: OfficeSessionProjects, id: string): OfficeSessionProjects {
  if (!state.projects.some(project => project.id === id)) return state;
  const assignments = Object.fromEntries(Object.entries(state.assignments).filter(([, projectId]) => projectId !== id));
  return { projects: state.projects.filter(project => project.id !== id), assignments };
}

export function assignOfficeSession(state: OfficeSessionProjects, sessionId: string, projectId?: string): OfficeSessionProjects {
  const current = state.assignments[sessionId] || '';
  const target = projectId || '';
  if (target && !state.projects.some(project => project.id === target)) return state;
  if (current === target) return state;
  const assignments = { ...state.assignments };
  if (target) assignments[sessionId] = target;
  else delete assignments[sessionId];
  return { ...state, assignments };
}
