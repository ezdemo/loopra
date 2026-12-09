import { Button, Popover, PopoverContent, PopoverTrigger } from '@nextui-org/react';
import { BookOpen } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { KnowledgeHit } from '../knowledge';

export default function KnowledgeSources({ sources }: { sources: readonly KnowledgeHit[] }) {
  const { t } = useTranslation();
  return <Popover placement="bottom-start">
    <PopoverTrigger>
      <Button size="sm" variant="light" className="web-sources-trigger" startContent={<BookOpen size="0.875rem" aria-hidden />}>
        {t('knowledge.sources')} ({sources.length})
      </Button>
    </PopoverTrigger>
    <PopoverContent aria-label={t('knowledge.sources')} className="web-sources-popover">
      <ul className="web-sources-list">
        {sources.map(source => <li key={JSON.stringify([source.baseId, source.documentId, source.chunk])} className="knowledge-source">
          <details>
            <summary>{source.base} / {source.document} §{source.chunk}</summary>
            <pre className="knowledge-excerpt">{source.text}</pre>
          </details>
        </li>)}
      </ul>
    </PopoverContent>
  </Popover>;
}
