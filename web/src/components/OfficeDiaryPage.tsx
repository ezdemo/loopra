import { useMemo, useState } from 'react';
import { Button, Switch } from '@nextui-org/react';
import {
  ArrowRight,
  Check,
  FolderTree,
  MessageSquare,
  Plus,
  RefreshCw,
  Settings2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { LoopraClient } from '../backend';
import type { Provider } from '../lib';
import {
  diaryCareCategoryLabel,
  diaryKindLabel,
  diaryLogActionLabel,
  diaryMoodLabel,
  diaryPaths,
  diaryProfileCategoryLabel,
  formatDiaryTime,
  type DiaryCandidate,
  type DiaryCandidateKind,
  type DiaryCareCategory,
  type DiaryCareItem,
  type DiaryDayPoint,
  type DiaryMoodEntry,
  type DiaryMoodKind,
  type DiaryProfileCategory,
  type DiaryProfileItem,
  type DiarySettings,
  type DiarySnapshot,
  type DiaryTab,
  type DiaryTopicNode,
} from '../office-diary';
import { errorText, RemoteState, useRemote } from './RemoteControls';
import './office-diary.css';

type Props = {
  api: LoopraClient;
  connected: boolean;
  providers: Provider[];
  notify: (message: string) => void;
  onOpenSession?: (workspaceHash: string, sessionName: string) => void;
  onStartCareChat?: (prompt: string) => void;
};

const TABS: { id: DiaryTab; zh: string; en: string }[] = [
  { id: 'overview', zh: '概览', en: 'Overview' },
  { id: 'profile', zh: '用户画像', en: 'Profile' },
  { id: 'tree', zh: '记忆树', en: 'Memory Tree' },
  { id: 'mood', zh: '情绪日记', en: 'Mood Diary' },
  { id: 'consolidation', zh: '记忆沉淀', en: 'Consolidation' },
  { id: 'logs', zh: '整理记录', en: 'Logs' },
  { id: 'conversations', zh: '对话记录', en: 'Conversations' },
  { id: 'care', zh: '主动关心', en: 'Proactive Care' },
  { id: 'settings', zh: '设置', en: 'Settings' },
];

function SevenDayChart({ title, points, variant }: { title: string; points: DiaryDayPoint[]; variant: 'bar' | 'line' }) {
  const width = 420;
  const height = 148;
  const padX = 22;
  const padTop = 18;
  const padBottom = 26;
  const plotW = width - padX * 2;
  const plotH = height - padTop - padBottom;
  const maxVal = Math.max(1, ...points.map(p => p.count));
  const stepX = points.length > 1 ? plotW / (points.length - 1) : plotW;

  const coords = points.map((p, index) => {
    const x = padX + (points.length > 1 ? index * stepX : plotW / 2);
    const ratio = p.count / maxVal;
    const y = padTop + plotH - ratio * plotH;
    return { ...p, x, y };
  });

  const linePath = coords.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(' ');

  return <div className="diary-chart-card">
    <h3 className="diary-chart-title">{title}</h3>
    <svg className="diary-chart-svg" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={title}>
      {[0, 0.5, 1].map(ratio => {
        const y = padTop + plotH * ratio;
        return <line key={ratio} x1={padX} x2={width - padX} y1={y} y2={y} className="diary-chart-grid-line" />;
      })}
      {variant === 'bar'
        ? coords.map(pt => {
          const barW = 20;
          const barH = Math.max(pt.count > 0 ? 4 : 0, padTop + plotH - pt.y);
          return <g key={pt.date}>
            {barH > 0 && <rect x={pt.x - barW / 2} y={padTop + plotH - barH} width={barW} height={barH} rx={3} className="diary-chart-bar" />}
            {pt.count > 0 && <text x={pt.x} y={padTop + plotH - barH - 4} textAnchor="middle" className="diary-chart-label">{pt.count}</text>}
          </g>;
        })
        : <>
          {points.some(p => p.count > 0) && <path d={linePath} className="diary-chart-line" />}
          {coords.map(pt => pt.count > 0 && <g key={pt.date}>
            <circle cx={pt.x} cy={pt.y} r={3.5} className="diary-chart-dot" />
            <text x={pt.x} y={pt.y - 7} textAnchor="middle" className="diary-chart-label">{pt.count}</text>
          </g>)}
        </>}
      {coords.map(pt => (
        <text key={pt.date} x={pt.x} y={height - 6} textAnchor="middle" className="diary-chart-label">{pt.label}</text>
      ))}
    </svg>
  </div>;
}

export default function OfficeDiaryPage({ api, connected, providers, notify, onOpenSession, onStartCareChat }: Props) {
  const { i18n } = useTranslation();
  const english = i18n.language === 'en';
  const [tab, setTab] = useState<DiaryTab>('overview');
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState('');
  const [actionError, setActionError] = useState('');

  // Sub-tab local UI states
  const [candFilter, setCandFilter] = useState<'pending' | 'approved' | 'rejected'>('pending');
  const [selectedTopicId, setSelectedTopicId] = useState<string>('__all__');
  const [addingProfile, setAddingProfile] = useState(false);
  const [profileForm, setProfileForm] = useState<{ category: DiaryProfileCategory; label: string; value: string }>({ category: 'work', label: '', value: '' });
  const [addingTopic, setAddingTopic] = useState(false);
  const [topicForm, setTopicForm] = useState({ name: '', parentId: '', summary: '' });
  const [addingMood, setAddingMood] = useState(false);
  const [moodForm, setMoodForm] = useState<{ date: string; mood: DiaryMoodKind; score: number; summary: string; highlights: string }>({
    date: new Date().toISOString().slice(0, 10), mood: 'focused', score: 4, summary: '', highlights: '',
  });
  const [addingCand, setAddingCand] = useState(false);
  const [candForm, setCandForm] = useState<{ title: string; content: string; kind: DiaryCandidateKind; topic: string }>({
    title: '', content: '', kind: 'work', topic: '',
  });
  const [addingCare, setAddingCare] = useState(false);
  const [careForm, setCareForm] = useState<{ title: string; message: string; category: DiaryCareCategory; suggestedPrompt: string }>({
    title: '', message: '', category: 'followup', suggestedPrompt: '',
  });

  const remote = useRemote<DiarySnapshot>(api, connected ? diaryPaths.snapshot : null, revision, true);
  const snapshot = remote.data;
  const overview = snapshot?.overview;
  const state = snapshot?.state;
  const memories = snapshot?.memories ?? [];

  const availableModels = useMemo(() => {
    const names = new Set<string>();
    for (const p of providers) {
      for (const m of p.models || []) {
        if (m.name) names.add(m.name);
      }
    }
    return Array.from(names);
  }, [providers]);

  const refresh = () => setRevision(v => v + 1);

  async function runAction(key: string, fn: () => Promise<unknown>, successMessage?: string) {
    if (busy) return;
    setBusy(key);
    setActionError('');
    try {
      await fn();
      refresh();
      if (successMessage) notify(successMessage);
    } catch (cause) {
      setActionError(errorText(cause));
    } finally {
      setBusy('');
    }
  }

  async function saveSettings(patch: Partial<DiarySettings>) {
    if (!state) return;
    const next: DiarySettings = { ...state.settings, ...patch };
    await runAction('settings', () => api.request(diaryPaths.settings, 'PUT', next), english ? 'Settings saved' : '设置已保存');
  }

  // Computed data for tabs
  const filteredCandidates = useMemo(
    () => (state?.candidates ?? []).filter(c => c.status === candFilter),
    [state?.candidates, candFilter],
  );

  const memoryById = useMemo(() => new Map(memories.map(m => [m.id, m])), [memories]);

  const selectedTopic = useMemo(
    () => (state?.topics ?? []).find(node => node.id === selectedTopicId),
    [state?.topics, selectedTopicId],
  );

  const visibleTopicMemories = useMemo(() => {
    if (selectedTopicId === '__all__' || !selectedTopic) return memories;
    return selectedTopic.memoryIds.map(id => memoryById.get(id)).filter((m): m is NonNullable<typeof m> => !!m);
  }, [selectedTopicId, selectedTopic, memories, memoryById]);

  const maxTypeCount = useMemo(
    () => Math.max(1, ...(overview?.memoryTypes ?? []).map(item => item.count)),
    [overview?.memoryTypes],
  );

  function tabBadge(id: DiaryTab): number | undefined {
    if (!overview) return undefined;
    if (id === 'consolidation' && overview.stats.pendingCount > 0) return overview.stats.pendingCount;
    if (id === 'care' && overview.stats.unreadCareCount > 0) return overview.stats.unreadCareCount;
    return undefined;
  }

  return <section className="diary-page" aria-label={english ? 'Office Diary' : '办公日记'}>
    <header className="diary-nav-bar">
      <div className="diary-nav-list" role="tablist" aria-label={english ? 'Office Diary sections' : '办公日记导航'}>
        {TABS.map(item => {
          const badge = tabBadge(item.id);
          return <button key={item.id} type="button" role="tab" className="diary-nav-tab"
            aria-selected={tab === item.id} onClick={() => setTab(item.id)}>
            <span>{english ? item.en : item.zh}</span>
            {badge !== undefined && <span className="diary-nav-badge">{badge}</span>}
          </button>;
        })}
      </div>
    </header>

    <div className="diary-inner">
      <RemoteState loading={!snapshot && remote.loading} error={remote.error} />
      {actionError && <div className="diary-error" role="alert">{actionError}</div>}

      {snapshot && overview && state && <>
        {/* 1. 概览 */}
        {tab === 'overview' && <>
          <div className="diary-stat-grid">
            <button type="button" className="diary-stat-card" onClick={() => setTab('tree')}>
              <span className="diary-stat-label">{english ? 'Long-term Memories' : '长期记忆'}</span>
              <strong className="diary-stat-value">{overview.stats.longTermCount}</strong>
            </button>
            <button type="button" className="diary-stat-card" onClick={() => setTab('tree')}>
              <span className="diary-stat-label">{english ? 'Key Topics' : '关键主题'}</span>
              <strong className="diary-stat-value">{overview.stats.topicCount}</strong>
            </button>
            <button type="button" className="diary-stat-card" onClick={() => setTab('conversations')}>
              <span className="diary-stat-label">{english ? 'Conversation Memories' : '对话记忆'}</span>
              <strong className="diary-stat-value">{overview.stats.conversationCount}</strong>
            </button>
            <button type="button" className="diary-stat-card" onClick={() => { setCandFilter('pending'); setTab('consolidation'); }}>
              <span className="diary-stat-label">{english ? 'Pending' : '待处理'}</span>
              <strong className="diary-stat-value">{overview.stats.pendingCount}</strong>
            </button>
          </div>

          <section className="diary-overview-panel">
            <div className="diary-overview-head">
              <div>
                <h2>{english ? 'Memory Overview' : '记忆概览'}</h2>
                <p className="diary-overview-sub">
                  {english
                    ? 'Quickly see what the agent remembers and whether memory processing is healthy.'
                    : '快速了解 Agent 记住了什么，以及记忆处理是否正常。'}
                </p>
              </div>
              <div className="diary-btn-group">
                <Button size="sm" variant="bordered" startContent={<Settings2 size=".875rem" />} onPress={() => setTab('settings')}>
                  {english ? 'Settings' : '设置'}
                </Button>
                <Button size="sm" variant="bordered" startContent={<RefreshCw size=".875rem" />} isLoading={remote.loading} onPress={refresh}>
                  {english ? 'Refresh' : '刷新'}
                </Button>
                <Button size="sm" variant="bordered" isLoading={busy === 'migrate'}
                  onPress={() => void runAction('migrate', () => api.request(diaryPaths.migrate, 'POST'), english ? 'Memories migrated' : '已完成记忆迁移')}>
                  {english ? 'Migrate Memories' : '迁移记忆'}
                </Button>
              </div>
            </div>

            <div className="diary-status-line">
              <span className="diary-status-dot" data-running={overview.running} aria-hidden="true" />
              <span>{overview.running ? (english ? 'Memory active' : '记忆运行中') : (english ? 'Memory paused' : '记忆已暂停')}</span>
            </div>
            <p className="diary-status-desc">
              {english
                ? `Captured ${overview.stats.conversationCount} conversation memories. Distillation runs automatically after idle sessions, and initial memories usually appear after a few turns.`
                : `已捕获 ${overview.stats.conversationCount} 条对话记忆。记忆提炼会在会话空闲后自动运行，首批记忆通常在几轮对话后出现。`}
            </p>

            <div className="diary-quick-links">
              <button type="button" className="diary-quick-pill" onClick={() => setTab('conversations')}>
                <span>{english ? 'Conversation Memories' : '对话记忆'}</span>
                <ArrowRight size=".875rem" aria-hidden="true" />
              </button>
              <button type="button" className="diary-quick-pill" onClick={() => { setCandFilter('pending'); setTab('consolidation'); }}>
                <span>{english ? `${overview.stats.pendingCount} pending` : `${overview.stats.pendingCount} 条待沉淀`}</span>
                <ArrowRight size=".875rem" aria-hidden="true" />
              </button>
              <button type="button" className="diary-quick-pill" onClick={() => { setCandFilter('approved'); setTab('consolidation'); }}>
                <span>{english ? `${overview.stats.consolidatedCount} consolidated` : `${overview.stats.consolidatedCount} 条已沉淀记忆`}</span>
                <ArrowRight size=".875rem" aria-hidden="true" />
              </button>
              {overview.stats.conversationCount > 0 && <button type="button" className="diary-quick-pill"
                disabled={busy === 'consolidate'}
                onClick={() => void runAction('consolidate', () => api.request(diaryPaths.consolidate, 'POST'), english ? 'Consolidation finished' : '记忆提炼已完成')}>
                <Sparkles size=".875rem" aria-hidden="true" />
                <span>{busy === 'consolidate' ? (english ? 'Distilling…' : '正在提炼…') : (english ? 'Distill Now' : '立即提炼')}</span>
              </button>}
            </div>
          </section>

          <div className="diary-charts-grid">
            <SevenDayChart title={english ? 'Last 7 Days Conversation Turns' : '近 7 天对话轮次'} points={overview.dailyTurns} variant="bar" />
            <SevenDayChart title={english ? 'Last 7 Days Memory Growth' : '近 7 天记忆增长'} points={overview.dailyMemoryGrowth} variant="line" />
          </div>

          <section className="diary-types-section">
            <div className="diary-section-head">
              <h2>{english ? 'Memory Types' : '记忆类型'}</h2>
            </div>
            {overview.memoryTypes.length === 0 ? <div className="diary-types-empty">
              {english ? 'No memory type data yet' : '暂无记忆类型数据'}
            </div> : <div className="diary-type-bars">
              {overview.memoryTypes.map(item => (
                <div key={item.kind} className="diary-type-row">
                  <span className="diary-type-name">{diaryKindLabel(item.kind, english)}</span>
                  <div className="diary-type-track">
                    <div className="diary-type-fill" style={{ width: `${Math.max(6, (item.count / maxTypeCount) * 100)}%` }} />
                  </div>
                  <span className="diary-type-count">{item.count}</span>
                </div>
              ))}
            </div>}
          </section>
        </>}

        {/* 2. 用户画像 */}
        {tab === 'profile' && <>
          <div className="diary-section-head">
            <h2>{english ? 'User Profile' : '用户画像'}</h2>
            <div className="diary-btn-group">
              <Button size="sm" variant="bordered" startContent={<Plus size=".875rem" />} onPress={() => setAddingProfile(v => !v)}>
                {english ? 'Add Trait' : '添加画像'}
              </Button>
            </div>
          </div>

          {addingProfile && <form className="diary-form" onSubmit={e => {
            e.preventDefault();
            if (!profileForm.label.trim() || !profileForm.value.trim()) return;
            void runAction('save-profile', async () => {
              await api.request<DiaryProfileItem>(diaryPaths.profile(), 'POST', profileForm);
              setProfileForm({ category: 'work', label: '', value: '' });
              setAddingProfile(false);
            }, english ? 'Profile saved' : '画像已保存');
          }}>
            <div className="diary-form-row">
              <label className="diary-field">
                <span>{english ? 'Category' : '维度'}</span>
                <select className="diary-select" value={profileForm.category} onChange={e => setProfileForm(f => ({ ...f, category: e.target.value as DiaryProfileCategory }))}>
                  {(['identity', 'work', 'preference', 'goal', 'style', 'habit'] as DiaryProfileCategory[]).map(cat => (
                    <option key={cat} value={cat}>{diaryProfileCategoryLabel(cat, english)}</option>
                  ))}
                </select>
              </label>
              <label className="diary-field">
                <span>{english ? 'Label' : '标签'}</span>
                <input className="diary-input" value={profileForm.label} maxLength={60} required placeholder={english ? 'e.g. Role' : '例如：岗位 / 写作风格'} onChange={e => setProfileForm(f => ({ ...f, label: e.target.value }))} />
              </label>
            </div>
            <label className="diary-field">
              <span>{english ? 'Description' : '特征描述'}</span>
              <textarea className="diary-textarea" value={profileForm.value} maxLength={400} required placeholder={english ? 'Describe this trait' : '例如：偏好结论先行、短表格呈现重点'} onChange={e => setProfileForm(f => ({ ...f, value: e.target.value }))} />
            </label>
            <div className="diary-btn-group">
              <Button size="sm" type="submit" color="primary" isLoading={busy === 'save-profile'}>{english ? 'Save' : '保存'}</Button>
              <Button size="sm" variant="light" onPress={() => setAddingProfile(false)}>{english ? 'Cancel' : '取消'}</Button>
            </div>
          </form>}

          {state.profile.length === 0 ? <div className="diary-empty">
            {english ? 'No profile traits yet. Traits are extracted after conversations or can be added manually.' : '暂无用户画像。对话提炼后会自动形成画像，也可以手动添加。'}
          </div> : <div className="diary-card-grid">
            {state.profile.map(item => (
              <article key={item.id} className="diary-card">
                <div className="diary-card-head">
                  <span className="diary-tag">{diaryProfileCategoryLabel(item.category, english)}</span>
                  <Button isIconOnly size="sm" variant="light" aria-label={english ? 'Delete' : '删除'}
                    onPress={() => void runAction(`del-profile-${item.id}`, () => api.request(diaryPaths.profile(item.id), 'DELETE'))}>
                    <Trash2 size=".8125rem" />
                  </Button>
                </div>
                <h3 className="diary-card-title">{item.label}</h3>
                <p className="diary-card-body">{item.value}</p>
                <div className="diary-card-meta">
                  <span>{item.source === 'user' ? (english ? 'Manual' : '手动维护') : (english ? 'Auto-extracted' : '自动提炼')}</span>
                  <span>·</span>
                  <span>{formatDiaryTime(item.updatedAt)}</span>
                </div>
              </article>
            ))}
          </div>}
        </>}

        {/* 3. 记忆树 */}
        {tab === 'tree' && <>
          <div className="diary-section-head">
            <h2>{english ? 'Memory Tree' : '记忆树'}</h2>
            <div className="diary-btn-group">
              <Button size="sm" variant="bordered" isLoading={busy === 'migrate'}
                onPress={() => void runAction('migrate', () => api.request(diaryPaths.migrate, 'POST'), english ? 'Synced global memories' : '已同步全局长期记忆')}>
                {english ? 'Sync Global Memories' : '同步全局记忆'}
              </Button>
              <Button size="sm" variant="bordered" startContent={<Plus size=".875rem" />} onPress={() => setAddingTopic(v => !v)}>
                {english ? 'New Topic' : '新建主题'}
              </Button>
            </div>
          </div>

          {addingTopic && <form className="diary-form" onSubmit={e => {
            e.preventDefault();
            if (!topicForm.name.trim()) return;
            void runAction('save-topic', async () => {
              await api.request<DiaryTopicNode>(diaryPaths.topics(), 'POST', topicForm);
              setTopicForm({ name: '', parentId: '', summary: '' });
              setAddingTopic(false);
            }, english ? 'Topic created' : '主题已创建');
          }}>
            <div className="diary-form-row">
              <label className="diary-field">
                <span>{english ? 'Topic Name' : '主题名称'}</span>
                <input className="diary-input" value={topicForm.name} maxLength={60} required placeholder={english ? 'e.g. Q4 Planning' : '例如：产品规划 / 常用工具'} onChange={e => setTopicForm(f => ({ ...f, name: e.target.value }))} />
              </label>
              <label className="diary-field">
                <span>{english ? 'Parent Topic (optional)' : '上级主题（可选）'}</span>
                <select className="diary-select" value={topicForm.parentId} onChange={e => setTopicForm(f => ({ ...f, parentId: e.target.value }))}>
                  <option value="">{english ? 'Root' : '根主题'}</option>
                  {state.topics.map(node => <option key={node.id} value={node.id}>{node.name}</option>)}
                </select>
              </label>
            </div>
            <label className="diary-field">
              <span>{english ? 'Summary' : '说明'}</span>
              <input className="diary-input" value={topicForm.summary} maxLength={240} onChange={e => setTopicForm(f => ({ ...f, summary: e.target.value }))} />
            </label>
            <div className="diary-btn-group">
              <Button size="sm" type="submit" color="primary" isLoading={busy === 'save-topic'}>{english ? 'Create' : '创建'}</Button>
              <Button size="sm" variant="light" onPress={() => setAddingTopic(false)}>{english ? 'Cancel' : '取消'}</Button>
            </div>
          </form>}

          <div className="diary-tree-layout">
            <aside className="diary-tree-sidebar" aria-label={english ? 'Topics' : '主题目录'}>
              <button type="button" className="diary-tree-node" aria-selected={selectedTopicId === '__all__'} onClick={() => setSelectedTopicId('__all__')}>
                <span className="diary-tree-node-name"><FolderTree size=".875rem" />{english ? 'All Memories' : '全部长期记忆'}</span>
                <span className="diary-nav-badge">{memories.length}</span>
              </button>
              {state.topics.map(node => (
                <div key={node.id} style={{ display: 'flex', alignItems: 'center', gap: '.25rem', paddingLeft: node.parentId ? '1rem' : 0 }}>
                  <button type="button" className="diary-tree-node" aria-selected={selectedTopicId === node.id} onClick={() => setSelectedTopicId(node.id)}>
                    <span className="diary-tree-node-name">{node.name}</span>
                    <span className="diary-nav-badge">{node.memoryIds.length}</span>
                  </button>
                  <Button isIconOnly size="sm" variant="light" aria-label={english ? 'Delete topic' : '删除主题'}
                    onPress={() => void runAction(`del-topic-${node.id}`, async () => {
                      await api.request(diaryPaths.topics(node.id), 'DELETE');
                      if (selectedTopicId === node.id) setSelectedTopicId('__all__');
                    })}>
                    <Trash2 size=".75rem" />
                  </Button>
                </div>
              ))}
            </aside>

            <div className="diary-card-list">
              {selectedTopic?.summary && <p className="diary-status-desc">{selectedTopic.summary}</p>}
              {visibleTopicMemories.length === 0 ? <div className="diary-empty">
                {english ? 'No long-term memories under this topic yet.' : '当前主题下暂无长期记忆，可先在「记忆沉淀」确认入库或点击「同步全局记忆」。'}
              </div> : visibleTopicMemories.map(mem => (
                <article key={mem.id} className="diary-card">
                  <div className="diary-card-head">
                    <h3 className="diary-card-title">{mem.title}</h3>
                    <span className="diary-tag">{diaryKindLabel(mem.kind, english)}</span>
                  </div>
                  <p className="diary-card-body">{mem.content}</p>
                  <div className="diary-card-meta">
                    <span>{mem.source === 'agent' ? 'Agent' : (english ? 'User' : '用户')}</span>
                    <span>·</span>
                    <span>{formatDiaryTime(mem.updatedAt)}</span>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </>}

        {/* 4. 情绪日记 */}
        {tab === 'mood' && <>
          <div className="diary-section-head">
            <h2>{english ? 'Mood Diary' : '情绪日记'}</h2>
            <Button size="sm" variant="bordered" startContent={<Plus size=".875rem" />} onPress={() => setAddingMood(v => !v)}>
              {english ? 'Log Mood' : '记录情绪'}
            </Button>
          </div>

          {addingMood && <form className="diary-form" onSubmit={e => {
            e.preventDefault();
            if (!moodForm.summary.trim()) return;
            void runAction('save-mood', async () => {
              await api.request<DiaryMoodEntry>(diaryPaths.moods(), 'POST', {
                date: moodForm.date,
                mood: moodForm.mood,
                score: moodForm.score,
                summary: moodForm.summary.trim(),
                highlights: moodForm.highlights.split(/[，,、\n]/).map(s => s.trim()).filter(Boolean),
              });
              setMoodForm({ date: new Date().toISOString().slice(0, 10), mood: 'focused', score: 4, summary: '', highlights: '' });
              setAddingMood(false);
            }, english ? 'Mood logged' : '情绪日记已保存');
          }}>
            <div className="diary-form-row">
              <label className="diary-field">
                <span>{english ? 'Date' : '日期'}</span>
                <input type="date" className="diary-input" value={moodForm.date} onChange={e => setMoodForm(f => ({ ...f, date: e.target.value }))} />
              </label>
              <label className="diary-field">
                <span>{english ? 'Mood' : '状态'}</span>
                <select className="diary-select" value={moodForm.mood} onChange={e => setMoodForm(f => ({ ...f, mood: e.target.value as DiaryMoodKind }))}>
                  {(['calm', 'focused', 'happy', 'tired', 'stressed', 'anxious'] as DiaryMoodKind[]).map(m => (
                    <option key={m} value={m}>{diaryMoodLabel(m, english)}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="diary-field">
              <span>{english ? `Energy Score (${moodForm.score}/5)` : `能量评分（${moodForm.score}/5）`}</span>
              <input type="range" min={1} max={5} value={moodForm.score} onChange={e => setMoodForm(f => ({ ...f, score: Number(e.target.value) }))} />
            </label>
            <label className="diary-field">
              <span>{english ? 'Summary' : '今日状态与记录'}</span>
              <textarea className="diary-textarea" value={moodForm.summary} required placeholder={english ? 'How did work go today?' : '记录今天的工作节奏、心情或收获'} onChange={e => setMoodForm(f => ({ ...f, summary: e.target.value }))} />
            </label>
            <label className="diary-field">
              <span>{english ? 'Highlights (comma separated)' : '今日亮点（逗号分隔，可选）'}</span>
              <input className="diary-input" value={moodForm.highlights} onChange={e => setMoodForm(f => ({ ...f, highlights: e.target.value }))} />
            </label>
            <div className="diary-btn-group">
              <Button size="sm" type="submit" color="primary" isLoading={busy === 'save-mood'}>{english ? 'Save' : '保存'}</Button>
              <Button size="sm" variant="light" onPress={() => setAddingMood(false)}>{english ? 'Cancel' : '取消'}</Button>
            </div>
          </form>}

          {state.moods.length === 0 ? <div className="diary-empty">
            {english ? 'No mood entries yet.' : '暂无情绪日记。提炼对话后会自动生成今日状态，也可以随时手动记录。'}
          </div> : <div className="diary-card-list">
            {state.moods.map(item => (
              <article key={item.id} className="diary-card">
                <div className="diary-card-head">
                  <div className="diary-btn-group">
                    <strong className="diary-card-title">{item.date}</strong>
                    <span className="diary-tag">{diaryMoodLabel(item.mood, english)} · {item.score}/5</span>
                  </div>
                  <Button isIconOnly size="sm" variant="light" aria-label={english ? 'Delete' : '删除'}
                    onPress={() => void runAction(`del-mood-${item.id}`, () => api.request(diaryPaths.moods(item.id), 'DELETE'))}>
                    <Trash2 size=".8125rem" />
                  </Button>
                </div>
                <p className="diary-card-body">{item.summary}</p>
                {item.highlights.length > 0 && <div className="diary-card-meta">
                  {item.highlights.map((h, i) => <span key={i} className="diary-tag">{h}</span>)}
                </div>}
              </article>
            ))}
          </div>}
        </>}

        {/* 5. 记忆沉淀 */}
        {tab === 'consolidation' && <>
          <div className="diary-section-head">
            <h2>{english ? 'Memory Consolidation' : '记忆沉淀'}</h2>
            <div className="diary-btn-group">
              <Button size="sm" variant="bordered" startContent={<Sparkles size=".875rem" />} isLoading={busy === 'consolidate'}
                onPress={() => void runAction('consolidate', () => api.request(diaryPaths.consolidate, 'POST'), english ? 'Consolidation finished' : '记忆提炼已完成')}>
                {english ? 'Distill Now' : '立即提炼'}
              </Button>
              <Button size="sm" variant="bordered" startContent={<Plus size=".875rem" />} onPress={() => setAddingCand(v => !v)}>
                {english ? 'Add Candidate' : '手动添加'}
              </Button>
            </div>
          </div>

          <div className="diary-filter-row" role="group" aria-label={english ? 'Filter candidates' : '筛选候选记忆'}>
            {([
              { id: 'pending', zh: `待处理 (${overview.stats.pendingCount})`, en: `Pending (${overview.stats.pendingCount})` },
              { id: 'approved', zh: `已沉淀 (${overview.stats.consolidatedCount})`, en: `Consolidated (${overview.stats.consolidatedCount})` },
              { id: 'rejected', zh: '已忽略', en: 'Ignored' },
            ] as const).map(f => (
              <button key={f.id} type="button" className="diary-filter-pill" aria-pressed={candFilter === f.id} onClick={() => setCandFilter(f.id)}>
                {english ? f.en : f.zh}
              </button>
            ))}
          </div>

          {addingCand && <form className="diary-form" onSubmit={e => {
            e.preventDefault();
            if (!candForm.title.trim() || !candForm.content.trim()) return;
            void runAction('add-cand', async () => {
              await api.request<DiaryCandidate>(diaryPaths.candidates(), 'POST', candForm);
              setCandForm({ title: '', content: '', kind: 'work', topic: '' });
              setAddingCand(false);
              setCandFilter('pending');
            }, english ? 'Candidate added' : '已添加到待沉淀列表');
          }}>
            <div className="diary-form-row">
              <label className="diary-field">
                <span>{english ? 'Title' : '标题'}</span>
                <input className="diary-input" value={candForm.title} maxLength={120} required onChange={e => setCandForm(f => ({ ...f, title: e.target.value }))} />
              </label>
              <label className="diary-field">
                <span>{english ? 'Type' : '类型'}</span>
                <select className="diary-select" value={candForm.kind} onChange={e => setCandForm(f => ({ ...f, kind: e.target.value as DiaryCandidateKind }))}>
                  {(['work', 'fact', 'preference', 'goal', 'habit', 'environment', 'relationship'] as DiaryCandidateKind[]).map(k => (
                    <option key={k} value={k}>{diaryKindLabel(k, english)}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="diary-field">
              <span>{english ? 'Topic' : '归属主题'}</span>
              <input className="diary-input" value={candForm.topic} placeholder={english ? 'Optional topic name' : '可选，例如：工作项目'} onChange={e => setCandForm(f => ({ ...f, topic: e.target.value }))} />
            </label>
            <label className="diary-field">
              <span>{english ? 'Content' : '内容'}</span>
              <textarea className="diary-textarea" value={candForm.content} required onChange={e => setCandForm(f => ({ ...f, content: e.target.value }))} />
            </label>
            <div className="diary-btn-group">
              <Button size="sm" type="submit" color="primary" isLoading={busy === 'add-cand'}>{english ? 'Save' : '保存'}</Button>
              <Button size="sm" variant="light" onPress={() => setAddingCand(false)}>{english ? 'Cancel' : '取消'}</Button>
            </div>
          </form>}

          {filteredCandidates.length === 0 ? <div className="diary-empty">
            {english ? 'No candidates in this view.' : '当前分类下暂无候选记忆。'}
          </div> : <div className="diary-card-list">
            {filteredCandidates.map(cand => (
              <article key={cand.id} className="diary-card">
                <div className="diary-card-head">
                  <h3 className="diary-card-title">{cand.title}</h3>
                  <div className="diary-btn-group">
                    <span className="diary-tag">{diaryKindLabel(cand.kind, english)}</span>
                    {cand.topic && <span className="diary-tag">{cand.topic}</span>}
                  </div>
                </div>
                <p className="diary-card-body">{cand.content}</p>
                <div className="diary-card-meta">
                  {cand.sourceExpert && <span>{cand.sourceExpert}</span>}
                  <span>{formatDiaryTime(cand.updatedAt)}</span>
                </div>
                <div className="diary-card-actions">
                  {cand.status === 'pending' && <>
                    <Button size="sm" variant="flat" startContent={<Check size=".8125rem" />} isLoading={busy === `approve-${cand.id}`}
                      onPress={() => void runAction(`approve-${cand.id}`, () => api.request(diaryPaths.approveCandidate(cand.id), 'POST'), english ? 'Saved to long-term memory' : '已沉淀到长期记忆')}>
                      {english ? 'Consolidate' : '沉淀入库'}
                    </Button>
                    <Button size="sm" variant="light" startContent={<X size=".8125rem" />} isLoading={busy === `reject-${cand.id}`}
                      onPress={() => void runAction(`reject-${cand.id}`, () => api.request(diaryPaths.rejectCandidate(cand.id), 'POST'))}>
                      {english ? 'Ignore' : '忽略'}
                    </Button>
                  </>}
                  <Button size="sm" variant="light" color="danger" startContent={<Trash2 size=".8125rem" />}
                    onPress={() => void runAction(`del-cand-${cand.id}`, () => api.request(diaryPaths.candidates(cand.id), 'DELETE'))}>
                    {english ? 'Delete' : '删除'}
                  </Button>
                </div>
              </article>
            ))}
          </div>}
        </>}

        {/* 6. 整理记录 */}
        {tab === 'logs' && <>
          <div className="diary-section-head">
            <h2>{english ? 'Organization Logs' : '整理记录'}</h2>
            <Button size="sm" variant="bordered" startContent={<RefreshCw size=".875rem" />} isLoading={remote.loading} onPress={refresh}>
              {english ? 'Refresh' : '刷新'}
            </Button>
          </div>
          {state.logs.length === 0 ? <div className="diary-empty">
            {english ? 'No organization logs yet.' : '暂无整理记录。'}
          </div> : <div className="diary-card-list">
            {state.logs.map(log => (
              <article key={log.id} className="diary-card">
                <div className="diary-card-head">
                  <div className="diary-btn-group">
                    <span className="diary-tag">{diaryLogActionLabel(log.action, english)}</span>
                    <span className="diary-tag">{log.trigger === 'auto' ? (english ? 'Auto' : '自动') : (english ? 'Manual' : '手动')}</span>
                  </div>
                  <span className="diary-card-meta">{formatDiaryTime(log.createdAt)}</span>
                </div>
                <p className="diary-card-body">{log.summary}</p>
                {log.detail && <p className="diary-status-desc">{log.detail}</p>}
              </article>
            ))}
          </div>}
        </>}

        {/* 7. 对话记录 */}
        {tab === 'conversations' && <>
          <div className="diary-section-head">
            <h2>{english ? 'Conversation Records' : '对话记录'}</h2>
            <Button size="sm" variant="bordered" startContent={<Sparkles size=".875rem" />} isLoading={busy === 'consolidate'}
              onPress={() => void runAction('consolidate', () => api.request(diaryPaths.consolidate, 'POST'), english ? 'Distilled conversations' : '已完成对话提炼')}>
              {english ? 'Distill Captured' : '提炼未整理对话'}
            </Button>
          </div>
          {state.conversations.length === 0 ? <div className="diary-empty">
            {english ? 'No captured office conversations yet. Start chatting in Office Mode and turns will appear here automatically.' : '暂无捕获的对话记录。在办公模式进行对话后会自动记录到这里。'}
          </div> : <div className="diary-card-list">
            {state.conversations.map(conv => (
              <article key={conv.id} className="diary-card">
                <div className="diary-card-head">
                  <h3 className="diary-card-title">{conv.title || conv.sessionName}</h3>
                  <div className="diary-btn-group">
                    {conv.expertName && <span className="diary-tag">{conv.expertName}</span>}
                    <span className="diary-tag">{conv.status === 'consolidated' ? (english ? 'Consolidated' : '已提炼') : (english ? 'Captured' : '已捕获')}</span>
                  </div>
                </div>
                <p className="diary-card-body">{conv.userSnippet || conv.summary}</p>
                {conv.assistantSnippet && <p className="diary-status-desc">{conv.assistantSnippet}</p>}
                <div className="diary-card-meta">
                  <span>{conv.date}</span>
                  <span>·</span>
                  <span>{english ? `${conv.turns} turns` : `${conv.turns} 轮对话`}</span>
                  <span>·</span>
                  <span>{formatDiaryTime(conv.updatedAt)}</span>
                </div>
                <div className="diary-card-actions">
                  {onOpenSession && conv.workspaceHash && conv.sessionName && (
                    <Button size="sm" variant="flat" startContent={<MessageSquare size=".8125rem" />}
                      onPress={() => onOpenSession(conv.workspaceHash, conv.sessionName)}>
                      {english ? 'Open Chat' : '打开会话'}
                    </Button>
                  )}
                  <Button size="sm" variant="light" color="danger" startContent={<Trash2 size=".8125rem" />}
                    onPress={() => void runAction(`del-conv-${conv.id}`, () => api.request(diaryPaths.conversation(conv.id), 'DELETE'))}>
                    {english ? 'Delete' : '删除'}
                  </Button>
                </div>
              </article>
            ))}
          </div>}
        </>}

        {/* 8. 主动关心 */}
        {tab === 'care' && <>
          <div className="diary-section-head">
            <h2>{english ? 'Proactive Care' : '主动关心'}</h2>
            <div className="diary-btn-group">
              <Button size="sm" variant="bordered" startContent={<Sparkles size=".875rem" />} isLoading={busy === 'gen-care'}
                onPress={() => void runAction('gen-care', () => api.request(diaryPaths.generateCare, 'POST'), english ? 'Generated care suggestion' : '已生成一条主动关心')}>
                {english ? 'Generate Now' : '生成关心建议'}
              </Button>
              <Button size="sm" variant="bordered" startContent={<Plus size=".875rem" />} onPress={() => setAddingCare(v => !v)}>
                {english ? 'Add Reminder' : '新建提醒'}
              </Button>
            </div>
          </div>

          {addingCare && <form className="diary-form" onSubmit={e => {
            e.preventDefault();
            if (!careForm.title.trim() || !careForm.message.trim()) return;
            void runAction('add-care', async () => {
              await api.request<DiaryCareItem>(diaryPaths.care(), 'POST', careForm);
              setCareForm({ title: '', message: '', category: 'followup', suggestedPrompt: '' });
              setAddingCare(false);
            }, english ? 'Reminder added' : '提醒已创建');
          }}>
            <div className="diary-form-row">
              <label className="diary-field">
                <span>{english ? 'Title' : '标题'}</span>
                <input className="diary-input" value={careForm.title} maxLength={80} required onChange={e => setCareForm(f => ({ ...f, title: e.target.value }))} />
              </label>
              <label className="diary-field">
                <span>{english ? 'Category' : '分类'}</span>
                <select className="diary-select" value={careForm.category} onChange={e => setCareForm(f => ({ ...f, category: e.target.value as DiaryCareCategory }))}>
                  {(['followup', 'wellbeing', 'milestone', 'reminder'] as DiaryCareCategory[]).map(c => (
                    <option key={c} value={c}>{diaryCareCategoryLabel(c, english)}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="diary-field">
              <span>{english ? 'Message' : '提醒内容'}</span>
              <textarea className="diary-textarea" value={careForm.message} required onChange={e => setCareForm(f => ({ ...f, message: e.target.value }))} />
            </label>
            <label className="diary-field">
              <span>{english ? 'Suggested Chat Prompt (optional)' : '建议续聊提示词（可选）'}</span>
              <input className="diary-input" value={careForm.suggestedPrompt} onChange={e => setCareForm(f => ({ ...f, suggestedPrompt: e.target.value }))} />
            </label>
            <div className="diary-btn-group">
              <Button size="sm" type="submit" color="primary" isLoading={busy === 'add-care'}>{english ? 'Save' : '保存'}</Button>
              <Button size="sm" variant="light" onPress={() => setAddingCare(false)}>{english ? 'Cancel' : '取消'}</Button>
            </div>
          </form>}

          {state.careItems.length === 0 ? <div className="diary-empty">
            {english ? 'No proactive care items yet. Click "Generate Now" to create one based on your recent work.' : '暂无主动关心提醒。点击「生成关心建议」即可结合近期办公进展生成跟进提醒。'}
          </div> : <div className="diary-card-list">
            {state.careItems.map(item => (
              <article key={item.id} className={`diary-card${item.status === 'unread' ? ' diary-card-soft' : ''}`}>
                <div className="diary-card-head">
                  <h3 className="diary-card-title">{item.title}</h3>
                  <div className="diary-btn-group">
                    <span className="diary-tag">{diaryCareCategoryLabel(item.category, english)}</span>
                    {item.status === 'unread' && <span className="diary-tag">{english ? 'Unread' : '未读'}</span>}
                  </div>
                </div>
                <p className="diary-card-body">{item.message}</p>
                {item.reason && <p className="diary-status-desc">{english ? `Basis: ${item.reason}` : `依据：${item.reason}`}</p>}
                <div className="diary-card-meta"><span>{formatDiaryTime(item.createdAt)}</span></div>
                <div className="diary-card-actions">
                  {onStartCareChat && item.suggestedPrompt && (
                    <Button size="sm" variant="flat" startContent={<MessageSquare size=".8125rem" />}
                      onPress={() => {
                        void api.request(diaryPaths.care(item.id), 'PUT', { status: 'acted' }).then(refresh);
                        onStartCareChat(item.suggestedPrompt);
                      }}>
                      {english ? 'Start Chat' : '去聊聊'}
                    </Button>
                  )}
                  {item.status === 'unread' && (
                    <Button size="sm" variant="light" startContent={<Check size=".8125rem" />}
                      onPress={() => void runAction(`read-care-${item.id}`, () => api.request(diaryPaths.care(item.id), 'PUT', { status: 'read' }))}>
                      {english ? 'Mark Read' : '标记已读'}
                    </Button>
                  )}
                  {item.status !== 'dismissed' && (
                    <Button size="sm" variant="light"
                      onPress={() => void runAction(`dismiss-care-${item.id}`, () => api.request(diaryPaths.care(item.id), 'PUT', { status: 'dismissed' }))}>
                      {english ? 'Dismiss' : '忽略'}
                    </Button>
                  )}
                  <Button size="sm" variant="light" color="danger" startContent={<Trash2 size=".8125rem" />}
                    onPress={() => void runAction(`del-care-${item.id}`, () => api.request(diaryPaths.care(item.id), 'DELETE'))}>
                    {english ? 'Delete' : '删除'}
                  </Button>
                </div>
              </article>
            ))}
          </div>}
        </>}

        {/* 9. 设置 */}
        {tab === 'settings' && <>
          <div className="diary-section-head">
            <h2>{english ? 'Office Diary Settings' : '办公日记设置'}</h2>
          </div>

          <div className="diary-settings-list">
            <div className="diary-setting-row">
              <div className="diary-setting-info">
                <span className="diary-setting-title">{english ? 'Enable Office Diary' : '启用办公日记'}</span>
                <span className="diary-setting-desc">{english ? 'Capture office conversations and organize long-term memories.' : '在办公模式中持续记录对话记忆、画像与情绪状态。'}</span>
              </div>
              <Switch size="sm" aria-label={english ? 'Enable Office Diary' : '启用办公日记'} isSelected={state.settings.enabled} onValueChange={enabled => void saveSettings({ enabled })} />
            </div>

            <div className="diary-setting-row">
              <div className="diary-setting-info">
                <span className="diary-setting-title">{english ? 'Auto Capture Conversations' : '自动捕获对话记忆'}</span>
                <span className="diary-setting-desc">{english ? 'Record each completed office turn automatically.' : '办公模式每轮对话结束后自动捕获摘要与轮次统计。'}</span>
              </div>
              <Switch size="sm" aria-label={english ? 'Auto Capture Conversations' : '自动捕获对话记忆'} isSelected={state.settings.autoCapture} isDisabled={!state.settings.enabled} onValueChange={autoCapture => void saveSettings({ autoCapture })} />
            </div>

            <div className="diary-setting-row">
              <div className="diary-setting-info">
                <span className="diary-setting-title">{english ? 'Auto Distill When Idle' : '会话空闲自动提炼'}</span>
                <span className="diary-setting-desc">{english ? 'Distill captured turns into candidates, profile traits, and mood diary after idle delay.' : '对话结束后在空闲期自动提炼候选记忆、画像和情绪日记。'}</span>
              </div>
              <Switch size="sm" aria-label={english ? 'Auto Distill When Idle' : '会话空闲自动提炼'} isSelected={state.settings.autoConsolidate} isDisabled={!state.settings.enabled} onValueChange={autoConsolidate => void saveSettings({ autoConsolidate })} />
            </div>

            <div className="diary-setting-row">
              <div className="diary-setting-info">
                <span className="diary-setting-title">{english ? 'Idle Delay (seconds)' : '空闲触发等待（秒）'}</span>
                <span className="diary-setting-desc">{english ? 'Wait time after a turn completes before automatic distillation.' : '对话结束后等待多少秒触发自动提炼（10–3600 秒）。'}</span>
              </div>
              <input type="number" className="diary-input" style={{ width: '6.5rem' }} min={10} max={3600}
                defaultValue={state.settings.idleSeconds}
                onBlur={e => {
                  const val = Math.max(10, Math.min(3600, Number(e.target.value) || 180));
                  if (val !== state.settings.idleSeconds) void saveSettings({ idleSeconds: val });
                }} />
            </div>

            <div className="diary-setting-row">
              <div className="diary-setting-info">
                <span className="diary-setting-title">{english ? 'Distillation Model' : '提炼模型'}</span>
                <span className="diary-setting-desc">{english ? 'Leave blank to use Loopra tool model or default chat model.' : '留空时默认优先使用工具模型或当前默认模型。'}</span>
              </div>
              <select className="diary-select" style={{ width: '14rem' }} value={state.settings.model}
                onChange={e => void saveSettings({ model: e.target.value })}>
                <option value="">{english ? 'Auto (Tool / Default model)' : '自动（工具模型 / 默认模型）'}</option>
                {availableModels.map(name => <option key={name} value={name}>{name}</option>)}
              </select>
            </div>

            <div className="diary-setting-row">
              <div className="diary-setting-info">
                <span className="diary-setting-title">{english ? 'Proactive Care' : '主动关心'}</span>
                <span className="diary-setting-desc">{english ? 'Surface gentle follow-up reminders in Office Diary and Office Home.' : '在办公日记页和办公首页轻提示工作跟进与关怀建议。'}</span>
              </div>
              <Switch size="sm" aria-label={english ? 'Proactive Care' : '主动关心'} isSelected={state.settings.proactiveCareEnabled} isDisabled={!state.settings.enabled} onValueChange={proactiveCareEnabled => void saveSettings({ proactiveCareEnabled })} />
            </div>
          </div>

          <div className="diary-btn-group">
            <Button size="sm" variant="bordered" startContent={<Sparkles size=".875rem" />} isLoading={busy === 'consolidate'}
              onPress={() => void runAction('consolidate', () => api.request(diaryPaths.consolidate, 'POST'), english ? 'Distillation completed' : '已执行一次记忆提炼')}>
              {english ? 'Run Distillation Now' : '立即执行记忆提炼'}
            </Button>
            <Button size="sm" variant="bordered" isLoading={busy === 'migrate'}
              onPress={() => void runAction('migrate', () => api.request(diaryPaths.migrate, 'POST'), english ? 'Global memories migrated' : '已同步迁移全局长期记忆')}>
              {english ? 'Migrate Global Memories' : '迁移现有全局记忆'}
            </Button>
          </div>
        </>}
      </>}
    </div>
  </section>;
}
