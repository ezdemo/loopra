import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

// Skills and plugins share one main-page entry in the sidebar.
// The right dock retains the legacy resize behaviour.
const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');
const sidebar = await readFile(new URL('../src/layout/Sidebar.tsx', import.meta.url), 'utf8');
const workbenchSidebar = await readFile(new URL('../src/layout/WorkbenchSidebar.tsx', import.meta.url), 'utf8');
const styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const panels = await readFile(new URL('../src/components/Panels.tsx', import.meta.url), 'utf8');
const workbenchCss = await readFile(new URL('../src/workbench.css', import.meta.url), 'utf8');
const panelResizeSource = await readFile(new URL('../src/panel-resize.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(panelResizeSource, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } });
const { clampPanelWidth, clampSidebarWidth, clampRailWidth, railModeAfterDrag, resizePanelWidth, resizeRailWidth, resizeSidebarWidth } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));
const rail = await readFile(new URL('../src/layout/ActivityRail.tsx', import.meta.url), 'utf8');
const railCss = await readFile(new URL('../src/activity-rail.css', import.meta.url), 'utf8');

test('skills and plugins open in the main area from one rail entry', async () => {
  const settings = await readFile(new URL('../src/components/Settings.tsx', import.meta.url), 'utf8');
  const rail = await readFile(new URL('../src/layout/ActivityRail.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(settings, /SkillManager/);
  assert.doesNotMatch(settings, /ExtensionManager/);
  assert.match(rail, /nav\.skillsPlugins/);
  assert.match(rail, /onClick=\{p\.onSkills\}/);
  assert.ok(rail.indexOf('onClick={p.onSearch}') < rail.indexOf('onClick={p.onSkills}'));
  assert.match(app, /skillsOpen && <SkillsAndPluginsPage/);
  assert.match(app, /const surfaceOpen = expertsOpen \|\| diaryOpen \|\| skillsOpen \|\| schedulesOpen \|\| botsOpen \|\| !!pluginPage \|\| settingsOpen/);
  assert.match(app, /className="app-chat-workspace" hidden=\{surfaceOpen\}/);
});

test('the sidebar keeps refresh and fold-all but drops locate and sort controls', () => {
  assert.match(sidebar, /label=\{t\('nav\.refreshProjects'\)\} onClick=\{\(\) => void props\.onRefreshAll\(\)\}/);
  assert.match(app, /onRefreshAll=\{\(\) => void backend\.refresh\(\)\}/);
  assert.match(sidebar, /nav\.collapseAllWorkspaces/);
  assert.doesNotMatch(sidebar, /定位当前会话/);
  assert.doesNotMatch(sidebar, /按最新排序/);
});

test('the 项目 section header adds a project button that opens the manager', () => {
  const label = sidebar.slice(sidebar.indexOf('<div className="section-label">'), sidebar.indexOf("<Collapse open={!collapsedSections"));
  // The button sits with fold-all and refresh, in the 项目 section only.
  assert.match(label, /section\.id === 'projects'/);
  // Folder + separates 添加项目 from the per-project 新建会话 plus below it.
  assert.match(label, /label=\{t\('nav\.addProject'\)\} onClick=\{props\.onManageProjects\}/);
  // The 智能体 section has its own add button that opens the agent editor.
  assert.match(label, /section\.id === 'agents'/);
  assert.match(label, /label=\{t\('nav\.newAgent'\)\} onClick=\{\(\) => props\.onNewAgent\?\.\(\)\}/);
  // Every heading action draws at one size (fold-all keeps two icons).
  const sizes = [...label.matchAll(/<\w+ size="([\d.]+)rem" \/>/g)].map(match => match[1]);
  assert.equal(sizes.length, 5);
  assert.deepEqual([...new Set(sizes)], ['0.875']);
  // The button leads the section actions, ahead of fold-all and refresh.
  assert.ok(label.indexOf('nav.addProject') < label.indexOf('nav.refreshProjects'));
  // It reuses the dialog the welcome screen and per-project menu already open.
  assert.match(app, /onManageProjects=\{\(\) => \{ setMenu\(null\); setProjectsOpen\(true\); if \(narrow\) setSidebar\(false\); \}\}/);
  assert.match(app, /\{projectsOpen && <ProjectManager /);
  assert.match(label, /label=\{t\('nav\.addProject'\)\} onClick=\{props\.onManageProjects\}/);
});

test('the right workbench panel inherits the legacy drag-to-resize behaviour', () => {
  // Persisted width, the shared clamp helper, and the drag wiring.
  assert.match(panels, /useLocalState<number>\('right-panel-width'/);
  assert.match(panels, /resizePanelWidth\(startWidth, move\.clientX - startX, window\.innerWidth\)/);
  // The handle only shows while the panel is docked (>=1101px); below that it floats.
  assert.match(panels, /aria-label="拖动调整右侧面板宽度"/);
  // The docked width is inline because it follows the drag — and it doubles as the
  // distance the panel slides when it closes (`--panel-width`).
  assert.match(panels, /style=\{docked \? \(\{ width: panelWidth, flexBasis: panelWidth, '--panel-width': `\$\{panelWidth\}px` \} as CSSProperties\) : undefined\}/);
  assert.match(workbenchCss, /\.panel-resize-handle \{/);
  assert.match(workbenchCss, /cursor: ew-resize;/);
  assert.match(workbenchCss, /\.panel-resize-shield \{[^}]*position: fixed;[^}]*inset: 0;[^}]*cursor: ew-resize;/);
  assert.match(workbenchCss, /\.panel-resize-handle \{[^}]*touch-action: none;/);
});

test('panel width clamps to the legacy 240px floor and 70% viewport cap', () => {
  // Drag left far enough to exceed the cap on a 1000px viewport.
  assert.equal(resizePanelWidth(320, -900, 1000), 700);
  // Drag right past the floor.
  assert.equal(resizePanelWidth(320, 900, 1000), 240);
  // Dragging left widens; dragging right narrows.
  assert.equal(resizePanelWidth(320, -100, 1000), 420);
  assert.equal(resizePanelWidth(320, 100, 1000), 240);
  // A tiny viewport still leaves the floor reachable instead of collapsing.
  assert.equal(clampPanelWidth(600, 200), 240);
});

test('the left sidebar drags wider between 180px and 480px', () => {
  assert.equal(resizeSidebarWidth(240, 96, 1600), 336);
  assert.equal(resizeSidebarWidth(300, -300, 1600), 180);
  assert.equal(clampSidebarWidth(100, 1600), 180);
  assert.equal(clampSidebarWidth(900, 1600), 480);
  // Narrow windows cap the sidebar at 45% of the viewport.
  assert.equal(clampSidebarWidth(900, 800), 360);
});

test('the sidebar resize handle persists the same width in both workbench modes', () => {
  assert.match(app, /<div className="workbench-shell">\s*<ActivityRail\b/);
  assert.match(app, /<WorkbenchSidebar[^\n]*\n\s*\{officeMode \? <OfficeSidebar[\s\S]*?: <Sidebar[\s\S]*?<\/WorkbenchSidebar>/);
  assert.match(workbenchSidebar, /useLocalState<number>\('sidebar-width', DEFAULT_SIDEBAR_WIDTH\)/);
  assert.match(workbenchSidebar, /resizeSidebarWidth\(startWidth, move\.clientX - startX, window\.innerWidth\)/);
  assert.match(workbenchSidebar, /className=\{`sidebar-resize-handle/);
  assert.match(workbenchSidebar, /role="separator" aria-orientation="vertical"/);
  assert.match(styles, /\.sidebar-resize-handle \{/);
  assert.match(styles, /cursor: col-resize;/);
  assert.match(styles, /margin-left: calc\(-1 \* var\(--sidebar-width, 15rem\)\)/);
});

test('the rail drags between the icon column and the label column', () => {
  // A drag may run all the way down to the icon column and stops at the cap.
  assert.equal(resizeRailWidth(152, -200, 1600), 42);
  assert.equal(resizeRailWidth(152, 400, 1600), 208);
  // Releasing below the threshold folds to icons; the stored width keeps its floor.
  assert.equal(railModeAfterDrag(42), 'icons');
  assert.equal(railModeAfterDrag(68), 'labels');
  assert.equal(clampRailWidth(42, 1600), 104);
  assert.equal(clampRailWidth(900, 1600), 208);
});

test('the rail mode animates and keeps the icon strip where it is', () => {
  // One button serves both modes, so the width transition carries the change.
  assert.match(rail, /startContent=\{<span className="activity-item-icon">/);
  assert.doesNotMatch(rail, /<IconButton/);
  assert.match(railCss, /\.activity-rail \{[^}]*transition: flex-basis/);
  // Dragging removes the transition so the column tracks the pointer.
  assert.match(railCss, /\.activity-rail\.resizing \{ transition: none;/);
  // Labels only fade; the row height and spacing are the same in both modes.
  assert.match(railCss, /\.activity-rail \.activity-item-label \{[^}]*opacity: 0;[^}]*transition: opacity/);
  assert.doesNotMatch(railCss, /\[data-mode="labels"\] \.activity-item \{[^}]*height:/);
  // The icon offset is one mode-independent margin, so the collapsing width
  // cannot re-centre the strip; label mode only adds room on the right.
  assert.match(railCss, /\.activity-rail \.activity-item-icon \{[^}]*margin-left: calc\(\(var\(--activity-rail-icon-width\)/);
  assert.match(railCss, /\[data-mode="labels"\] \.activity-item \{[^}]*padding-right: \.5rem;/);
  assert.doesNotMatch(railCss, /\[data-mode="labels"\] \.activity-item \{[^}]*(margin-left|padding-left)/);
});
