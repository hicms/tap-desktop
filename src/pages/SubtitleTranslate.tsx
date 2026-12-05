import {useEffect, useMemo, useRef, useState} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {Button} from '@astryxdesign/core/Button';
import {Heading} from '@astryxdesign/core/Heading';
import {HStack} from '@astryxdesign/core/HStack';
import {Pagination} from '@astryxdesign/core/Pagination';
import {ProgressBar} from '@astryxdesign/core/ProgressBar';
import {Skeleton} from '@astryxdesign/core/Skeleton';
import {StackItem} from '@astryxdesign/core/Stack';
import {Table, pixel, proportional, type TableColumn} from '@astryxdesign/core/Table';
import {Text} from '@astryxdesign/core/Text';
import {VStack} from '@astryxdesign/core/VStack';
import {api} from '../api';
import {langName, useConfig} from '../config';
import {DocList} from '../components/docs/DocList';
import {DocUpload} from '../components/docs/DocUpload';
import {DownloadMenu} from '../components/docs/DownloadMenu';
import {EditableTranslation} from '../components/docs/EditableTranslation';
import {MultilineText} from '../components/docs/MultilineText';
import {subtitleFetcher} from '../components/docs/docFetchers';
import {MAX_SUBTITLE_BYTES, SUBTITLE_EXTS, STATUS_LABEL, STATUS_VARIANT, docTitle, errMsg, isActive} from '../components/docs/labels';
import {useDoc} from '../components/docs/useDoc';
import {useNotify} from '../lib/notice';
import {Illustration} from '../components/layout/Illustration';
import {GlossaryButton, RecordsButton, SubView} from '../components/docs/ToolButtons';
import {WorkspaceCard} from '../components/layout/WorkspaceCard';
import type {Paragraph} from '../types';

const CUE_PAGE = 50;

interface CueRow extends Record<string, unknown> {
  id: string;
  p: Paragraph;
}

function SubtitleResult({id}: {id: string}) {
  const {languages} = useConfig();
  const {doc, setDoc, paragraphs, loading, error, reload, editParagraph} = useDoc(id);
  const [page, setPage] = useState(1);
  const notify = useNotify();
  const latest = useRef({setDoc, reload});
  latest.current = {setDoc, reload};

  const active = !!doc && isActive(doc.status);
  const pageCount = Math.max(1, Math.ceil(paragraphs.length / CUE_PAGE));
  const current = Math.min(page, pageCount);

  const rows = useMemo<CueRow[]>(
    () => paragraphs.slice((current - 1) * CUE_PAGE, current * CUE_PAGE).map((p) => ({id: String(p.index), p})),
    [paragraphs, current],
  );

  const loadFailed = error && !doc ? error.message : null;
  useEffect(() => {
    if (!loadFailed) return;
    notify.error(`加载字幕失败:${loadFailed}`, {action: <Button label="重试" size="sm" onClick={() => void latest.current.reload()} />});
  }, [loadFailed, notify]);

  const docId = doc?.id;
  const failedMsg = doc?.status === 'failed' ? doc.error || '翻译过程中出现错误' : null;
  useEffect(() => {
    if (!docId || !failedMsg) return;
    const retryFailed = async () => {
      try {
        const r = await api.retranslateDoc(docId, {});
        latest.current.setDoc(r.doc);
        await latest.current.reload();
      } catch (e) {
        notify.error(errMsg(e));
      }
    };
    notify.error(`翻译失败:${failedMsg}`, {action: <Button label="重试" size="sm" variant="secondary" clickAction={retryFailed} />});
  }, [docId, failedMsg, notify]);

  if (loadFailed) return null;
  if (loading || !doc) return <Skeleton height={160} />;

  const save = (index: number, value: string) => {
    editParagraph(index, value).catch((e) => notify.error('保存译文失败,已恢复原内容:' + errMsg(e)));
  };

  const columns: TableColumn<CueRow>[] = [
    {key: 'n', header: '#', width: pixel(56), renderCell: ({p}) => <Text type="supporting">{p.index + 1}</Text>},
    {
      key: 'time',
      header: '时间',
      width: pixel(210),
      renderCell: ({p}) => <Text type="supporting" size="xsm" textWrap="nowrap">{p.meta?.time ?? ''}</Text>,
    },
    {
      key: 'src',
      header: '原文',
      width: proportional(3, {minWidth: 220}),
      renderCell: ({p}) => <MultilineText>{p.src}</MultilineText>,
    },
    {
      key: 'dst',
      header: '译文',
      width: proportional(3, {minWidth: 220}),
      renderCell: ({p}) => (
        <EditableTranslation text={p.dst} isPending={active && !p.dst.trim()} rows={2} onSave={(v) => save(p.index, v)} />
      ),
    },
  ];

  return (
    <VStack gap={4}>
      <HStack gap={3} align="center" wrap="wrap">
        <StackItem size="fill">
          <HStack gap={2} align="center" wrap="wrap">
            <Heading level={3} maxLines={1}>{docTitle(doc)}</Heading>
            <Badge label={STATUS_LABEL[doc.status]} variant={STATUS_VARIANT[doc.status]} />
            <Text type="supporting">
              {langName(languages, doc.from)} → {langName(languages, doc.to)} · {doc.total} 条
            </Text>
          </HStack>
        </StackItem>
        <DownloadMenu doc={doc} />
      </HStack>
      {active && (
        <ProgressBar
          label="翻译进度"
          value={doc.done}
          max={Math.max(doc.total, 1)}
          isIndeterminate={doc.total === 0}
          hasValueLabel
          formatValueLabel={(v, m) => `${v}/${m} 条`}
        />
      )}
      <Table<CueRow> data={rows} columns={columns} idKey="id" verticalAlign="top" density="compact" emptyState={<Text type="supporting">{active ? '正在解析字幕…' : '没有解析到字幕条目'}</Text>} />
      {paragraphs.length > CUE_PAGE && (
        <HStack justify="center">
          <Pagination page={current} onChange={setPage} totalItems={paragraphs.length} pageSize={CUE_PAGE} label="字幕分页" />
        </HStack>
      )}
    </VStack>
  );
}

type View = 'upload' | 'result' | 'records';

export default function SubtitleTranslate() {
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [view, setView] = useState<View>('upload');

  let content;
  if (view === 'result' && currentId) {
    content = (
      <SubView onBack={() => setView('upload')}>
        <SubtitleResult key={currentId} id={currentId} />
      </SubView>
    );
  } else if (view === 'records') {
    content = (
      <SubView onBack={() => setView('upload')}>
        <DocList
          fetcher={subtitleFetcher}
          emptyText="还没有翻译过字幕"
          refreshKey={refreshKey}
          onOpen={(d) => {
            setCurrentId(d.id);
            setView('result');
          }}
        />
      </SubView>
    );
  } else {
    content = (
      <DocUpload
        label="上传字幕文件"
        visual={<Illustration src="/illustrations/hero-subtitle.png" width={128} height={128} />}
        title="点击或拖拽上传,即享字幕翻译"
        hint="SRT、VTT,单个文件不超过 5MB,时间轴会被保留"
        exts={SUBTITLE_EXTS}
        maxBytes={MAX_SUBTITLE_BYTES}
        onCreated={(d) => {
          setCurrentId(d.id);
          setRefreshKey((k) => k + 1);
          setView('result');
        }}
      />
    );
  }

  return (
    <WorkspaceCard
      tools={
        view === 'upload' ? (
          <>
            <GlossaryButton />
            <RecordsButton label="字幕翻译记录" onClick={() => setView('records')} />
          </>
        ) : null
      }
    >
      {content}
    </WorkspaceCard>
  );
}
