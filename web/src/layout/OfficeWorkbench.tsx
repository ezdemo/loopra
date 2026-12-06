import { useRef, type CSSProperties, type ReactNode } from 'react';
import { Button, Modal, ModalBody, ModalContent, ModalHeader } from '@nextui-org/react';
import { Check, ChevronDown, MessageCirclePlus, Plus, UsersRound } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { PersonaIcon } from '../components/AgentIcon';
import { LoadingSkeleton, Segmented } from '../components/ui';
import { Popup, SelectionIndicator } from '../components/Motion';
import type { CustomAgent } from '../backend';
import type { Session } from '../lib';
import WelcomeShell from './WelcomeShell';
import { useMenuPlacement } from './menu-placement';
import './office-workbench.css';

export function WorkbenchModeSwitch({ office, onChange }: { office: boolean; onChange: (office: boolean) => void }) {
  const { t } = useTranslation();
  const coding = t('office.coding');
  const work = t('office.office');
  return <div className="workbench-mode-switch">
    <Segmented options={[coding, work]} value={office ? work : coding} onChange={value => onChange(value === work)} label={t('office.mode')} />
  </div>;
}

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

export function OfficeHome({ selected, experts, loading, menuOpen, onToggleMenu, onSelect, children }: {
  selected?: CustomAgent;
  experts: CustomAgent[];
  loading: boolean;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onSelect: (id: string) => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const anchor = useRef<HTMLDivElement>(null);
  const placement = useMenuPlacement(menuOpen, anchor);
  const placementStyle = (placement.maxHeight ? { '--menu-max-height': `${placement.maxHeight}px` } : undefined) as CSSProperties | undefined;
  const selectedName = selected ? officeExpertName(selected, t) : t('office.chooseExpert');
  return <WelcomeShell switchers={loading
    ? <div className="welcome-selector-loading" role="status" aria-label={t('office.loadingExperts')}><LoadingSkeleton className="skeleton-selector-icon" /><LoadingSkeleton className="skeleton-selector-text" /></div>
    : <div ref={anchor} className="workspace-selector menu-anchor office-expert-selector" data-popover="office-expert" data-placement={placement.side} style={placementStyle}>
      <button type="button" aria-label={selected ? t('office.expertSelection', { name: selectedName }) : selectedName} aria-expanded={menuOpen} onClick={onToggleMenu}>
        {selected ? <PersonaIcon icon={selected.icon} /> : <UsersRound size="1rem" aria-hidden="true" />}
        <span>{selectedName}</span>
        <ChevronDown size="0.875rem" aria-hidden="true" />
      </button>
      <Popup open={menuOpen} className="popup workspace-menu">
        <h3>{t('office.chooseExpert')}</h3>
        <div className="workspace-menu-list">
          {experts.map(expert => <button key={expert.id} type="button" className={selected?.id === expert.id ? 'chosen' : undefined}
            aria-pressed={selected?.id === expert.id}
            title={expert.officePreset ? t(`office.expert.${expert.officePreset}.description`) : undefined}
            onClick={() => onSelect(expert.id)}>
            <PersonaIcon icon={expert.icon} /><span>{officeExpertName(expert, t)}</span>
            {selected?.id === expert.id && <Check size="1rem" aria-hidden="true" />}
          </button>)}
          {!experts.length && <p className="composer-empty">{t('office.noExperts')}</p>}
        </div>
      </Popup>
    </div>}>{children}</WelcomeShell>;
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
