import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, CornerDownLeft, FileText, RefreshCw, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@nextui-org/react';
import { PersonaIcon } from '../components/AgentIcon';
import { LoadingSkeleton } from '../components/ui';
import { officeExpertName } from '../custom-agents';
import { useRemote } from '../components/RemoteControls';
import type { CustomAgent, LoopraClient, OfficePrompt } from '../backend';
import { diaryPaths, type DiaryOverview } from '../office-diary';
import WelcomeShell from './WelcomeShell';
import './office-workbench.css';


function OfficeExpertPicker({ selectedId, experts, onSelect }: {
  selectedId?: string;
  experts: CustomAgent[];
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();
  const rail = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const options = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState({ overflowing: false, atStart: true, atEnd: true });

  useLayoutEffect(() => {
    const track = viewport.current;
    const container = rail.current;
    const list = options.current;
    if (!track || !container || !list) return;
    const measure = () => {
      const overflowing = track.scrollWidth > container.clientWidth + 1;
      const atStart = track.scrollLeft <= 1;
      const atEnd = track.scrollLeft + track.clientWidth >= track.scrollWidth - 1;
      setScroll(previous => previous.overflowing === overflowing && previous.atStart === atStart && previous.atEnd === atEnd
        ? previous : { overflowing, atStart, atEnd });
    };
    measure();
    track.addEventListener('scroll', measure, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    observer?.observe(container);
    observer?.observe(track);
    observer?.observe(list);
    return () => {
      track.removeEventListener('scroll', measure);
      observer?.disconnect();
    };
  }, []);

  useLayoutEffect(() => {
    const track = viewport.current;
    const selected = options.current?.querySelector('[aria-pressed="true"]');
    if (!track || !selected) return;
    const bounds = track.getBoundingClientRect();
    const button = selected.getBoundingClientRect();
    if (button.right > bounds.right) track.scrollLeft += button.right - bounds.right;
    else if (button.left < bounds.left) track.scrollLeft += button.left - bounds.left;
  }, [selectedId, scroll.overflowing]);

  function scrollExperts(direction: -1 | 1) {
    const track = viewport.current;
    if (track) track.scrollBy({ left: direction * track.clientWidth * .8 });
  }

  return <div className="office-expert-picker" ref={rail}>
    {scroll.overflowing && <button type="button" className="office-expert-scroll" aria-label={t('office.previousExperts')}
      disabled={scroll.atStart} onClick={() => scrollExperts(-1)}><ChevronLeft size="1rem" aria-hidden="true" /></button>}
    <div className="office-expert-viewport" ref={viewport}>
      <div className="office-expert-options" role="group" aria-label={t('office.chooseExpert')} ref={options}>
        {experts.map(expert => {
          const name = officeExpertName(expert, t);
          return <button key={expert.id} type="button" className="office-expert-option" aria-pressed={selectedId === expert.id}
            title={expert.officePreset ? t(`office.expert.${expert.officePreset}.description`) : name}
            onClick={() => onSelect(expert.id)}>
            <PersonaIcon icon={expert.icon} /><span>{name}</span>
          </button>;
        })}
      </div>
    </div>
    {scroll.overflowing && <button type="button" className="office-expert-scroll" aria-label={t('office.nextExperts')}
      disabled={scroll.atEnd} onClick={() => scrollExperts(1)}><ChevronRight size="1rem" aria-hidden="true" /></button>}
  </div>;
}

const promptsPerPage = 4;

function OfficePromptList({ prompts, onPrompt }: { prompts: OfficePrompt[]; onPrompt: (text: string) => void }) {
  const { t, i18n } = useTranslation();
  // The list stays mounted across expert switches: another expert's prompts reset
  // the page during render, so the cards update in place instead of remounting.
  const [state, setState] = useState({ prompts, page: 0 });
  if (state.prompts !== prompts) setState({ prompts, page: 0 });
  const page = state.prompts === prompts ? state.page : 0;
  const pages = Math.max(1, Math.ceil(prompts.length / promptsPerPage));
  const start = (page % pages) * promptsPerPage;
  const english = i18n.language === 'en';
  return <section className="office-prompts" aria-label={t('office.prompts')}>
    <ul>
      {prompts.slice(start, start + promptsPerPage).map((prompt, index) => {
        const label = (english && prompt.labelEn) || prompt.label;
        const text = (english && prompt.textEn) || prompt.text;
        return <li key={start + index}>
          <button type="button" className="office-prompt" title={`${label}\n${text}`} onClick={() => onPrompt(text)}>
            <strong>{label}</strong><span>{text}</span>
            <CornerDownLeft size="1rem" aria-hidden="true" />
          </button>
        </li>;
      })}
    </ul>
    {/* The row is always laid out, even for a single page, so an expert with
        fewer prompts cannot shrink the panel and move the intro above it. */}
    {pages > 1 ? <button type="button" className="office-prompt-more" onClick={() => setState(current => ({ ...current, page: (current.page + 1) % pages }))}>
      <RefreshCw size=".875rem" aria-hidden="true" />{t('office.morePrompts')}
    </button> : <span className="office-prompt-more office-prompt-more-idle" aria-hidden="true" />}
  </section>;
}

export function OfficeHome({ api, connected, selected, experts, loading, promptsRevision = 0, onSelect, onPrompt, onOpenDiary, children }: {
  api: LoopraClient;
  connected: boolean;
  selected?: CustomAgent;
  experts: CustomAgent[];
  loading: boolean;
  promptsRevision?: number;
  onSelect: (id: string) => void;
  onPrompt: (text: string) => void;
  onOpenDiary?: () => void;
  children: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const english = i18n.language === 'en';
  const [revision, setRevision] = useState(0);
  const [careRevision, setCareRevision] = useState(0);
  const { data, error } = useRemote<Record<string, OfficePrompt[]>>(api, connected ? '/office-prompts' : null, revision + promptsRevision);
  const diaryOverview = useRemote<DiaryOverview>(api, connected ? diaryPaths.overview : null, careRevision, true);
  const careItem = diaryOverview.data?.recentCare?.[0];
  const prompts = selected && data?.[selected.id];
  const promptsLoading = loading || (connected && data === undefined && !error);
  const panel = <div className="office-home-panel">
    {careItem && <div className="office-care-banner" role="region" aria-label={t('office.diary')}>
      <div className="office-care-banner-text">
        <strong>{careItem.title}</strong>
        <span>{careItem.message}</span>
      </div>
      <div className="office-care-banner-actions">
        {careItem.suggestedPrompt && <Button size="sm" variant="flat" onPress={() => {
          void api.request(diaryPaths.care(careItem.id), 'PUT', { status: 'acted' }).then(() => setCareRevision(v => v + 1));
          onPrompt(careItem.suggestedPrompt);
        }}>{english ? 'Chat' : '去聊聊'}</Button>}
        {onOpenDiary && <Button size="sm" variant="light" onPress={onOpenDiary}>{t('office.diary')}</Button>}
        <Button isIconOnly size="sm" variant="light" aria-label={english ? 'Dismiss' : '忽略'} onPress={() => {
          void api.request(diaryPaths.care(careItem.id), 'PUT', { status: 'dismissed' }).then(() => setCareRevision(v => v + 1));
        }}><X size=".875rem" /></Button>
      </div>
    </div>}
    <div className="office-home-experts">
      {loading ? <div className="office-expert-loading" role="status" aria-label={t('office.loadingExperts')}>
        <LoadingSkeleton /><LoadingSkeleton /><LoadingSkeleton />
      </div> : experts.length ? <OfficeExpertPicker selectedId={selected?.id} experts={experts} onSelect={onSelect} />
        : <p className="office-expert-empty">{t('office.noExperts')}</p>}
    </div>
    <div className="office-home-prompts">
      {promptsLoading ? <div className="office-prompts" role="status" aria-label={t('office.loadingPrompts')}>
        <ul aria-hidden="true">
          {Array.from({ length: promptsPerPage }, (_, index) => <li key={index}>
            <div className="office-prompt office-prompt-skeleton"><LoadingSkeleton /><LoadingSkeleton /></div>
          </li>)}
        </ul>
      </div> : connected && error ? <div className="office-prompt-state">
        <span role="alert">{t('office.promptLoadFailed', { error })}</span>
        <button type="button" className="office-prompt-more" onClick={() => setRevision(current => current + 1)}>{t('common.retry')}</button>
      </div> : connected && selected && prompts?.length ? <OfficePromptList prompts={prompts} onPrompt={onPrompt} />
        : connected ? null : <div className="office-prompt-state">
          <FileText size="1.375rem" aria-hidden="true" />
          <strong>{t('office.promptsUnavailable')}</strong>
        </div>}
    </div>
  </div>;
  // The composer is pinned below the scrolling intro so it sits where a session
  // with messages keeps it, instead of trailing the prompt panel.
  return <div className="office-home-scroll">
    <div className="office-home-body"><WelcomeShell>{panel}</WelcomeShell></div>
    <div className="chat-composer-area">{children}</div>
  </div>;
}
