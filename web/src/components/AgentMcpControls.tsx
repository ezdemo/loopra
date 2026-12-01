import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Switch } from '@nextui-org/react';
import { Plug, RefreshCw } from 'lucide-react';
import type { LoopraClient } from '../backend';
import type { ConnectorSessionItem } from '../connectors';
import { ConnectorIcon } from './ConnectorIcon';
import { errorText, query, RemoteState, useRemote } from './RemoteControls';

type McpServerChoice = { name: string; enabled: boolean; source?: 'global' | 'project' | 'connector'; displayName?: string; icon?: string };

export default function AgentMcpControls({ api, agentId, workspaceHash, connected, sessionName, customAgentId, draftOverrides, onDraftToggle, onManage }: {
  api: LoopraClient; agentId: string; workspaceHash: string; connected: boolean;
  sessionName?: string; customAgentId?: string; draftOverrides?: Record<string, boolean>;
  onDraftToggle: (id: string, enabled: boolean) => void; onManage?: () => void;
}) {
  const { t } = useTranslation();
  const external = agentId !== 'native';
  const [revision, setRevision] = useState(0);
  const path = external ? `/agent-engines/mcp?${query({ agentId, workspaceHash })}` : `/connectors/session?${query({ workspaceHash, sessionName, customAgentId })}`;
  const state = useRemote<(ConnectorSessionItem | McpServerChoice)[]>(api, connected && workspaceHash ? path : null, revision);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const request = useRef<AbortController>();
  useEffect(() => {
    setSaving(false); setError(''); setNotice('');
    return () => { request.current?.abort(); request.current = undefined; };
  }, [api, path]);

  async function toggle(id: string, enabled: boolean) {
    if (request.current) return;
    if (!external && !sessionName) { onDraftToggle(id, enabled); return; }
    const controller = new AbortController(); request.current = controller;
    setSaving(true); setError(''); setNotice('');
    try {
      if (external) {
        const result = await api.request<McpServerChoice[]>('/agent-engines/mcp', 'PUT', { agentId, workspaceHash, name: id, enabled }, controller.signal);
        if (!controller.signal.aborted) state.setData(result);
      } else {
        await api.request('/connectors/session', 'PUT', { sessionName, workspaceHash, id, enabled }, controller.signal);
        if (!controller.signal.aborted) state.setData(servers => servers?.map(server => 'id' in server && server.id === id ? { ...server, enabled } : server));
      }
      if (!controller.signal.aborted) setNotice(t('composer.mcpNextTurn'));
    } catch (cause) { if (!controller.signal.aborted) setError(errorText(cause)); }
    finally { if (!controller.signal.aborted) { request.current = undefined; setSaving(false); } }
  }

  return <div className="composer-mcp-controls">
    <RemoteState loading={state.loading} error={state.error} />
    {error && <p className="settings-error" role="alert">{error}</p>}
    {!connected ? <p className="composer-empty">{t('composer.mcpDisconnected')}</p> : !workspaceHash ? <p className="composer-empty">{t('composer.mcpChooseWorkspace')}</p> : <>
      <div className="composer-mcp-list">
        {state.data?.map(server => {
          const connector = 'id' in server ? server : undefined;
          const id = connector?.id ?? server.name;
          const forwardedConnector = 'source' in server && server.source === 'connector';
          const name = 'displayName' in server ? server.displayName || server.name : server.name;
          const unavailable = connector?.allowed === false || connector?.needsReauth;
          const enabled = !unavailable && (connector && !sessionName ? draftOverrides?.[id] ?? server.enabled : server.enabled);
          return <div className="composer-mcp-row" key={id}>
            {(connector || forwardedConnector) && <ConnectorIcon icon={server.icon} fallback={<Plug size="1rem" aria-hidden="true" />} size={18} />}
            <strong title={name}>{name}</strong>
            {connector?.needsReauth && <small>{t('composer.mcpReconnect')}</small>}
            <Switch size="sm" aria-label={t(external ? 'composer.forwardMcpServer' : 'composer.enableMcpServer', { name })} isSelected={enabled} isDisabled={saving || state.loading || unavailable} onValueChange={value => void toggle(id, value)} />
          </div>;
        })}
      </div>
      {!state.loading && !state.error && state.data?.length === 0 && <p className="composer-empty">{t('composer.mcpEmpty')}</p>}
      <div className="popover-footer"><span role="status">{saving ? t('composer.mcpSaving') : notice}</span>
        {(external || state.error) && <Button size="sm" variant="light" isDisabled={saving || state.loading} onPress={() => { setError(''); setNotice(''); setRevision(value => value + 1); }}><RefreshCw size=".875rem" />{t('composer.mcpRefresh')}</Button>}
        {!external && onManage && <Button size="sm" variant="light" onPress={onManage}>{t('composer.manageConnectors')}</Button>}
      </div>
    </>}
  </div>;
}
