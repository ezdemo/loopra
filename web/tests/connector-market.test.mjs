import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { JSDOM } from 'jsdom';
import ts from 'typescript';

const dom = new JSDOM('<html><body></body></html>', { url: 'http://test.invalid' });
const globals = { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true };
const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
after(() => {
  dom.window.close();
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
});
const { act, createElement: h } = await import('react');
const { createRoot } = await import('react-dom/client');
const dataURL = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const react = JSON.stringify(import.meta.resolve('react'));
const ui = dataURL(`import {createElement as h} from ${react};
  export const Button = ({children,onPress,isDisabled,...props}) => h('button', {...props,disabled:isDisabled,onClick:onPress},children);
  export const Modal = ({children}) => h('section',{},children);
  export const ModalBody = Modal, ModalContent = Modal, ModalFooter = Modal, ModalHeader = Modal;
  export const Spinner = () => h('span',{},'loading');`);
async function compile(file, dependencies) {
  const source = await readFile(new URL(`../src/${file}`, import.meta.url), 'utf8');
  let { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX } });
  for (const [name, url] of Object.entries({ react: import.meta.resolve('react'), 'react/jsx-runtime': import.meta.resolve('react/jsx-runtime'), '@nextui-org/react': ui, ...dependencies })) {
    outputText = outputText.replaceAll(`'${name}'`, JSON.stringify(url)).replaceAll(`"${name}"`, JSON.stringify(url));
  }
  return dataURL(outputText);
}
const controls = dataURL(`import {createElement as h} from ${react};
  export const CapabilityControls = ({children}) => h('header',{},children);
  export const CapabilitySelect = ({value,onChange,options,label}) => h('select',{'aria-label':label,value,onChange:e=>onChange(e.target.value)},options.map(x=>h('option',{key:x.value,value:x.value},x.label)));
  export const CapabilityCard = ({title,actions}) => h('article',{},h('h2',{},title),actions);`);
const { ConnectorMarket } = await import(await compile('components/ConnectorMarket.tsx', {
  './CapabilityUI': controls,
  './RemoteControls': await compile('components/RemoteControls.tsx', {}),
  './CustomConnectorDialog': dataURL(`import {createElement as h} from ${react}; export const CustomConnectorDialog = ({initialServer,children}) => h('section',{'data-draft':JSON.stringify(initialServer || {})},children);`),
  './ui': dataURL(`import {createElement as h} from ${react}; export const IconButton=({label,onClick,children})=>h('button',{'aria-label':label,onClick},children);`),
  'lucide-react': dataURL('export const Plus=()=>null;'),
}));

test('market paginates, resets filters, imports selected configuration and ignores stale responses', async () => {
  const requests = [];
  let resolveStale;
  const api = { request: async path => {
    const url = new URL(path, 'http://test.invalid');
    requests.push(url);
    if (url.pathname.endsWith('/detail')) return { configs: [
      { name: 'maps', type: 'stdio', command: 'npx', args: ['-y', '@maps/server'] },
      { name: 'maps-http', type: 'streamable', url: 'https://example.com/mcp' },
    ], params: [] };
    if (url.searchParams.get('category') === '105') return new Promise(resolve => { resolveStale = resolve; });
    return {
      categories: [{ id: '105', name: '数据库与文件' }, { id: '108', name: '位置服务' }],
      items: [{ id: '42', name: '地图', docsUrl: 'https://cloud.tencent.com/developer/mcp/server/42' }],
      nextPage: url.searchParams.get('page') === '1' ? 2 : undefined,
    };
  } };
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const props = { api, searchQuery: '', refreshKey: 0, takenNames: [], notify() {}, onDone() {} };
  const click = label => act(async () => [...container.querySelectorAll('button')].find(button => button.textContent === label || button.getAttribute('aria-label') === label).click());
  const select = (label, value) => act(async () => {
    const element = container.querySelector(`select[aria-label="${label}"]`);
    element.value = value;
    element.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  });
  try {
    await act(async () => root.render(h(ConnectorMarket, props)));
    assert.equal(requests.at(-1).searchParams.get('page'), '1');
    await click('下一页');
    assert.equal(requests.at(-1).searchParams.get('page'), '2');
    await act(async () => root.render(h(ConnectorMarket, { ...props, searchQuery: '文档' })));
    assert.equal(requests.at(-1).searchParams.get('page'), '1');
    await act(async () => root.render(h(ConnectorMarket, props)));
    assert.equal(requests.at(-1).searchParams.get('page'), '1');
    await click('下一页');
    await select('服务分类', '108');
    assert.equal(requests.at(-1).searchParams.get('category'), '108');
    assert.equal(requests.at(-1).searchParams.get('page'), '1');
    await act(async () => root.render(h(ConnectorMarket, { ...props, searchQuery: '地图' })));
    assert.equal(requests.at(-1).searchParams.get('query'), '地图');
    await click('添加 地图');
    assert.equal(JSON.parse(container.querySelector('[data-draft]').dataset.draft).command, 'npx');
    await select('接入方式', '1');
    assert.equal(JSON.parse(container.querySelector('[data-draft]').dataset.draft).url, 'https://example.com/mcp');
    await select('服务分类', '105');
    await select('服务分类', '108');
    await act(async () => resolveStale({ categories: [], items: [{ id: 'old', name: '过期响应' }] }));
    assert.equal(container.textContent.includes('过期响应'), false);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
