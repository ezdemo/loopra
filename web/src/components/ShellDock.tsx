import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { ChevronDown, Plus, SquareTerminal, Star, X } from 'lucide-react';
import { Button, Popover, PopoverContent, PopoverTrigger } from '@nextui-org/react';
import { useTranslation } from 'react-i18next';
import { useLocalState } from '../lib';
import type { LoopraClient } from '../backend';
import { useShellTerminal, type ShellProfile, type ShellSession } from '../shell-terminal';
import { usePresence } from './Motion';

type Props = {
  api: LoopraClient; workspaceHash: string; open: boolean; onClose: () => void;
};

export default function ShellDock({ api, workspaceHash, open, onClose }: Props) {
  const { t } = useTranslation();
  const [profiles, setProfiles] = useState<ShellProfile[]>([]);
  const [preferred, setPreferred] = useLocalState('terminal-profile:' + api.base, '');
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const selected = profiles.find(item => item.id === preferred) || profiles[0];
  const [sessions, setSessions] = useState<ShellSession[]>([]);
  const [active, setActive] = useState('');
  const [error, setError] = useState('');
  const [height, setHeight] = useState(280);
  const activeTab = useRef<HTMLDivElement>(null);
  const creating = useRef<AbortController>();
  const mounted = usePresence(open);
  const host = useShellTerminal(api.base, workspaceHash, active, mounted);

  async function create(profile?: string) {
    if (creating.current) return;
    const controller = new AbortController();
    creating.current = controller;
    setBusy(true);
    setChoosing(false);
    setError('');
    try {
      const created = await api.request<ShellSession>('/shell-terminal/sessions', 'POST', { workspaceHash, profile }, controller.signal);
      if (controller.signal.aborted) return;
      setSessions(current => current.some(item => item.id === created.id) ? current : [...current, created]);
      setActive(created.id);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '打开终端失败');
    } finally {
      if (creating.current === controller) {
        creating.current = undefined;
        setBusy(false);
      }
    }
  }

  useEffect(() => {
    if (!open || !workspaceHash) {
      setChoosing(false);
      return;
    }
    setError('');
    const controller = new AbortController();
    void api.request<{ sessions: ShellSession[]; profiles?: ShellProfile[] }>(`/shell-terminal/sessions?workspaceHash=${encodeURIComponent(workspaceHash)}`, 'GET', undefined, controller.signal)
      .then(data => {
        if (controller.signal.aborted) return;
        const available = data.profiles || [];
        setProfiles(available);
        // Agent TUI 会话独占主视图，不混进终端坞的标签页。
        const list = (data.sessions || []).filter(item => !item.agent);
        setSessions(list);
        if (list.length) setActive(current => current && list.some(item => item.id === current) ? current : list[0].id);
        else {
          setActive('');
          void create(available.find(item => item.id === preferred)?.id);
        }
      })
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '读取终端失败'); });
    return () => controller.abort();
  }, [api, workspaceHash, open]);

  useEffect(() => () => creating.current?.abort(), [api]);

  useEffect(() => {
    const tab = activeTab.current;
    const list = tab?.parentElement;
    if (!open || !tab || !list) return;
    const reveal = () => {
      const bounds = list.getBoundingClientRect();
      const target = tab.getBoundingClientRect();
      if (target.left < bounds.left || target.width > bounds.width) list.scrollLeft += target.left - bounds.left;
      else if (target.right > bounds.right) list.scrollLeft += target.right - bounds.right;
    };
    reveal();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    return () => observer.disconnect();
  }, [open, active, sessions]);

  async function closeSession(id: string) {
    const remaining = sessions.filter(item => item.id !== id);
    setSessions(remaining);
    setActive(current => current === id ? remaining[0]?.id || '' : current);
    if (!remaining.length) onClose();
    try { await api.request(`/shell-terminal/sessions/${encodeURIComponent(id)}?workspaceHash=${encodeURIComponent(workspaceHash)}`, 'DELETE'); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '关闭终端失败'); }
  }

  if (!mounted) return null;
  const tabLabel = (index: number) => {
    const item = sessions[index];
    const label = profiles.find(profile => profile.id === item.profile)?.label;
    if (!label) return `${t('shell.title')} ${index + 1}`;
    const number = sessions.slice(0, index + 1).filter(other => other.profile === item.profile).length;
    return number === 1 ? label : `${label} ${number}`;
  };
  return <section className="shell-dock" data-open={open} aria-hidden={!open}
    {...(!open ? { inert: '' } : {})}
    style={{ height, '--shell-dock-height': `${height}px` } as CSSProperties} aria-label={t('shell.title')}>
    <div className="shell-dock-resize" role="separator" aria-orientation="horizontal" aria-label="调整终端高度"
      onPointerDown={event => {
        const startY = event.clientY;
        const start = height;
        const move = (next: PointerEvent) => setHeight(Math.min(Math.max(160, start + startY - next.clientY), Math.round(window.innerHeight * 0.7)));
        const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      }} />
    <header>
      <span><SquareTerminal size="1rem" />{t('shell.title')}</span>
      <div className="shell-dock-tabs" role="tablist" aria-label="终端会话">
        {sessions.map((item, index) => <div key={item.id} ref={item.id === active ? activeTab : undefined} className={item.id === active ? 'active' : ''}>
          <button type="button" role="tab" aria-selected={item.id === active} title={item.title || item.cwd} onClick={() => setActive(item.id)}>{tabLabel(index)}</button>
          <button type="button" className="shell-dock-tab-close" aria-label={`${t('common.close')}${tabLabel(index)}`} title={`${t('common.close')}${tabLabel(index)}`} onClick={() => void closeSession(item.id)}><X size={12} /></button>
        </div>)}
      </div>
      <div className="shell-dock-actions">
        <button type="button" disabled={busy} aria-label={t('shell.new')} title={selected ? `${t('shell.new')} · ${selected.label}` : t('shell.new')} onClick={() => void create(selected?.id)}><Plus size={16} /></button>
        {!!profiles.length && <Popover placement="top-end" isOpen={choosing} onOpenChange={setChoosing} classNames={{ content: 'shell-profiles' }}>
          <PopoverTrigger>
            <Button className="shell-profile-trigger" isIconOnly size="sm" variant="light" isDisabled={busy} aria-label={t('shell.select')} title={t('shell.select')}><ChevronDown size={14} /></Button>
          </PopoverTrigger>
          <PopoverContent aria-label={t('shell.select')}>
            {profiles.map(profile => {
              const isDefault = profile.id === selected?.id;
              const label = t(isDefault ? 'shell.default' : 'shell.setDefault', { name: profile.label });
              return <div className="shell-profile" key={profile.id}>
                <Button variant="light" size="sm" onPress={() => void create(profile.id)}>{profile.label}</Button>
                <Button isIconOnly variant="light" size="sm" title={label} aria-label={label} aria-pressed={isDefault} onPress={() => setPreferred(profile.id)}>
                  <Star size={14} fill={isDefault ? 'currentColor' : 'none'} />
                </Button>
              </div>;
            })}
          </PopoverContent>
        </Popover>}
        <button type="button" aria-label={t('header.hideTerminal')} title={t('header.hideTerminal')} onClick={onClose}><ChevronDown size={17} /></button>
      </div>
    </header>
    {error && <p className="settings-error" role="alert">{error}</p>}
    <div className="shell-dock-screen" ref={host} hidden={!active} />
  </section>;
}
