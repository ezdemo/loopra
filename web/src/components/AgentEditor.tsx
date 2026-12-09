import { useEffect, useRef, useState } from 'react';
import { Button, Checkbox, CheckboxGroup, Input, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Popover, PopoverContent, PopoverTrigger } from '@nextui-org/react';
import { ArrowDown, ArrowUp, FileText, FolderOpen, Plus, Trash2, Upload } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { CustomAgent, CustomAgentCatalog, CustomAgentCatalogTool, ExpertKnowledgeFile, ExpertSkillEntry, LoopraClient, Workspace } from '../backend';
import { AGENT_INSTRUCTION_MAX_RUNES, AGENT_NAME_MAX_RUNES, agentNameError, agentPayload, catalogToolsFor, draftFromAgent, emojiIconValue, emptyAgentDraft, groupCatalogTools, isAgentIconImage, pruneSkills, pruneTools, readAgentIcon, type AgentDraft } from '../custom-agents';
import { Field, SelectField, SettingSegments, TextField } from './SettingControls';
import { ConfirmAction } from './RemoteControls';
import { IconButton, LoadingSkeleton } from './ui';
import { PersonaIcon } from './AgentIcon';
import { lucideIcons } from './plugin-icons';
import { agentBuiltinIcons, agentIconDataUrl } from '../agent-icons';

const builtinAgentIcons = agentBuiltinIcons.map(item => ({ ...item, dataUrl: agentIconDataUrl(item.svg) }));

/** 新建草稿随机预置一个内置头像，取值与图标选择器一致，用户仍可改选或恢复默认。 */
function newAgentDraft(): AgentDraft {
  return { ...emptyAgentDraft, icon: builtinAgentIcons[Math.floor(Math.random() * builtinAgentIcons.length)].dataUrl };
}

type CatalogState = { loading: boolean; error: string; data?: CustomAgentCatalog };
type EditorTab = 'basic' | 'knowledge' | 'skills' | 'prompts';
type StagedKnowledgeDoc = { path: string; content: string };

/** 能力分组的标题行：能力名 + 生效摘要（默认=全部可用，自定义=已选数）+ 模式切换。 */
function CapabilityHeader({ title, mode, count, onMode }: { title: string; mode: 'default' | 'custom'; count: number; onMode?: (mode: 'default' | 'custom') => void }) {
  const { t } = useTranslation();
  const defaults = t('agentEditor.default');
  const custom = t('agentEditor.custom');
  return <div className="agent-editor-capability">
    <strong className="agent-editor-capability-name">{title}</strong>
    <span className="agent-editor-capability-summary">{mode === 'custom' ? t('agentEditor.selected', { count }) : t('agentEditor.allAvailable')}</span>
    {onMode && <SettingSegments label={title} options={[defaults, custom]} value={mode === 'custom' ? custom : defaults} onChange={value => onMode(value === custom ? 'custom' : 'default')} />}
  </div>;
}

/** 新建/编辑自定义智能体与专家目录。工具与技能都沿用「默认 = null，自定义 = 显式列表」语义。 */
export default function AgentEditor({ api, agent, office, copyOf, workspaces, sessionCount = 0, onClose, onSaved, onDeleted }: {
  api: LoopraClient;
  agent?: CustomAgent;
  office?: boolean;
  copyOf?: CustomAgent;
  /** 可绑定的项目（只含项目，不含纯聊天与智能体）。 */
  workspaces: Workspace[];
  sessionCount?: number;
  onClose: () => void;
  onSaved: (saved: CustomAgent) => void | Promise<void>;
  onDeleted?: (agent: CustomAgent) => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<EditorTab>('basic');
  const [draft, setDraft] = useState<AgentDraft>(() => {
    const source = agent || copyOf;
    const initial = source ? draftFromAgent(source) : newAgentDraft();
    if (copyOf) {
      const name = copyOf.officePreset ? t(`office.expert.${copyOf.officePreset}.name`, { defaultValue: copyOf.name }) : copyOf.name;
      initial.name = t('office.copyName', { name });
    }
    return office ? { ...initial, projectHash: '', connectorsMode: 'custom' } : initial;
  });
  const [catalog, setCatalog] = useState<CatalogState>({ loading: true, error: '' });
  const [skillPathInput, setSkillPathInput] = useState('');
  const [expertSkills, setExpertSkills] = useState<ExpertSkillEntry[]>([]);
  const [knowledgeFiles, setKnowledgeFiles] = useState<ExpertKnowledgeFile[]>([]);
  const [knowledgeLoading, setKnowledgeLoading] = useState(false);
  const [stagedDocs, setStagedDocs] = useState<StagedKnowledgeDoc[]>([]);
  const [editingDoc, setEditingDoc] = useState<{ path: string; content: string; isNew: boolean } | null>(null);
  const [docBusy, setDocBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const mdInput = useRef<HTMLInputElement>(null);
  const request = useRef(0);
  const title = office ? t(copyOf ? 'office.copyExpert' : agent ? 'office.editExpert' : 'office.newExpert') : agent ? '编辑智能体' : '新建智能体';

  function loadCatalog() {
    const current = ++request.current;
    setCatalog({ loading: true, error: '' });
    void api.request<CustomAgentCatalog>('/custom-agents/catalog')
      .then(data => { if (request.current === current) setCatalog({ loading: false, error: '', data }); })
      .catch(cause => { if (request.current === current) setCatalog({ loading: false, error: cause instanceof Error ? cause.message : '加载目录失败' }); });
  }

  function loadKnowledge(expertId: string) {
    setKnowledgeLoading(true);
    void api.request<ExpertKnowledgeFile[]>(`/custom-agents/${encodeURIComponent(expertId)}/knowledge`)
      .then(list => setKnowledgeFiles(Array.isArray(list) ? list : []))
      .catch(cause => setError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setKnowledgeLoading(false));
  }

  function loadExpertSkills(expertId: string) {
    void api.request<ExpertSkillEntry[]>(`/custom-agents/${encodeURIComponent(expertId)}/skills`)
      .then(list => setExpertSkills(Array.isArray(list) ? list : []))
      .catch(() => setExpertSkills([]));
  }

  useEffect(() => {
    loadCatalog();
    if (agent) {
      loadKnowledge(agent.id);
      loadExpertSkills(agent.id);
    }
    return () => { request.current++; }; // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent?.id]);

  const tools = catalogToolsFor(catalog.data, draft.projectHash);
  const toolGroups = groupCatalogTools(tools);
  const skills = catalog.data?.skills ?? [];
  const connectors = catalog.data?.connectors ?? [];

  function changeProject(projectHash: string) {
    setDraft(current => ({
      ...current,
      projectHash,
      tools: pruneTools(current.tools, catalogToolsFor(catalog.data, projectHash)),
      skills: pruneSkills(current.skills, catalog.data?.skills ?? []),
    }));
  }

  async function uploadIcon(file?: File) {
    if (!file) return;
    try {
      const icon = await readAgentIcon(file);
      setError('');
      setDraft(current => ({ ...current, icon }));
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : '';
      setError(reason === 'format' ? '图标仅支持 PNG / JPEG / GIF / WebP / AVIF / APNG / BMP / ICO / SVG 图片'
        : reason === 'size' ? '图标图片不能超过 128KB'
        : '无法读取这张图片，请换一张试试');
    }
  }

  function setToolGroup(group: CustomAgentCatalogTool[], selected: string[]) {
    setDraft(current => ({ ...current, tools: [...current.tools.filter(name => group.every(tool => tool.name !== name)), ...selected] }));
  }

  function addSkillPath() {
    const trimmed = skillPathInput.trim();
    if (!trimmed) return;
    setDraft(current => current.skillPaths.includes(trimmed) ? current : { ...current, skillPaths: [...current.skillPaths, trimmed] });
    setSkillPathInput('');
  }

  function removeSkillPath(index: number) {
    setDraft(current => ({ ...current, skillPaths: current.skillPaths.filter((_, i) => i !== index) }));
  }

  function addPrompt() {
    setDraft(current => ({ ...current, prompts: [...current.prompts, { label: '', text: '' }] }));
  }

  function updatePrompt(index: number, patch: { label?: string; text?: string }) {
    setDraft(current => ({
      ...current,
      prompts: current.prompts.map((item, i) => i === index ? { ...item, ...patch } : item),
    }));
  }

  function removePrompt(index: number) {
    setDraft(current => ({ ...current, prompts: current.prompts.filter((_, i) => i !== index) }));
  }

  function movePrompt(index: number, direction: -1 | 1) {
    const next = index + direction;
    setDraft(current => {
      if (next < 0 || next >= current.prompts.length) return current;
      const copy = [...current.prompts];
      [copy[index], copy[next]] = [copy[next], copy[index]];
      return { ...current, prompts: copy };
    });
  }

  async function openKnowledgeDoc(path: string) {
    if (!agent) {
      const found = stagedDocs.find(doc => doc.path === path);
      if (found) setEditingDoc({ path: found.path, content: found.content, isNew: false });
      return;
    }
    setDocBusy(true);
    setError('');
    try {
      const data = await api.request<{ path: string; content: string }>(`/custom-agents/${encodeURIComponent(agent.id)}/knowledge/file?path=${encodeURIComponent(path)}`);
      setEditingDoc({ path: data.path, content: data.content, isNew: false });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setDocBusy(false);
    }
  }

  async function saveKnowledgeDoc() {
    if (!editingDoc) return;
    let docPath = editingDoc.path.trim().replace(/\\/g, '/');
    if (!docPath) { setError(t('agentEditor.knowledgePath')); return; }
    if (!docPath.toLowerCase().endsWith('.md') && !docPath.toLowerCase().endsWith('.markdown')) {
      docPath += '.md';
    }
    if (!agent) {
      setStagedDocs(current => [...current.filter(doc => doc.path !== docPath), { path: docPath, content: editingDoc.content }]);
      setEditingDoc(null);
      setError('');
      return;
    }
    setDocBusy(true);
    setError('');
    try {
      await api.request(`/custom-agents/${encodeURIComponent(agent.id)}/knowledge/file`, 'PUT', { path: docPath, content: editingDoc.content });
      setEditingDoc(null);
      loadKnowledge(agent.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setDocBusy(false);
    }
  }

  async function deleteKnowledgeDoc(path: string) {
    if (!agent) {
      setStagedDocs(current => current.filter(doc => doc.path !== path));
      if (editingDoc?.path === path) setEditingDoc(null);
      return;
    }
    setDocBusy(true);
    setError('');
    try {
      await api.request(`/custom-agents/${encodeURIComponent(agent.id)}/knowledge/file?path=${encodeURIComponent(path)}`, 'DELETE');
      if (editingDoc?.path === path) setEditingDoc(null);
      loadKnowledge(agent.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setDocBusy(false);
    }
  }

  async function uploadMarkdownFiles(files: FileList | null) {
    if (!files || !files.length) return;
    setDocBusy(true);
    setError('');
    try {
      for (const file of Array.from(files)) {
        const content = await file.text();
        let name = file.name.trim();
        if (!name.toLowerCase().endsWith('.md') && !name.toLowerCase().endsWith('.markdown')) {
          name += '.md';
        }
        if (agent) {
          await api.request(`/custom-agents/${encodeURIComponent(agent.id)}/knowledge/file`, 'PUT', { path: name, content });
        } else {
          setStagedDocs(current => [...current.filter(doc => doc.path !== name), { path: name, content }]);
        }
      }
      if (agent) loadKnowledge(agent.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setDocBusy(false);
    }
  }

  async function openExpertFolder() {
    if (!agent) return;
    try {
      await api.request(`/custom-agents/${encodeURIComponent(agent.id)}/open-dir`, 'POST');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  async function save() {
    const nameError = agentNameError(draft.name);
    if (nameError) { setTab('basic'); setError(nameError); return; }
    for (const item of draft.prompts) {
      const hasLabel = !!item.label.trim();
      const hasText = !!item.text.trim();
      if (hasLabel !== hasText) {
        setTab('prompts');
        setError(t('agentEditor.promptIncomplete'));
        return;
      }
    }
    if (busy) return;
    setBusy(true); setError('');
    try {
      const payload = agentPayload(draft);
      const saved = agent
        ? await api.request<CustomAgent>(`/custom-agents/${encodeURIComponent(agent.id)}`, 'PUT', payload)
        : await api.request<CustomAgent>('/custom-agents', 'POST', payload);
      if (!agent && stagedDocs.length > 0) {
        for (const doc of stagedDocs) {
          await api.request(`/custom-agents/${encodeURIComponent(saved.id)}/knowledge/file`, 'PUT', { path: doc.path, content: doc.content });
        }
      }
      await onSaved(saved);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '保存智能体失败');
    } finally {
      setBusy(false);
    }
  }

  const tabs: { id: EditorTab; label: string; count?: number }[] = [
    { id: 'basic', label: t('agentEditor.tabBasic') },
    { id: 'knowledge', label: t('agentEditor.tabKnowledge'), count: agent ? knowledgeFiles.length : stagedDocs.length },
    { id: 'skills', label: t('agentEditor.tabSkills'), count: draft.skillPaths.length || undefined },
    { id: 'prompts', label: t('agentEditor.tabPrompts'), count: draft.prompts.length || undefined },
  ];

  const knowledgeList = agent
    ? knowledgeFiles.map(item => ({ path: item.path, subtitle: item.title || item.path }))
    : stagedDocs.map(item => ({ path: item.path, subtitle: item.path }));

  return <>
    <Modal isOpen onClose={() => { if (!busy && !confirming) onClose(); }} isDismissable={!busy && !confirming} isKeyboardDismissDisabled={busy || confirming} hideCloseButton={busy} placement="center" scrollBehavior="inside"
      classNames={{ base: 'app-dialog agent-editor-dialog', wrapper: 'app-dialog-wrapper', backdrop: 'modal-backdrop', closeButton: 'app-dialog-close' }} aria-label={title}>
      <ModalContent>
        <form className="app-dialog-form" onSubmit={event => { event.preventDefault(); void save(); }}>
          <ModalHeader className="app-dialog-header agent-editor-header">
            <h2>{title}</h2>
            {agent && <Button size="sm" variant="light" className="agent-editor-open-dir" isDisabled={busy}
              startContent={<FolderOpen size=".875rem" aria-hidden="true" />} onPress={() => void openExpertFolder()}>
              {t('agentEditor.openFolder')}
            </Button>}
          </ModalHeader>
          <div className="agent-editor-tabs" role="tablist" aria-label={title}>
            {tabs.map(item => (
              <button key={item.id} type="button" role="tab" aria-selected={tab === item.id}
                className={tab === item.id ? 'active' : undefined} onClick={() => setTab(item.id)}>
                <span>{item.label}</span>
                {!!item.count && <span className="agent-editor-tab-count">{item.count}</span>}
              </button>
            ))}
          </div>
          <ModalBody className="app-dialog-body">
            {tab === 'basic' && <>
              <Field label={t('agentEditor.name')} required maxLength={AGENT_NAME_MAX_RUNES} value={draft.name} disabled={busy} onChange={value => setDraft(current => ({ ...current, name: value }))} />
              <div className="agent-icon-editor" role="group" aria-label={t('agentEditor.icon')}>
                <span className="agent-icon-label">{t('agentEditor.icon')}</span>
                <div className="agent-icon-row">
                  <span className="agent-icon-preview" aria-hidden="true"><PersonaIcon icon={draft.icon} size="1.25rem" /></span>
                  <Popover isOpen={pickerOpen} onOpenChange={setPickerOpen} placement="bottom-start">
                    <PopoverTrigger><Button size="sm" variant="flat" isDisabled={busy}>{t('agentEditor.chooseIcon')}</Button></PopoverTrigger>
                    <PopoverContent className="agent-icon-picker">
                      <Input size="sm" variant="bordered" aria-label={t('agentEditor.emoji')} placeholder={t('agentEditor.emoji')} isDisabled={busy}
                        value={draft.icon && !isAgentIconImage(draft.icon) && !lucideIcons[draft.icon] ? draft.icon : ''}
                        onValueChange={value => setDraft(current => ({ ...current, icon: emojiIconValue(value) }))} />
                      <div className="agent-icon-grid">{builtinAgentIcons.map(item => (
                        <button key={item.key} type="button" className={`agent-icon-choice${draft.icon === item.dataUrl ? ' selected' : ''}`} aria-label={item.label} title={item.label}
                          onClick={() => { setDraft(current => ({ ...current, icon: item.dataUrl })); setPickerOpen(false); }}>
                          <img src={item.dataUrl} alt="" aria-hidden="true" />
                        </button>))}
                      </div>
                      <div className="agent-icon-grid">{Object.entries(lucideIcons).map(([name, Glyph]) => (
                        <button key={name} type="button" className={`agent-icon-choice${draft.icon === name ? ' selected' : ''}`} aria-label={name} title={name}
                          onClick={() => { setDraft(current => ({ ...current, icon: name })); setPickerOpen(false); }}>
                          <Glyph size="1rem" strokeWidth={1.8} aria-hidden="true" />
                        </button>))}
                      </div>
                    </PopoverContent>
                  </Popover>
                  <Button size="sm" variant="flat" isDisabled={busy} onPress={() => fileInput.current?.click()}>{t('agentEditor.uploadIcon')}</Button>
                  {draft.icon && <Button size="sm" variant="light" isDisabled={busy} onPress={() => setDraft(current => ({ ...current, icon: '' }))}>{t('agentEditor.default')}</Button>}
                </div>
                <input ref={fileInput} type="file" hidden accept="image/png,image/jpeg,image/gif,image/webp,image/avif,image/apng,image/bmp,image/x-icon,image/vnd.microsoft.icon,image/svg+xml" aria-label={t('agentEditor.icon')}
                  onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void uploadIcon(file); }} />
              </div>
              <TextField label={t('agentEditor.instruction')} rows={5} maxLength={AGENT_INSTRUCTION_MAX_RUNES} value={draft.instruction} disabled={busy} onChange={value => setDraft(current => ({ ...current, instruction: value }))} />
              {!office && <><SelectField label="项目" value={draft.projectHash} disabled={busy}
                options={[{ value: '', label: '不绑定项目' }, ...workspaces.map(item => ({ value: item.hash, label: item.displayName || item.name }))]}
                onChange={changeProject} />
              <div className="agent-editor-section">
                <CapabilityHeader title="工具" mode={draft.toolsMode} count={draft.tools.length} onMode={mode => setDraft(current => ({ ...current, toolsMode: mode }))} />
                {draft.toolsMode === 'custom' && (catalog.loading
                  ? <div className="agent-editor-loading" role="status" aria-label="正在加载工具目录"><LoadingSkeleton className="skeleton-agent-option" /><LoadingSkeleton className="skeleton-agent-option" /></div>
                  : catalog.error
                    ? <div className="agent-editor-error"><p role="alert" className="settings-error">{catalog.error}</p><Button size="sm" variant="flat" onPress={loadCatalog}>重试</Button></div>
                    : <div className="agent-editor-groups">
                      {([['只读', toolGroups.readOnly], ['写入', toolGroups.write]] as const).map(([label, group]) => !!group.length && (
                        <CheckboxGroup key={label} label={label} className="agent-editor-group" size="sm" value={group.filter(tool => draft.tools.includes(tool.name)).map(tool => tool.name)} onValueChange={selected => setToolGroup(group, selected)}>
                          {group.map(tool => <Checkbox key={tool.name} value={tool.name} classNames={{ label: 'agent-editor-option-label' }} isDisabled={busy}><strong>{tool.name}</strong>{tool.description && <small>{tool.description}</small>}</Checkbox>)}
                        </CheckboxGroup>
                      ))}
                      {!tools.length && <p className="composer-empty">暂无可用工具</p>}
                    </div>)}
              </div></>}
              <div className="agent-editor-section">
                <CapabilityHeader title={t('agentEditor.connectors')} mode={draft.connectorsMode} count={draft.connectors.length} onMode={office ? undefined : mode => setDraft(current => ({ ...current, connectorsMode: mode }))} />
                {draft.connectorsMode === 'custom' && (catalog.loading
                  ? <div className="agent-editor-loading" role="status" aria-label="正在加载连接器目录"><LoadingSkeleton className="skeleton-agent-option" /><LoadingSkeleton className="skeleton-agent-option" /></div>
                  : catalog.error
                    ? <div className="agent-editor-error"><p role="alert" className="settings-error">{catalog.error}</p><Button size="sm" variant="flat" onPress={loadCatalog}>重试</Button></div>
                    : connectors.length ? <CheckboxGroup label={t('agentEditor.connectors')} className="agent-editor-group" size="sm" value={draft.connectors.filter(id => connectors.some(item => item.id === id))} onValueChange={selected => setDraft(current => ({ ...current, connectors: selected }))}>
                      {connectors.map(item => <Checkbox key={item.id} value={item.id} classNames={{ label: 'agent-editor-option-label' }} isDisabled={busy}><strong>{item.name}</strong><small>{item.custom ? '自定义 MCP 服务' : item.status === 'needs_reauth' ? '需重新授权' : item.description}</small></Checkbox>)}
                    </CheckboxGroup> : <p className="composer-empty">{t('agentEditor.noConnectors')}</p>)}
              </div>
            </>}

            {tab === 'knowledge' && <div className="agent-editor-section">
              <div className="agent-editor-subbar">
                <strong className="agent-editor-capability-name">{t('agentEditor.knowledgeFiles')}</strong>
                <div className="agent-editor-subbar-actions">
                  {editingDoc ? (
                    <Button size="sm" variant="light" isDisabled={docBusy} onPress={() => setEditingDoc(null)}>{t('agentEditor.backToList')}</Button>
                  ) : <>
                    <Button size="sm" variant="flat" isDisabled={docBusy || busy} startContent={<Upload size=".875rem" aria-hidden="true" />}
                      onPress={() => mdInput.current?.click()}>{t('agentEditor.uploadMarkdown')}</Button>
                    <Button size="sm" variant="flat" isDisabled={docBusy || busy} startContent={<Plus size=".875rem" aria-hidden="true" />}
                      onPress={() => setEditingDoc({ path: '', content: '', isNew: true })}>{t('agentEditor.newKnowledge')}</Button>
                  </>}
                </div>
                <input ref={mdInput} type="file" hidden multiple accept=".md,.markdown,text/markdown,text/plain"
                  onChange={event => { const files = event.target.files; void uploadMarkdownFiles(files); event.target.value = ''; }} />
              </div>
              {editingDoc ? <div className="agent-editor-doc-form">
                <Field label={t('agentEditor.knowledgePath')} value={editingDoc.path} disabled={docBusy || !editingDoc.isNew}
                  onChange={value => setEditingDoc(current => current ? { ...current, path: value } : null)} />
                <TextField label={t('agentEditor.knowledgeContent')} rows={10} value={editingDoc.content} disabled={docBusy}
                  onChange={value => setEditingDoc(current => current ? { ...current, content: value } : null)} />
                <div className="agent-editor-doc-actions">
                  <Button size="sm" variant="flat" isLoading={docBusy} onPress={() => void saveKnowledgeDoc()}>{t('agentEditor.saveDoc')}</Button>
                </div>
              </div> : knowledgeLoading ? <div className="agent-editor-loading"><LoadingSkeleton className="skeleton-agent-option" /><LoadingSkeleton className="skeleton-agent-option" /></div>
                : knowledgeList.length ? <ul className="agent-editor-item-list">
                  {knowledgeList.map(item => <li key={item.path} className="agent-editor-item-row">
                    <button type="button" className="agent-editor-item-main" disabled={docBusy} onClick={() => void openKnowledgeDoc(item.path)}>
                      <FileText size=".9375rem" aria-hidden="true" />
                      <span><strong>{item.path}</strong>{item.subtitle !== item.path && <small>{item.subtitle}</small>}</span>
                    </button>
                    <IconButton label={t('common.delete')} isDisabled={docBusy} onClick={() => void deleteKnowledgeDoc(item.path)}>
                      <Trash2 size=".875rem" aria-hidden="true" />
                    </IconButton>
                  </li>)}
                </ul> : <p className="composer-empty">{t('agentEditor.noKnowledge')}</p>}
            </div>}

            {tab === 'skills' && <>
              <div className="agent-editor-section">
                <strong className="agent-editor-capability-name">{t('agentEditor.skillPaths')}</strong>
                <div className="agent-editor-inline-add">
                  <Input size="sm" variant="bordered" value={skillPathInput} isDisabled={busy}
                    aria-label={t('agentEditor.skillPaths')} placeholder={t('agentEditor.skillPathPlaceholder')}
                    onValueChange={setSkillPathInput}
                    onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); addSkillPath(); } }} />
                  <Button size="sm" variant="flat" isDisabled={busy || !skillPathInput.trim()} onPress={addSkillPath}>{t('agentEditor.addPath')}</Button>
                </div>
                {draft.skillPaths.length > 0 && <ul className="agent-editor-item-list">
                  {draft.skillPaths.map((path, index) => <li key={`${path}-${index}`} className="agent-editor-item-row">
                    <span className="agent-editor-item-path">{path}</span>
                    <IconButton label={t('common.delete')} isDisabled={busy} onClick={() => removeSkillPath(index)}>
                      <Trash2 size=".875rem" aria-hidden="true" />
                    </IconButton>
                  </li>)}
                </ul>}
                {agent && <div className="agent-editor-local-skills">
                  <span className="agent-icon-label">{t('agentEditor.localSkills')}</span>
                  {expertSkills.length ? <ul className="agent-editor-item-list">
                    {expertSkills.map(skill => <li key={skill.scope} className="agent-editor-item-row">
                      <span className="agent-editor-item-meta"><strong>{skill.name}</strong><small>{skill.scope}</small></span>
                    </li>)}
                  </ul> : <p className="composer-empty">{t('agentEditor.noLocalSkills')}</p>}
                </div>}
              </div>
              <div className="agent-editor-section">
                <CapabilityHeader title={t('agentEditor.globalSkills')} mode={draft.skillsMode} count={draft.skills.length} onMode={mode => setDraft(current => ({ ...current, skillsMode: mode }))} />
                {draft.skillsMode === 'custom' && (catalog.loading
                  ? <div className="agent-editor-loading" role="status" aria-label="正在加载技能目录"><LoadingSkeleton className="skeleton-agent-option" /><LoadingSkeleton className="skeleton-agent-option" /></div>
                  : catalog.error
                    ? <div className="agent-editor-error"><p role="alert" className="settings-error">{catalog.error}</p><Button size="sm" variant="flat" onPress={loadCatalog}>重试</Button></div>
                    : skills.length ? <CheckboxGroup label={t('agentEditor.skills')} className="agent-editor-group" size="sm" value={draft.skills.filter(scope => skills.some(skill => skill.scope === scope))} onValueChange={selected => setDraft(current => ({ ...current, skills: selected }))}>
                      {skills.map(skill => <Checkbox key={skill.scope} value={skill.scope} classNames={{ label: 'agent-editor-option-label' }} isDisabled={busy}><strong>{skill.name}</strong>{skill.description && <small>{skill.description}</small>}</Checkbox>)}
                    </CheckboxGroup> : <p className="composer-empty">{t('agentEditor.noSkills')}</p>)}
              </div>
            </>}

            {tab === 'prompts' && <div className="agent-editor-section">
              <div className="agent-editor-subbar">
                <strong className="agent-editor-capability-name">{t('agentEditor.prompts')}</strong>
                <Button size="sm" variant="flat" isDisabled={busy} startContent={<Plus size=".875rem" aria-hidden="true" />} onPress={addPrompt}>
                  {t('agentEditor.addPrompt')}
                </Button>
              </div>
              {draft.prompts.length ? <ul className="agent-editor-prompt-list">
                {draft.prompts.map((item, index) => <li key={index} className="agent-editor-prompt-card">
                  <div className="agent-editor-prompt-head">
                    <Input size="sm" variant="bordered" value={item.label} isDisabled={busy}
                      aria-label={t('agentEditor.promptLabel')} placeholder={t('agentEditor.promptLabel')}
                      onValueChange={value => updatePrompt(index, { label: value })} />
                    <div className="agent-editor-prompt-tools">
                      <IconButton label="Up" isDisabled={busy || index === 0} onClick={() => movePrompt(index, -1)}><ArrowUp size=".875rem" aria-hidden="true" /></IconButton>
                      <IconButton label="Down" isDisabled={busy || index === draft.prompts.length - 1} onClick={() => movePrompt(index, 1)}><ArrowDown size=".875rem" aria-hidden="true" /></IconButton>
                      <IconButton label={t('common.delete')} isDisabled={busy} onClick={() => removePrompt(index)}><Trash2 size=".875rem" aria-hidden="true" /></IconButton>
                    </div>
                  </div>
                  <TextField label="" rows={2} value={item.text} disabled={busy} placeholder={t('agentEditor.promptText')}
                    onChange={value => updatePrompt(index, { text: value })} />
                </li>)}
              </ul> : <p className="composer-empty">{t('agentEditor.noPrompts')}</p>}
            </div>}

            {error && <p role="alert" className="settings-error">{error}</p>}
          </ModalBody>
          <ModalFooter className="app-dialog-footer">
            {agent && !agent.officePreset && onDeleted && <Button size="sm" color="danger" variant="light" className="agent-editor-delete" isDisabled={busy} onPress={() => setConfirming(true)}>{t('common.delete')}</Button>}
            <Button size="sm" variant="light" isDisabled={busy} onPress={onClose}>{t('common.cancel')}</Button>
            <Button size="sm" type="submit" color="primary" isLoading={busy} isDisabled={busy || !draft.name.trim()}>{t('common.save')}</Button>
          </ModalFooter>
        </form>
      </ModalContent>
    </Modal>
    {confirming && agent && !agent.officePreset && onDeleted && <ConfirmAction title={t(office ? 'office.deleteExpert' : 'agentEditor.deleteAgent')} onClose={() => setConfirming(false)} onDone={onClose}
      action={async () => { await api.request(`/custom-agents/${encodeURIComponent(agent.id)}`, 'DELETE'); await onDeleted(agent); }}>
      <p>{t(office ? 'office.deleteExpertBody' : 'agentEditor.deleteAgentBody', { name: agent.name, count: sessionCount })}</p>
    </ConfirmAction>}
  </>;
}
