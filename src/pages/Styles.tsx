import {useMemo, useRef, useState} from 'react';
import {Glyph} from '../components/layout/Illustration';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {Card} from '@astryxdesign/core/Card';
import {Text} from '@astryxdesign/core/Text';
import {Heading} from '@astryxdesign/core/Heading';
import {Button} from '@astryxdesign/core/Button';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {AlertDialog} from '@astryxdesign/core/AlertDialog';
import {DropdownMenu} from '@astryxdesign/core/DropdownMenu';
import {List, ListItem} from '@astryxdesign/core/List';
import {TextInput} from '@astryxdesign/core/TextInput';
import {TextArea} from '@astryxdesign/core/TextArea';
import {Selector} from '@astryxdesign/core/Selector';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {Spinner} from '@astryxdesign/core/Spinner';
import {api} from '../api';
import {useConfig} from '../config';
import {useAuth} from '../auth';
import {useNotify} from '../lib/notice';
import type {StyleItem} from '../types';
import {AuthGate, useErrorToast, PageHeader, errMsg, useLoad} from '../components/account/common';

const EMOJIS = [
  '😀', '😎', '🤓', '😊', '🥰', '🤔', '😂', '🎭', '📚', '📰', '💼', '🎓', '⚖️', '🔬', '💻', '🏛️', '🎮', '🎬', '🎵', '🍜',
  '🌸', '🐉', '⚔️', '🧙', '🚀', '💡', '❤️', '🔥', '🌈', '✨',
];
const PROMPT_EXAMPLES = ['用幽默风趣的口吻翻译', '采用正式的商务书面语,保持礼貌与专业', '译成文言文风格,简练典雅', '保持口语化,像朋友聊天一样自然'];
const NAME_MAX = 12;
const PROMPT_MAX = 500;
const defaultEmoji = '😀';

export default function Styles() {
  return (
    <AuthGate description="登录后可以创建专属翻译风格">
      <StylesInner />
    </AuthGate>
  );
}

function StylesInner() {
  const styles = useLoad(() => api.styles());
  useErrorToast(styles.error, styles.reload);
  const [formFor, setFormFor] = useState<StyleItem | 'new' | null>(null);
  const [delFor, setDelFor] = useState<StyleItem | null>(null);
  const [delBusy, setDelBusy] = useState(false);
  const notify = useNotify();
  const [tryStyleId, setTryStyleId] = useState<string>('');
  const tryRef = useRef<HTMLElement>(null);

  const {builtinStyles} = useConfig();
  const all = styles.data?.items ?? (styles.loading ? [] : builtinStyles);
  const builtin = all.filter((s) => s.builtin);
  const custom = all.filter((s) => !s.builtin);

  const pickForTry = (id: string) => {
    setTryStyleId(id);
    tryRef.current?.scrollIntoView({behavior: 'smooth', block: 'start'});
  };

  const upsert = (item: StyleItem) => {
    const cur = styles.data?.items ?? [];
    styles.setData({items: cur.some((s) => s.id === item.id) ? cur.map((s) => (s.id === item.id ? item : s)) : [...cur, item]});
  };

  const removeStyle = async () => {
    if (!delFor) return;
    setDelBusy(true);
    try {
      await api.deleteStyle(delFor.id);
      styles.setData({items: (styles.data?.items ?? []).filter((s) => s.id !== delFor.id)});
      if (tryStyleId === delFor.id) setTryStyleId('');
      setDelFor(null);
    } catch (e) {
      notify.error(errMsg(e));
    } finally {
      setDelBusy(false);
    }
  };

  const renderRow = (s: StyleItem) => (
    <ListItem
      key={s.id}
      startContent={<Text size="2xl">{s.emoji}</Text>}
      label={s.name}
      description={s.prompt || undefined}
      isSelected={s.id === tryStyleId}
      onClick={() => pickForTry(s.id)}
      endContent={
        s.builtin ? undefined : (
          <DropdownMenu
            hasChevron={false}
            alignment="end"
            renderTrigger={(props) => <IconButton {...props} label="更多操作" variant="ghost" size="sm" icon={<Glyph name="more" />} />}
            items={[
              {label: '编辑', onClick: () => setFormFor(s)},
              {
                label: '删除',
                variant: 'destructive',
                onClick: () => setDelFor(s),
              },
            ]}
          />
        )
      }
    />
  );

  return (
    <VStack gap={5}>
      <PageHeader title="翻译风格" actions={<Button label="新建风格" onClick={() => setFormFor('new')} />} />

      <VStack ref={tryRef}>
        <TryBox styles={all} styleId={tryStyleId} setStyleId={setTryStyleId} />
      </VStack>

      <VStack gap={2}>
        <Heading level={4}>我的风格</Heading>
        {styles.loading && !styles.data ? (
          <Spinner label="加载中" />
        ) : custom.length === 0 ? (
          <EmptyState isCompact title="还没有自定义风格" />
        ) : (
          <List hasDividers>{custom.map(renderRow)}</List>
        )}
      </VStack>

      <VStack gap={2}>
        <Heading level={4}>内置风格</Heading>
        <List hasDividers>{builtin.map(renderRow)}</List>
      </VStack>

      {formFor ? (
        <StyleFormDialog
          initial={formFor === 'new' ? null : formFor}
          onClose={() => setFormFor(null)}
          onSaved={(s) => {
            upsert(s);
            setFormFor(null);
          }}
        />
      ) : null}
      <AlertDialog
        isOpen={!!delFor}
        onOpenChange={(o) => !o && !delBusy && setDelFor(null)}
        title="删除风格"
        description={`确定删除风格「${delFor?.name ?? ''}」吗?`}
        actionLabel="删除"
        cancelLabel="取消"
        isActionLoading={delBusy}
        onAction={removeStyle}
      />
    </VStack>
  );
}

function StyleFormDialog({initial, onClose, onSaved}: {initial: StyleItem | null; onClose: () => void; onSaved: (s: StyleItem) => void}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [emoji, setEmoji] = useState(initial?.emoji ?? defaultEmoji);
  const [prompt, setPrompt] = useState(initial?.prompt ?? '');
  const [busy, setBusy] = useState(false);
  const notify = useNotify();

  const submit = async () => {
    const body = {name: name.trim(), emoji: emoji.trim() || defaultEmoji, prompt: prompt.trim()};
    if (!body.name) return notify.error('请输入风格名称');
    if ([...body.name].length > NAME_MAX) return notify.error(`名称最多 ${NAME_MAX} 个字`);
    if (!body.prompt) return notify.error('请描述希望的翻译风格');
    if ([...body.prompt].length > PROMPT_MAX) return notify.error(`风格描述最多 ${PROMPT_MAX} 个字`);
    setBusy(true);
    try {
      const r = initial ? await api.updateStyle(initial.id, body) : await api.createStyle(body);
      onSaved(r.item);
    } catch (e) {
      notify.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog isOpen onOpenChange={(o) => !o && onClose()} purpose="form" width={560}>
      <DialogHeader title={initial ? '编辑风格' : '新建风格'} onOpenChange={(o) => !o && onClose()} />
      <VStack gap={3} padding={4}>
        <TextInput label="名称" value={name} onChange={setName} placeholder="最多 12 个字" isRequired hasAutoFocus description={`${[...name].length}/${NAME_MAX}`} />
        <VStack gap={2}>
          <Text weight="medium">图标</Text>
          <HStack gap={1} wrap="wrap" role="group" aria-label="选择图标">
            {EMOJIS.map((e) => (
              <Button key={e} label={e} variant={e === emoji ? 'primary' : 'ghost'} size="sm" onClick={() => setEmoji(e)} />
            ))}
          </HStack>
          <TextInput label="自定义图标" isLabelHidden placeholder="或输入任意 emoji" value={emoji} onChange={(v) => setEmoji([...v].slice(0, 2).join(''))} width={160} />
        </VStack>
        <TextArea
          label="风格描述"
          value={prompt}
          onChange={setPrompt}
          rows={5}
          maxLength={PROMPT_MAX}
          isRequired
          placeholder="描述你希望译文呈现的风格"
        />
        <HStack gap={1} wrap="wrap">
          {PROMPT_EXAMPLES.map((p) => (
            <Button key={p} label={p} size="sm" variant="ghost" onClick={() => setPrompt(p)} />
          ))}
        </HStack>
        <HStack justify="end" gap={2}>
          <Button label="取消" variant="ghost" onClick={onClose} />
          <Button label="保存" variant="primary" isLoading={busy} onClick={submit} />
        </HStack>
      </VStack>
    </Dialog>
  );
}

function TryBox({styles, styleId, setStyleId}: {styles: StyleItem[]; styleId: string; setStyleId: (id: string) => void}) {
  const {languages} = useConfig();
  const {requireLogin} = useAuth();
  const [text, setText] = useState('The quick brown fox jumps over the lazy dog, but the dog did not seem to care.');
  const [to, setTo] = useState('zh');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const notify = useNotify();

  const styleOptions = useMemo(
    () => [{value: '', label: '不使用风格'}, ...styles.map((s) => ({value: s.id, label: `${s.emoji} ${s.name}`}))],
    [styles],
  );
  const langOptions = useMemo(() => languages.map((l) => ({value: l.code, label: l.nameZh})), [languages]);

  const run = async () => {
    if (!requireLogin()) return;
    if (!text.trim()) return notify.error('请输入要试译的句子');
    setBusy(true);
    try {
      const r = await api.translate({text, from: 'auto', to, styleId: styleId || undefined});
      setResult(r.translation);
    } catch (e) {
      notify.error(errMsg(e));
      setResult(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <VStack gap={4}>
        <Heading level={3}>试一试</Heading>
        <TextArea label="试译文本" isLabelHidden value={text} onChange={setText} rows={3} maxLength={500} />
        <HStack gap={3} align="end" wrap="wrap">
          <Selector label="风格" options={styleOptions} value={styleId} onChange={setStyleId} width={240} />
          <Selector label="目标语言" options={langOptions} value={to} onChange={setTo} hasSearch width={180} />
          <Button label="试译" variant="primary" isLoading={busy} onClick={run} />
        </HStack>
        {result !== null ? (
          <Card variant="muted">
            <Text display="block" aria-live="polite">
              {result}
            </Text>
          </Card>
        ) : null}
      </VStack>
    </Card>
  );
}
