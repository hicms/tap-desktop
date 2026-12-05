import {HStack} from '@astryxdesign/core/HStack';
import {Glyph} from '../../components/layout/Illustration';
import {Selector} from '@astryxdesign/core/Selector';
import {useConfig} from '../../config';
import {EngineSelect} from '../EngineSelect';
import {NONE} from './labels';
import {COMMON_PREFIX, type DocOptionsState} from './useDocOptions';

interface Props {
  state: DocOptionsState;
  hideFrom?: boolean;
  isDisabled?: boolean;
}

export function DocOptions({state, hideFrom, isDisabled}: Props) {
  const {languages, models} = useConfig();
  const {value, patch, glossaries, common, styles, isLoggedIn} = state;

  const langOptions = languages.map((l) => ({value: l.code, label: l.nameZh}));
  const fromOptions = [{value: 'auto', label: '自动识别'}, ...langOptions];
  const modelOptions = models.map((m) => ({value: m.id, label: m.name, description: m.description}));
  const glossaryOptions = [
    {value: NONE, label: '不使用术语库'},
    ...(glossaries.length
      ? [{type: 'section' as const, title: '我的术语库', options: glossaries.map((g) => ({value: g.id, label: `${g.name}(${g.entryCount} 条)`}))}]
      : []),
    ...(common.length
      ? [{type: 'section' as const, title: '常用术语库', options: common.map((c) => ({value: COMMON_PREFIX + c.id, label: c.nameZh || c.name}))}]
      : []),
  ];
  const styleOptions = [{value: NONE, label: '默认风格'}, ...styles.map((s) => ({value: s.id, label: `${s.emoji} ${s.name}`}))];

  return (
    <HStack gap={1} wrap="wrap" align="center">
      {!hideFrom && (
        <>
          <Selector label="原文语言" isLabelHidden size="sm" variant="ghost" options={fromOptions} value={value.from} onChange={(v) => patch({from: v})} isDisabled={isDisabled} hasSearch />
          <Glyph name="arrow-right" />
        </>
      )}
      <Selector label="目标语言" isLabelHidden size="sm" variant="ghost" options={langOptions} value={value.to} onChange={(v) => patch({to: v})} isDisabled={isDisabled} hasSearch />
      <EngineSelect value={value.engine} onChange={(v) => patch({engine: v})} isDisabled={isDisabled} withIcon />
      <Selector label="翻译模式" isLabelHidden size="sm" variant="ghost" startIcon={<Glyph name="sparkle" />} options={modelOptions} value={value.model} onChange={(v) => patch({model: v})} isDisabled={isDisabled} />
      <Selector
        label="术语库"
        isLabelHidden
        size="sm"
        variant="ghost"
        startIcon={<Glyph name="glossary" />}
        options={glossaryOptions}
        value={value.glossary}
        onChange={(v) => patch({glossary: v})}
        isDisabled={isDisabled || !isLoggedIn}
        disabledMessage={isDisabled ? undefined : '登录后可使用术语库'}
      />
      <Selector label="翻译风格" isLabelHidden size="sm" variant="ghost" startIcon={<Glyph name="sparkle" />} options={styleOptions} value={value.style} onChange={(v) => patch({style: v})} isDisabled={isDisabled} />
    </HStack>
  );
}
