import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../src/office-session-projects.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
const projects = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));

const empty = projects.emptyOfficeSessionProjects();
const withProject = projects.addOfficeSessionProject(empty, ' 周报材料 ', 'osp_1234abcd');

test('office session projects are display-only named groups', () => {
  assert.deepEqual(withProject.projects, [{ id: 'osp_1234abcd', name: '周报材料' }]);
  assert.deepEqual(empty.projects, []);
  assert.equal(projects.addOfficeSessionProject(withProject, '', 'osp_87654321'), withProject);
});

test('sessions move between projects and back to ungrouped', () => {
  const assigned = projects.assignOfficeSession(withProject, 'agent_0123456789ab/loopra-1', 'osp_1234abcd');
  assert.equal(assigned.assignments['agent_0123456789ab/loopra-1'], 'osp_1234abcd');
  const unchanged = projects.assignOfficeSession(assigned, 'agent_0123456789ab/loopra-1', 'osp_1234abcd');
  assert.equal(unchanged, assigned);
  const missing = projects.assignOfficeSession(assigned, 'agent_0123456789ab/loopra-1', 'osp_missing');
  assert.equal(missing, assigned);
  const ungrouped = projects.assignOfficeSession(assigned, 'agent_0123456789ab/loopra-1');
  assert.equal(ungrouped.assignments['agent_0123456789ab/loopra-1'], undefined);
});

test('removing a project returns its sessions to ungrouped', () => {
  const assigned = projects.assignOfficeSession(withProject, 'agent_0123456789ab/loopra-1', 'osp_1234abcd');
  const removed = projects.removeOfficeSessionProject(assigned, 'osp_1234abcd');
  assert.deepEqual(removed, empty);
});

test('preference normalization drops malformed projects and dangling assignments', () => {
  const normalized = projects.normalizeOfficeSessionProjects({
    projects: [
      { id: 'osp_1234abcd', name: ' 项目 ' },
      { id: 'bad', name: '坏项目' },
      { id: 'osp_1234abcd', name: '重复' },
      { id: 'osp_abcdef12', name: '' },
    ],
    assignments: {
      'agent_0123456789ab/loopra-1': 'osp_1234abcd',
      'agent_0123456789ab/loopra-2': 'osp_missing',
      'bad\n': 'osp_1234abcd',
    },
  });
  assert.deepEqual(normalized, {
    projects: [{ id: 'osp_1234abcd', name: '项目' }],
    assignments: { 'agent_0123456789ab/loopra-1': 'osp_1234abcd' },
  });
});

test('office sidebar wires project creation and drag assignment to ui preferences', async () => {
  const [sidebar, app] = await Promise.all([
    readFile(new URL('../src/layout/OfficeSidebar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/App.tsx', import.meta.url), 'utf8'),
  ]);
  assert.match(sidebar, /api\.request<StoredUIPreferences>\('\/ui-preferences', 'PUT', \{ officeSessionProjects: next \}\)/);
  assert.match(sidebar, /addOfficeSessionProject\(current, name\)/);
  assert.match(sidebar, /assignOfficeSession\(current, sessionId, target === ungroupedKey \? undefined : target\)/);
  assert.match(sidebar, /draggable=\{!projects\.loading\}/);
  assert.match(sidebar, /setData\('text\/plain', session\.id\)/);
  assert.match(sidebar, /className="session-row-tools"/);
  assert.match(sidebar, /nav\.refreshSession/);
  assert.match(sidebar, /nav\.deleteSession/);
  assert.match(app, /<OfficeSidebar api=\{api\}/);
  assert.match(app, /onRefreshSession=\{entry => void refreshSessionChat\(entry\)\} onDeleteSession=\{setDeleteSession\}/);
});
