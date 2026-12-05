import {useEffect, useMemo} from 'react';
import {HStack} from '@astryxdesign/core/HStack';
import {Selector} from '@astryxdesign/core/Selector';
import {useToast} from '@astryxdesign/core/Toast';
import {api} from '../../api';
import {useAuth} from '../../auth';
import {langName} from '../../config';
import {errorMessage} from '../../lib/format';
import type {Language, ModelOption} from '../../types';
import {EngineSelect} from '../EngineSelect';
import type {useTranslateResources} from './useResources';

const NONE = '__none';

interface Props {
  languages: Language[];
  models: ModelOption[];
  resources: ReturnType<typeof useTranslateResources>;
  multi: boolean;
  model: string;
  onModel: (id: string) => void;
  engineId: string;
  onEngine: (id: string) => void;
  styleId: string;
  onStyle: (id: string) => void;
  glossaryId: string;
  onGlossary: (id: string) => void;
}

/** Model, glossary and style as compact selectors. */
export function ResultHeader({languages, models, resources, multi, model, onModel, engineId, onEngine, styleId, onStyle, glossaryId, onGlossary}: Props) {
  const {user, ready} = useAuth();
  const showToast = useToast();
  const {loaded, glossaries, styles, common} = resources;

  useEffect(() => {
    if (!ready) return;
    if (glossaryId && (!user || (loaded && !glossaries.some((g) => g.id === glossaryId)))) onGlossary('');
    if (styleId && !styles.some((s) => s.id === styleId) && (!user || loaded)) onStyle('');
  }, [ready, user, loaded, glossaries, styles, glossaryId, styleId, onGlossary, onStyle]);

  const modelOptions = models.map((m) => ({value: m.id, label: m.name, description: m.description}));
  const styleOptions = [{value: NONE, label: '不使用'}, ...styles.map((s) => ({value: s.id, label: `${s.emoji} ${s.name}`.trim()}))];
  const glossaryOptions = useMemo(() => {
    const describe = (c: {entryCount: number; from: string; to: string}) => `${c.entryCount} 条 · ${langName(languages, c.from)} → ${langName(languages, c.to)}`;
    const opts: ({value: string; label: string; description?: string} | {type: 'section'; title: string; options: {value: string; label: string; description?: string}[]})[] = [
      {value: NONE, label: '不使用'},
    ];
    if (glossaries.length) opts.push({type: 'section', title: '我的术语库', options: glossaries.map((g) => ({value: g.id, label: g.name, description: describe(g)}))});
    if (common.length) opts.push({type: 'section', title: '常用术语库', options: common.map((c) => ({value: 'common:' + c.id, label: c.nameZh || c.name, description: describe(c)}))});
    return opts;
  }, [glossaries, common, languages]);

  const pickGlossary = async (v: string) => {
    if (v === NONE) return onGlossary('');
    if (!v.startsWith('common:')) return onGlossary(v);
    const c = common.find((x) => 'common:' + x.id === v);
    if (!c) return;
    const existing = glossaries.find((g) => g.name === (c.nameZh || c.name) || g.name === c.name);
    if (existing) return onGlossary(existing.id);
    try {
      const {item} = await api.addCommonGlossary(c.id);
      await resources.reload();
      onGlossary(item.id);
      showToast({body: `已将「${item.name}」加入我的术语库`});
    } catch (e) {
      showToast({body: errorMessage(e), type: 'error'});
    }
  };

  return (
    <>
      <HStack gap={1} align="center">
        <EngineSelect value={engineId} onChange={onEngine} />
        {!multi && <Selector label="翻译模式" isLabelHidden variant="ghost" size="sm" options={modelOptions} value={model} onChange={onModel} />}
        <Selector
          label="术语库"
          isLabelHidden
          variant="ghost"
          size="sm"
          isDisabled={!user}
          disabledMessage="登录后可用"
          options={glossaryOptions}
          value={glossaryId || NONE}
          renderValue={(o) => (o.value === NONE ? '术语库' : o.label)}
          onChange={pickGlossary}
        />
        <Selector
          label="翻译风格"
          isLabelHidden
          variant="ghost"
          size="sm"
          options={styleOptions}
          value={styleId || NONE}
          renderValue={(o) => (o.value === NONE ? '风格' : o.label)}
          onChange={(v) => onStyle(v === NONE ? '' : v)}
        />
      </HStack>
    </>
  );
}
