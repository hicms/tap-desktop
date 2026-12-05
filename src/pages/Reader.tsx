import {useCallback, useEffect, useRef, useState} from 'react';
import {Glyph} from '../components/layout/Illustration';
import {useNavigate, useParams} from 'react-router-dom';
import {AlertDialog} from '@astryxdesign/core/AlertDialog';
import {Badge} from '@astryxdesign/core/Badge';
import {Button} from '@astryxdesign/core/Button';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {Heading} from '@astryxdesign/core/Heading';
import {Grid} from '@astryxdesign/core/Grid';
import {HStack} from '@astryxdesign/core/HStack';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Layout} from '@astryxdesign/core/Layout';
import {Link} from '@astryxdesign/core/Link';
import {ProgressBar} from '@astryxdesign/core/ProgressBar';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {Selector} from '@astryxdesign/core/Selector';
import {Skeleton} from '@astryxdesign/core/Skeleton';
import {StackItem} from '@astryxdesign/core/Stack';
import {Text} from '@astryxdesign/core/Text';
import {VStack} from '@astryxdesign/core/VStack';
import {api, ApiError} from '../api';
import {useAuth} from '../auth';
import {langName, useConfig} from '../config';
import {DownloadMenu} from '../components/docs/DownloadMenu';
import type {TextSize} from '../components/docs/EditableTranslation';
import {ParagraphRow, type ViewMode} from '../components/docs/ParagraphRow';
import {RetranslateDialog} from '../components/docs/RetranslateDialog';
import {KIND_LABEL, STATUS_LABEL, STATUS_VARIANT, docTitle, errMsg, isActive, speechLang} from '../components/docs/labels';
import {useDoc} from '../components/docs/useDoc';
import {useNotify} from '../lib/notice';

const CHUNK = 100;
const PREFS_KEY = 'yiyi_reader_prefs';
type SizeKey = 'sm' | 'md' | 'lg';
const SIZE_MAP: Record<SizeKey, TextSize> = {sm: 'sm', md: 'base', lg: 'lg'};
const MODES: ViewMode[] = ['split', 'bilingual', 'translated', 'source'];
const SIZE_OPTIONS = [
  {value: 'sm', label: '小字号'},
  {value: 'md', label: '中字号'},
  {value: 'lg', label: '大字号'},
];
const READER_WIDTH = 1100;

function loadPrefs(): {mode: ViewMode; size: SizeKey} {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}');
    return {
      mode: MODES.includes(p.mode) ? p.mode : 'split',
      size: p.size === 'sm' || p.size === 'lg' ? p.size : 'md',
    };
  } catch {
    return {mode: 'split', size: 'md'};
  }
}

const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;

export default function Reader() {
  const {id} = useParams();
  const navigate = useNavigate();
  const {user, ready, openLogin} = useAuth();
  const {languages} = useConfig();
  const {doc, setDoc, paragraphs, loading, error, reload, editParagraph} = useDoc(id, !!user);
  const [prefs, setPrefs] = useState(loadPrefs);
  const [visible, setVisible] = useState(CHUNK);
  const notify = useNotify();
  const latest = useRef({setDoc, reload});
  latest.current = {setDoc, reload};
  const [copied, setCopied] = useState<number | null>(null);
  const [speaking, setSpeaking] = useState<number | null>(null);
  const [retrans, setRetrans] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const sentinel = useRef<HTMLElement>(null);
  const langs = useRef({from: 'auto', to: 'zh'});
  const copyTimer = useRef<number>(0);

  if (doc) langs.current = {from: doc.from, to: doc.to};

  useEffect(() => {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  }, [prefs]);

  useEffect(() => {
    setVisible(CHUNK);
  }, [id]);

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

  useEffect(() => {
    const el = sentinel.current;
    if (!el || visible >= paragraphs.length) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setVisible((v) => v + CHUNK);
      },
      {rootMargin: '800px'},
    );
    io.observe(el);
    return () => io.disconnect();
  }, [visible, paragraphs.length]);

  useEffect(
    () => () => {
      window.clearTimeout(copyTimer.current);
      if (canSpeak) window.speechSynthesis.cancel();
    },
    [],
  );

  const onSave = useCallback(
    (index: number, value: string) => {
      editParagraph(index, value).catch((e) => notify.error('保存译文失败,已恢复原内容:' + errMsg(e)));
    },
    [editParagraph, notify],
  );

  const onCopy = useCallback((index: number, text: string) => {
    navigator.clipboard.writeText(text).then(
      () => {
        setCopied(index);
        window.clearTimeout(copyTimer.current);
        copyTimer.current = window.setTimeout(() => setCopied(null), 1500);
      },
      () => notify.error('复制失败,请检查浏览器剪贴板权限'),
    );
  }, [notify]);

  const speakingRef = useRef<number | null>(null);
  const onSpeak = useCallback((index: number, text: string, side: 'src' | 'dst') => {
    const synth = window.speechSynthesis;
    synth.cancel();
    if (speakingRef.current === index) {
      speakingRef.current = null;
      setSpeaking(null);
      return;
    }
    const u = new SpeechSynthesisUtterance(text);
    const lang = speechLang(side === 'dst' ? langs.current.to : langs.current.from);
    if (lang) u.lang = lang;
    const finish = () => {
      if (speakingRef.current === index) {
        speakingRef.current = null;
        setSpeaking(null);
      }
    };
    u.onend = finish;
    u.onerror = finish;
    speakingRef.current = index;
    setSpeaking(index);
    synth.speak(u);
  }, []);

  if (!ready) return <Skeleton height={200} />;
  if (!user) {
    return <EmptyState title="登录后查看译文" description="文档翻译记录保存在你的账号下,请先登录" actions={<Button label="登录" variant="primary" onClick={openLogin} />} />;
  }
  if (loading && !doc) {
    return (
      <VStack gap={3}>
        <Skeleton height={32} width={320} />
        <Skeleton height={24} />
        <Skeleton height={200} />
      </VStack>
    );
  }
  if (!doc) {
    const missing = error instanceof ApiError && [403, 404].includes(error.status);
    return (
      <EmptyState
        title={missing ? '文档不存在或无权访问' : '加载失败'}
        description={missing ? '它可能已被删除,或不属于当前账号' : error?.message}
        actions={
          <HStack gap={2}>
            <Button label="返回文档翻译" variant="primary" onClick={() => navigate('/document')} />
            {!missing && <Button label="重试" onClick={() => void reload()} />}
          </HStack>
        }
      />
    );
  }

  const active = isActive(doc.status);
  const shown = paragraphs.slice(0, visible);
  const split = prefs.mode === 'split';
  const back = () => (window.history.length > 1 ? navigate(-1) : navigate('/document'));

  const remove = async () => {
    setDeleting(true);
    try {
      await api.deleteDoc(doc.id);
      navigate('/document', {replace: true});
    } catch (e) {
      notify.error(errMsg(e));
      setConfirmDelete(false);
      setDeleting(false);
    }
  };

  return (
    <Layout height="auto" padding={0} contentWidth={READER_WIDTH}>
      <VStack gap={5}>
        <HStack gap={2} align="center" wrap="wrap">
          <IconButton label="返回" tooltip="返回" variant="ghost" icon={<Glyph name="arrow-left" />} onClick={back} />
          <StackItem size="fill">
            <Heading level={3} maxLines={1}>{docTitle(doc)}</Heading>
          </StackItem>
          <Badge label={STATUS_LABEL[doc.status]} variant={STATUS_VARIANT[doc.status]} />
          <SegmentedControl label="阅读模式" size="sm" value={prefs.mode} onChange={(v) => setPrefs((p) => ({...p, mode: v as ViewMode}))}>
            <SegmentedControlItem value="split" label="左右分栏" />
            <SegmentedControlItem value="bilingual" label="双语对照" />
            <SegmentedControlItem value="translated" label="仅译文" />
            <SegmentedControlItem value="source" label="仅原文" />
          </SegmentedControl>
          <Selector
            label="字号"
            isLabelHidden
            size="sm"
            variant="ghost"
            startIcon={<Glyph name="text-size" />}
            options={SIZE_OPTIONS}
            value={prefs.size}
            onChange={(v) => setPrefs((p) => ({...p, size: v as SizeKey}))}
          />
          <DownloadMenu doc={doc} />
          <Button label="重新翻译" variant="ghost" size="sm" onClick={() => setRetrans(true)} isDisabled={active} />
          <IconButton label="删除" tooltip="删除" variant="ghost" size="sm" icon={<Glyph name="trash" />} onClick={() => setConfirmDelete(true)} />
        </HStack>

        <HStack gap={3} align="center" wrap="wrap">
          <Text type="supporting">
            {KIND_LABEL[doc.kind]} · {langName(languages, doc.from)} → {langName(languages, doc.to)} · {doc.total} 段
          </Text>
          {doc.sourceUrl && (
            <Link href={doc.sourceUrl} isExternalLink maxLines={1}>
              查看原网页
            </Link>
          )}
        </HStack>

        {active && (
          <ProgressBar
            label="翻译进度"
            value={doc.done}
            max={Math.max(doc.total, 1)}
            isIndeterminate={doc.total === 0}
            hasValueLabel
            formatValueLabel={(v, m) => `${v}/${m} 段`}
          />
        )}

        {split && (
          <Grid columns={2} gap={6}>
            <Text type="supporting">原文({langName(languages, doc.from)})</Text>
            <Text type="supporting">译文({langName(languages, doc.to)})</Text>
          </Grid>
        )}

        {paragraphs.length === 0 ? (
          active ? (
            <VStack gap={2}>
              <Text type="supporting">正在解析文档并翻译…</Text>
              <Skeleton height={20} />
              <Skeleton height={20} />
              <Skeleton height={20} width="70%" />
            </VStack>
          ) : doc.status === 'failed' ? null : (
            <EmptyState isCompact title="文档中没有可显示的内容" />
          )
        ) : (
          <VStack gap={0}>
            {shown.map((p) => (
              <ParagraphRow
                key={p.index}
                p={p}
                mode={prefs.mode}
                size={SIZE_MAP[prefs.size]}
                isPending={active && !p.dst.trim()}
                isCopied={copied === p.index}
                isSpeaking={speaking === p.index}
                canSpeak={canSpeak}
                onSave={onSave}
                onCopy={onCopy}
                onSpeak={onSpeak}
              />
            ))}
            {visible < paragraphs.length && (
              <VStack ref={sentinel} align="center" paddingBlock={4}>
                <Button label={`加载更多(已显示 ${visible}/${paragraphs.length} 段)`} variant="secondary" onClick={() => setVisible((v) => v + CHUNK)} />
              </VStack>
            )}
          </VStack>
        )}

        <RetranslateDialog
          doc={retrans ? doc : null}
          onClose={() => setRetrans(false)}
          onDone={(d) => {
            setRetrans(false);
            setDoc(d);
            void reload();
          }}
        />
        <AlertDialog
          isOpen={confirmDelete}
          onOpenChange={(o) => !o && !deleting && setConfirmDelete(false)}
          title="删除文档"
          description={`确定要删除「${docTitle(doc)}」吗?译文与原文将一并删除,此操作无法撤销。`}
          actionLabel="删除"
          cancelLabel="取消"
          isActionLoading={deleting}
          onAction={remove}
        />
      </VStack>
    </Layout>
  );
}
