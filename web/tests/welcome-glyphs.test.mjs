import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import ts from 'typescript';

const dataUrl = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const source = await readFile(new URL('../src/layout/WelcomeGlyphs.tsx', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX,
} });
const { default: WelcomeGlyphs } = await import(dataUrl(outputText
  .replace("'react'", JSON.stringify(import.meta.resolve('react')))
  .replace('"react/jsx-runtime"', JSON.stringify(import.meta.resolve('react/jsx-runtime')))
  .replace("'../components/Motion'", JSON.stringify(dataUrl('export const useAppMotion = () => ({ enabled: window.motion });')))));

test('welcome glyphs react locally, settle, and stay still with reduced motion', async t => {
  const { window } = new JSDOM('<div id="root"></div>');
  const frames = new Map();
  let id = 0;
  let ink = [];
  const globals = {
    window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true,
    MutationObserver: window.MutationObserver,
    ResizeObserver: class { constructor(callback) { this.observe = callback; } disconnect() {} },
    getComputedStyle: () => ({ fontSize: '11px', fontFamily: 'sans-serif', color: '#123456' }),
    requestAnimationFrame(callback) { frames.set(++id, callback); return id; },
    cancelAnimationFrame(frame) { frames.delete(frame); },
  };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => { if (original) Object.defineProperty(globalThis, key, original); else delete globalThis[key]; });
  }
  window.HTMLCanvasElement.prototype.getBoundingClientRect = () => ({ width: 730, height: 210 });
  window.HTMLCanvasElement.prototype.getContext = () => ({
    setTransform() {}, clearRect() { ink = []; },
    fillText(char, x, y) { ink.push([char, x, y, this.globalAlpha]); },
  });
  function paint(time) {
    assert.equal(frames.size, 1);
    const [draw] = frames.values();
    frames.clear();
    draw(time);
    return ink;
  }
  const root = createRoot(document.getElementById('root'));
  window.motion = true;
  await act(() => root.render(createElement(WelcomeGlyphs)));
  const canvas = document.querySelector('canvas');
  const point = type => canvas.dispatchEvent(new window.MouseEvent(type, { clientX: 160, clientY: 102 }));
  const now = performance.now();
  const rest = paint(now + 1200);
  assert.ok(rest.length > 100 && rest.every(([char]) => /\p{Script=Han}/u.test(char)));
  assert.equal(frames.size, 0);
  point('pointermove');
  const hover = paint(now + 1300);
  assert.ok(hover.some(([char, x], i) => char !== rest[i][0] && x !== rest[i][1]));
  assert.deepEqual(hover.at(-1), rest.at(-1));
  assert.deepEqual(paint(now + 2000), rest);
  assert.equal(frames.size, 0);
  point('pointerdown');
  const wave = paint(performance.now() + 400);
  assert.ok(wave.some(([, x, , alpha], i) => x > 300 && alpha > rest[i][3] + .2));
  window.motion = false;
  await act(() => root.render(createElement(WelcomeGlyphs)));
  assert.deepEqual(paint(performance.now()), rest);
  point('pointermove');
  point('pointerdown');
  assert.equal(frames.size, 0);
  await act(() => root.unmount());
  window.close();
});
