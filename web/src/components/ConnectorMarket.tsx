import { useEffect, useState } from 'react';
import { Button, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader } from '@nextui-org/react';
import { Plus } from 'lucide-react';
import type { LoopraClient } from '../backend';
import type { ConnectorMarketDetail, ConnectorMarketItem, ConnectorMarketPage } from '../connectors';
import { CapabilityCard, CapabilityControls, CapabilitySelect } from './CapabilityUI';
import { CustomConnectorDialog } from './CustomConnectorDialog';
import { query, RemoteState, useRemote } from './RemoteControls';
import { IconButton } from './ui';

export function ConnectorMarket({ api, searchQuery, refreshKey, toolbarTarget, takenNames, notify, onDone }: {
  api: LoopraClient;
  searchQuery: string;
  refreshKey: number;
  toolbarTarget?: HTMLElement | null;
  takenNames: string[];
  notify: (message: string) => void;
  onDone: () => void;
}) {
  const keyword = searchQuery.trim();
  const [category, setCategory] = useState('all');
  const key = `${keyword}\n${category}`;
  const [pagination, setPagination] = useState({ key, page: 1 });
  const [selected, setSelected] = useState<ConnectorMarketItem | null>(null);
  const [adding, setAdding] = useState(false);
  const page = pagination.key === key ? pagination.page : 1;
  if (pagination.key !== key) setPagination({ key, page: 1 });
  const state = useRemote<ConnectorMarketPage>(api, `/connectors/market?${query({ query: keyword, category, page })}`, refreshKey);
  // 分类来自固定快照，翻页加载时保留选择项。
  const [categories, setCategories] = useState<ConnectorMarketPage['categories']>([]);
  useEffect(() => { if (state.data) setCategories(state.data.categories); }, [state.data]);

  return <div className="connectors-page">
    <CapabilityControls library target={toolbarTarget}>
      <CapabilitySelect label="服务分类" value={category} onChange={setCategory}
        options={[{ value: 'all', label: '全部' }, ...categories.map(item => ({ value: item.id, label: item.name }))]} />
      <Button as="a" size="sm" variant="light" href="https://cloud.tencent.com/developer/mcp" target="_blank" rel="noopener noreferrer">腾讯云 MCP 广场</Button>
    </CapabilityControls>
    <RemoteState {...state} />
    {state.error && <Button size="sm" variant="flat" onPress={onDone}>重试</Button>}
    {state.data && !state.data.items.length && <p className="composer-empty connectors-empty">没有匹配的连接器</p>}
    <div className="library-grid connectors-grid">
      <CapabilityCard className="connector-card" title="自定义连接器" description="连接任意 MCP 服务" icon={<Plus size="1.125rem" />}
        actions={<IconButton label="添加自定义连接器" onClick={() => setAdding(true)}><Plus size="1rem" /></IconButton>} />
      {state.data?.items.map(item => <CapabilityCard key={item.id} className="connector-card"
        title={item.name} description={item.description}
        icon={item.iconUrl ? <img className="connector-icon-img" src={item.iconUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /> : item.name.slice(0, 1)}
        meta={<a href={item.docsUrl} target="_blank" rel="noopener noreferrer">文档</a>}
        actions={<IconButton label={`添加 ${item.name}`} onClick={() => setSelected(item)}><Plus size="1rem" /></IconButton>} />)}
    </div>
    {(page > 1 || state.data?.nextPage) && <div className="capability-toolbar">
      <Button size="sm" variant="flat" isDisabled={state.loading || page <= 1} onPress={() => setPagination({ key, page: page - 1 })}>上一页</Button>
      <Button size="sm" variant="flat" isDisabled={state.loading || !state.data?.nextPage}
        onPress={() => setPagination({ key, page: state.data?.nextPage || page })}>下一页</Button>
    </div>}
    {selected && <MarketDialog key={selected.id} api={api} item={selected} takenNames={takenNames} notify={notify}
      onClose={() => setSelected(null)} onDone={() => { setSelected(null); onDone(); }} />}
    {adding && <CustomConnectorDialog api={api} takenNames={takenNames} notify={notify}
      onClose={() => setAdding(false)} onDone={() => { setAdding(false); onDone(); }} />}
  </div>;
}

function MarketDialog({ api, item, takenNames, notify, onClose, onDone }: {
  api: LoopraClient;
  item: ConnectorMarketItem;
  takenNames: string[];
  notify: (message: string) => void;
  onClose: () => void;
  onDone: () => void;
}) {
  const [revision, setRevision] = useState(0);
  const state = useRemote<ConnectorMarketDetail>(api, `/connectors/market/detail?${query({ id: item.id })}`, revision);
  const [configIndex, setConfigIndex] = useState('0');
  const [manual, setManual] = useState(false);
  const config = state.data?.configs[Number(configIndex)];
  if (config || manual) return <CustomConnectorDialog key={configIndex} api={api} initialServer={config}
    params={state.data?.params} takenNames={takenNames} notify={notify} onClose={onClose} onDone={onDone}>
    {(state.data?.configs.length || 0) > 1 && <CapabilitySelect label="接入方式" value={configIndex} onChange={setConfigIndex}
      options={state.data!.configs.map((entry, index) => ({ value: String(index), label: `${entry.name} · ${entry.type}` }))} />}
    <a href={item.docsUrl} target="_blank" rel="noopener noreferrer">{item.name} · 配置文档</a>
    {!!state.data?.params.length && <ul>{state.data.params.map(param => <li key={param.fieldName}>
      <strong>{param.fieldName}</strong>{param.required ? '（必填）' : '（可选）'} {param.placeholder}
    </li>)}</ul>}
  </CustomConnectorDialog>;
  return <Modal isOpen onClose={onClose} placement="center" scrollBehavior="inside" aria-label={`添加 ${item.name}`}
    classNames={{ base: 'app-dialog connector-dialog', wrapper: 'app-dialog-wrapper', backdrop: 'modal-backdrop', closeButton: 'app-dialog-close' }}>
    <ModalContent>
      <ModalHeader className="app-dialog-header"><h2>{item.name}</h2></ModalHeader>
      <ModalBody className="app-dialog-body">
        <RemoteState {...state} />
        {state.data && <p>此条目需要按照项目文档填写连接配置。</p>}
        <a href={item.docsUrl} target="_blank" rel="noopener noreferrer">查看配置文档</a>
      </ModalBody>
      <ModalFooter className="app-dialog-footer">
        {state.error && <Button size="sm" variant="flat" onPress={() => setRevision(value => value + 1)}>重试</Button>}
        {state.data && <Button size="sm" color="primary" onPress={() => setManual(true)}>手动添加</Button>}
      </ModalFooter>
    </ModalContent>
  </Modal>;
}
