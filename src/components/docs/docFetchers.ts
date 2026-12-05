import {api} from '../../api';
import type {DocKind, DocRecord} from '../../types';
import {isSubtitleExt} from './labels';

export interface DocQuery {
  q: string;
  page: number;
  pageSize: number;
}
export type DocFetcher = (q: DocQuery) => Promise<{items: DocRecord[]; total: number}>;

export const kindFetcher =
  (kind: DocKind): DocFetcher =>
  (q) =>
    api.docs({kind, q: q.q, page: q.page, pageSize: q.pageSize});

/** Merges several kinds client-side: each kind is fetched up to the requested page, then sorted and sliced. */
export const kindsFetcher =
  (kinds: DocKind[]): DocFetcher =>
  async ({q, page, pageSize}) => {
    const rs = await Promise.all(kinds.map((kind) => api.docs({kind, q, page: 1, pageSize: page * pageSize})));
    const all = rs.flatMap((r) => r.items).sort((a, b) => b.createdAt - a.createdAt);
    return {items: all.slice((page - 1) * pageSize, page * pageSize), total: rs.reduce((n, r) => n + r.total, 0)};
  };

/** Subtitle docs are plain "doc" kind records, so they are filtered by extension after fetching. */
export const subtitleFetcher: DocFetcher = async ({q, page, pageSize}) => {
  const all: DocRecord[] = [];
  for (let p = 1; p <= 10; p++) {
    const r = await api.docs({kind: 'doc', q, page: p, pageSize: 100});
    all.push(...r.items);
    if (all.length >= r.total || r.items.length === 0) break;
  }
  const subs = all.filter((d) => isSubtitleExt(d.ext));
  return {items: subs.slice((page - 1) * pageSize, page * pageSize), total: subs.length};
};
