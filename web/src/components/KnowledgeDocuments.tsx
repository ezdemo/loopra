import { useEffect, useRef, useState } from 'react';
import { Button } from '@nextui-org/react';
import { FileText, RefreshCw, Search, Upload } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { LoopraClient } from '../backend';
import { fileKind, extractDocumentText, formatFileSize, MAX_DOC_FILE_SIZE, MAX_EXTRACT_CHARS } from '../documents';
import { knowledgeBasePath, knowledgeDocumentPath } from '../knowledge';
import type { KnowledgeBase, KnowledgeDocument } from '../knowledge';
import { ConfirmAction, errorText, RemoteState, useRemote } from './RemoteControls';
import { KnowledgePreview, KnowledgeSearch } from './KnowledgeDialogs';

const fileTypes = '.txt,.md,.markdown,.csv,.json,.html,.htm,.xml,.yml,.yaml,.log,.rst,.tsv,.pdf,.docx,.xlsx';

export default function KnowledgeDocuments({ api, base, usable, onChanged }: {
  api: LoopraClient; base: KnowledgeBase; usable: boolean; onChanged: () => void;
}) {
  const { t } = useTranslation();
  const fileInput = useRef<HTMLInputElement>(null);
  const operation = useRef<AbortController>();
  const [revision, setRevision] = useState(0);
  const path = `${knowledgeBasePath(base.id)}/documents`;
  const remote = useRemote<KnowledgeDocument[]>(api, path, revision, true);
  const docs = remote.data ?? [];
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<KnowledgeDocument>();
  const [deleting, setDeleting] = useState<KnowledgeDocument>();
  const [searching, setSearching] = useState(false);

  useEffect(() => () => operation.current?.abort(), []);

  function refresh() {
    setRevision(value => value + 1);
    onChanged();
  }

  async function reindex(doc: KnowledgeDocument, signal: AbortSignal) {
    const updated = await api.request<KnowledgeDocument>(`${knowledgeDocumentPath(base.id, doc.id)}/reindex`, 'POST', undefined, signal);
    if (updated.error) throw new Error(updated.error);
  }

  async function batch<T extends { name: string }>(items: readonly T[], action: (item: T, signal: AbortSignal) => Promise<void>) {
    if (!items.length || operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setError('');
    const failures: string[] = [];
    try {
      for (const item of items) {
        if (controller.signal.aborted) return;
        setBusy(item.name);
        try {
          await action(item, controller.signal);
        } catch (cause) {
          if (controller.signal.aborted) return;
          failures.push(`${item.name}: ${errorText(cause)}`);
        }
        if (!controller.signal.aborted) refresh();
      }
      setError(failures.join('\n'));
    } finally {
      operation.current = undefined;
      if (!controller.signal.aborted) setBusy('');
    }
  }

  async function upload(file: File, signal: AbortSignal) {
    if (file.size > MAX_DOC_FILE_SIZE) throw new Error(t('knowledge.fileLimit'));
    const form = new FormData();
    form.append('file', file, file.name);
    const kind = fileKind(file.name);
    if (kind === 'pdf' || kind === 'docx' || kind === 'xlsx') {
      const text = (await extractDocumentText(file, 'knowledge')).trim();
      if (!text || Array.from(text).length > MAX_EXTRACT_CHARS) throw new Error(t('knowledge.textLimit'));
      form.append('text', text);
    }
    if (signal.aborted) return;
    const doc = await api.request<KnowledgeDocument>(path, 'POST', form, signal);
    refresh();
    await reindex(doc, signal);
  }

  return <>
    {base.description && <p className="knowledge-description">{base.description}</p>}
    <div className="knowledge-toolbar">
      <span className="knowledge-toolbar-meta">{t('knowledge.readyCount', { ready: base.ready, total: base.documents })}</span>
      <div className="knowledge-actions">
        <Button size="sm" variant="bordered" isDisabled={!usable || !base.ready || !!busy} startContent={<Search size=".9375rem" aria-hidden />}
          onPress={() => setSearching(true)}>{t('knowledge.search')}</Button>
        <Button size="sm" variant="bordered" isDisabled={!usable || !docs.length || !!busy} startContent={<RefreshCw size=".9375rem" aria-hidden />}
          onPress={() => void batch(docs, reindex)}>{t('knowledge.reindexAll')}</Button>
        <Button size="sm" className="knowledge-primary" isDisabled={!usable || !!busy} startContent={<Upload size=".9375rem" aria-hidden />}
          onPress={() => fileInput.current?.click()}>{t('knowledge.upload')}</Button>
        <input type="file" ref={fileInput} hidden multiple accept={fileTypes} onChange={event => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = '';
          void batch(files, upload);
        }} />
      </div>
    </div>
    {!usable && <p role="status" className="knowledge-notice">{t('knowledge.unconfigured')}</p>}
    {busy && <p role="status" className="knowledge-notice">{t('knowledge.working', { name: busy })}</p>}
    <RemoteState loading={!remote.data && remote.loading} error={remote.error} />
    {remote.error && <Button size="sm" variant="light" onPress={refresh}>{t('common.retry')}</Button>}
    {error && <p className="settings-error knowledge-error" role="alert">{error}</p>}
    {remote.data && !docs.length && <div className="knowledge-empty">
      <span className="knowledge-empty-icon" aria-hidden="true"><FileText size="1.25rem" strokeWidth={1.7} /></span>
      <h2>{t('knowledge.noDocuments')}</h2>
      <p>{t('knowledge.formats')}</p>
      {usable && <Button size="sm" className="knowledge-primary" isDisabled={!!busy} startContent={<Upload size=".9375rem" aria-hidden />}
        onPress={() => fileInput.current?.click()}>{t('knowledge.upload')}</Button>}
    </div>}
    {docs.length > 0 && <ul className="knowledge-docs">
      {docs.map(doc => <li key={doc.id} className="knowledge-doc">
        <div className="knowledge-doc-identity">
          <span className="knowledge-doc-icon" aria-hidden="true"><FileText size="1rem" strokeWidth={1.7} /></span>
          <div className="knowledge-doc-info">
            <button type="button" className="knowledge-doc-link" onClick={() => setPreview(doc)} title={t('knowledge.preview')}>
              <strong>{doc.name}</strong>
            </button>
            <small className="knowledge-doc-meta">
              <span>{formatFileSize(doc.size)}</span>
              <span aria-hidden="true">·</span>
              <span className="knowledge-status-dot" data-status={doc.status} aria-hidden="true" />
              <span>{t(`knowledge.status.${doc.status}`)}</span>
              {doc.status === 'ready' && <><span aria-hidden="true">·</span><span>{t('knowledge.chunkCount', { count: doc.chunkCount })}</span></>}
            </small>
            {doc.error && <small className="settings-error">{doc.error}</small>}
          </div>
        </div>
        <div className="knowledge-actions">
          <Button size="sm" variant="light" isDisabled={!usable || !!busy || doc.status === 'indexing'}
            onPress={() => void batch([doc], reindex)}>{t('knowledge.reindex')}</Button>
          <Button size="sm" variant="light" className="knowledge-danger" isDisabled={!!busy} aria-label={`${t('common.delete')} ${doc.name}`}
            onPress={() => setDeleting(doc)}>{t('common.delete')}</Button>
        </div>
      </li>)}
    </ul>}
    {preview && <KnowledgePreview api={api} base={base.id} doc={preview} onClose={() => setPreview(undefined)} />}
    {searching && <KnowledgeSearch api={api} base={base} onClose={() => setSearching(false)} />}
    {deleting && <ConfirmAction title={t('knowledge.deleteDocument')} onClose={() => setDeleting(undefined)} onDone={refresh}
      action={() => api.request(knowledgeDocumentPath(base.id, deleting.id), 'DELETE')}>
      {t('knowledge.deleteDocConfirm', { name: deleting.name })}
    </ConfirmAction>}
  </>;
}
