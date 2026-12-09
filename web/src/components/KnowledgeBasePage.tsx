import { useState } from 'react';
import { Button, Input } from '@nextui-org/react';
import { ArrowLeft, BookOpen, Plus, Search, Settings2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { LoopraClient } from '../backend';
import type { Provider } from '../lib';
import { knowledgeBasePath, knowledgePath } from '../knowledge';
import type { KnowledgeBase, KnowledgeOverview } from '../knowledge';
import { ConfirmAction, RemoteState, useRemote } from './RemoteControls';
import { KnowledgeBaseEditor } from './KnowledgeDialogs';
import KnowledgeDocuments from './KnowledgeDocuments';
import KnowledgeSettingsDrawer from './KnowledgeSettingsDrawer';
import './knowledge.css';

export default function KnowledgeBasePage({ api, providers, connected }: { api: LoopraClient; providers: Provider[]; connected: boolean }) {
  const { t } = useTranslation();
  const [revision, setRevision] = useState(0);
  const overview = useRemote<KnowledgeOverview>(api, connected ? knowledgePath : null, revision, true);
  const [openedBase, setOpenedBase] = useState('');
  const [query, setQuery] = useState('');
  const [settings, setSettings] = useState(false);
  const [editor, setEditor] = useState<{ base?: KnowledgeBase }>();
  const [deleting, setDeleting] = useState<KnowledgeBase>();
  const data = overview.data;
  const active = data?.bases.find(base => base.id === openedBase);
  const filter = query.trim().toLocaleLowerCase();
  const bases = data?.bases.filter(base => [base.name, base.description].some(text => text.toLocaleLowerCase().includes(filter))) ?? [];
  const refresh = () => setRevision(value => value + 1);

  return <section className="knowledge-page" aria-labelledby="knowledge-heading">
    <div className="knowledge-inner">
      <header className="knowledge-heading">
        <div className="knowledge-heading-title">
          {active && <Button variant="light" size="sm" isIconOnly aria-label={t('common.back')} onPress={() => setOpenedBase('')}>
            <ArrowLeft size="1rem" />
          </Button>}
          <h1 id="knowledge-heading">{active?.name ?? t('knowledge.title')}</h1>
        </div>
        {data?.settings.enabled && <div className="knowledge-header-actions">
          <Button variant="bordered" size="sm" startContent={<Settings2 size=".9375rem" aria-hidden />} onPress={() => setSettings(true)}>
            {t('knowledge.settings')}
          </Button>
          {!active && <Button size="sm" className="knowledge-primary" startContent={<Plus size=".9375rem" aria-hidden />} onPress={() => setEditor({})}>
            {t('knowledge.create')}
          </Button>}
        </div>}
      </header>

      <RemoteState loading={!data && overview.loading} error={overview.error} />
      {overview.error && <Button variant="light" size="sm" onPress={refresh}>{t('common.retry')}</Button>}
      {!connected && <p role="status" className="knowledge-notice">{t('knowledge.offline')}</p>}

      {data && !data.settings.enabled && <div className="knowledge-empty">
        <span className="knowledge-empty-icon" aria-hidden="true"><BookOpen size="1.25rem" strokeWidth={1.7} /></span>
        <h2>{t('knowledge.disabled')}</h2>
        <p>{t('knowledge.disabledHelp')}</p>
        <Button size="sm" className="knowledge-primary" onPress={() => setSettings(true)}>{t('knowledge.settings')}</Button>
      </div>}

      {data?.settings.enabled && (active ? <KnowledgeDocuments key={active.id} api={api} base={active} usable={data.usable} onChanged={refresh} /> : <>
        {!data.usable && <p role="status" className="knowledge-notice">{t('knowledge.unconfigured')}</p>}
        <div className="knowledge-toolbar">
          <Input size="sm" variant="bordered" radius="md" className="knowledge-filter"
            classNames={{ inputWrapper: 'knowledge-filter-wrapper', input: 'knowledge-filter-input' }}
            value={query} onValueChange={setQuery}
            aria-label={t('knowledge.filter')} placeholder={t('knowledge.filter')}
            startContent={<Search size=".9375rem" aria-hidden />} />
          {data.bases.length > 0 && <span className="knowledge-toolbar-meta">{bases.length} / {data.bases.length}</span>}
        </div>
        {!bases.length && <div className="knowledge-empty">
          <span className="knowledge-empty-icon" aria-hidden="true"><BookOpen size="1.25rem" strokeWidth={1.7} /></span>
          <p>{t(filter ? 'knowledge.noMatches' : 'knowledge.noBases')}</p>
          {!filter && <Button size="sm" className="knowledge-primary" startContent={<Plus size=".9375rem" aria-hidden />} onPress={() => setEditor({})}>
            {t('knowledge.create')}
          </Button>}
        </div>}
        {bases.length > 0 && <ul className="knowledge-grid">
          {bases.map(base => <li key={base.id} className="knowledge-card">
            <button className="knowledge-card-main" type="button" onClick={() => setOpenedBase(base.id)}>
              <div className="knowledge-card-header">
                <span className="knowledge-card-icon" aria-hidden="true"><BookOpen size="1.125rem" strokeWidth={1.7} /></span>
                <div className="knowledge-card-title">
                  <strong title={base.name}>{base.name}</strong>
                  {base.defaultOpen && <span className="knowledge-card-badge">{t('knowledge.defaultOpen')}</span>}
                </div>
              </div>
              {base.description && <p className="knowledge-card-desc">{base.description}</p>}
            </button>
            <footer>
              <span>{t('knowledge.documentCount', { count: base.documents })}</span>
              <div className="knowledge-actions">
                <Button variant="light" size="sm" aria-label={`${t('common.edit')} ${base.name}`} onPress={() => setEditor({ base })}>{t('common.edit')}</Button>
                <Button variant="light" size="sm" className="knowledge-danger" aria-label={`${t('common.delete')} ${base.name}`} onPress={() => setDeleting(base)}>{t('common.delete')}</Button>
              </div>
            </footer>
          </li>)}
        </ul>}
      </>)}

      {data && settings && <KnowledgeSettingsDrawer api={api} settings={data.settings} providers={providers}
        hasDocuments={data.bases.some(base => base.documents > 0)} onClose={() => setSettings(false)} onSaved={refresh} />}
      {editor && <KnowledgeBaseEditor api={api} base={editor.base} onClose={() => setEditor(undefined)} onSaved={refresh} />}
      {deleting && <ConfirmAction title={t('knowledge.deleteBase')} onClose={() => setDeleting(undefined)} onDone={refresh}
        action={() => api.request(knowledgeBasePath(deleting.id), 'DELETE')}>
        {t('knowledge.deleteBaseConfirm', { name: deleting.name })}
      </ConfirmAction>}
    </div>
  </section>;
}
