import { Button, Dropdown, DropdownItem, DropdownMenu, DropdownTrigger, Tooltip } from '@nextui-org/react';
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BookOpen, Bot, BriefcaseBusiness, CalendarClock, CircleHelp, Code2, Monitor, Moon, MoreHorizontal, NotebookPen, Palette, PanelLeftClose, PanelLeftOpen, PawPrint, Search, Settings, Sparkles, Sun, UsersRound } from 'lucide-react';
import { SidebarMenuRow } from './SidebarMenu';
import { ProfileAvatar } from '../components/LocalProfile';
import { PluginGlyph, type PluginIconRef } from '../components/plugin-icons';
import { LoopraMark } from '../components/ui';
import type { LoopraClient } from '../backend';
import type { LocalProfile } from '../local-profile';
import { MIN_RAIL_WIDTH, RAIL_ICON_WIDTH, clampRailWidth, railModeAfterDrag, resizeRailWidth } from '../panel-resize';

export type ActivityRailMode = 'icons' | 'labels';

type ActivityRailProps = {
  mode: ActivityRailMode; onModeChange: (mode: ActivityRailMode) => void;
  width: number; onWidthChange: (width: number) => void;
  narrow: boolean;
  theme: string; onThemeChange: (theme: string) => void;
  officeMode: boolean; onWorkbenchModeChange: (office: boolean) => void;
  petVisible: boolean; petLoading: boolean; onPetVisibilityChange: (visible: boolean) => void;
  home: boolean; utilityOpen: boolean; skillsOpen: boolean; settingsOpen: boolean; profile: LocalProfile; api: LoopraClient;
  plugins: { id: string; title: string; icon?: PluginIconRef }[];
  onHome: () => void; onSearch: () => void; onSkills: () => void; onSchedules: () => void; onBots: () => void;
  onPlugin: (id: string) => void; onHelp: () => void; onSettings: () => void; onProfile: () => void;
  experts?: { open: boolean; onOpen: () => void };
  diary?: { open: boolean; onOpen: () => void };
  knowledge: { open: boolean; onOpen: () => void };
};

/**
 * One button serves both modes so the column can animate between them: the
 * label fades out when collapsed. In icon mode, aria-label names the
 * button and the tooltip shows the label on hover or keyboard focus.
 */
function RailItem({ labeled, label, icon, active = false, ariaCurrent, onClick, className = '' }: { labeled: boolean; label: string; icon: ReactNode; active?: boolean; ariaCurrent?: 'page'; onClick?: () => void; className?: string }) {
  return <Tooltip content={label} isDisabled={labeled} delay={600} closeDelay={0} classNames={{ content: 'app-tooltip' }}>
    <Button variant="light" radius="sm" className={`activity-item${active ? ' active' : ''}${className ? ` ${className}` : ''}`}
      aria-label={labeled ? undefined : label} aria-current={ariaCurrent}
      startContent={<span className="activity-item-icon">{icon}</span>} onPress={onClick}>
      <span className="activity-item-label">{label}</span>
    </Button>
  </Tooltip>;
}

export default function ActivityRail(p: ActivityRailProps) {
  const { t } = useTranslation();
  const [dragWidth, setDragWidth] = useState<number>();
  const stopResize = useRef<() => void>();
  const draggedWidth = useRef(0);
  const more = t('nav.moreTools');
  const tools = [
    { id: 'schedules', title: t('nav.scheduledTasks'), icon: <CalendarClock size="1rem" />, action: p.onSchedules },
    { id: 'bots', title: 'Bot', icon: <Bot size="1rem" />, action: p.onBots },
    ...p.plugins.map(item => ({ id: `plugin:${item.id}`, title: item.title, icon: item.icon ? <PluginGlyph api={p.api} pluginId={item.id} icon={item.icon} size="1rem" /> : <span aria-hidden="true">{[...item.title.trim()][0] || '?'}</span>, action: () => p.onPlugin(item.id) })),
  ];

  // Dragging past the label floor reveals the text live, so the mode follows
  // the dragged width instead of waiting for the pointer to be released.
  const labeled = !p.narrow && (dragWidth === undefined ? p.mode === 'labels' : railModeAfterDrag(dragWidth) === 'labels');
  // Collapsed leaves the width to CSS so the icon column keeps its rem-based
  // size (and the narrow-window rule); only a drag or label mode sets pixels.
  const width = dragWidth ?? (labeled ? p.width : undefined);

  // The viewport cap can change the stored width while the window resizes.
  useEffect(() => {
    const onResize = () => { const next = clampRailWidth(p.width, window.innerWidth); if (next !== p.width) p.onWidthChange(next); };
    window.addEventListener('resize', onResize);
    return () => { stopResize.current?.(); window.removeEventListener('resize', onResize); };
  }, [p.width, p.onWidthChange]);

  function startResize(event: ReactMouseEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    stopResize.current?.();
    const handle = event.currentTarget;
    const startX = event.clientX;
    const startWidth = handle.parentElement?.offsetWidth || width || RAIL_ICON_WIDTH;
    const previousCursor = document.body.style.cursor;
    draggedWidth.current = startWidth;
    document.body.style.cursor = 'col-resize';
    const onMove = (move: MouseEvent) => {
      draggedWidth.current = resizeRailWidth(startWidth, move.clientX - startX, window.innerWidth);
      setDragWidth(draggedWidth.current);
    };
    const onUp = () => {
      stopResize.current?.();
      setDragWidth(undefined);
      // Released narrow enough: fold back to the icon column, keeping the
      // stored width so the next expand returns to the same place.
      if (railModeAfterDrag(draggedWidth.current) === 'icons') p.onModeChange('icons');
      else { p.onModeChange('labels'); p.onWidthChange(clampRailWidth(Math.max(draggedWidth.current, MIN_RAIL_WIDTH), window.innerWidth)); }
    };
    stopResize.current = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = previousCursor;
      stopResize.current = undefined;
    };
    setDragWidth(startWidth);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  // The icon offset stays rem-based in both modes, so it keeps following the
  // UI scale and the icons do not shift when the column changes width.
  return <SidebarMenuRow as="nav" className={`activity-rail${dragWidth !== undefined ? ' resizing' : ''}`} data-mode={labeled ? 'labels' : 'icons'} aria-label={t('nav.workbench')}
    label={t('nav.workbench')} items={() => [
      { label: t('nav.theme'), icon: Palette, choices: [
        { id: '浅色', label: t('settings.themeLight'), icon: Sun },
        { id: '深色', label: t('settings.themeDark'), icon: Moon },
        { id: '跟随系统', label: t('settings.themeSystem'), icon: Monitor },
      ].map(theme => ({ ...theme, checked: p.theme === theme.id, run: () => {
        if (p.theme !== theme.id) p.onThemeChange(theme.id);
      } })) },
      { label: p.officeMode ? t('nav.switchToCoding') : t('nav.switchToOffice'), icon: p.officeMode ? Code2 : BriefcaseBusiness,
        run: () => p.onWorkbenchModeChange(!p.officeMode) },
      { label: p.petVisible ? t('nav.hidePet') : t('nav.showPet'), icon: PawPrint, disabled: p.petLoading,
        run: () => p.onPetVisibilityChange(!p.petVisible) },
    ]}
    style={width === undefined ? undefined : ({ '--activity-rail-width': `${width}px` } as CSSProperties)}>
    <div className={`activity-rail-resize-handle${dragWidth !== undefined ? ' resizing' : ''}`} role="separator" aria-orientation="vertical"
      aria-label={t('nav.resizeRail')} title={t('nav.resizeRail')} onMouseDown={startResize} />
    <div className="activity-group">
      <RailItem labeled={labeled} label={t('nav.home')} active={p.home} onClick={p.onHome} icon={<LoopraMark small />} />
      <RailItem labeled={labeled} label={t('nav.search')} onClick={p.onSearch} icon={<Search size="1rem" />} />
      {p.experts && <RailItem labeled={labeled} label={t('office.manageExperts')} active={p.experts.open} ariaCurrent={p.experts.open ? 'page' : undefined}
        onClick={p.experts.onOpen} icon={<UsersRound size="1rem" />} />}
      {p.diary && <RailItem labeled={labeled} label={t('office.diary')} active={p.diary.open} ariaCurrent={p.diary.open ? 'page' : undefined}
        onClick={p.diary.onOpen} icon={<NotebookPen size="1rem" />} />}
      <RailItem labeled={labeled} label={t('knowledge.title')} active={p.knowledge.open} ariaCurrent={p.knowledge.open ? 'page' : undefined}
        onClick={p.knowledge.onOpen} icon={<BookOpen size="1rem" />} />
      <Dropdown placement="right-start">
        <DropdownTrigger>{labeled
          ? <Button variant="light" radius="sm" className={`activity-item${p.utilityOpen ? ' active' : ''}`} startContent={<span className="activity-item-icon"><MoreHorizontal size="1rem" /></span>}><span className="activity-item-label">{more}</span></Button>
          : <Button isIconOnly variant="light" radius="sm" className={`activity-item${p.utilityOpen ? ' active' : ''}`} aria-label={more} title={more}><span className="activity-item-icon"><MoreHorizontal size="1rem" /></span></Button>}</DropdownTrigger>
        <DropdownMenu aria-label={more} items={tools} onAction={key => tools.find(item => item.id === key)?.action()}>
          {item => <DropdownItem key={item.id} textValue={item.title} startContent={item.icon}>{item.title}</DropdownItem>}
        </DropdownMenu>
      </Dropdown>
    </div>
    <div className="activity-group">
      <RailItem labeled={labeled} label={t('nav.help')} onClick={p.onHelp} icon={<CircleHelp size="1rem" />} />
      <RailItem labeled={labeled} label={t('nav.skillsPlugins')} active={p.skillsOpen} onClick={p.onSkills} icon={<Sparkles size="1rem" />} />
      <RailItem labeled={labeled} label={t('nav.settings')} active={p.settingsOpen} onClick={p.onSettings} icon={<Settings size="1rem" />} />
      <RailItem labeled={labeled} label={p.profile.nickname || t('nav.profile')} onClick={p.onProfile} icon={<ProfileAvatar profile={p.profile} />} />
      <RailItem labeled={labeled} className="activity-mode-toggle" label={labeled ? t('nav.collapseRail') : t('nav.expandRail')}
        onClick={() => p.onModeChange(labeled ? 'icons' : 'labels')} icon={labeled ? <PanelLeftClose size="1rem" /> : <PanelLeftOpen size="1rem" />} />
    </div>
  </SidebarMenuRow>;
}
