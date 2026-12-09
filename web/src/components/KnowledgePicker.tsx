import { useState } from 'react';
import { Button, Input } from '@nextui-org/react';
import { Check, LibraryBig, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { KnowledgeOverview } from '../knowledge';
import { RemoteState } from './RemoteControls';

export default function KnowledgePicker({ remote, connected, selected, usingDefaults, onSelect, onRetry, onManage }: {
  remote: { data?: KnowledgeOverview; loading: boolean; error: string };
  connected: boolean; selected: string[]; usingDefaults: boolean;
  onSelect: (ids: string[] | undefined) => void; onRetry: () => void; onManage: () => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const data = remote.data;
  const bases = data?.bases.filter(base => base.ready > 0) ?? [];
  const search = query.trim().toLocaleLowerCase();
  const matches = bases.filter(base => [base.name, base.description].some(value => value.toLocaleLowerCase().includes(search)));
  const searchable = bases.length > 5;

  return <>
    <RemoteState loading={remote.loading} error={remote.error} />
    {remote.error && <Button size="sm" variant="light" onPress={onRetry}>{t('common.retry')}</Button>}
    {!connected && <p className="composer-note">{t('knowledge.offline')}</p>}
    {data && !data.usable && <p className="composer-note">{t(data.settings.enabled ? 'knowledge.unconfigured' : 'knowledge.disabled')}</p>}
    {data?.usable && !bases.length && <p className="composer-note">{t('knowledge.noReady')}</p>}
    {bases.length > 0 && <>
      {searchable && <div className="popover-search">
        <Input autoFocus size="sm" variant="bordered" value={query} onValueChange={setQuery}
          aria-label={t('knowledge.filter')} placeholder={t('knowledge.filter')} startContent={<Search size="0.9375rem" aria-hidden />} />
      </div>}
      <div className="composer-selection-list knowledge-picker-list" role="group" aria-label={t('knowledge.attach')}>
        {matches.map(base => {
          const enabled = selected.includes(base.id);
          return <button type="button" role="checkbox" aria-checked={enabled} key={base.id}
            onClick={() => onSelect(enabled ? selected.filter(id => id !== base.id) : [...selected, base.id])}>
            <LibraryBig size="1.125rem" aria-hidden />
            <span><strong>{base.name}</strong></span>
            <span className={`composer-checkbox ${enabled ? 'checked' : ''}`}>{enabled && <Check size="0.75rem" aria-hidden />}</span>
          </button>;
        })}
        {searchable && !matches.length && <p className="composer-empty">{t('knowledge.noMatches')}</p>}
      </div>
    </>}
    <div className="popover-footer knowledge-picker-footer">
      <Button size="sm" variant="light" onPress={onManage}>{t('knowledge.manage')}</Button>
      {!usingDefaults && <Button size="sm" variant="light" onPress={() => onSelect(undefined)}>{t('knowledge.useDefaults')}</Button>}
    </div>
  </>;
}
