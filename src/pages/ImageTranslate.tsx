import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {Text} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';
import {Switch} from '@astryxdesign/core/Switch';
import {ProgressBar} from '@astryxdesign/core/ProgressBar';
import {StackItem} from '@astryxdesign/core/Stack';
import {useMediaQuery} from '@astryxdesign/core/hooks';
import {api} from '../api';
import {useAuth} from '../auth';
import type {GraphicProject, Region} from '../types';
import {WorkspaceCard} from '../components/layout/WorkspaceCard';
import {OverlayViewer} from '../components/image/OverlayViewer';
import {FilePicker} from '../components/layout/FilePicker';
import {ImageToolbar} from '../components/image/ImageToolbar';
import {RecentImages} from '../components/image/RecentImages';
import {UploadHero} from '../components/layout/UploadHero';
import {Illustration, Glyph} from '../components/layout/Illustration';
import {RegionList} from '../components/image/RegionList';
import {TranslateOptions, useImageOptions} from '../components/image/TranslateOptions';
import {isSingle, SINGLE_PREFIX} from '../components/image/project';
import {useNotify} from '../lib/notice';
import {acquireOcr} from '../lib/ocr';
import {ocrRegions, translateRegions} from '../lib/image-pipeline';
import {exportTranslatedBlob, type ViewMode} from '../lib/render-overlay';
import {baseName, copyText, downloadBlob, errMsg, imageFilesFrom, prepareImageFile, type PreparedImage} from '../lib/image-utils';

type Stage = 'idle' | 'ocr' | 'translate' | 'render' | 'done' | 'error';

export default function ImageTranslate() {
  const {user, requireLogin} = useAuth();
  const [opts, setOpts] = useImageOptions();
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const notify = useNotify();
  const wide = useMediaQuery('(min-width: 1000px)');

  const [job, setJob] = useState<PreparedImage | null>(null);
  const [regions, setRegions] = useState<Region[]>([]);
  const [stage, setStage] = useState<Stage>('idle');
  const [progress, setProgress] = useState<{message: string; value: number | null}>({message: '', value: null});
  const [saved, setSaved] = useState<{projectId: string; pageId: string} | null>(null);
  const [mode, setMode] = useState<ViewMode>('original');
  const [selected, setSelected] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [recents, setRecents] = useState<GraphicProject[] | null>(null);
  const [exporting, setExporting] = useState(false);
  const [view, setView] = useState<'upload' | 'records'>('upload');

  const token = useRef(0);
  const pendingLogin = useRef(false);
  const savedRef = useRef(saved);
  savedRef.current = saved;
  const dirty = useRef(false);
  const regionsRef = useRef(regions);
  regionsRef.current = regions;

  useEffect(() => acquireOcr(), []);

  const loadRecents = useCallback(() => {
    api.graphics().then(
      (r) =>
        setRecents(
          r.items
            .filter(isSingle)
            .sort((a, b) => b.updatedAt - a.updatedAt)
            .slice(0, 6),
        ),
      () => setRecents([]),
    );
  }, []);

  useEffect(() => {
    if (user) loadRecents();
    else setRecents(null);
  }, [user, loadRecents]);

  const persist = useCallback(async (j: PreparedImage, regs: Region[]) => {
    const cur = savedRef.current;
    if (cur) {
      await api.saveGraphicPage(cur.projectId, cur.pageId, {regions: regs, status: 'done'});
      return cur;
    }
    const o = optsRef.current;
    const {item} = await api.createGraphic({title: SINGLE_PREFIX + j.name, from: o.from, to: o.to});
    const {page} = await api.addGraphicPage(item.id, j.blob, j.width, j.height);
    await api.saveGraphicPage(item.id, page.id, {regions: regs, status: 'done'});
    const s = {projectId: item.id, pageId: page.id};
    savedRef.current = s;
    setSaved(s);
    return s;
  }, []);

  const failWith = (msg: string, retryJob?: PreparedImage) => {
    setStage('error');
    notify.error(msg, retryJob ? {action: <Button label="重试" size="sm" onClick={() => void run(retryJob)} />} : undefined);
  };

  const run = useCallback(
    async (j: PreparedImage) => {
      if (!requireLogin()) {
        pendingLogin.current = true;
        return;
      }
      pendingLogin.current = false;
      const my = ++token.current;
      const stale = () => token.current !== my;
      const o = optsRef.current;
      setSaved(null);
      savedRef.current = null;
      dirty.current = false;
      setRegions([]);
      setSelected(null);
      try {
        setStage('ocr');
        setProgress({message: '正在加载识别模型…', value: null});
        const found = await ocrRegions(j.blob, o.from, (p) => !stale() && setProgress({message: p.message, value: p.stage === 'recognizing' || p.progress > 0 ? p.progress : null}), (m) => !stale() && notify.info(m));
        if (stale()) return;
        if (!found.length) {
          failWith('没有识别到文字。请换一张文字更清晰的图片,或在"原文语言"中指定图片中的语言后重试。', j);
          return;
        }
        setRegions(found);
        setStage('translate');
        setProgress({message: `正在翻译 0/${found.length}`, value: 0});
        const done = await translateRegions(found, o, undefined, (d, t) => !stale() && setProgress({message: `正在翻译 ${d}/${t}`, value: d / t}));
        if (stale()) return;
        setRegions(done);
        setStage('render');
        setProgress({message: '正在生成译图并保存…', value: null});
        try {
          await persist(j, done);
          loadRecents();
        } catch (e) {
          if (!stale()) notify.error('译图已生成,但保存到历史失败:' + errMsg(e));
        }
        if (stale()) return;
        setStage('done');
      } catch (e) {
        if (!stale()) failWith(errMsg(e), j);
      }
    },
    [requireLogin, persist, loadRecents, notify],
  );

  useEffect(() => {
    if (user && pendingLogin.current && job && stage === 'idle') void run(job);
  }, [user, job, stage, run]);

  const choose = useCallback(
    async (file: File | undefined) => {
      if (!file) return;
      try {
        const prepared = await prepareImageFile(file);
        token.current++;
        setJob(prepared);
        setView('upload');
        setRegions([]);
        setSaved(null);
        savedRef.current = null;
        setStage('idle');
        setSelected(null);
        void run(prepared);
      } catch (e) {
        notify.error(errMsg(e));
        setStage((s) => (job ? s : 'idle'));
      }
    },
    [run, job, notify],
  );

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const f = imageFilesFrom(e.clipboardData?.files)[0];
      if (f) {
        e.preventDefault();
        void choose(f);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [choose]);

  useEffect(() => {
    if (!dirty.current || !job || !savedRef.current) return;
    const t = setTimeout(() => {
      dirty.current = false;
      persist(job, regions).catch((e) => notify.error('修改保存失败:' + errMsg(e)));
    }, 900);
    return () => clearTimeout(t);
  }, [regions, job, persist, notify]);

  useEffect(
    () => () => {
      token.current++;
      const cur = savedRef.current;
      if (dirty.current && cur) void api.saveGraphicPage(cur.projectId, cur.pageId, {regions: regionsRef.current, status: 'done'}).catch(() => {});
    },
    [],
  );

  const updateRegion = (i: number, patch: Partial<Region>) => {
    dirty.current = true;
    setRegions((rs) => rs.map((r, k) => (k === i ? {...r, ...patch} : r)));
  };
  const deleteRegion = (i: number) => {
    dirty.current = true;
    setSelected(null);
    setRegions((rs) => rs.filter((_, k) => k !== i));
  };

  const retranslate = async () => {
    if (!job || !regions.length || !requireLogin()) return;
    const my = ++token.current;
    const stale = () => token.current !== my;
    const o = optsRef.current;
    try {
      setStage('translate');
      setProgress({message: `正在翻译 0/${regions.length}`, value: 0});
      const done = await translateRegions(regions, o, undefined, (d, t) => !stale() && setProgress({message: `正在翻译 ${d}/${t}`, value: d / t}));
      if (stale()) return;
      setRegions(done);
      setStage('render');
      try {
        await persist(job, done);
      } catch (e) {
        notify.error('保存到历史失败:' + errMsg(e));
      }
      setStage('done');
    } catch (e) {
      if (!stale()) failWith(errMsg(e), job);
    }
  };

  const reset = () => {
    token.current++;
    pendingLogin.current = false;
    dirty.current = false;
    setJob(null);
    setRegions([]);
    setSaved(null);
    savedRef.current = null;
    setStage('idle');
    setSelected(null);
  };

  const download = async () => {
    if (!job) return;
    setExporting(true);
    try {
      const blob = await exportTranslatedBlob(job.blob, job.width, job.height, regions);
      await downloadBlob(blob, `${baseName(job.name)}_${opts.to}.png`);
    } catch (e) {
      notify.error(errMsg(e));
    } finally {
      setExporting(false);
    }
  };

  const busy = stage === 'ocr' || stage === 'translate' || stage === 'render';
  const hasTranslation = regions.some((r) => r.dst.trim());
  const viewMode: ViewMode = hasTranslation ? mode : 'original';
  const allText = useMemo(() => regions.map((r) => r.dst).filter(Boolean).join('\n\n'), [regions]);

  const viewer = job ? (
    <OverlayViewer source={job.blob} width={job.width} height={job.height} regions={regions} mode={viewMode} zoom="fit" viewportHeight="100%" selected={selected} onSelect={setSelected} />
  ) : null;
  // 窗口矮到放不下时的下限,避免图片区被压成 0;正常窗口高度下不起作用。
  const floor = {minHeight: 240} as const;
  const regionHeader = <Text weight="semibold">文字块({regions.length})</Text>;
  const regionList = (
    <RegionList
      regions={regions}
      selected={selected}
      onSelect={setSelected}
      onChange={updateRegion}
      onDelete={deleteRegion}
      emptyText={busy ? '正在识别…' : '没有识别到文字块'}
    />
  );

  const recentItems = user && recents?.length ? recents : null;

  const dropFiles = (files: File[]) => {
    const f = imageFilesFrom(files)[0];
    if (f) void choose(f);
    else notify.error('请拖入图片文件(PNG / JPG / WebP / GIF)');
  };

  const menu = [
    {
      label: copied ? '已复制' : '复制全部译文',
      isDisabled: !allText,
      onClick: async () => {
        if (await copyText(allText)) {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }
      },
    },
    {label: '重新翻译', isDisabled: !regions.length || busy, onClick: () => void retranslate()},
    ...(saved && stage === 'done' ? [{label: '在图文编辑器中打开', href: `/graphic/${saved.projectId}`}] : []),
  ];

  return (
    <FilePicker label="选择图片" onFiles={(files) => void choose(files[0])}>
      {(open) => (
        <WorkspaceCard
          isFixedHeight={!!job}
          tools={
            <>
              {recentItems && !job ? (
                <Button
                  label={view === 'records' ? '返回上传' : '图片翻译记录'}
                  variant="ghost"
                  size="sm"
                  icon={view === 'records' ? <Glyph name="arrow-left" /> : undefined}
                  endContent={view === 'records' ? undefined : <Glyph name="chevron-right" />}
                  onClick={() => setView(view === 'records' ? 'upload' : 'records')}
                />
              ) : null}
              <Button label="添加图片" variant="ghost" size="sm" icon={<Glyph name="plus" />} onClick={open} />
              <Switch label="文字对照" size="sm" value={viewMode === 'compare'} isDisabled={!hasTranslation} onChange={(v) => setMode(v ? 'compare' : 'translated')} />
            </>
          }
        >
          {job ? (
            <VStack gap={3} padding={4} height="100%">
              <ImageToolbar
                mode={viewMode}
                onMode={setMode}
                hasTranslation={hasTranslation}
                onReset={reset}
                menu={menu}
                isIdle={stage === 'idle'}
                onStart={() => void run(job)}
                canDownload={hasTranslation && !busy}
                isExporting={exporting}
                onDownload={() => void download()}
              />
              {busy ? (
                <ProgressBar label={progress.message} value={Math.round((progress.value ?? 0) * 100)} isIndeterminate={progress.value === null} hasValueLabel={progress.value !== null} />
              ) : null}
              <TranslateOptions value={opts} onChange={setOpts} isDisabled={busy} />
              {wide ? (
                <StackItem size="fill" style={floor}>
                  <HStack gap={4} align="stretch" height="100%">
                    <StackItem size="fill">{viewer}</StackItem>
                    <VStack width={360} gap={2} height="100%">
                      {regionHeader}
                      <StackItem size="fill" isScrollable>
                        {regionList}
                      </StackItem>
                    </VStack>
                  </HStack>
                </StackItem>
              ) : (
                <StackItem size="fill" style={floor}>
                  <VStack gap={4} height="100%">
                    <StackItem size="fill">{viewer}</StackItem>
                    <VStack gap={2} height="40%">
                      {regionHeader}
                      <StackItem size="fill" isScrollable>
                        {regionList}
                      </StackItem>
                    </VStack>
                  </VStack>
                </StackItem>
              )}
            </VStack>
          ) : view === 'records' && recentItems ? (
            <VStack gap={3} padding={6}>
              <RecentImages items={recentItems} />
            </VStack>
          ) : (
            <VStack height="100%">
              <StackItem size="fill">
                <UploadHero
                  visual={<Illustration src="/illustrations/hero-image.png" width={128} height={128} />}
                  title="点击上传图片 / 从剪贴板粘贴,即享图片翻译"
                  hint="支持 PNG、JPG、WebP、GIF 图片格式(单张大小不超过 15MB),可直接 Ctrl+V 粘贴"
                  label="上传图片"
                  onOpen={open}
                  onDropFiles={dropFiles}
                >
                  <TranslateOptions value={opts} onChange={setOpts} isDisabled={busy} />
                </UploadHero>
              </StackItem>
            </VStack>
          )}
        </WorkspaceCard>
      )}
    </FilePicker>
  );
}
