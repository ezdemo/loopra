import { useState } from 'react';
import { Button, Input } from '@nextui-org/react';
import { FolderOpen, LayoutGrid, List, Plus, RefreshCw, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { CustomAgent, LoopraClient } from '../backend';
import { officeExpertName } from '../custom-agents';
import { PersonaIcon } from './AgentIcon';
import AgentEditor from './AgentEditor';
import { errorText } from './RemoteControls';
import { IconButton } from './ui';
import './office-experts.css';

const filters = ['all', 'preset', 'custom'] as const;
const views = [{ id: 'cards', icon: LayoutGrid }, { id: 'table', icon: List }] as const;

type Props = {
  api: LoopraClient;
  experts: CustomAgent[];
  loading: boolean;
  connected: boolean;
  error: string;
  onRefresh: () => Promise<unknown>;
  onPromptsChanged?: () => void;
  onStartChat: (id: string) => void;
  onDeleted: (expert: CustomAgent) => void;
  sessionCount: (id: string) => number;
};

export default function OfficeExpertsPage({ api, experts, loading, connected, error, onRefresh, onPromptsChanged, onStartChat, onDeleted, sessionCount }: Props) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<typeof filters[number]>('all');
  const [view, setView] = useState<typeof views[number]['id']>('cards');
  const [search, setSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState('');
  const [editor, setEditor] = useState<{ agent?: CustomAgent; copyOf?: CustomAgent }>();
  const query = search.trim().toLowerCase();
  const results = experts
    .map(expert => ({ expert, name: officeExpertName(expert, t) }))
    .filter(({ expert, name }) => (
      (filter === 'all' || !!expert.officePreset === (filter === 'preset')) &&
      [name, expert.name, expert.id].some(value => value.toLowerCase().includes(query))
    ));
  const busy = loading || refreshing;
  const loadError = refreshError || error;
  const canManage = connected && !busy;

  async function refresh() {
    setRefreshing(true);
    setRefreshError('');
    try {
      await onRefresh();
    } catch (cause) {
      setRefreshError(errorText(cause));
    } finally {
      setRefreshing(false);
    }
  }

  async function openFolder(expert: CustomAgent) {
    setRefreshError('');
    try {
      await api.request(`/custom-agents/${encodeURIComponent(expert.id)}/open-dir`, 'POST');
    } catch (cause) {
      setRefreshError(errorText(cause));
    }
  }

  const entries = results.map(({ expert, name }) => {
    const kind = t(expert.officePreset ? 'office.preset' : 'office.custom');
    const description = expert.officePreset
      ? t(`office.expert.${expert.officePreset}.description`, { defaultValue: expert.instruction })
      : expert.instruction;
    return {
      id: expert.id,
      name,
      icon: expert.icon,
      description,
      kind,
      actions: <div className="expert-card-actions">
        <IconButton label={t('agentEditor.openFolder')} isDisabled={!canManage} onClick={() => void openFolder(expert)}>
          <FolderOpen size=".9375rem" aria-hidden="true" />
        </IconButton>
        {expert.officePreset && <Button size="sm" variant="light" isDisabled={!canManage}
          aria-label={t('office.copyNamed', { name })}
          onPress={() => setEditor({ copyOf: expert })}>
          {t('common.copy')}
        </Button>}
        <Button size="sm" variant="light" isDisabled={!canManage}
          aria-label={t('office.configureNamed', { name })}
          onPress={() => setEditor({ agent: expert })}>
          {t('office.configure')}
        </Button>
        <Button size="sm" variant="bordered" className="expert-chat-btn" isDisabled={!canManage}
          aria-label={t('office.startChatWith', { name })} onPress={() => onStartChat(expert.id)}>{t('office.startChat')}</Button>
      </div>,
    };
  });

  return <section className="office-experts-page" aria-labelledby="office-experts-heading">
    <div className="office-experts-inner">
      <header className="office-experts-heading">
        <h1 id="office-experts-heading">{t('office.experts')}</h1>
        <Button className="office-experts-create" size="sm" isDisabled={!canManage} onPress={() => setEditor({})}
          startContent={<Plus size=".9375rem" aria-hidden="true" />}>{t('office.newExpert')}</Button>
      </header>
      <div className="office-experts-toolbar">
        <div className="office-experts-toolbar-left">
          <div className="office-experts-segments" role="group" aria-label={t('office.expertType')}>
            {filters.map(item => <button key={item} type="button" aria-pressed={filter === item}
              onClick={() => setFilter(item)}>{t(`office.${item}`)}</button>)}
          </div>
          <span className="office-experts-status" role="status">
            {busy ? t(refreshing ? 'common.refreshing' : 'common.loading') : t('office.expertCount', { count: results.length })}
          </span>
        </div>
        <div className="office-experts-toolbar-right">
          <Input className="office-experts-search" size="sm" variant="bordered" radius="md"
            classNames={{ inputWrapper: 'office-experts-search-wrapper', input: 'office-experts-search-input' }}
            value={search} onValueChange={setSearch}
            aria-label={t('office.searchExperts')} placeholder={t('office.searchExperts')}
            startContent={<Search size=".9375rem" aria-hidden="true" />} />
          <div className="office-experts-segments" role="group" aria-label={t('office.expertView')}>
            {views.map(({ id, icon: Icon }) => <button key={id} type="button" aria-pressed={view === id}
              onClick={() => setView(id)}><Icon size=".875rem" aria-hidden="true" />{t(`office.${id}`)}</button>)}
          </div>
          <IconButton label={t('common.refresh')} isDisabled={busy} onClick={() => void refresh()}>
            <RefreshCw size="1rem" className={busy ? 'motion-safe:animate-spin' : undefined} aria-hidden="true" />
          </IconButton>
        </div>
      </div>
      {loadError && <div className="office-experts-error">
        <p role="alert" className="settings-error">{loadError}</p>
        <Button size="sm" variant="flat" isDisabled={busy} onPress={() => void refresh()}>{t('common.retry')}</Button>
      </div>}
      {!busy && !loadError && !results.length && <p className="office-experts-empty">
        {t(query || filter !== 'all' ? 'office.noExpertMatches' : 'office.noExperts')}
      </p>}
      {entries.length > 0 && (view === 'cards' ? <ul className="office-experts-grid">
        {entries.map(entry => <li className="expert-card" key={entry.id}>
          <div className="expert-card-body">
            <div className="expert-identity">
              <span className="expert-avatar"><PersonaIcon icon={entry.icon} size="1.25rem" /></span>
              <div className="expert-identity-text">
                <strong title={entry.name}>{entry.name}</strong>
                <span className="expert-kind-caption">{entry.kind}</span>
              </div>
            </div>
            {entry.description && <p className="expert-description">{entry.description}</p>}
          </div>
          <footer>{entry.actions}</footer>
        </li>)}
      </ul> : <div className="office-experts-table-wrap">
        <table className="office-experts-table" aria-label={t('office.experts')}>
          <thead><tr>
            <th scope="col">{t('office.experts')}</th>
            <th scope="col">{t('office.expertType')}</th>
            <th scope="col">{t('agentEditor.instruction')}</th>
            <th scope="col">{t('office.expertActions')}</th>
          </tr></thead>
          <tbody>{entries.map(entry => <tr key={entry.id}>
            <th scope="row">
              <div className="expert-identity">
                <span className="expert-avatar"><PersonaIcon icon={entry.icon} size="1.25rem" /></span>
                <div className="expert-identity-text"><strong title={entry.name}>{entry.name}</strong></div>
              </div>
            </th>
            <td><span className="expert-kind-pill">{entry.kind}</span></td>
            <td><p className="expert-description">{entry.description}</p></td>
            <td>{entry.actions}</td>
          </tr>)}</tbody>
        </table>
      </div>)}
    </div>
    {editor && <AgentEditor api={api} office {...editor} workspaces={[]} sessionCount={editor.agent ? sessionCount(editor.agent.id) : 0}
      onClose={() => setEditor(undefined)} onSaved={async () => {
        if (!editor.agent) { setFilter('all'); setSearch(''); }
        onPromptsChanged?.();
        await refresh();
      }} onDeleted={async expert => {
        onDeleted(expert);
        onPromptsChanged?.();
        await refresh();
      }} />}
  </section>;
}
