import type { ChatBlock } from './chat';

export type KnowledgeSettings = {
  enabled: boolean;
  backend: 'local' | 'remote';
  channelId: string;
  model: string;
  chunkSize: number;
  chunkOverlap: number;
  topK: number;
  contextBudget: number;
};
export type KnowledgeBaseInput = { name: string; description: string; defaultOpen: boolean };
export type KnowledgeBase = KnowledgeBaseInput & { id: string; documents: number; ready: number };
export type KnowledgeOverview = { settings: KnowledgeSettings; usable: boolean; bases: KnowledgeBase[] };
export type KnowledgeLocalModels = { supported: boolean; models: { id: string; bytes: number; installed: boolean }[] };
export const knowledgeLocalModelsPath = '/knowledge/local-models';
export type KnowledgeDocument = {
  id: string;
  name: string;
  size: number;
  status: 'pending' | 'indexing' | 'ready' | 'failed' | 'stale';
  chunkCount: number;
  error?: string;
};
export type KnowledgeHit = {
  baseId: string;
  base: string;
  documentId: string;
  document: string;
  chunk: number;
  text: string;
  score: number;
};

export const knowledgePath = '/knowledge';
export const knowledgeBasePath = (id: string) => `${knowledgePath}/bases/${encodeURIComponent(id)}`;
export const knowledgeDocumentPath = (base: string, doc: string) => `${knowledgeBasePath(base)}/documents/${encodeURIComponent(doc)}`;

export function messageKnowledgeSources(blocks: readonly ChatBlock[]): KnowledgeHit[] {
  const sources = new Map<string, KnowledgeHit>();
  for (const block of blocks) {
    if (block.type !== 'tool_call' || block.name !== 'search_knowledge' || block.status !== '成功' || !block.result) continue;
    try {
      const result = JSON.parse(block.result) as { sources?: unknown } | null;
      if (!Array.isArray(result?.sources)) continue;
      for (const source of result.sources) {
        if (!source || typeof source.baseId !== 'string' || typeof source.documentId !== 'string'
          || typeof source.base !== 'string' || typeof source.document !== 'string' || typeof source.text !== 'string'
          || !Number.isSafeInteger(source.chunk) || source.chunk < 1 || !Number.isFinite(source.score)) continue;
        sources.set(JSON.stringify([source.baseId, source.documentId, source.chunk]), source);
      }
    } catch { /* Older or incomplete tool results may not contain source data. */ }
  }
  return [...sources.values()];
}
