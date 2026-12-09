import { useState } from 'react';
import { Button, Checkbox, Input } from '@nextui-org/react';
import { BookOpen } from 'lucide-react';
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

  return <>
    <RemoteState loading={remote.loading} error={remote.error} />
    {remote.error && <Button size="sm" variant="light" onPress={onRetry}>{t('common.retry')}</Button>}
    {!connected && <p className="composer-note">{t('knowledge.offline')}</p>}
    {data && !data.usable && <p className="composer-note">{t(data.settings.enabled ? 'knowledge.unconfigured' : 'knowledge.disabled')}</p>}
    {data?.usable && !bases.length && <p className="composer-note">{t('knowledge.noReady')}</p>}
    {bases.length > 0 && <div className="knowledge-picker">
      <Input size="sm" variant="bordered" value={query} onValueChange={setQuery}
        aria-label={t('knowledge.filter')} placeholder={t('knowledge.filter')} />
      <div className="knowledge-picker-list" role="group" aria-label={t('knowledge.attach')}>
        {!matches.length && <p className="composer-note">{t('knowledge.noMatches')}</p>}
        {matches.map(base => <Checkbox size="sm" key={base.id} isSelected={selected.includes(base.id)}
          onValueChange={enabled => onSelect(enabled ? [...selected, base.id] : selected.filter(id => id !== base.id))}>
          {base.name}
        </Checkbox>)}
      </div>
    </div>}
    <div className="popover-footer">
      <Button size="sm" variant="light" onPress={onManage} startContent={<BookOpen size=".875rem" aria-hidden />}>{t('knowledge.manage')}</Button>
      {!usingDefaults && <Button size="sm" variant="light" onPress={() => onSelect(undefined)}>{t('knowledge.useDefaults')}</Button>}
    </div>
  </>;
}
