import type { MemoryEntry } from './memory';

export type DiaryTab =
  | 'overview'
  | 'profile'
  | 'tree'
  | 'mood'
  | 'consolidation'
  | 'logs'
  | 'conversations'
  | 'care'
  | 'settings';

export type DiarySettings = {
  enabled: boolean;
  autoCapture: boolean;
  autoConsolidate: boolean;
  idleSeconds: number;
  model: string;
  proactiveCareEnabled: boolean;
  careIntervalHours: number;
};

export type DiaryConversation = {
  id: string;
  sessionName: string;
  workspaceHash: string;
  expertName: string;
  title: string;
  summary: string;
  userSnippet: string;
  assistantSnippet: string;
  turns: number;
  status: 'captured' | 'consolidated' | 'ignored';
  date: string;
  createdAt: string;
  updatedAt: string;
};

export type DiaryCandidateKind =
  | 'fact'
  | 'preference'
  | 'environment'
  | 'work'
  | 'goal'
  | 'habit'
  | 'relationship';

export type DiaryCandidate = {
  id: string;
  title: string;
  content: string;
  kind: DiaryCandidateKind;
  topic: string;
  confidence: number;
  sourceSession: string;
  sourceExpert: string;
  status: 'pending' | 'approved' | 'rejected';
  memoryId?: string;
  createdAt: string;
  updatedAt: string;
};

export type DiaryTopicNode = {
  id: string;
  name: string;
  parentId?: string;
  summary: string;
  memoryIds: string[];
  updatedAt: string;
};

export type DiaryProfileCategory = 'identity' | 'work' | 'preference' | 'goal' | 'style' | 'habit';

export type DiaryProfileItem = {
  id: string;
  category: DiaryProfileCategory;
  label: string;
  value: string;
  confidence: number;
  source: string;
  updatedAt: string;
};

export type DiaryMoodKind = 'calm' | 'focused' | 'happy' | 'tired' | 'stressed' | 'anxious';

export type DiaryMoodEntry = {
  id: string;
  date: string;
  mood: DiaryMoodKind;
  score: number;
  summary: string;
  triggers: string[];
  highlights: string[];
  sourceSession?: string;
  createdAt: string;
  updatedAt: string;
};

export type DiaryLogEntry = {
  id: string;
  action: string;
  trigger: string;
  summary: string;
  detail?: string;
  createdCount: number;
  updatedCount: number;
  status: string;
  error?: string;
  createdAt: string;
};

export type DiaryCareCategory = 'followup' | 'wellbeing' | 'milestone' | 'reminder';
export type DiaryCareStatus = 'unread' | 'read' | 'dismissed' | 'acted';

export type DiaryCareItem = {
  id: string;
  title: string;
  message: string;
  category: DiaryCareCategory;
  reason: string;
  suggestedPrompt: string;
  status: DiaryCareStatus;
  createdAt: string;
  updatedAt: string;
};

export type DiaryDayPoint = {
  date: string;
  label: string;
  count: number;
};

export type DiaryTypeCount = {
  kind: string;
  count: number;
};

export type DiaryOverview = {
  stats: {
    longTermCount: number;
    topicCount: number;
    conversationCount: number;
    pendingCount: number;
    consolidatedCount: number;
    unreadCareCount: number;
  };
  running: boolean;
  enabled: boolean;
  lastConsolidatedAt?: string;
  dailyTurns: DiaryDayPoint[];
  dailyMemoryGrowth: DiaryDayPoint[];
  memoryTypes: DiaryTypeCount[];
  recentCare: DiaryCareItem[];
};

export type DiaryState = {
  version: number;
  settings: DiarySettings;
  conversations: DiaryConversation[];
  candidates: DiaryCandidate[];
  topics: DiaryTopicNode[];
  profile: DiaryProfileItem[];
  moods: DiaryMoodEntry[];
  logs: DiaryLogEntry[];
  careItems: DiaryCareItem[];
  dailyTurns: Record<string, number>;
  lastConsolidatedAt?: string;
  lastMigratedAt?: string;
};

export type DiarySnapshot = {
  overview: DiaryOverview;
  state: DiaryState;
  memories: MemoryEntry[];
};

export const diaryPaths = {
  overview: '/office-diary/overview',
  snapshot: '/office-diary/snapshot',
  consolidate: '/office-diary/consolidate',
  migrate: '/office-diary/migrate',
  settings: '/office-diary/settings',
  profile: (id?: string) => (id ? `/office-diary/profile/${encodeURIComponent(id)}` : '/office-diary/profile'),
  topics: (id?: string) => (id ? `/office-diary/topics/${encodeURIComponent(id)}` : '/office-diary/topics'),
  moods: (id?: string) => (id ? `/office-diary/moods/${encodeURIComponent(id)}` : '/office-diary/moods'),
  candidates: (id?: string) => (id ? `/office-diary/candidates/${encodeURIComponent(id)}` : '/office-diary/candidates'),
  approveCandidate: (id: string) => `/office-diary/candidates/${encodeURIComponent(id)}/approve`,
  rejectCandidate: (id: string) => `/office-diary/candidates/${encodeURIComponent(id)}/reject`,
  conversation: (id: string) => `/office-diary/conversations/${encodeURIComponent(id)}`,
  care: (id?: string) => (id ? `/office-diary/care/${encodeURIComponent(id)}` : '/office-diary/care'),
  generateCare: '/office-diary/care/generate',
};

export function diaryKindLabel(kind: string, english: boolean): string {
  const zh: Record<string, string> = {
    fact: '背景与事实',
    preference: '个人偏好',
    environment: '工具与环境',
    work: '工作项目',
    goal: '目标计划',
    habit: '行为习惯',
    relationship: '协作人脉',
  };
  const en: Record<string, string> = {
    fact: 'Fact',
    preference: 'Preference',
    environment: 'Environment',
    work: 'Work',
    goal: 'Goal',
    habit: 'Habit',
    relationship: 'Relationship',
  };
  return (english ? en[kind] : zh[kind]) || kind;
}

export function diaryProfileCategoryLabel(cat: string, english: boolean): string {
  const zh: Record<string, string> = {
    identity: '身份角色',
    work: '工作领域',
    preference: '工作偏好',
    goal: '当前目标',
    style: '沟通风格',
    habit: '日常习惯',
  };
  const en: Record<string, string> = {
    identity: 'Identity',
    work: 'Work',
    preference: 'Preference',
    goal: 'Goals',
    style: 'Style',
    habit: 'Habits',
  };
  return (english ? en[cat] : zh[cat]) || cat;
}

export function diaryMoodLabel(mood: string, english: boolean): string {
  const zh: Record<string, string> = {
    calm: '平稳',
    focused: '专注',
    happy: '愉悦',
    tired: '疲惫',
    stressed: '有压力',
    anxious: '焦虑',
  };
  const en: Record<string, string> = {
    calm: 'Calm',
    focused: 'Focused',
    happy: 'Happy',
    tired: 'Tired',
    stressed: 'Stressed',
    anxious: 'Anxious',
  };
  return (english ? en[mood] : zh[mood]) || mood;
}

export function diaryCareCategoryLabel(cat: string, english: boolean): string {
  const zh: Record<string, string> = {
    followup: '进度跟进',
    wellbeing: '状态关怀',
    milestone: '里程碑',
    reminder: '待办提醒',
  };
  const en: Record<string, string> = {
    followup: 'Follow-up',
    wellbeing: 'Wellbeing',
    milestone: 'Milestone',
    reminder: 'Reminder',
  };
  return (english ? en[cat] : zh[cat]) || cat;
}

export function diaryLogActionLabel(action: string, english: boolean): string {
  const zh: Record<string, string> = {
    capture: '对话捕获',
    consolidate: '记忆提炼',
    migrate: '记忆迁移',
    approve: '沉淀入库',
    reject: '忽略候选',
    care: '主动关心',
    mood: '情绪记录',
    profile: '画像更新',
  };
  const en: Record<string, string> = {
    capture: 'Capture',
    consolidate: 'Consolidate',
    migrate: 'Migrate',
    approve: 'Approve',
    reject: 'Ignore',
    care: 'Care',
    mood: 'Mood',
    profile: 'Profile',
  };
  return (english ? en[action] : zh[action]) || action;
}

export function formatDiaryTime(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
