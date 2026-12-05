import {useState} from 'react';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {Heading} from '@astryxdesign/core/Heading';
import {Text} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Badge} from '@astryxdesign/core/Badge';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {AlertDialog} from '@astryxdesign/core/AlertDialog';
import {DropdownMenu} from '@astryxdesign/core/DropdownMenu';
import {List, ListItem} from '@astryxdesign/core/List';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Switch} from '@astryxdesign/core/Switch';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {api} from '../../api';
import {useEngines} from '../../engines';
import {useNotify} from '../../lib/notice';
import type {EngineItem} from '../../types';
import {Glyph} from '../layout/Illustration';
import {errMsg} from './common';

const MAX_ENGINES = 10;

export function EnginesSection() {
  const {engines, loaded, reload} = useEngines();
  const notify = useNotify();
  const [formFor, setFormFor] = useState<EngineItem | 'new' | null>(null);
  const [delFor, setDelFor] = useState<EngineItem | null>(null);
  const [delBusy, setDelBusy] = useState(false);

  const refresh = () => reload().catch((e) => notify.error(errMsg(e)));

  const remove = async () => {
    if (!delFor) return;
    setDelBusy(true);
    try {
      await api.deleteEngine(delFor.id);
      await refresh();
      setDelFor(null);
    } catch (e) {
      notify.error(errMsg(e));
    } finally {
      setDelBusy(false);
    }
  };

  const makeDefault = async (e: EngineItem) => {
    try {
      await api.updateEngine(e.id, {name: e.name, baseUrl: e.baseUrl, model: e.model, isDefault: true});
      await refresh();
    } catch (err) {
      notify.error(errMsg(err));
    }
  };

  return (
    <VStack gap={3} maxWidth={640}>
      <VStack gap={1}>
        <Heading level={4}>翻译引擎</Heading>
        <Text color="secondary">可添加多个兼容 OpenAI 接口的翻译服务,翻译时选择使用哪一个。API Key 只保存在本机。</Text>
      </VStack>
      <HStack>
        <Button label="添加引擎" isDisabled={engines.length >= MAX_ENGINES} onClick={() => setFormFor('new')} />
      </HStack>
      {loaded && engines.length === 0 ? (
        <EmptyState isCompact title="还没有翻译引擎" description="添加一个引擎后才能翻译文本、文档和图片。" />
      ) : (
        <List hasDividers>
          {engines.map((e) => (
            <ListItem
              key={e.id}
              label={e.name}
              description={`${e.model} · ${e.baseUrl}`}
              startContent={e.isDefault ? <Badge label="默认" /> : undefined}
              endContent={
                <DropdownMenu
                  hasChevron={false}
                  alignment="end"
                  renderTrigger={(props) => <IconButton {...props} label="更多操作" variant="ghost" size="sm" icon={<Glyph name="more" />} />}
                  items={[
                    {label: '编辑', onClick: () => setFormFor(e)},
                    ...(e.isDefault ? [] : [{label: '设为默认', onClick: () => void makeDefault(e)}]),
                    {label: '删除', variant: 'destructive' as const, onClick: () => setDelFor(e)},
                  ]}
                />
              }
            />
          ))}
        </List>
      )}
      {formFor ? (
        <EngineFormDialog
          initial={formFor === 'new' ? null : formFor}
          isFirst={engines.length === 0}
          onClose={() => setFormFor(null)}
          onSaved={async () => {
            await refresh();
            setFormFor(null);
          }}
        />
      ) : null}
      <AlertDialog
        isOpen={!!delFor}
        onOpenChange={(o) => !o && !delBusy && setDelFor(null)}
        title="删除引擎"
        description={`确定删除引擎「${delFor?.name ?? ''}」吗?使用它的文档重新翻译时将改用默认引擎。`}
        actionLabel="删除"
        cancelLabel="取消"
        isActionLoading={delBusy}
        onAction={remove}
      />
    </VStack>
  );
}

interface FormProps {
  initial: EngineItem | null;
  isFirst: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

function EngineFormDialog({initial, isFirst, onClose, onSaved}: FormProps) {
  const [name, setName] = useState(initial?.name ?? '');
  const [baseUrl, setBaseUrl] = useState(initial?.baseUrl ?? '');
  const [model, setModel] = useState(initial?.model ?? '');
  const [apiKey, setApiKey] = useState('');
  const [isDefault, setIsDefault] = useState(initial?.isDefault ?? false);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const notify = useNotify();

  const body = () => ({name: name.trim(), baseUrl: baseUrl.trim(), model: model.trim(), apiKey: apiKey.trim() || undefined});
  const missing = () => (!body().name ? '请输入引擎名称' : !body().baseUrl ? '请输入接口地址' : !body().model ? '请输入模型名称' : null);

  const test = async () => {
    const problem = missing();
    if (problem) return notify.error(problem);
    setTesting(true);
    try {
      const {name: _name, ...rest} = body();
      const r = await api.testEngine({id: initial?.id, ...rest});
      notify.info(`连接成功,试译 "Hello" → ${r.sample}`);
    } catch (e) {
      notify.error(`连接失败:${errMsg(e)}`);
    } finally {
      setTesting(false);
    }
  };

  const submit = async () => {
    const problem = missing();
    if (problem) return notify.error(problem);
    setBusy(true);
    try {
      const payload = {...body(), isDefault: isDefault || undefined};
      if (initial) await api.updateEngine(initial.id, payload);
      else await api.createEngine(payload);
      await onSaved();
    } catch (e) {
      notify.error(errMsg(e));
      setBusy(false);
    }
  };

  return (
    <Dialog isOpen onOpenChange={(o) => !o && !busy && onClose()} purpose="form" width={560}>
      <DialogHeader title={initial ? '编辑引擎' : '添加引擎'} onOpenChange={(o) => !o && !busy && onClose()} />
      <VStack gap={3} padding={4}>
        <TextInput label="名称" value={name} onChange={setName} placeholder="例如:我的翻译服务" isRequired hasAutoFocus />
        <TextInput label="接口地址" value={baseUrl} onChange={setBaseUrl} placeholder="https://example.com/v1" isRequired description="兼容 OpenAI 的接口根地址,会向其下的 /chat/completions 发送请求" />
        <TextInput label="模型名称" value={model} onChange={setModel} placeholder="例如:gpt-4o-mini" isRequired />
        <TextInput
          label="API Key"
          type="password"
          value={apiKey}
          onChange={setApiKey}
          autoComplete="off"
          placeholder={initial?.hasKey ? `已保存(尾号 ${initial.keyHint || '****'}),留空则不修改` : '本地服务可留空'}
        />
        {isFirst || initial?.isDefault ? null : <Switch label="设为默认引擎" value={isDefault} onChange={setIsDefault} />}
        <HStack justify="between" gap={2}>
          <Button label="测试连接" variant="secondary" isLoading={testing} isDisabled={busy} onClick={test} />
          <HStack gap={2}>
            <Button label="取消" variant="ghost" isDisabled={busy} onClick={onClose} />
            <Button label="保存" variant="primary" isLoading={busy} onClick={submit} />
          </HStack>
        </HStack>
      </VStack>
    </Dialog>
  );
}
