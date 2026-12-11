import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../src/ui-preferences.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
  .replace(/import\s+type\s+\{[^}]+\}\s+from\s+['"][^'"]+['"];?/g, '')
  .replace(/import\s+\{[^}]+\}\s+from\s+['"][^'"]+['"];?/g, '');
const uiScale = await readFile(new URL('../src/lib.ts', import.meta.url), 'utf8');
const scaleStart = uiScale.indexOf('export const UI_SCALE_LEVELS');
const scaleEnd = uiScale.indexOf('export function useLocalState');
const scaleJs = ts.transpileModule(uiScale.slice(scaleStart, scaleEnd), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
  .replace(/^export /gm, '');
const accentSource = await readFile(new URL('../src/accent-color.ts', import.meta.url), 'utf8');
const accentJs = ts.transpileModule(accentSource, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
  .replace(/^export /gm, '');
const { toStoredPreferences, fromStoredPreferences, toStoredSettings, mergeStoredSettings } = await import('data:text/javascript;base64,' + Buffer.from(accentJs + '\n' + scaleJs + '\n' + js).toString('base64'));

const local = { accentColor: '#2563eb', theme: '深色', language: 'English', fontScale: 110, notifications: false, sound: true, openWith: 'Terminal', autoContext: false, animations: true };

test('general preferences use the service theme and language codes', () => {
  assert.deepEqual(toStoredPreferences(local), {
    theme: 'dark', accentColor: '#2563eb', language: 'en', fontScale: 110, notifications: false, sound: true, openWith: 'Terminal', autoContext: false, animations: true,
  });
  assert.equal(toStoredPreferences({ ...local, accentColor: ' #2A90FF ' }).accentColor, '#2a90ff');
  assert.equal(toStoredPreferences({ ...local, accentColor: 'red' }).accentColor, '');
  assert.equal(toStoredPreferences({ ...local, theme: '跟随系统' }).theme, 'system');
  assert.equal(toStoredPreferences({ ...local, theme: '浅色', language: '简体中文' }).language, 'zh');
});

test('a saved service record restores the settings labels', () => {
  const fallback = { ...local, theme: '浅色', language: '简体中文' };
  assert.deepEqual(fromStoredPreferences({ theme: 'system', accentColor: '#0d9488', language: 'en', fontScale: 80, notifications: false, sound: false, openWith: 'Terminal', autoContext: false, animations: false }, fallback), {
    theme: '跟随系统', accentColor: '#0d9488', language: 'English', fontScale: 80, notifications: false, sound: false, openWith: 'Terminal', autoContext: false, animations: false,
  });
  // An older service response without the field keeps the local choice; an
  // explicit empty string is a valid reset; uppercase and invalid values normalize.
  assert.equal(fromStoredPreferences({}, fallback).accentColor, fallback.accentColor);
  assert.equal(fromStoredPreferences({ accentColor: '' }, fallback).accentColor, '');
  assert.equal(fromStoredPreferences({ accentColor: '#DB2777' }, fallback).accentColor, '#db2777');
  assert.equal(fromStoredPreferences({ accentColor: 'blue' }, fallback).accentColor, '');
});

test('profile, pet visibility, and workbench mode travel with the same record', () => {
  const settings = {
    preferences: local,
    profile: { nickname: '小环', avatar: '', color: 'rose' },
    petEnabled: true,
    officeMode: true,
  };
  const stored = toStoredSettings(settings);
  assert.equal(stored.theme, 'dark');
  assert.equal(stored.petEnabled, true);
  assert.equal(stored.officeMode, true);
  assert.equal(stored.hiddenSessions, undefined);
  assert.equal(stored.profile.nickname, '小环');
  const partial = mergeStoredSettings({ theme: 'light', language: 'zh', fontScale: 100 }, settings);
  assert.equal(partial.complete, false);
  assert.equal(partial.settings.profile.nickname, '小环');
  assert.equal(partial.settings.petEnabled, true);
  assert.equal(partial.settings.officeMode, true);
  const full = mergeStoredSettings({ ...stored, profile: { nickname: ' 环 ', avatar: 'javascript:alert(1)', color: 'nope' } }, settings);
  assert.equal(full.complete, true);
  assert.equal(full.settings.profile.nickname, '环');
  assert.equal(full.settings.profile.avatar, '');
  assert.equal(full.settings.profile.color, 'blue');
  const coding = mergeStoredSettings({ ...stored, officeMode: false }, settings);
  assert.equal(coding.settings.officeMode, false);
  assert.equal(mergeStoredSettings({ ...stored, officeMode: undefined }, settings).complete, false);
});

test('the workbench loads and writes settings on the service', async () => {
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /api\.request<StoredUIPreferences>\('\/ui-preferences'/);
  assert.match(app, /api\.request\('\/ui-preferences', 'PUT', toStoredSettings/);
  assert.match(app, /api\.request\('\/ui-preferences', 'PUT', \{ lastOfficeExpert: hash \}\)/);
  assert.match(app, /saved\.lastOfficeExpert/);
  assert.match(app, /onPreferences=\{savePreferences\}/);
  assert.match(app, /onSave=\{saveProfile\}/);
});

test('startup stays on a neutral loading screen until service settings arrive', async () => {
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /const startupLoading = startupPending \|\| !clientSettingsReady/);
  assert.match(app, /setClientSettingsLoad\(\{ key, status: 'ready' \}\)/);
  const startupReturn = app.indexOf('if (startupLoading)');
  const workbench = app.indexOf('<div className="workbench-shell">');
  assert.ok(startupReturn >= 0, 'startup loading return is missing');
  assert.ok(workbench > startupReturn, 'the workbench must not render before the startup gate');
});
