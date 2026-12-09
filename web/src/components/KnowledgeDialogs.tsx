import { useState, type ReactNode } from 'react';
import { Button, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader } from '@nextui-org/react';
import { useTranslation } from 'react-i18next';
import type { LoopraClient } from '../backend';
import { knowledgeBasePath, knowledgeDocumentPath, knowledgePath } from '../knowledge';
import type { KnowledgeBase, KnowledgeBaseInput, KnowledgeDocument, KnowledgeHit } from '../knowledge';
import { Field, SettingRow, SettingSwitch, TextField } from './SettingControls';
import { errorText, RemoteState, useRemote } from './RemoteControls';

function KnowledgeDialog({ title, busy, onClose, children, actions }: {
  title: string; busy?: boolean; onClose: () => void; children: ReactNode; actions?: ReactNode;
}) {
  const { t } = useTranslation();
  return <Modal isOpen onClose={() => { if (!busy) onClose(); }} isDismissable={!busy} isKeyboardDismissDisabled={busy}
    scrollBehavior="inside" placement="center" aria-label={title}
    classNames={{ base: 'app-dialog knowledge-dialog', wrapper: 'app-dialog-wrapper', backdrop: 'modal-backdrop', closeButton: 'app-dialog-close' }}>
    <ModalContent>
      <ModalHeader className="app-dialog-header"><h2>{title}</h2></ModalHeader>
      <ModalBody className="app-dialog-body">{children}</ModalBody>
      <ModalFooter className="app-dialog-footer">
        <Button size="sm" variant="bordered" isDisabled={busy} onPress={onClose}>{t(actions ? 'common.cancel' : 'common.close')}</Button>
        {actions}
      </ModalFooter>
    </ModalContent>
  </Modal>;
}

export function KnowledgeBaseEditor({ api, base, onClose, onSaved }: {
  api: LoopraClient; base?: KnowledgeBase; onClose: () => void; onSaved: () => void;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<KnowledgeBaseInput>({ name: base?.name ?? '', description: base?.description ?? '', defaultOpen: base?.defaultOpen ?? false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save() {
    setBusy(true);
    setError('');
    try {
      await api.request(base ? knowledgeBasePath(base.id) : `${knowledgePath}/bases`, base ? 'PUT' : 'POST', draft);
      onSaved();
      onClose();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  return <KnowledgeDialog title={t(base ? 'knowledge.editBase' : 'knowledge.create')} onClose={onClose} busy={busy}
    actions={<Button size="sm" className="knowledge-primary" isLoading={busy} isDisabled={busy || !draft.name.trim()} onPress={() => void save()}>{t('common.save')}</Button>}>
    <Field label={t('knowledge.name')} value={draft.name} onChange={name => setDraft({ ...draft, name })} maxLength={80} required />
    <TextField label={t('knowledge.description')} value={draft.description} onChange={description => setDraft({ ...draft, description })} maxLength={2000} />
    <SettingRow title={t('knowledge.defaultOpen')} description={t('knowledge.defaultOpenHelp')}>
      <SettingSwitch label={t('knowledge.defaultOpen')} value={draft.defaultOpen} onChange={defaultOpen => setDraft({ ...draft, defaultOpen })} />
    </SettingRow>
    <RemoteState loading={false} error={error} />
  </KnowledgeDialog>;
}

export function KnowledgePreview({ api, base, doc, onClose }: {
  api: LoopraClient; base: string; doc: KnowledgeDocument; onClose: () => void;
}) {
  const { t } = useTranslation();
  const [revision, setRevision] = useState(0);
  const path = knowledgeDocumentPath(base, doc.id);
  const preview = useRemote<string>(api, `${path}/preview`, revision);
  const [downloadError, setDownloadError] = useState('');
  const [downloading, setDownloading] = useState(false);

  async function download() {
    setDownloading(true);
    setDownloadError('');
    try {
      await api.download(`${path}/original`, doc.name);
    } catch (cause) {
      setDownloadError(errorText(cause));
    } finally {
      setDownloading(false);
    }
  }

  return <KnowledgeDialog title={doc.name} onClose={onClose} actions={<Button size="sm" className="knowledge-primary"
    isLoading={downloading} onPress={() => void download()}>{t('knowledge.download')}</Button>}>
    <RemoteState loading={preview.loading} error={preview.error || downloadError} />
    {preview.error && <Button size="sm" variant="light" onPress={() => setRevision(value => value + 1)}>{t('common.retry')}</Button>}
    {preview.data !== undefined && <pre className="knowledge-preview-box">{preview.data}</pre>}
  </KnowledgeDialog>;
}

export function KnowledgeSearch({ api, base, onClose }: { api: LoopraClient; base: KnowledgeBase; onClose: () => void }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<KnowledgeHit[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function search() {
    if (busy || !query.trim()) return;
    setBusy(true);
    setError('');
    setHits(undefined);
    try {
      setHits(await api.request<KnowledgeHit[]>(`${knowledgeBasePath(base.id)}/search`, 'POST', { query }));
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  }

  return <KnowledgeDialog title={t('knowledge.search')} onClose={onClose} busy={busy}>
    <form className="knowledge-query" onSubmit={event => { event.preventDefault(); void search(); }}>
      <Field label={t('knowledge.query')} value={query} onChange={setQuery} maxLength={4000} disabled={busy} />
      <Button type="submit" size="sm" className="knowledge-primary" isLoading={busy} isDisabled={!query.trim() || busy}>{t('knowledge.search')}</Button>
    </form>
    <RemoteState loading={false} error={error} />
    {hits?.length === 0 && <p role="status">{t('knowledge.noHits')}</p>}
    {hits?.map(hit => <article key={`${hit.documentId}:${hit.chunk}`} className="knowledge-result">
      <strong>{hit.document} · {t('knowledge.chunk', { number: hit.chunk })}</strong>
      <pre className="knowledge-excerpt">{hit.text}</pre>
    </article>)}
  </KnowledgeDialog>;
}
