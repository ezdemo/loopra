import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Provider, Session } from './lib';
import { LoopraClient, configProviders, remoteSession, withChatWorkspace, type CustomAgent, type RemoteConfig, type RemoteSession, type Workspace } from './backend';
import type { SkillConfig, ToolConfig } from './settings-data';
import type { VersionCheck } from './version';

export const VERSION_CHECK_INTERVAL_MS = 5 * 60_000;

export default function useLoopra(server: string, enabled = true) {
  const api = useMemo(() => new LoopraClient(server), [server]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [config, setConfig] = useState<RemoteConfig>();
  const [tools, setTools] = useState<ToolConfig[]>([]);
  const [skills, setSkills] = useState<SkillConfig[]>([]);
  const [prompt, setPrompt] = useState('');
  const [status, setStatus] = useState<'connecting' | 'connected' | 'error'>('connecting');
  const [error, setError] = useState('');
  const [version, setVersion] = useState('');
  const [updateCheck, setUpdateCheck] = useState<VersionCheck>();
  const [ready, setReady] = useState(false);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [agents, setAgents] = useState<CustomAgent[]>([]);
  // 智能体列表失败不拖垮整个连接：保留上一份列表并把错误交给上层提示一次。
  const [agentsError, setAgentsError] = useState('');
  // 标记当前列表真正来自一次成功加载：加载中与失败都不当作"空列表"消费。
  const [agentsLoaded, setAgentsLoaded] = useState(false);
  const providersRevision = useRef(0);
  const agentsRef = useRef<CustomAgent[]>([]);
  agentsRef.current = agents;
  const loadAgents = useCallback(async (signal?: AbortSignal) => {
    try {
      const next = await api.request<CustomAgent[]>('/custom-agents?officePresets=1', 'GET', undefined, signal);
      if (signal?.aborted) return agentsRef.current;
      setAgents(next); setAgentsError(''); setAgentsLoaded(true);
      return next;
    } catch (cause) {
      if (!signal?.aborted) setAgentsError(cause instanceof Error ? cause.message : '加载智能体失败');
      return agentsRef.current;
    }
  }, [api]);
  const refreshProviders = useCallback(async (signal?: AbortSignal) => {
    const revision = ++providersRevision.current;
    const nextConfig = await api.request<RemoteConfig>('/config', 'GET', undefined, signal);
    if (signal?.aborted || revision !== providersRevision.current) return;
    // Refresh the catalog without reapplying global defaults over session/composer settings.
    setProviders(configProviders(nextConfig));
  }, [api]);
  const refreshCapabilities = useCallback(async () => {
    const [nextTools, nextSkills] = await Promise.all([
      api.request<Omit<ToolConfig, 'category'>[]>('/tools'),
      api.request<{ name: string; description: string }[]>('/agent/skills'),
    ]);
    setTools(nextTools.map(tool => ({ ...tool, category: tool.readOnly ? '只读工具' : '写入工具' })));
    setSkills(nextSkills.map(skill => ({ ...skill, id: skill.name, enabled: true })));
  }, [api]);
  const refreshSessions = useCallback(async (projects: Workspace[], signal?: AbortSignal) => {
    const lists = await Promise.all(projects.map(async project => (await api.request<RemoteSession[]>(`/sessions?workspaceHash=${encodeURIComponent(project.hash)}`, 'GET', undefined, signal)).map(item => remoteSession(item, project))));
    if (signal?.aborted) return;
    setSessions(current => lists.flat().map(item => ({ ...item, messages: current.find(old => old.id === item.id)?.messages || [] })));
    setSessionsLoading(false);
  }, [api]);
  const refreshWorkspaces = useCallback(async () => {
    const [projects, agents] = await Promise.all([api.request<Workspace[]>('/workspaces'), loadAgents()]);
    const visible = withChatWorkspace(projects, agents);
    setWorkspaces(visible);
    await refreshSessions(visible);
    return visible;
  }, [api, loadAgents, refreshSessions]);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!enabled) return;
    const revision = ++providersRevision.current;
    setStatus('connecting'); setError(''); setAgentsLoaded(false);
    try {
      const [health, agent, nextConfig, projects, nextAgents] = await Promise.all([
        api.request<{ version: string }>('/system/health', 'GET', undefined, signal),
        api.request<{ ready: boolean }>('/agent/status', 'GET', undefined, signal),
        api.request<RemoteConfig>('/config', 'GET', undefined, signal),
        api.request<Workspace[]>('/workspaces', 'GET', undefined, signal),
        loadAgents(signal),
      ]);
      if (signal?.aborted) return;
      const visibleProjects = withChatWorkspace(projects, nextAgents);
      setVersion(health.version); setReady(agent.ready); setConfig(nextConfig);
      if (revision === providersRevision.current) setProviders(configProviders(nextConfig));
      setWorkspaces(visibleProjects);
      if (agent.ready) {
        await refreshSessions(visibleProjects, signal);
        if (signal?.aborted) return;
        // Tool/skill discovery may scan local directories. The connection and
        // conversations are usable before that optional catalog finishes.
        setStatus('connected');
        const resources = await Promise.allSettled([
          api.request<Omit<ToolConfig, 'category'>[]>('/tools', 'GET', undefined, signal),
          api.request<{ name: string; description: string }[]>('/agent/skills', 'GET', undefined, signal),
          api.request<string>('/loopra-md', 'GET', undefined, signal),
        ]);
        if (signal?.aborted) return;
        if (resources[0].status === 'fulfilled') setTools(resources[0].value.map(tool => ({ ...tool, category: tool.readOnly ? '只读工具' : '写入工具' })));
        if (resources[1].status === 'fulfilled') setSkills(resources[1].value.map(skill => ({ ...skill, id: skill.name, enabled: true })));
        if (resources[2].status === 'fulfilled') setPrompt(resources[2].value);
      } else { setSessions([]); setSessionsLoading(false); setTools([]); setSkills([]); }
      setStatus('connected');
    } catch (cause) { if (signal?.aborted) return; setStatus('error'); setSessionsLoading(false); setReady(false); setError(cause instanceof Error ? cause.message : '连接失败'); }
  }, [api, loadAgents, refreshSessions, enabled]);
  useEffect(() => { const controller = new AbortController(); void refresh(controller.signal); return () => controller.abort(); }, [refresh]);
  useEffect(() => {
    if (status !== 'connected') return;
    const controller = new AbortController();
    const onFocus = () => { void refreshProviders(controller.signal).catch(() => {}); };
    window.addEventListener('focus', onFocus);
    return () => { window.removeEventListener('focus', onFocus); controller.abort(); };
  }, [status, refreshProviders]);
  // 定时任务等后台来源新建的会话没有本地操作触发刷新，靠轮询与窗口聚焦同步列表。
  const workspacesRef = useRef<Workspace[]>([]);
  workspacesRef.current = workspaces;
  useEffect(() => {
    if (status !== 'connected' || !ready) return;
    const controller = new AbortController();
    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      void refreshSessions(workspacesRef.current, controller.signal).catch(() => {});
    };
    const timer = setInterval(tick, 10_000);
    const onFocus = () => tick();
    window.addEventListener('focus', onFocus);
    return () => { clearInterval(timer); window.removeEventListener('focus', onFocus); controller.abort(); };
  }, [status, ready, refreshSessions]);
  useEffect(() => {
    if (status !== 'connected' || !version) { setUpdateCheck(undefined); return undefined; }
    // Keep the startup path responsive when the release host is unreachable:
    // version checking runs after the local service is already marked online.
    const controller = new AbortController();
    const check = () => {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]);
      void api.request<VersionCheck>('/version/check', 'GET', undefined, signal)
        .then(result => { if (!controller.signal.aborted) setUpdateCheck(result); })
        // A temporary network failure must not hide an update we already know about.
        .catch(() => {});
    };
    check();
    const timer = setInterval(check, VERSION_CHECK_INTERVAL_MS);
    return () => { clearInterval(timer); controller.abort(); };
  }, [api, status, version]);
  return { api, sessions, setSessions, sessionsLoading, workspaces, agents, agentsError, agentsLoaded, providers, setProviders, config, tools, skills, prompt, status, ready, error, version, updateCheck, refresh, refreshCapabilities, refreshProviders, refreshSessions, refreshWorkspaces };
}
