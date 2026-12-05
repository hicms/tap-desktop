export interface User {
  id: string;
  nickname: string;
  account: string;
  email: string | null;
  phone: string | null;
  hasPassword: boolean;
  createdAt: number;
}

export interface Language {
  code: string;
  name: string;
  nameZh: string;
}

export interface ModelOption {
  id: string;
  name: string;
  description: string;
}

/** A translation engine the user configured; the API key never comes back from the backend. */
export interface EngineItem {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  hasKey: boolean;
  keyHint: string;
  isDefault: boolean;
  createdAt: number;
}

export interface StyleItem {
  id: string;
  name: string;
  emoji: string;
  prompt: string;
  builtin: boolean;
}

export interface GlossaryCategory {
  id: string;
  name: string;
  nameZh: string;
  from: string;
  to: string;
}

export type HistoryType = 'text' | 'doc' | 'image' | 'graphic' | 'web';

export interface HistoryItem {
  id: string;
  type: HistoryType;
  src: string;
  dst: string;
  from: string;
  to: string;
  model: string;
  refId: string | null;
  createdAt: number;
}

export interface Favorite {
  id: string;
  src: string;
  dst: string;
  from: string;
  to: string;
  createdAt: number;
}

export interface Glossary {
  id: string;
  name: string;
  from: string;
  to: string;
  description: string;
  entryCount: number;
  createdAt: number;
}

export interface GlossaryEntry {
  id: string;
  glossaryId: string;
  src: string;
  dst: string;
  createdAt: number;
}

export type DocKind = 'doc' | 'pdf' | 'web';
export type DocStatus = 'queued' | 'processing' | 'done' | 'failed';

export interface DocRecord {
  id: string;
  kind: DocKind;
  title: string;
  sourceName: string;
  sourceUrl: string | null;
  ext: string;
  from: string;
  to: string;
  model: string;
  engineId: string | null;
  status: DocStatus;
  error: string | null;
  total: number;
  done: number;
  createdAt: number;
  updatedAt: number;
}

export interface Paragraph {
  index: number;
  src: string;
  dst: string;
  meta?: {time?: string} | null;
}

export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
  src: string;
  dst: string;
}

export interface GraphicProject {
  id: string;
  title: string;
  from: string;
  to: string;
  pageCount: number;
  coverUrl: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface GraphicPage {
  id: string;
  projectId: string;
  index: number;
  url: string;
  width: number;
  height: number;
  status: 'pending' | 'done' | 'failed';
  regions: Region[];
}

export interface RecognizedLine {
  text: string;
  /** 0..100 */
  confidence: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OcrResult {
  /** Size of the uploaded image the line boxes refer to. */
  width: number;
  height: number;
  lines: RecognizedLine[];
}

