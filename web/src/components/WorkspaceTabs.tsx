import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { Button } from '@nextui-org/react';
import { Bot, Download, ExternalLink, FileCode2, MessageSquare, RefreshCw, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { LoopraClient } from '../backend';
import { subAgentTabKey, type WorkspaceFile, type WorkspaceTabs as TabsState } from '../workspace-tabs';
import { watchWorkspaceChanges } from '../workspace-events';
import { mediaDisplayName } from '../markdown-media';
import { filePreviewKind, isOfficeDocumentKind } from '../file-preview';
import { resolveDocumentPath } from '../document-path';
import { prepareHtmlPreview } from '../html-preview';
import { errorText, query } from './RemoteControls';
import CodeViewer from './CodeViewer';
import SubAgentView from './SubAgentView';
import FilePreview from './FilePreview';
import Markdown from './Markdown';
import { ImageSourceProvider } from './ChatImage';
import { ImagePreviewProvider } from './ImagePreview';
import { MediaSourceProvider } from './MediaPreview';

// Keep every sandbox restriction enabled: previewed HTML must not run script,
// access the workbench origin, submit forms, or navigate the parent.
const HTML_PREVIEW_SANDBOX = '';

type Props = {
  api: LoopraClient; workspaceHash: string; officeSessionName?: string; state: TabsState; children: ReactNode;
  onSelect: (path: string | null) => void; onClose: (path: string) => void;
  onOpen: (file: WorkspaceFile) => void;
  notify: (message: string) => void; onCloseSubAgent: (subSessionId: string) => void;
};

export default function WorkspaceTabs({ api, workspaceHash, officeSessionName, state, children, onSelect, onClose, onOpen, notify, onCloseSubAgent }: Props) {
  const bar = useRef<HTMLElement>(null);
  const [revision, setRevision] = useState(0);
  const [fileRevisions, setFileRevisions] = useState(new Map<string, number>());
  useEffect(() => watchWorkspaceChanges(workspaceHash, () => setRevision(value => value + 1)), [workspaceHash]);
  useEffect(() => { bar.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [state.active]);
  function navigate(event: KeyboardEvent<HTMLElement>) {
    if (!(event.target as HTMLElement).matches('[role="tab"]') || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const tabs = Array.from(bar.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]') || []);
    const index = tabs.indexOf(event.target as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    tabs[next]?.click(); tabs[next]?.focus();
  }
  function middleClose(event: MouseEvent<HTMLElement>, close?: () => void) {
    if (event.button !== 1) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.type === 'auxclick') close?.();
  }
  const hasTabs = state.files.length + state.agents.length > 0;
  // File paths are project-relative, so the same path in another workspace is
  // another file. Keying the file views by their owner resets them there, which
  // keeps the conversation subtree mounted: a workspace switch must not remount
  // the chat pane, its composer or the home view below it.
  const owner = `${workspaceHash}/${officeSessionName || ''}`;
  return <div className="workspace-center">
    {hasTabs && <nav className="workspace-tabs" ref={bar} role="tablist" aria-label="主页面标签" onKeyDown={navigate}>
      <button type="button" className="workspace-chat-tab" role="tab" id="workspace-chat-tab" aria-controls="workspace-chat-view" aria-selected={state.active === null} tabIndex={state.active === null ? 0 : -1} onClick={() => onSelect(null)} onMouseDown={middleClose} onAuxClick={middleClose}><MessageSquare size={15} />会话</button>
      <div className="workspace-file-tabs" onWheel={event => { if (!event.deltaX && event.deltaY) event.currentTarget.scrollLeft += event.deltaY; }}>{state.files.map((file, index) => <div className="workspace-file-tab" key={file.path} data-active={state.active === file.path} onMouseDown={middleClose} onAuxClick={event => middleClose(event, () => onClose(file.path))}>
        <button type="button" role="tab" id={`workspace-file-tab-${index}`} aria-controls={`workspace-file-view-${index}`} aria-selected={state.active === file.path} tabIndex={state.active === file.path ? 0 : -1} title={file.path} onClick={() => onSelect(file.path)}><FileCode2 size={14} /><span>{file.path.split('/').pop()}</span></button>
        <button type="button" className="workspace-tab-refresh" title="刷新文件" aria-label={`刷新 ${file.path}`} onClick={event => { event.stopPropagation(); setFileRevisions(current => new Map(current).set(file.path, (current.get(file.path) || 0) + 1)); }}><RefreshCw size={13} /></button>
        <button type="button" className="workspace-tab-close" aria-label={`关闭 ${file.path}`} onClick={() => onClose(file.path)}><X size={13} /></button>
      </div>)}
        {state.agents.map((agent, index) => {
          const key = subAgentTabKey(agent.subSessionId);
          return <div className="workspace-file-tab workspace-subagent-tab" key={key} data-active={state.active === key} onMouseDown={middleClose} onAuxClick={event => middleClose(event, () => onCloseSubAgent(agent.subSessionId))}>
            <button type="button" role="tab" id={`workspace-subagent-tab-${index}`} aria-controls={`workspace-subagent-view-${index}`} aria-selected={state.active === key} tabIndex={state.active === key ? 0 : -1} title={agent.label} onClick={() => onSelect(key)}><Bot size={14} /><span>{agent.label}</span></button>
            <button type="button" className="workspace-tab-close" aria-label={`关闭 ${agent.label}`} onClick={() => onCloseSubAgent(agent.subSessionId)}><X size={13} /></button>
          </div>;
        })}
      </div>
    </nav>}
    <div className="workspace-chat-view" id="workspace-chat-view" role={hasTabs ? 'tabpanel' : undefined} aria-labelledby={hasTabs ? 'workspace-chat-tab' : undefined} hidden={state.active !== null}>{children}</div>
    {state.files.map((file, index) => <div className="workspace-file-view" id={`workspace-file-view-${index}`} role="tabpanel" aria-labelledby={`workspace-file-tab-${index}`} hidden={state.active !== file.path} key={`${owner}/${file.path}`}>
      <WorkspaceFileView api={api} workspaceHash={workspaceHash} officeSessionName={officeSessionName} file={file} revision={revision + (fileRevisions.get(file.path) || 0)} active={state.active === file.path} notify={notify} onOpen={onOpen} />
    </div>)}
    {state.agents.map((agent, index) => {
      const key = subAgentTabKey(agent.subSessionId);
      return <div className="workspace-file-view workspace-subagent-view" id={`workspace-subagent-view-${index}`} role="tabpanel" aria-labelledby={`workspace-subagent-tab-${index}`} hidden={state.active !== key} key={key}>
        <SubAgentView api={api} workspaceHash={workspaceHash} sessionName={agent.sessionName} subSessionId={agent.subSessionId} label={agent.label} notify={notify} onOpenFile={path => onOpen({ path, mode: 'content' })} onDiff={path => onOpen({ path, mode: 'content' })} />
      </div>;
    })}
  </div>;
}

type FileData = { content?: string | null; exists?: boolean; message?: string; diff?: string };
function WorkspaceFileView({ api, workspaceHash, officeSessionName, file, revision, active, notify, onOpen }: { api: LoopraClient; workspaceHash: string; officeSessionName?: string; file: WorkspaceFile; revision: number; active: boolean; notify: (message: string) => void; onOpen: (file: WorkspaceFile) => void }) {
  const { t } = useTranslation();
  const officeEndpoint = officeSessionName ? `/sessions/${encodeURIComponent(officeSessionName)}/office-file` : undefined;
  const officeFile = officeEndpoint ? `${officeEndpoint}?${query({ workspaceHash, path: file.path })}` : undefined;
  const previewKind = filePreviewKind(file.path);
  const [state, setState] = useState<{ data?: FileData; loading: boolean; error: string }>({ loading: true, error: '' });
  const [reload, setReload] = useState(0);
  const [gitDiff, setGitDiff] = useState<string>();
  const [viewMode, setViewMode] = useState<'preview' | 'source'>('preview');
  const loadedKey = useRef('');
  useEffect(() => {
    if (previewKind) return;
    setGitDiff(undefined);
    const key = officeFile || `${workspaceHash}/${file.environment || ''}/${file.path}`;
    const sameFile = loadedKey.current === key; loadedKey.current = key;
    const controller = new AbortController();
    setState(current => ({ data: sameFile ? current.data : undefined, loading: true, error: '' }));
    // Worktree tabs go through the environment endpoints; their paths are
    // resolved by the backend from the session, never sent as arbitrary dirs.
    const endpoint = file.environment ? '/git/environment/working-file-content' : '/git/working-file-content';
    const params = file.environment ? { workspaceHash, sessionName: file.environment, path: file.path } : { workspaceHash, path: file.path };
    void api.request<FileData>(officeFile || `${endpoint}?${query(params)}`, 'GET', undefined, controller.signal)
      .then(data => { if (!controller.signal.aborted) setState({ data, loading: false, error: '' }); })
      .catch(cause => { if (!controller.signal.aborted) setState(current => ({ ...current, loading: false, error: errorText(cause) })); });
    // Git can be unavailable or slow; the file preview loads independently.
    const diffEndpoint = file.environment ? '/git/environment/diff-content' : '/git/diff-content';
    if (!officeFile) {
      void api.request<FileData>(`${diffEndpoint}?${query(params)}`, 'GET', undefined, controller.signal)
        .then(data => { if (!controller.signal.aborted) setGitDiff(data.diff); })
        .catch(() => {});
    }
    return () => controller.abort();
  }, [api, workspaceHash, file.environment, file.path, revision, reload, previewKind, officeFile]);

  const readTextFile = useCallback(async (targetPath: string) => {
    const params = file.environment ? { workspaceHash, sessionName: file.environment, path: targetPath } : { workspaceHash, path: targetPath };
    const endpoint = officeEndpoint
      ? `${officeEndpoint}?${query({ workspaceHash, path: targetPath })}`
      : `${file.environment ? '/git/environment/working-file-content' : '/git/working-file-content'}?${query(params)}`;
    try {
      const result = await api.request<FileData>(endpoint, 'GET');
      return typeof result.content === 'string' ? result.content : null;
    } catch {
      return null;
    }
  }, [api, workspaceHash, file.environment, officeEndpoint]);
  const previewAssetUrl = useCallback((targetPath: string) => {
    const params = file.environment ? { workspaceHash, sessionName: file.environment, path: targetPath } : { workspaceHash, path: targetPath };
    const path = officeEndpoint ? `${officeEndpoint}?${query({ workspaceHash, path: targetPath })}&raw=1` : `/files/raw?${query(params)}`;
    return api.assetUrl(path);
  }, [api, workspaceHash, file.environment, officeEndpoint]);

  const data = state.data;
  const deletedFile = !data?.exists && /^@@ -\d+(?:,\d+)? \+0,0 @@/m.test(gitDiff || '');
  const content = data?.exists && typeof data.content === 'string' ? data.content : deletedFile ? '' : null;
  const markdownFile = isMarkdownFile(file.path);
  const htmlFile = isHtmlFile(file.path);
  const showModes = (markdownFile || htmlFile) && content !== null;
  const sessionName = officeSessionName || file.environment;
  const params = query(sessionName ? { workspaceHash, sessionName, path: file.path } : { workspaceHash, path: file.path });
  const assetPath = officeFile ? `${officeFile}&raw=1` : `/files/raw?${params}`;
  const downloadPath = previewKind ? officeFile || assetPath : data?.exists && officeFile;
  const localPath = !file.path.startsWith('/') && !file.path.includes(':') && !file.path.split('/').includes('..');
  const canOpen = localPath && (previewKind || (data?.exists && (markdownFile || htmlFile || /\.(txt|csv)$/i.test(file.path))));
  const toolbar = <header className="workspace-file-toolbar">
    <span className="workspace-file-path" title={file.path}>{file.path}</span>
    {(showModes || canOpen || downloadPath) && <div className="workspace-file-actions">
      {showModes && <div className="workspace-view-modes" role="group" aria-label={t('file.viewMode')}>
        <button type="button" aria-pressed={viewMode === 'preview'} onClick={() => setViewMode('preview')}>{t('file.preview')}</button>
        <button type="button" aria-pressed={viewMode === 'source'} onClick={() => setViewMode('source')}>{t('file.source')}</button>
      </div>}
      {canOpen && <OpenExternalButton key={params} api={api} params={params} notify={notify} />}
      {downloadPath && <a href={api.assetUrl(`${downloadPath}&download=1`)} download={previewKind ? mediaDisplayName(file.path) : true} referrerPolicy="no-referrer"><Download size={13} aria-hidden="true" />{t('media.download')}</a>}
    </div>}
  </header>;

  if (previewKind) {
    return <>
      {toolbar}
      <div className={`workspace-file-body ${isOfficeDocumentKind(previewKind) ? 'is-document' : 'is-media'}`}>
        <FilePreview key={`${assetPath}:${revision}`} kind={previewKind} src={api.assetUrl(assetPath)} fileName={mediaDisplayName(file.path)} revision={revision} />
      </div>
    </>;
  }

  const markdownPreview = markdownFile && content !== null && viewMode === 'preview';
  const htmlPreview = htmlFile && content !== null && viewMode === 'preview';
  const bodyMode = markdownPreview ? 'is-markdown' : htmlPreview ? 'is-html' : 'is-code';
  return <>
    {toolbar}
    <div className={`workspace-file-body ${bodyMode}`}>
      {state.error ? <p className="settings-error" role="alert">{state.error}<button type="button" onClick={() => setReload(value => value + 1)}>重试</button></p> : state.loading && !data ? <p className="panel-empty" role="status">正在读取文件…</p> : content !== null ? markdownPreview ? <MarkdownDocument api={api} workspaceHash={workspaceHash} sessionName={file.environment || ''} path={file.path} content={content} notify={notify} onOpen={onOpen} /> : htmlPreview ? <HtmlPreviewDocument path={file.path} content={content} readText={readTextFile} assetUrl={previewAssetUrl} /> : <CodeViewer path={file.path} content={content} gitDiff={gitDiff} active={active} /> : <p className="panel-empty">{officeFile ? '下载文件后查看' : data?.message || '当前项目中未找到此文件，可能已移动或删除。'}</p>}
    </div>
  </>;
}

function OpenExternalButton({ api, params, notify }: Pick<Props, 'api' | 'notify'> & { params: string }) {
  const { t } = useTranslation();
  const request = useRef<AbortController>();
  const [opening, setOpening] = useState(false);
  useEffect(() => {
    setOpening(false);
    return () => { request.current?.abort(); request.current = undefined; };
  }, [api]);

  async function open() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setOpening(true);
    try {
      await api.request(`/files/open?${params}`, 'POST', undefined, controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) notify(errorText(cause));
    } finally {
      if (request.current === controller) {
        request.current = undefined;
        setOpening(false);
      }
    }
  }

  return <Button size="sm" variant="light" className="workspace-open-external" title={t('file.openDefault')}
    isLoading={opening} onPress={() => void open()} startContent={!opening && <ExternalLink size={13} aria-hidden="true" />}>
    {t('file.openExternal')}
  </Button>;
}

function HtmlPreviewDocument({ path, content, readText, assetUrl }: {
  path: string; content: string;
  readText: (path: string) => Promise<string | null>;
  assetUrl: (path: string) => string;
}) {
  const [documentHtml, setDocumentHtml] = useState<string>();
  useEffect(() => {
    let cancelled = false;
    setDocumentHtml(undefined);
    void prepareHtmlPreview(content, path, { readText, assetUrl })
      .then(prepared => { if (!cancelled) setDocumentHtml(prepared); })
      .catch(() => { if (!cancelled) setDocumentHtml(content); });
    return () => { cancelled = true; };
  }, [content, path, readText, assetUrl]);
  if (documentHtml === undefined) return <p className="panel-empty" role="status">正在准备预览…</p>;
  return <iframe className="workspace-html-preview" title={path} srcDoc={documentHtml} sandbox={HTML_PREVIEW_SANDBOX} referrerPolicy="no-referrer" />;
}

function isMarkdownFile(path: string): boolean {
  return /\.(?:md|markdown)$/i.test(path);
}

function isHtmlFile(path: string): boolean {
  return /\.(?:html?|xhtml)$/i.test(path);
}

function MarkdownDocument({ api, workspaceHash, sessionName, path, content, notify, onOpen }: {
  api: LoopraClient; workspaceHash: string; sessionName: string; path: string; content: string;
  notify: (message: string) => void; onOpen: (file: WorkspaceFile) => void;
}) {
  const resolvePath = useCallback((target: string) => resolveDocumentPath(path, target), [path]);
  const imageSource = useCallback((target: string) => api.assetUrl(`/files/image?${new URLSearchParams({ path: resolvePath(target), workspaceHash, sessionName })}`), [api, workspaceHash, sessionName, resolvePath]);
  const mediaSource = useCallback((target: string) => api.assetUrl(`/files/media?${new URLSearchParams({ path: resolvePath(target), workspaceHash, sessionName })}`), [api, workspaceHash, sessionName, resolvePath]);
  const openLinkedFile = useCallback((target: string) => onOpen({ path: resolvePath(target), mode: 'content' }), [onOpen, resolvePath]);
  return <ImageSourceProvider value={imageSource}><MediaSourceProvider value={mediaSource}><ImagePreviewProvider><div className="workspace-markdown-preview loopra-conversation"><Markdown text={content} notify={notify} onOpenFile={openLinkedFile} includeBareFileLinks /></div></ImagePreviewProvider></MediaSourceProvider></ImageSourceProvider>;
}
