import {useMemo} from 'react';
import {Selector} from '@astryxdesign/core/Selector';
import {langName} from '../../config';
import type {Language} from '../../types';

interface BaseProps {
  languages: Language[];
  onChange: (code: string) => void;
}

const SEARCH_PROPS = {hasSearch: true, searchPlaceholder: '搜索语言', emptySearchText: '没有匹配的语言'} as const;

export function SourceLanguageSelect({languages, value, detected, onChange}: BaseProps & {value: string; detected: string | null}) {
  const options = useMemo(
    () => [
      {value: 'auto', label: detected ? `自动识别(${langName(languages, detected)})` : '自动识别'},
      {type: 'divider' as const},
      ...languages.map((l) => ({value: l.code, label: l.nameZh})),
    ],
    [languages, detected],
  );
  return <Selector label="源语言" isLabelHidden variant="ghost" size="sm" {...SEARCH_PROPS} options={options} value={value} onChange={onChange} />;
}

export function TargetLanguageSelect({languages, value, onChange}: BaseProps & {value: string}) {
  const options = useMemo(() => languages.map((l) => ({value: l.code, label: l.nameZh})), [languages]);
  return <Selector label="目标语言" isLabelHidden variant="ghost" size="sm" {...SEARCH_PROPS} options={options} value={value} onChange={onChange} />;
}
