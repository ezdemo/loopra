import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Modal, ModalBody, ModalContent, ModalHeader } from '@nextui-org/react';
import { ChevronLeft, ChevronRight, CornerDownLeft, FileText, MessageCirclePlus, Plus, RefreshCw, UsersRound } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { PersonaIcon } from '../components/AgentIcon';
import { LoadingSkeleton } from '../components/ui';
import { SelectionIndicator } from '../components/Motion';
import { useRemote } from '../components/RemoteControls';
import type { CustomAgent, LoopraClient, OfficePrompt } from '../backend';
import type { Session } from '../lib';
import WelcomeShell from './WelcomeShell';
import './office-workbench.css';

export function officeExpertName(agent: CustomAgent, t: (key: string, options: { defaultValue: string }) => string) {
  return agent.officePreset ? t(`office.expert.${agent.officePreset}.name`, { defaultValue: agent.name }) : agent.name;
}

export function OfficeSidebar({ loading, activeId, experts, sessions, onNew, onManage, onSession }: {
  loading: boolean;
  activeId?: string | null;
  experts: Map<string, CustomAgent>;
  sessions: Session[];
  onNew: () => void;
  onManage: () => void;
  onSession: (id: string) => void;
}) {
  const { t } = useTranslation();
  return <>
    <div className="sidebar-actions">
      <button type="button" onClick={onNew}><MessageCirclePlus aria-hidden="true" />{t('office.newChat')}</button>
    </div>
    <nav className="session-section office-history" aria-label={t('office.recentChats')}>
      <h2 className="section-label">{t('office.recentChats')}</h2>
      {loading && !sessions.length && <div role="status" aria-label={t('nav.loadingSessions')}><LoadingSkeleton className="office-history-loading" /></div>}
      {!loading && !sessions.length && <p className="no-conversation">{t('office.emptyHistory')}</p>}
      {sessions.map(session => {
        const expert = experts.get(session.workspaceHash || '');
        if (!expert) return null;
        const active = activeId === session.id;
        const expertName = officeExpertName(expert, t);
        return <button key={session.id} type="button" className={`session-item${active ? ' selected' : ''}`} aria-current={active ? 'page' : undefined}
          title={`${session.title} · ${expertName}`} onClick={() => onSession(session.id)}>
          {active && <SelectionIndicator />}
          <PersonaIcon icon={expert.icon} size="0.875rem" />
          <span>{session.title}</span>
          <small>{expertName}</small>
        </button>;
      })}
    </nav>
    <div className="sidebar-footer">
      <button type="button" className="sidebar-settings" onClick={onManage}><UsersRound aria-hidden="true" />{t('office.manageExperts')}</button>
    </div>
  </>;
}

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
  const [page, setPage] = useState(0);
  const pages = Math.ceil(prompts.length / promptsPerPage);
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
    {pages > 1 && <button type="button" className="office-prompt-more" onClick={() => setPage(current => (current + 1) % pages)}>
      <RefreshCw size=".875rem" aria-hidden="true" />{t('office.morePrompts')}
    </button>}
  </section>;
}

export function OfficeHome({ api, connected, selected, experts, loading, onSelect, onPrompt, children }: {
  api: LoopraClient;
  connected: boolean;
  selected?: CustomAgent;
  experts: CustomAgent[];
  loading: boolean;
  onSelect: (id: string) => void;
  onPrompt: (text: string) => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [revision, setRevision] = useState(0);
  const { data, error } = useRemote<Record<string, OfficePrompt[]>>(api, connected ? '/office-prompts' : null, revision);
  const prompts = selected && data?.[selected.id];
  const promptsLoading = loading || (connected && data === undefined && !error);
  const panel = <div className="office-home-panel">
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
      </div> : connected && selected && prompts?.length ? <OfficePromptList key={`office-prompts:${selected.id}`} prompts={prompts} onPrompt={onPrompt} />
        : <div className="office-prompt-state">
          <FileText size="1.375rem" aria-hidden="true" />
          <strong>{t(connected ? 'office.noPrompts' : 'office.promptsUnavailable')}</strong>
          {connected && selected && <p>{t('office.promptEmptyHint')}</p>}
        </div>}
    </div>
  </div>;
  return <>
    <div className="office-home-scroll"><WelcomeShell switchers={panel} /></div>
    <div className="chat-composer-area">{children}</div>
  </>;
}

export function ManageExperts({ experts, enabled, onClose, onNew, onEdit, onCopy }: {
  experts: CustomAgent[];
  enabled: boolean;
  onClose: () => void;
  onNew: () => void;
  onEdit: (expert: CustomAgent) => void;
  onCopy: (expert: CustomAgent) => void;
}) {
  const { t } = useTranslation();
  return <Modal isOpen onClose={onClose} scrollBehavior="inside" placement="center" aria-label={t('office.manageExperts')}
    classNames={{ base: 'app-dialog', wrapper: 'app-dialog-wrapper', backdrop: 'modal-backdrop', closeButton: 'app-dialog-close' }}>
    <ModalContent>
      <ModalHeader className="app-dialog-header"><h2>{t('office.manageExperts')}</h2></ModalHeader>
      <ModalBody className="app-dialog-body office-manage-body">
        <Button size="sm" variant="flat" startContent={<Plus size="1rem" aria-hidden="true" />} isDisabled={!enabled} onPress={onNew}>{t('office.newExpert')}</Button>
        {experts.map(expert => {
          const name = officeExpertName(expert, t);
          return <div className="office-manage-row" key={expert.id}>
            <PersonaIcon icon={expert.icon} /><strong title={name}>{name}</strong>
            {expert.officePreset && <small>{t('office.preset')}</small>}
            <Button size="sm" variant="light" isDisabled={!enabled}
              aria-label={t(expert.officePreset ? 'office.copyNamed' : 'office.editNamed', { name })}
              onPress={() => expert.officePreset ? onCopy(expert) : onEdit(expert)}>
              {t(expert.officePreset ? 'common.copy' : 'common.edit')}
            </Button>
          </div>;
        })}
      </ModalBody>
    </ModalContent>
  </Modal>;
}
