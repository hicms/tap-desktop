import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Glyph} from '../components/layout/Illustration';
import {useParams} from 'react-router-dom';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {StackItem} from '@astryxdesign/core/Stack';
import {Layout, LayoutContent, LayoutHeader, LayoutPanel} from '@astryxdesign/core/Layout';
import {Text} from '@astryxdesign/core/Text';
import {Heading} from '@astryxdesign/core/Heading';
import {Button} from '@astryxdesign/core/Button';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Badge} from '@astryxdesign/core/Badge';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {Spinner} from '@astryxdesign/core/Spinner';
import {ProgressBar} from '@astryxdesign/core/ProgressBar';
import {FileInput} from '@astryxdesign/core/FileInput';
import {DropdownMenu} from '@astryxdesign/core/DropdownMenu';
import {MoreMenu} from '@astryxdesign/core/MoreMenu';
import {AlertDialog} from '@astryxdesign/core/AlertDialog';
import {api, ApiError, request} from '../api';
import type {GraphicPage, GraphicProject, Region} from '../types';
import {AuthGate} from '../components/account/common';
import {OverlayViewer, type DrawnBox} from '../components/image/OverlayViewer';
import {PageStrip} from '../components/image/PageStrip';
import {RegionList} from '../components/image/RegionList';
import {RenameDialog} from '../components/image/RenameDialog';
import {TranslateOptions, useImageOptions} from '../components/image/TranslateOptions';
import {ViewerToolbar} from '../components/image/ViewerToolbar';
import {projectTitle, renameProject} from '../components/image/project';
import {selectImages, uploadPages} from '../components/image/uploadPages';
import {useNotify} from '../lib/notice';
import {acquireOcr} from '../lib/ocr';
import {recognizeBlocks} from '../lib/ocr-engine';
import {ocrRegions, translateRegions, type TranslateOpts} from '../lib/image-pipeline';
import {exportTranslatedBlob, type ViewMode} from '../lib/render-overlay';
import {baseName, downloadBlob, errMsg, IMAGE_ACCEPT, imageFilesFrom, loadImageSource} from '../lib/image-utils';

const VIEW_HEIGHT = 'max(320px, calc(100vh - 310px))';

const isTyping = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
};

export default function GraphicEditor() {
  const {id = ''} = useParams();
  return (
    <AuthGate description="项目保存在你的账号中">
      <Editor key={id} id={id} />
    </AuthGate>
  );
}

function Editor({id}: {id: string}) {
  const notify = useNotify();
  const [project, setProject] = useState<GraphicProject | null>(null);
  const [pages, setPages] = useState<GraphicPage[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cur, setCur] = useState(0);
  const [mode, setMode] = useState<ViewMode>('compare');
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const [fitScale, setFitScale] = useState(1);
  const [selected, setSelected] = useState<number | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [processing, setProcessing] = useState<Record<string, boolean>>({});
  const [batch, setBatch] = useState<{message: string; done: number; total: number} | null>(null);
  const [upload, setUpload] = useState<{done: number; total: number} | null>(null);
  const [regionBusy, setRegionBusy] = useState<ReadonlySet<number>>(new Set());
  const [exporting, setExporting] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [confirm, setConfirm] = useState<'delete-page' | 'retranslate-all' | null>(null);
  const [opts, setOpts] = useImageOptions();

  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const projectRef = useRef(project);
  projectRef.current = project;
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const dirty = useRef(new Set<string>());
  const cancel = useRef(false);

  useEffect(() => acquireOcr(), []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api.graphic(id).then(
      (r) => {
        if (!alive) return;
        setProject(r.item);
        setPages(r.pages.slice().sort((a, b) => a.index - b.index));
        setLoading(false);
      },
      (e) => {
        if (!alive) return;
        const msg = e instanceof ApiError && e.status === 404 ? '项目不存在或已被删除' : errMsg(e);
        setLoadError(msg);
        notify.error(msg);
        setLoading(false);
      },
    );
    return () => {
      alive = false;
    };
  }, [id, notify]);

  const page: GraphicPage | undefined = pages[Math.min(cur, pages.length - 1)];
  const pageId = page?.id;
  useEffect(() => {
    setSelected(null);
    setIsDrawing(false);
    setRegionBusy(new Set());
  }, [pageId]);

  const patchPage = useCallback((pid: string, patch: Partial<GraphicPage>) => {
    setPages((ps) => ps.map((p) => (p.id === pid ? {...p, ...patch} : p)));
  }, []);

  const fail = (e: unknown) => notify.error(errMsg(e));

  const flush = useCallback(async () => {
    const ids = [...dirty.current];
    dirty.current.clear();
    for (const pid of ids) {
      const p = pagesRef.current.find((x) => x.id === pid);
      if (!p) continue;
      const status = p.status === 'pending' && p.regions.some((r) => r.dst.trim()) ? 'done' : p.status;
      try {
        await api.saveGraphicPage(id, pid, {regions: p.regions, status});
        if (status !== p.status) patchPage(pid, {status});
      } catch (e) {
        dirty.current.add(pid);
        notify.error('保存修改失败:' + errMsg(e));
      }
    }
  }, [id, patchPage, notify]);

  useEffect(() => {
    if (!dirty.current.size) return;
    const t = setTimeout(() => void flush(), 900);
    return () => clearTimeout(t);
  }, [pages, flush]);

  useEffect(
    () => () => {
      cancel.current = true;
      if (dirty.current.size) void flush();
    },
    [flush],
  );

  const setRegions = (pid: string, fn: (rs: Region[]) => Region[]) => {
    dirty.current.add(pid);
    setPages((ps) => ps.map((p) => (p.id === pid ? {...p, regions: fn(p.regions)} : p)));
  };

  const tOpts = (): TranslateOpts => ({
    from: projectRef.current?.from ?? 'auto',
    to: projectRef.current?.to ?? 'zh',
    model: optsRef.current.model,
    engineId: optsRef.current.engineId,
    glossaryId: optsRef.current.glossaryId,
    styleId: optsRef.current.styleId,
  });

  const translatePage = useCallback(
    async (p: GraphicPage, withOcr: boolean, onStage?: (m: string) => void): Promise<void> => {
      setProcessing((m) => ({...m, [p.id]: true}));
      try {
        const o = tOpts();
        let regs = p.regions;
        if (withOcr) {
          onStage?.('识别文字');
          regs = await ocrRegions(p.url, o.from, undefined, notify.info);
        }
        if (!regs.length) {
          await api.saveGraphicPage(id, p.id, {regions: [], status: 'done'});
          patchPage(p.id, {regions: [], status: 'done'});
          notify.info(`第 ${p.index + 1} 页没有识别到文字`);
          return;
        }
        onStage?.('翻译');
        const done = await translateRegions(regs, o);
        await api.saveGraphicPage(id, p.id, {regions: done, status: 'done'});
        patchPage(p.id, {regions: done, status: 'done'});
      } catch (e) {
        patchPage(p.id, {status: 'failed'});
        api.saveGraphicPage(id, p.id, {regions: pagesRef.current.find((x) => x.id === p.id)?.regions ?? [], status: 'failed'}).catch(() => {});
        throw e;
      } finally {
        setProcessing((m) => {
          const n = {...m};
          delete n[p.id];
          return n;
        });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, patchPage],
  );

  const translateCurrent = async (withOcr: boolean) => {
    if (!page) return;
    await flush();
    try {
      setBatch({message: withOcr ? '正在识别并翻译当前页…' : '正在翻译当前页…', done: 0, total: 1});
      await translatePage(pagesRef.current.find((x) => x.id === page.id) ?? page, withOcr);
    } catch (e) {
      fail(e);
    } finally {
      setBatch(null);
    }
  };

  const translateAll = async (scope: 'pending' | 'failed' | 'all') => {
    const list = pagesRef.current.filter((p) => scope === 'all' || (scope === 'failed' ? p.status === 'failed' : p.status !== 'done'));
    if (!list.length) {
      notify.info(scope === 'failed' ? '没有失败的页面' : '所有页面都已翻译');
      return;
    }
    await flush();
    cancel.current = false;
    let failed = 0;
    for (let i = 0; i < list.length; i++) {
      if (cancel.current) break;
      setBatch({message: `正在处理第 ${list[i].index + 1} 页(${i + 1}/${list.length})`, done: i, total: list.length});
      try {
        await translatePage(list[i], true);
      } catch (e) {
        failed++;
        if (e instanceof ApiError && e.status === 401) {
          fail(e);
          break;
        }
        if (failed === 1) fail(e);
      }
    }
    setBatch(null);
    if (failed) notify.info(`${failed} 页处理失败,可在更多菜单中"重试失败页"`);
    else if (!cancel.current) notify.info('全部页面处理完成');
  };

  const addFiles = useCallback(
    async (input: File[]) => {
      const files = selectImages(input);
      if (!files.length) {
        notify.error('请选择图片文件(PNG / JPG / WebP / GIF)');
        return;
      }
      const problems = await uploadPages(id, files, {
        onProgress: (done, total) => setUpload({done, total}),
        onPage: (np) => setPages((ps) => [...ps, np]),
      });
      setUpload(null);
      if (problems.length) notify.error('部分图片上传失败 — ' + problems.join(';'));
      api.graphic(id).then((r) => setProject(r.item), () => {});
    },
    [id, notify],
  );

  useEffect(() => {
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      const files = imageFilesFrom(e.dataTransfer?.files);
      if (!files.length) return;
      e.preventDefault();
      void addFiles(files);
    };
    const onPaste = (e: ClipboardEvent) => {
      const files = imageFilesFrom(e.clipboardData?.files);
      if (files.length) {
        e.preventDefault();
        void addFiles(files);
      }
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('paste', onPaste);
    };
  }, [addFiles]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'ArrowLeft') setCur((c) => Math.max(0, c - 1));
      else if (e.key === 'ArrowRight') setCur((c) => Math.min(pagesRef.current.length - 1, c + 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const deletePage = async () => {
    if (!page) return;
    const pid = page.id;
    try {
      dirty.current.delete(pid);
      await api.deleteGraphicPage(id, pid);
      setPages((ps) => ps.filter((p) => p.id !== pid));
      setCur((c) => Math.max(0, Math.min(c, pagesRef.current.length - 2)));
    } catch (e) {
      fail(e);
    }
    setConfirm(null);
  };

  const title = project ? projectTitle(project) : '';

  const downloadPage = async (p: GraphicPage) => {
    setExporting('page');
    try {
      const blob = await exportTranslatedBlob(p.url, p.width, p.height, p.regions);
      await downloadBlob(blob, `${baseName(title)}_${String(p.index + 1).padStart(3, '0')}.png`);
    } catch (e) {
      fail(e);
    } finally {
      setExporting(null);
    }
  };

  const downloadAll = async () => {
    setExporting('all');
    try {
      const JSZip = (await import('jszip')).default;
      const zip = new JSZip();
      const list = pagesRef.current;
      for (let i = 0; i < list.length; i++) {
        setBatch({message: `正在生成译图 ${i + 1}/${list.length}`, done: i, total: list.length});
        const p = list[i];
        zip.file(`${String(i + 1).padStart(3, '0')}.png`, await exportTranslatedBlob(p.url, p.width, p.height, p.regions));
      }
      setBatch({message: '正在打包…', done: list.length, total: list.length});
      await downloadBlob(await zip.generateAsync({type: 'blob'}), `${baseName(title)}_${projectRef.current?.to ?? 'zh'}.zip`);
    } catch (e) {
      fail(e);
    } finally {
      setBatch(null);
      setExporting(null);
    }
  };

  const changeLang = (p: Partial<{from: string; to: string}>) => {
    const pr = projectRef.current;
    if (!pr) return;
    const next = {...pr, ...p};
    setProject(next);
    request('PUT', `/graphics/${id}`, {title: pr.title, from: next.from, to: next.to}).catch(() => {});
  };

  const addManualRegion = async (box: DrawnBox) => {
    if (!page) return;
    const pid = page.id;
    setIsDrawing(false);
    const base: Region = {...box, src: '', dst: ''};
    const index = pagesRef.current.find((p) => p.id === pid)?.regions.length ?? 0;
    setRegions(pid, (rs) => [...rs, base]);
    setSelected(index);
    setRegionBusy((s) => new Set(s).add(index));
    const settle = () =>
      setRegionBusy((s) => {
        const n = new Set(s);
        n.delete(index);
        return n;
      });
    try {
      const img = await loadImageSource(page.url);
      let text = '';
      try {
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(box.w));
        c.height = Math.max(1, Math.round(box.h));
        c.getContext('2d')!.drawImage(img.source, box.x, box.y, box.w, box.h, 0, 0, c.width, c.height);
        const {blocks} = await recognizeBlocks(c, tOpts().from);
        text = blocks.map((b) => b.text).join(' ').trim();
      } finally {
        img.close();
      }
      if (!text) {
        notify.info('框选区域没有识别到文字,请在右侧手动输入原文后点击"重译"');
        return;
      }
      const translated = await translateRegions([{...base, src: text}], tOpts());
      setRegions(pid, (rs) => rs.map((r, k) => (k === index ? {...r, src: text, dst: translated[0].dst} : r)));
    } catch (e) {
      fail(e);
    } finally {
      settle();
    }
  };

  const retranslateRegion = async (index: number) => {
    if (!page) return;
    const pid = page.id;
    const r = pagesRef.current.find((p) => p.id === pid)?.regions[index];
    if (!r) return;
    setRegionBusy((s) => new Set(s).add(index));
    try {
      const out = await translateRegions([r], tOpts());
      setRegions(pid, (rs) => rs.map((x, k) => (k === index ? {...x, dst: out[0].dst} : x)));
    } catch (e) {
      fail(e);
    } finally {
      setRegionBusy((s) => {
        const n = new Set(s);
        n.delete(index);
        return n;
      });
    }
  };

  const rename = async (t: string) => {
    const pr = projectRef.current;
    if (pr) setProject({...pr, title: (await renameProject(pr, t)).title});
  };

  const failedCount = pages.filter((p) => p.status === 'failed').length;
  const busy = !!batch || !!upload;
  const hasTranslation = !!page?.regions.some((r) => r.dst.trim());
  const viewMode: ViewMode = hasTranslation ? mode : 'original';
  const doneCount = useMemo(() => pages.filter((p) => p.status === 'done').length, [pages]);
  const current = Math.min(cur, pages.length - 1);

  if (loading) return <Spinner label="加载项目" />;
  if (loadError || !project) {
    return <EmptyState title="无法加载项目" actions={<Button label="返回项目列表" variant="primary" href="/graphic" />} />;
  }

  const header = (
    <LayoutHeader hasDivider>
      <VStack gap={1}>
        <HStack justify="between" align="center" wrap="wrap" gap={2}>
          <HStack gap={2} align="center" wrap="wrap">
            <IconButton label="返回项目列表" variant="ghost" size="sm" icon={<Glyph name="arrow-left" />} href="/graphic" />
            <Heading level={4} maxLines={1}>
              {title}
            </Heading>
            <Badge label={`${doneCount}/${pages.length} 页`} />
            <TranslateOptions
              value={{...opts, from: project.from, to: project.to}}
              onChange={(p) => {
                const {from, to, ...rest} = p;
                if (from !== undefined || to !== undefined) changeLang({...(from !== undefined ? {from} : {}), ...(to !== undefined ? {to} : {})});
                if (Object.keys(rest).length) setOpts(rest);
              }}
              isDisabled={busy}
            />
          </HStack>
          <HStack gap={2} align="center">
            <Button label="全部翻译" variant="primary" size="sm" isDisabled={busy || !pages.length} onClick={() => void translateAll('pending')} />
            <DropdownMenu
              button={{label: '下载', variant: 'secondary', size: 'sm', isDisabled: busy || !page, isLoading: !!exporting}}
              alignment="end"
              items={[
                {label: '当前页(PNG)', onClick: () => page && void downloadPage(page)},
                {label: '全部页面(ZIP)', onClick: () => void downloadAll()},
              ]}
            />
            <MoreMenu
              label="更多操作"
              size="sm"
              alignment="end"
              items={[
                {label: '识别并翻译当前页', isDisabled: busy || !page, onClick: () => void translateCurrent(true)},
                ...(failedCount ? [{label: `重试失败页(${failedCount})`, isDisabled: busy, onClick: () => void translateAll('failed')}] : []),
                {label: '重新翻译全部', isDisabled: busy || !pages.length, onClick: () => setConfirm('retranslate-all')},
                {type: 'divider' as const},
                {label: '重命名', onClick: () => setRenaming(true)},
                {label: '删除本页', variant: 'destructive' as const, isDisabled: busy || !page, onClick: () => setConfirm('delete-page')},
              ]}
            />
          </HStack>
        </HStack>
        {batch ? (
          <HStack gap={3} align="center">
            <StackItem size="fill">
              <ProgressBar label={batch.message} value={batch.done} max={Math.max(1, batch.total)} hasValueLabel formatValueLabel={(v, m) => `${v}/${m}`} />
            </StackItem>
            {batch.total > 1 ? <Button label="停止" size="sm" variant="secondary" onClick={() => (cancel.current = true)} /> : null}
          </HStack>
        ) : null}
        {upload ? <ProgressBar label={`正在上传图片 ${upload.done + 1}/${upload.total}`} value={upload.done} max={upload.total} /> : null}
      </VStack>
    </LayoutHeader>
  );

  const content = page ? (
    <VStack gap={3}>
      <ViewerToolbar
        mode={viewMode}
        onModeChange={setMode}
        hasTranslation={hasTranslation}
        zoom={zoom}
        onZoomChange={setZoom}
        fitScale={fitScale}
        isDrawing={isDrawing}
        onDrawingChange={setIsDrawing}
      />
      {isDrawing ? (
        <Text type="supporting" color="accent">
          拖动框选一块文字区域,松开后自动识别并翻译
        </Text>
      ) : null}
      <OverlayViewer
        key={page.id}
        source={page.url}
        width={page.width}
        height={page.height}
        regions={page.regions}
        mode={viewMode}
        zoom={zoom}
        selected={selected}
        onSelect={setSelected}
        isDrawing={isDrawing}
        onDraw={(b) => void addManualRegion(b)}
        onFitScale={setFitScale}
        viewportHeight={VIEW_HEIGHT}
      />
      <HStack justify="center" align="center" gap={2}>
        <IconButton label="上一页" size="sm" variant="ghost" icon={<Glyph name="chevron-left" />} isDisabled={current <= 0} onClick={() => setCur(current - 1)} />
        <Text type="supporting" color="secondary" hasTabularNumbers>
          {current + 1} / {pages.length}
        </Text>
        <IconButton label="下一页" size="sm" variant="ghost" icon={<Glyph name="chevron-right" />} isDisabled={current >= pages.length - 1} onClick={() => setCur(current + 1)} />
      </HStack>
    </VStack>
  ) : (
    <FileInput
      label="上传图片"
      isLabelHidden
      mode="dropzone"
      isMultiple
      accept={IMAGE_ACCEPT}
      value={[]}
      placeholder="点击选择多张图片,或拖拽、Ctrl+V 粘贴"
      onChange={(f) => void addFiles(Array.isArray(f) ? f : f ? [f] : [])}
    />
  );

  return (
    <>
      <Layout
        height="auto"
        header={header}
        start={
          page ? (
            <LayoutPanel hasDivider isScrollable width={240} label="页面">
              <VStack height={VIEW_HEIGHT} isScrollable>
                <PageStrip pages={pages} current={current} processing={processing} isUploading={!!upload} onSelect={setCur} onAdd={(files) => void addFiles(files)} />
              </VStack>
            </LayoutPanel>
          ) : undefined
        }
        end={
          page ? (
            <LayoutPanel hasDivider isScrollable width={360} label="文字块">
              <VStack gap={2}>
                <HStack justify="between" align="center">
                  <Text weight="semibold">文字块({page.regions.length})</Text>
                  <Button label="重译本页" size="sm" variant="ghost" isDisabled={busy || !page.regions.length} onClick={() => void translateCurrent(false)} />
                </HStack>
                <VStack height={VIEW_HEIGHT} isScrollable>
                  <RegionList
                    regions={page.regions}
                    selected={selected}
                    onSelect={setSelected}
                    isSrcEditable
                    busy={regionBusy}
                    emptyText={processing[page.id] ? '正在处理…' : '本页还没有文字块'}
                    onChange={(i, patch) => setRegions(page.id, (rs) => rs.map((r, k) => (k === i ? {...r, ...patch} : r)))}
                    onDelete={(i) => {
                      setSelected(null);
                      setRegions(page.id, (rs) => rs.filter((_, k) => k !== i));
                    }}
                    onRetranslate={(i) => void retranslateRegion(i)}
                  />
                </VStack>
              </VStack>
            </LayoutPanel>
          ) : undefined
        }
        content={<LayoutContent>{content}</LayoutContent>}
      />

      {renaming ? <RenameDialog initial={title} onClose={() => setRenaming(false)} onSave={rename} /> : null}
      <AlertDialog
        isOpen={confirm === 'delete-page'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="删除本页"
        description="确定删除当前页面及其翻译结果吗?此操作无法撤销。"
        actionLabel="删除"
        cancelLabel="取消"
        onAction={() => void deletePage()}
      />
      <AlertDialog
        isOpen={confirm === 'retranslate-all'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="重新翻译全部页面"
        description="将按当前语言设置重新识别并翻译所有页面,已有的译文和手动修改会被覆盖。"
        actionLabel="重新翻译"
        actionVariant="primary"
        cancelLabel="取消"
        onAction={() => {
          setConfirm(null);
          void translateAll('all');
        }}
      />
    </>
  );
}
