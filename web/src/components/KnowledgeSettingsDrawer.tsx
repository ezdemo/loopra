import { useEffect, useRef, useState } from 'react';
import { Button, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Progress, Tab, Tabs } from '@nextui-org/react';
import { Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { LoopraClient } from '../backend';
import type { Provider } from '../lib';
import { knowledgeLocalModelsPath, type KnowledgeLocalModels, type KnowledgeSettings } from '../knowledge';
import { errorText, useRemote } from './RemoteControls';
import { Field, SelectField, SettingRow, SettingSwitch } from './SettingControls';

const limits = {
  chunkSize: [256, 4096],
  chunkOverlap: [0, 2048],
  topK: [1, 20],
  contextBudget: [256, 24000],
} as const;

const DEFAULT_LOCAL_MODEL = 'BAAI/bge-small-zh-v1.5';

function formatModelSize(bytes: number) {
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${Math.round(mb)} MB`;
}

export default function KnowledgeSettingsDrawer({ api, settings, providers, hasDocuments, onClose, onSaved }: {
  api: LoopraClient;
  settings: KnowledgeSettings;
  providers: Provider[];
  hasDocuments: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(settings);
  const [numbers, setNumbers] = useState({ chunkSize: String(settings.chunkSize), chunkOverlap: String(settings.chunkOverlap),
    topK: String(settings.topK), contextBudget: String(settings.contextBudget) });
  const [busy, setBusy] = useState<'save' | 'test' | 'pull'>();
  const [pullingModel, setPullingModel] = useState('');
  const [error, setError] = useState('');
  const [dimension, setDimension] = useState<number>();
  const [percent, setPercent] = useState(-1);
  const [modelRevision, setModelRevision] = useState(0);
  const pull = useRef<AbortController>();
  useEffect(() => () => {
    const controller = pull.current;
    pull.current = undefined;
    controller?.abort();
  }, []);
  const backend = draft.backend;
  const local = useRemote<KnowledgeLocalModels>(api, draft.enabled && backend === 'local' ? knowledgeLocalModelsPath : null, modelRevision, true);
  const selectedLocal = local.data?.models.find(model => draft.model === model.id);
  const channels = providers.filter(provider => provider.enabled !== false && provider.type !== 'anthropic' && provider.baseUrl);
  const invalidModel = backend === 'local' ? !selectedLocal?.installed : !draft.model.trim() || !channels.some(channel => channel.id === draft.channelId);
  const invalidNumbers = (Object.keys(limits) as (keyof typeof limits)[]).some(key => {
    const [min, max] = limits[key];
    const value = Number(numbers[key]);
    return !numbers[key].trim() || !Number.isInteger(value) || value < min || value > max;
  }) || Number(numbers.chunkOverlap) > Number(numbers.chunkSize) / 2;
  const payload = { ...draft, chunkSize: Number(numbers.chunkSize), chunkOverlap: Number(numbers.chunkOverlap),
    topK: Number(numbers.topK), contextBudget: Number(numbers.contextBudget) };
  const invalidatesIndex = draft.backend !== settings.backend || draft.channelId !== settings.channelId || draft.model.trim() !== settings.model ||
    payload.chunkSize !== settings.chunkSize || payload.chunkOverlap !== settings.chunkOverlap;

  function update(patch: Partial<KnowledgeSettings>) {
    setDraft(current => ({ ...current, ...patch }));
    setDimension(undefined);
    setError('');
  }

  async function submit(action: 'save' | 'test') {
    setBusy(action);
    setError('');
    try {
      if (action === 'save') {
        await api.request('/knowledge/settings', 'PUT', payload);
        onSaved();
        onClose();
      } else {
        setDimension(undefined);
        setDimension(await api.request<number>('/knowledge/test-model', 'POST', payload));
      }
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(undefined);
    }
  }

  async function downloadModel(model: string) {
    if (pull.current) return;
    const controller = new AbortController();
    pull.current = controller;
    update({ model });
    setBusy('pull');
    setPullingModel(model);
    setError('');
    setPercent(-1);
    try {
      await api.pullKnowledgeModel(model, setPercent, controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) setError(errorText(cause));
    } finally {
      if (pull.current === controller) {
        pull.current = undefined;
        setBusy(undefined);
        setPullingModel('');
        setModelRevision(revision => revision + 1);
      }
    }
  }

  return <Modal isOpen onClose={() => { if (!busy) onClose(); }} isDismissable={!busy} isKeyboardDismissDisabled={!!busy}
    placement="center" scrollBehavior="inside" classNames={{ base: 'app-dialog knowledge-settings-dialog', wrapper: 'app-dialog-wrapper', backdrop: 'modal-backdrop', closeButton: 'app-dialog-close' }}
    aria-label={t('knowledge.settings')}>
    <ModalContent>
      <ModalHeader className="app-dialog-header"><h2>{t('knowledge.settings')}</h2></ModalHeader>
      <ModalBody className="app-dialog-body knowledge-settings-body">
        <Tabs aria-label={t('knowledge.settings')} variant="underlined" disabledKeys={busy === 'pull' ? ['retrieval'] : []} classNames={{ tabList: 'knowledge-settings-tabs' }}>
          <Tab key="general" title={t('knowledge.general')}>
            <div className="knowledge-settings-card">
              <SettingRow title={t('knowledge.enable')} description={t('knowledge.enableHelp')}>
                <SettingSwitch label={t('knowledge.enable')} value={draft.enabled} disabled={!!busy} onChange={enabled => update({ enabled })} />
              </SettingRow>
            </div>
            {draft.enabled && <div className="knowledge-fields">
              <SelectField label={t('knowledge.embeddingBackend')} value={backend} disabled={!!busy} onChange={value => update({
                backend: value === 'remote' ? 'remote' : 'local',
                model: value === 'remote' ? '' : (local.data?.models[0]?.id ?? DEFAULT_LOCAL_MODEL),
                channelId: '',
              })} options={[{ value: 'local', label: t('knowledge.localBackend') }, { value: 'remote', label: t('knowledge.remoteModel') }]} />
              {backend === 'remote' && <SelectField label={t('knowledge.channel')} value={draft.channelId} disabled={!!busy} onChange={channelId => update({ channelId })}
                options={channels.map(channel => ({ value: channel.id, label: channel.name }))} />}
              {backend === 'local' && <div className="knowledge-model-field">
                <span className="knowledge-model-label">{t('knowledge.localModel')}</span>
                <div className="knowledge-model-list" role="radiogroup" aria-label={t('knowledge.localModel')}>
                  {(local.data?.models ?? []).map(model => {
                    const selected = draft.model === model.id;
                    const downloadingThis = busy === 'pull' && pullingModel === model.id;
                    const size = formatModelSize(model.bytes);
                    return <div key={model.id} className="knowledge-model-card" data-selected={selected ? 'true' : undefined}>
                      <button type="button" role="radio" aria-checked={selected} className="knowledge-model-select"
                        disabled={!!busy || !local.data?.supported} onClick={() => update({ model: model.id })}>
                        <strong className="knowledge-model-name">{model.id}</strong>
                        <span className="knowledge-model-meta">
                          {model.installed
                            ? t('knowledge.modelMetaInstalled', { size })
                            : t('knowledge.modelMetaMissing', { size })}
                        </span>
                      </button>
                      {!model.installed && <Button size="sm" variant="bordered" className="knowledge-model-dl"
                        isLoading={downloadingThis}
                        isDisabled={!!busy || local.loading || !local.data?.supported}
                        startContent={!downloadingThis ? <Download size=".875rem" aria-hidden /> : undefined}
                        onPress={() => void downloadModel(model.id)}>
                        {t('knowledge.pullModelShort')}
                      </Button>}
                    </div>;
                  })}
                </div>
              </div>}
              {backend === 'remote' && <>
                <Field label={t('knowledge.embeddingModel')} value={draft.model} onChange={model => update({ model })}
                  disabled={!!busy} placeholder="text-embedding-3-small" required />
                <p className="knowledge-hint">{t('knowledge.remoteHelp')}</p>
              </>}
              {backend === 'local' && local.data?.supported === false && <p role="status" className="knowledge-hint">{t('knowledge.localUnsupported')}</p>}
              {backend === 'local' && local.error && <div className="knowledge-actions">
                <p role="alert" className="settings-error">{local.error}</p>
                <Button size="sm" variant="light" isLoading={local.loading} isDisabled={!!busy}
                  onPress={() => setModelRevision(revision => revision + 1)}>{t('common.retry')}</Button>
              </div>}
              {busy === 'pull' && <div className="knowledge-actions">
                <Progress size="sm" color="default" className="knowledge-model-progress" label={t(percent < 0 ? 'knowledge.preparingRuntime' : 'knowledge.pullingModel')}
                  value={Math.max(0, percent)} isIndeterminate={percent < 0} showValueLabel={percent >= 0} />
                <Button size="sm" variant="bordered" onPress={() => pull.current?.abort()}>{t('common.cancel')}</Button>
              </div>}
              <div className="knowledge-actions">
                <Button size="sm" variant="bordered" isLoading={busy === 'test'} isDisabled={!!busy || invalidModel || invalidNumbers}
                  onPress={() => void submit('test')}>{t('knowledge.testModel')}</Button>
                {dimension !== undefined && <span role="status" className="knowledge-test-ok">{t('knowledge.testPassed', { dimension })}</span>}
              </div>
            </div>}
          </Tab>
          <Tab key="retrieval" title={t('knowledge.retrieval')}>
            <div className="knowledge-field-grid">
              {(Object.keys(limits) as (keyof typeof limits)[]).map(key => <Field key={key} label={t(`knowledge.${key}`)} type="number"
                min={limits[key][0]} max={limits[key][1]} step={1} value={numbers[key]}
                onChange={value => { setError(''); setNumbers(current => ({ ...current, [key]: value })); }} />)}
            </div>
            <p className="knowledge-hint">{t('knowledge.rangeHelp')}</p>
          </Tab>
        </Tabs>
        {hasDocuments && invalidatesIndex && <p role="status" className="knowledge-hint">{t('knowledge.reindexHelp')}</p>}
        {error && <p className="settings-error" role="alert">{error}</p>}
      </ModalBody>
      <ModalFooter className="app-dialog-footer">
        <Button variant="bordered" size="sm" isDisabled={!!busy} onPress={onClose}>{t('common.cancel')}</Button>
        <Button className="knowledge-primary" size="sm" isLoading={busy === 'save'} isDisabled={!!busy || invalidNumbers || (draft.enabled && invalidModel)}
          onPress={() => void submit('save')}>{t('common.save')}</Button>
      </ModalFooter>
    </ModalContent>
  </Modal>;
}
