import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { PanelLeft } from 'lucide-react';
import { SidebarSurface } from '../components/Motion';
import { IconButton } from '../components/ui';
import { useLocalState } from '../lib';
import { DEFAULT_SIDEBAR_WIDTH, clampSidebarWidth, resizeSidebarWidth } from '../panel-resize';

export default function WorkbenchSidebar({ open, label, onClose, children }: {
  open: boolean;
  label?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [sidebarWidth, setSidebarWidth] = useLocalState<number>('sidebar-width', DEFAULT_SIDEBAR_WIDTH);
  const [resizing, setResizing] = useState(false);
  const stopResize = useRef<() => void>();

  useEffect(() => {
    const onResize = () => setSidebarWidth(current => clampSidebarWidth(current, window.innerWidth));
    onResize();
    window.addEventListener('resize', onResize);
    return () => {
      stopResize.current?.();
      window.removeEventListener('resize', onResize);
    };
  }, [setSidebarWidth]);

  function startResize(event: ReactMouseEvent<HTMLDivElement>) {
    event.preventDefault();
    stopResize.current?.();
    const startX = event.clientX;
    const startWidth = event.currentTarget.parentElement?.getBoundingClientRect().width || sidebarWidth;
    const previousCursor = document.body.style.cursor;
    setResizing(true);
    document.body.style.cursor = 'col-resize';
    const onMove = (move: MouseEvent) => setSidebarWidth(resizeSidebarWidth(startWidth, move.clientX - startX, window.innerWidth));
    const onUp = () => {
      stopResize.current?.();
      setResizing(false);
    };
    stopResize.current = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = previousCursor;
      stopResize.current = undefined;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  return <SidebarSurface open={open} width={sidebarWidth} label={label}>
    <div className={`sidebar-resize-handle${resizing ? ' resizing' : ''}`} role="separator" aria-orientation="vertical"
      aria-label={t('nav.resizeSidebar')} title={t('nav.resizeSidebar')} onMouseDown={startResize} />
    <div className="sidebar-brand">
      <span>Loopra</span>
      <IconButton label={t('nav.collapseSidebar')} onClick={onClose}><PanelLeft size="1rem" /></IconButton>
    </div>
    {children}
  </SidebarSurface>;
}
