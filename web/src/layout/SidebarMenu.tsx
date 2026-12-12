import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowUpToLine, Check, ChevronRight, Copy, FolderInput, Pencil, RefreshCw, Trash2, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { Session } from '../lib';
import { MENU_VIEWPORT_MARGIN } from './menu-placement';

type Action = { label: string; icon: LucideIcon; run: () => void; danger?: boolean; disabled?: boolean };
type Choice = Action & { id: string; checked?: boolean };
type MenuItem = Action | { label: string; icon: LucideIcon; choices: Choice[] };
type Anchor = { x: number; y: number; trigger: HTMLElement };

export type SessionActions = {
  onRenameSession: (session: Session) => void;
  onRefreshSession: (session: Session) => void;
  onDeleteSession: (session: Session) => void;
  onCopy: (text: string) => void;
};

export function sessionMenuItems(t: TFunction, session: Session, actions: SessionActions, moveFirst?: () => void, destinations?: Choice[]): MenuItem[] {
  const items: MenuItem[] = [
    { label: t('header.renameSession'), icon: Pencil, run: () => actions.onRenameSession(session) },
    { label: t('header.copySessionTitle'), icon: Copy, run: () => actions.onCopy(session.title) },
  ];
  if (moveFirst) items.push({ label: t('nav.moveFirst'), icon: ArrowUpToLine, run: moveFirst });
  if (destinations?.length) items.push({ label: t('office.moveToProject'), icon: FolderInput, choices: destinations });
  if (session.mode !== 'tui') items.push({ label: t('common.refresh'), icon: RefreshCw, run: () => actions.onRefreshSession(session) });
  items.push({ label: t('header.deleteConversation'), icon: Trash2, danger: true, run: () => actions.onDeleteSession(session) });
  return items;
}

// Keep the menu on its keyed row so a refresh can't redirect actions to another session.
export function SidebarMenuRow({ as: Tag = 'div', label, items, children, ...row }: HTMLAttributes<HTMLElement> & {
  as?: 'div' | 'nav';
  label: string;
  items: () => (MenuItem | false | undefined)[];
}) {
  const [anchor, setAnchor] = useState<Anchor>();
  const close = useCallback(() => setAnchor(undefined), []);
  function open(element: HTMLElement, target: EventTarget, x?: number, y?: number) {
    const button = target instanceof Element && target.closest('button');
    const trigger = button || element.querySelector('button') || element;
    const rect = trigger.getBoundingClientRect();
    setAnchor({ trigger, x: x ?? rect.left + 12, y: y ?? rect.bottom });
  }
  return <Tag {...row} data-menu-open={anchor ? true : undefined}
    onContextMenu={event => {
      if (!(event.target instanceof Element) || !event.currentTarget.contains(event.target)) return;
      event.preventDefault();
      if (event.clientX || event.clientY) open(event.currentTarget, event.target, event.clientX, event.clientY);
      else open(event.currentTarget, event.target);
    }}
    onKeyDown={event => {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
      if (!(event.target instanceof Element) || !event.currentTarget.contains(event.target)) return;
      event.preventDefault();
      open(event.currentTarget, event.target);
    }}>
    {children}
    {anchor && <SidebarMenu anchor={anchor} label={label} items={items().filter((item): item is MenuItem => !!item)} close={close} />}
  </Tag>;
}

function SidebarMenu({ anchor, label, items, close }: {
  anchor: Anchor; label: string; items: MenuItem[]; close: () => void;
}) {
  const { t } = useTranslation();
  const menu = useRef<HTMLDivElement>(null);
  const [choosing, setChoosing] = useState(false);
  const submenu = choosing && items.find(item => 'choices' in item);
  const visible: (MenuItem | Choice)[] = submenu ? submenu.choices : items;

  useLayoutEffect(() => {
    const node = menu.current!;
    const gap = MENU_VIEWPORT_MARGIN;
    const place = () => {
      node.style.left = Math.max(gap, Math.min(anchor.x, window.innerWidth - node.offsetWidth - gap)) + 'px';
      node.style.top = Math.max(gap, Math.min(anchor.y, window.innerHeight - node.offsetHeight - gap)) + 'px';
    };
    place();
    window.addEventListener('resize', place);
    const initial = node.querySelector<HTMLButtonElement>('[aria-checked="true"]') || node.querySelector<HTMLButtonElement>('button:not(.menu-back)');
    initial?.focus({ preventScroll: true });
    node.scrollTop = 0;
    return () => window.removeEventListener('resize', place);
  }, [anchor, choosing, visible.length]);

  useEffect(() => {
    const outside = (event: Event) => { if (!menu.current?.contains(event.target as Node)) close(); };
    const scroll = (event: Event) => {
      if (event.target === document || (event.target instanceof Element && event.target.contains(anchor.trigger))) close();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('blur', close);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('blur', close);
    };
  }, [anchor, close]);

  function dismiss() {
    close();
    anchor.trigger.focus({ preventScroll: true });
  }
  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    event.stopPropagation();
    if (event.key === 'Tab') { dismiss(); return; }
    if (event.key === 'Escape' || (submenu && event.key === 'ArrowLeft')) {
      event.preventDefault();
      if (submenu) setChoosing(false);
      else dismiss();
      return;
    }
    const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
    const index = buttons.findIndex(button => button === document.activeElement);
    if (event.key === 'ArrowRight' && buttons[index]?.hasAttribute('aria-haspopup')) {
      event.preventDefault();
      setChoosing(true);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  }
  return createPortal(<div className="popup sidebar-context-menu" role="menu" aria-label={submenu ? submenu.label : label}
    ref={menu} onKeyDown={navigate} onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }}>
    {submenu && <button type="button" role="menuitem" tabIndex={-1} className="menu-back" onClick={() => setChoosing(false)}>
      <ArrowLeft size="0.9375rem" aria-hidden="true" />{t('common.back')}
    </button>}
    {visible.map(item => {
      const choices = 'choices' in item;
      const danger = !choices && item.danger;
      const checked = 'checked' in item ? item.checked : undefined;
      return <Fragment key={'id' in item ? item.id : item.label}>
        {danger && <hr />}
        <button type="button" role={checked === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={checked}
          aria-disabled={choices ? undefined : item.disabled} tabIndex={-1} className={danger ? 'danger' : undefined}
          aria-haspopup={choices ? 'menu' : undefined} onClick={() => {
            if (choices) { setChoosing(true); return; }
            if (item.disabled) return;
            dismiss();
            item.run();
          }}>
          <item.icon size="0.9375rem" aria-hidden="true" /><span title={submenu ? item.label : undefined}>{item.label}</span>
          {choices && <ChevronRight size="0.875rem" aria-hidden="true" />}
          {checked && <Check size="0.875rem" aria-hidden="true" />}
        </button>
      </Fragment>;
    })}
  </div>, document.body);
}
