import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';

test('workbench tooltip triggers show one app tooltip and do not expose a native title', async t => {
  const dom = new JSDOM('<main></main>', { url: 'http://localhost', pretendToBeVisual: true });
  const browserGlobals = [
    'window', 'document', 'navigator', 'Node', 'Element', 'HTMLElement', 'SVGElement',
    'HTMLButtonElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'MutationObserver',
    'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame',
  ];
  const globals = [...browserGlobals, 'IS_REACT_ACT_ENVIRONMENT'];
  const previous = globals.map(key => Object.getOwnPropertyDescriptor(globalThis, key));
  for (const key of browserGlobals) {
    Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
  }
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  t.after(() => {
    dom.window.close();
    for (const [index, key] of globals.entries()) {
      if (previous[index]) Object.defineProperty(globalThis, key, previous[index]);
      else delete globalThis[key];
    }
  });

  const { act, createElement: h } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { NextUIProvider } = await import('@nextui-org/react');
  const vite = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, ws: false },
  });
  const root = createRoot(document.querySelector('main'));
  try {
    await vite.ssrLoadModule('/src/i18n.ts');
    const { default: ActivityRail } = await vite.ssrLoadModule('/src/layout/ActivityRail.tsx');
    const { IconButton } = await vite.ssrLoadModule('/src/components/ui.tsx');
    const { default: ModelReasoningSelector } = await vite.ssrLoadModule('/src/components/ModelReasoningSelector.tsx');

    const rail = {
      width: 160, plugins: [], profile: { nickname: '', avatar: '', color: 'blue' },
      knowledge: { open: true },
    };
    await act(async () => root.render(h(NextUIProvider, { disableAnimation: true },
      h(ActivityRail, { ...rail, mode: 'icons' }),
      h(ActivityRail, { ...rail, mode: 'labels' }),
      h(IconButton, { label: 'Refresh', title: 'Refresh sessions' }, '+'),
      h(ModelReasoningSelector, {
        external: false, agentEngineName: 'Loopra Native', models: [],
        options: { modelId: '', effort: '', mode: '', fast: false },
      }),
    )));

    const tooltipText = () => [...document.querySelectorAll('[role=tooltip]')].map(tip => tip.textContent);
    for (const [selector, expected] of [
      ['[data-mode=icons] [aria-label="知识库"]', ['知识库']],
      ['button[aria-label=Refresh]', ['Refresh sessions']],
      ['button.composer-model-reasoning', ['Loopra Native\n选择模型\n推理：默认']],
      ['[data-mode=labels] button[aria-current=page]', []],
    ]) {
      const button = document.querySelector(selector);
      assert.ok(button, selector);
      assert.equal(button.closest('[title]')?.getAttribute('title'), undefined, selector);
      await act(async () => button.focus());
      assert.deepEqual(tooltipText(), expected, selector);
      await act(async () => button.blur());
    }

    const knowledge = document.querySelector('[data-mode=icons] [aria-label="知识库"]');
    await act(async () => {
      knowledge.dispatchEvent(new dom.window.MouseEvent('mousemove', { bubbles: true }));
      knowledge.dispatchEvent(new dom.window.MouseEvent('mouseover', { bubbles: true }));
      await setTimeout(650);
    });
    assert.deepEqual(tooltipText(), ['知识库']);
    await act(async () => knowledge.dispatchEvent(new dom.window.MouseEvent('mouseout', { bubbles: true })));
    assert.deepEqual(tooltipText(), []);
  } finally {
    await act(async () => root.unmount());
    await vite.close();
  }
});
