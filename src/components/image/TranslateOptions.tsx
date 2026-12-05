import {useEffect, useMemo, useState} from 'react';
import {Glyph} from '../../components/layout/Illustration';
import {HStack} from '@astryxdesign/core/HStack';
import {Selector} from '@astryxdesign/core/Selector';
import {api} from '../../api';
import {useAuth} from '../../auth';
import {useConfig} from '../../config';
import {EngineSelect} from '../EngineSelect';
import type {Glossary, StyleItem} from '../../types';

export interface ImageOptions {
  from: string;
  to: string;
  model: string;
  /** '' = the account's default engine. Not persisted: a saved id could point at a deleted engine. */
  engineId: string;
  glossaryId: string;
  styleId: string;
}

const KEY = 'yiyi_image_opts';

export function useImageOptions(defaults?: Partial<ImageOptions>) {
  const {models} = useConfig();
  const [opts, setOpts] = useState<ImageOptions>(() => {
    let saved: Partial<ImageOptions> = {};
    try {
      saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    } catch {
      /* ignore corrupt value */
    }
    return {from: 'auto', to: 'zh', model: models[0]?.id ?? '', glossaryId: '', styleId: '', ...saved, engineId: '', ...defaults};
  });
  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify({...opts, glossaryId: '', engineId: ''}));
  }, [opts]);
  return [opts, (p: Partial<ImageOptions>) => setOpts((o) => ({...o, ...p}))] as const;
}

interface Props {
  value: ImageOptions;
  onChange: (p: Partial<ImageOptions>) => void;
  isDisabled?: boolean;
  /** Hide model / glossary / style selectors. */
  languagesOnly?: boolean;
}

export function TranslateOptions({value, onChange, isDisabled, languagesOnly}: Props) {
  const {languages, models, builtinStyles} = useConfig();
  const {user} = useAuth();
  const [glossaries, setGlossaries] = useState<Glossary[]>([]);
  const [styles, setStyles] = useState<StyleItem[]>(builtinStyles);

  useEffect(() => {
    if (!user || languagesOnly) {
      setGlossaries([]);
      setStyles(builtinStyles);
      return;
    }
    let alive = true;
    api.glossaries().then((r) => alive && setGlossaries(r.items), () => {});
    api.styles().then((r) => alive && setStyles(r.items), () => {});
    return () => {
      alive = false;
    };
  }, [user, languagesOnly, builtinStyles]);

  const toOptions = useMemo(() => languages.map((l) => ({value: l.code, label: l.nameZh})), [languages]);
  const fromOptions = useMemo(() => [{value: 'auto', label: '自动识别', description: '仅支持中英文'}, ...toOptions], [toOptions]);

  return (
    <HStack gap={1} wrap="wrap" align="center">
      <Selector label="原文语言" isLabelHidden variant="ghost" size="sm" options={fromOptions} value={value.from} onChange={(v) => v && onChange({from: v})} hasSearch isDisabled={isDisabled} />
      <Glyph name="arrow-right" />
      <Selector label="译文语言" isLabelHidden variant="ghost" size="sm" options={toOptions} value={value.to} onChange={(v) => v && onChange({to: v})} hasSearch isDisabled={isDisabled} />
      {languagesOnly ? null : (
        <>
          <EngineSelect value={value.engineId} onChange={(v) => onChange({engineId: v})} isDisabled={isDisabled} />
          <Selector
            label="翻译模式"
            isLabelHidden
            variant="ghost"
            size="sm"
            options={models.map((m) => ({value: m.id, label: m.name, description: m.description}))}
            value={value.model}
            onChange={(v) => v && onChange({model: v})}
            isDisabled={isDisabled}
          />
          <Selector
            label="术语库"
            isLabelHidden
            variant="ghost"
            size="sm"
            options={[{value: '', label: '不使用术语库'}, ...glossaries.map((g) => ({value: g.id, label: g.name, description: `${g.entryCount} 条`}))]}
            value={value.glossaryId}
            onChange={(v) => onChange({glossaryId: v ?? ''})}
            isDisabled={isDisabled || !user}
            disabledMessage={isDisabled ? undefined : '登录后可使用术语库'}
          />
          <Selector
            label="翻译风格"
            isLabelHidden
            variant="ghost"
            size="sm"
            options={[{value: '', label: '默认风格'}, ...styles.map((s) => ({value: s.id, label: `${s.emoji} ${s.name}`}))]}
            value={value.styleId}
            onChange={(v) => onChange({styleId: v ?? ''})}
            isDisabled={isDisabled}
          />
        </>
      )}
    </HStack>
  );
}
