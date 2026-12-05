import {Button} from '@astryxdesign/core/Button';
import {Glyph} from '../../components/layout/Illustration';
import {DropdownMenu} from '@astryxdesign/core/DropdownMenu';
import {api} from '../../api';
import type {DocRecord} from '../../types';
import {useToast} from '@astryxdesign/core/Toast';
import {errMsg, isSubtitleExt} from './labels';

interface Props {
  doc: Pick<DocRecord, 'id' | 'ext' | 'status'>;
  size?: 'sm' | 'md';
  variant?: 'ghost' | 'secondary';
  isIconOnly?: boolean;
}

export function DownloadMenu({doc, size = 'sm', variant = 'ghost', isIconOnly}: Props) {
  const showToast = useToast();
  const trigger = {label: '下载', size, variant, icon: <Glyph name="download" />, isIconOnly};
  if (doc.status !== 'done') {
    return <Button {...trigger} isDisabled tooltip="翻译完成后可下载" />;
  }
  const formats: [string, string][] = [
    ['txt', 'TXT'],
    ['md', 'Markdown'],
    ['html', 'HTML'],
    ['docx', 'DOCX'],
  ];
  if (isSubtitleExt(doc.ext)) formats.push(['srt', 'SRT']);
  const section = (title: string, mode: 'translated' | 'bilingual') => ({
    type: 'section' as const,
    title,
    items: formats.map(([fmt, name]) => ({
      label: name,
      onClick: () => api.downloadDoc(doc.id, mode, fmt).catch((e) => showToast({body: errMsg(e), type: 'error'})),
    })),
  });
  return (
    <DropdownMenu
      button={isIconOnly ? {...trigger, tooltip: '下载'} : trigger}
      hasChevron={!isIconOnly}
      items={[section('仅译文', 'translated'), section('双语对照', 'bilingual')]}
    />
  );
}
