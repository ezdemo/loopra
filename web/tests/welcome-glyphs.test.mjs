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

function setup(t, width, height) {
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
  window.HTMLCanvasElement.prototype.getBoundingClientRect = () => ({ width, height });
  const blocks = [];
  window.HTMLCanvasElement.prototype.getContext = () => ({
    setTransform() {}, clearRect() { ink = []; blocks.length = 0; },
    beginPath() {}, fill() {}, save() {}, restore() {}, fillRect() {},
    roundRect(x, y, w, h) { blocks.push([x + w / 2, y + h / 2]); },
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
  return { window, root, paint, frames, blocks };
}

test('welcome glyphs react locally, settle, and stay still with reduced motion', async t => {
  const { window, root, paint, frames } = setup(t, 730, 210);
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

test('startup renders Chinese tiles around a clear center even without animation', async t => {
  const { window, root, paint, frames, blocks } = setup(t, 360, 720);
  window.motion = false;
  await act(() => root.render(createElement(WelcomeGlyphs, { startup: true })));
  const glyphs = paint(performance.now());
  assert.ok(blocks.length > 0);
  for (const [x, y] of blocks) {
    assert.ok(glyphs.some(([char, gx, gy]) => /\p{Script=Han}/u.test(char) && Math.hypot(gx - x, gy - y) < 1));
  }
  assert.ok(glyphs.every(([, x, y]) => Math.abs(x - 180) > 110 || Math.abs(y - 360) > 60));
  assert.equal(frames.size, 0);
  await act(() => root.unmount());
  window.close();
});
