import {useMemo, useState} from 'react';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {Text} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';
import {Dialog, DialogHeader} from '@astryxdesign/core/Dialog';
import {AlertDialog} from '@astryxdesign/core/AlertDialog';
import {TextInput} from '@astryxdesign/core/TextInput';
import {TextArea} from '@astryxdesign/core/TextArea';
import {Selector} from '@astryxdesign/core/Selector';
import {Spinner} from '@astryxdesign/core/Spinner';
import {FileInput} from '@astryxdesign/core/FileInput';
import {api} from '../../api';
import {useConfig} from '../../config';
import type {Glossary} from '../../types';
import {useNotify} from '../../lib/notice';
import {copyText, errMsg, useErrorToast, useLoad} from '../account/common';

export function GlossaryFormDialog({initial, onClose, onSaved}: {initial: Glossary | null; onClose: () => void; onSaved: (g: Glossary) => void}) {
  const {languages} = useConfig();
  const options = useMemo(() => languages.map((l) => ({value: l.code, label: l.nameZh})), [languages]);
  const [name, setName] = useState(initial?.name ?? '');
  const [from, setFrom] = useState(initial?.from ?? 'zh');
  const [to, setTo] = useState(initial?.to ?? 'en');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [busy, setBusy] = useState(false);
  const notify = useNotify();

  const submit = async () => {
    if (!name.trim()) return notify.error('请输入术语库名称');
    if (from === to) return notify.error('源语言和目标语言不能相同');
    setBusy(true);
    try {
      const body = {name: name.trim(), from, to, description: description.trim()};
      const r = initial ? await api.updateGlossary(initial.id, body) : await api.createGlossary(body);
      onSaved(r.item);
    } catch (e) {
      notify.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog isOpen onOpenChange={(o) => !o && onClose()} purpose="form" width={480}>
      <DialogHeader title={initial ? '编辑术语库' : '新建术语库'} onOpenChange={(o) => !o && onClose()} />
      <VStack gap={3} padding={4}>
        <TextInput label="名称" value={name} onChange={setName} hasAutoFocus placeholder="例如:产品术语" isRequired />
        <HStack gap={3}>
          <Selector label="源语言" options={options} value={from} onChange={setFrom} hasSearch width="50%" />
          <Selector label="目标语言" options={options} value={to} onChange={setTo} hasSearch width="50%" />
        </HStack>
        <TextArea label="描述" isOptional value={description} onChange={setDescription} rows={3} />
        <HStack justify="end" gap={2}>
          <Button label="取消" variant="ghost" onClick={onClose} />
          <Button label={initial ? '保存' : '创建'} variant="primary" isLoading={busy} onClick={submit} />
        </HStack>
      </VStack>
    </Dialog>
  );
}

export function GlossaryDeleteConfirm({glossary, onClose, onDeleted}: {glossary: Glossary | null; onClose: () => void; onDeleted: (id: string) => void}) {
  const [busy, setBusy] = useState(false);
  const notify = useNotify();
  return (
    <AlertDialog
      isOpen={!!glossary}
      onOpenChange={(o) => !o && !busy && onClose()}
      title="删除术语库"
      description={`确定删除术语库「${glossary?.name ?? ''}」及其全部 ${glossary?.entryCount ?? 0} 条术语吗?此操作无法撤销。`}
      actionLabel="删除"
      cancelLabel="取消"
      isActionLoading={busy}
      onAction={async () => {
        if (!glossary) return;
        setBusy(true);
        try {
          await api.deleteGlossary(glossary.id);
          onDeleted(glossary.id);
        } catch (e) {
          notify.error(errMsg(e));
        } finally {
          setBusy(false);
        }
      }}
    />
  );
}

export function ShareDialog({glossary, onClose}: {glossary: Glossary; onClose: () => void}) {
  const share = useLoad(() => api.shareGlossary(glossary.id), [glossary.id]);
  useErrorToast(share.error, share.reload);
  const [copied, setCopied] = useState(false);
  return (
    <Dialog isOpen onOpenChange={(o) => !o && onClose()} width={440}>
      <DialogHeader title={`分享「${glossary.name}」`} onOpenChange={(o) => !o && onClose()} />
      <VStack gap={3} padding={4}>
        {share.loading && !share.data ? <Spinner label="生成分享码" /> : null}
        {share.data ? (
          <HStack gap={2} align="end">
            <TextInput label="分享码" value={share.data.code} isReadOnly width="100%" />
            <Button
              label={copied ? '已复制' : '复制'}
              onClick={async () => {
                setCopied(await copyText(share.data!.code));
                setTimeout(() => setCopied(false), 2000);
              }}
            />
          </HStack>
        ) : null}
      </VStack>
    </Dialog>
  );
}

export function RedeemDialog({onClose, onDone}: {onClose: () => void; onDone: (g: Glossary) => void}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const notify = useNotify();
  const submit = async () => {
    if (!code.trim()) return notify.error('请输入分享码');
    setBusy(true);
    try {
      onDone((await api.redeemGlossary(code.trim())).item);
    } catch (e) {
      notify.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog isOpen onOpenChange={(o) => !o && onClose()} purpose="form" width={420}>
      <DialogHeader title="导入分享码" onOpenChange={(o) => !o && onClose()} />
      <VStack gap={3} padding={4}>
        <TextInput label="分享码" isLabelHidden value={code} onChange={setCode} onEnter={submit} hasAutoFocus placeholder="粘贴他人分享的术语库分享码" />
        <HStack justify="end" gap={2}>
          <Button label="取消" variant="ghost" onClick={onClose} />
          <Button label="导入" variant="primary" isLoading={busy} onClick={submit} />
        </HStack>
      </VStack>
    </Dialog>
  );
}

async function readCsvFile(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const utf8 = new TextDecoder('utf-8').decode(buf);
  if (!utf8.includes('\ufffd')) return utf8;
  // Excel on Chinese Windows saves CSV as GBK.
  try {
    return new TextDecoder('gbk').decode(buf);
  } catch {
    return utf8;
  }
}

export function ImportDialog({glossary, onClose, onImported}: {glossary: Glossary; onClose: () => void; onImported: (n: number) => void}) {
  const [file, setFile] = useState<File | null>(null);
  const [csv, setCsv] = useState('');
  const [busy, setBusy] = useState(false);
  const notify = useNotify();
  const [result, setResult] = useState<number | null>(null);

  const submit = async () => {
    if (!csv.trim()) return notify.error('请选择 CSV 文件或粘贴内容');
    setBusy(true);
    try {
      const r = await api.importGlossary(glossary.id, csv);
      setResult(r.imported);
      notify.info(`成功导入 ${r.imported} 条术语`);
      setCsv('');
      setFile(null);
      onImported(r.imported);
    } catch (e) {
      notify.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog isOpen onOpenChange={(o) => !o && onClose()} purpose="form" width={560}>
      <DialogHeader title="导入 CSV" subtitle={`导入到「${glossary.name}」,每行:原文,译文`} onOpenChange={(o) => !o && onClose()} />
      <VStack gap={3} padding={4}>
        <FileInput
          label="选择 CSV 文件"
          accept=".csv,.txt,text/csv,text/plain"
          value={file}
          onChange={async (f) => {
            const one = Array.isArray(f) ? f[0] : f;
            setFile(one ?? null);
            if (one) {
              try {
                setCsv(await readCsvFile(one));
              } catch {
                notify.error('文件读取失败');
              }
            }
          }}
          isOptional
        />
        <TextArea label="或直接粘贴内容" value={csv} onChange={setCsv} rows={8} placeholder={'原文,译文\n云译,Yunyi'} isOptional />
        <HStack justify="end" gap={2}>
          <Button label={result !== null ? '完成' : '取消'} variant="ghost" onClick={onClose} />
          <Button label="导入" variant="primary" isLoading={busy} onClick={submit} />
        </HStack>
      </VStack>
    </Dialog>
  );
}
