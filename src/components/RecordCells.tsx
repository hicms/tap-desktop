import {Badge} from '@astryxdesign/core/Badge';
import {HStack} from '@astryxdesign/core/HStack';
import {Text} from '@astryxdesign/core/Text';
import {Tooltip} from '@astryxdesign/core/Tooltip';
import {langName, useConfig} from '../config';
import type {DocStatus} from '../types';
import {Glyph, type GlyphName} from './layout/Illustration';
import {STATUS_LABEL, STATUS_VARIANT} from './docs/labels';

/** Shared cells for every record list (documents, links, subtitles, history, favorites): same icon, abbreviation and text size everywhere. */

const STATUS_SHORT: Record<DocStatus, {label: string; glyph: GlyphName}> = {
  queued: {label: '排队', glyph: 'clock'},
  processing: {label: '翻译中', glyph: 'sparkle'},
  done: {label: '完成', glyph: 'check'},
  failed: {label: '失败', glyph: 'close'},
};

/** One-character language tag: 英语 → 英, 中文(繁体) → 繁, 自动识别 → 自动. */
const shortLang = (full: string) => (full === '自动识别' ? '自动' : full.includes('繁') ? '繁' : full.slice(0, 1));

/** Month-day and clock time; the year is added only when it is not the current one. */
export function shortTime(ts: number) {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  const md = `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  return d.getFullYear() === new Date().getFullYear() ? md : `${String(d.getFullYear()).slice(2)}-${md}`;
}

const fullTime = (ts: number) =>
  new Date(ts).toLocaleString('zh-CN', {year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false});

export function LangPair({from, to}: {from: string; to: string}) {
  const {languages} = useConfig();
  const a = langName(languages, from);
  const b = langName(languages, to);
  return (
    <Tooltip content={`${a} → ${b}`}>
      <HStack gap={1} align="center">
        <Text color="secondary">{shortLang(a)}</Text>
        <Glyph name="arrow-right" size={14} />
        <Text color="secondary">{shortLang(b)}</Text>
      </HStack>
    </Tooltip>
  );
}

export function StatusBadge({status}: {status: DocStatus}) {
  const s = STATUS_SHORT[status];
  return (
    <Tooltip content={STATUS_LABEL[status]}>
      <Badge label={s.label} variant={STATUS_VARIANT[status]} icon={<Glyph name={s.glyph} size={14} />} />
    </Tooltip>
  );
}

export function TimeCell({ts}: {ts: number}) {
  return (
    <Tooltip content={fullTime(ts)}>
      <HStack gap={1} align="center">
        <Glyph name="clock" size={14} />
        <Text color="secondary" maxLines={1}>{shortTime(ts)}</Text>
      </HStack>
    </Tooltip>
  );
}
