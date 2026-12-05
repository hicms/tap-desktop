import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Glyph} from '../components/layout/Illustration';
import {useSearchParams} from 'react-router-dom';
import {VStack} from '@astryxdesign/core/VStack';
import {Stack, StackItem} from '@astryxdesign/core/Stack';
import {Divider} from '@astryxdesign/core/Divider';
import {Switch} from '@astryxdesign/core/Switch';
import {Button} from '@astryxdesign/core/Button';
import {IconButton} from '@astryxdesign/core/IconButton';
import {useToast} from '@astryxdesign/core/Toast';
import {useNotify} from '../lib/notice';
import {useMediaQuery} from '@astryxdesign/core/hooks';
import {useAuth} from '../auth';
import {useConfig} from '../config';
import {useValidEngineId} from '../engines';
import {NoEngineNotice} from '../components/NoEngineNotice';
import {FeedbackDialog} from '../components/FeedbackDialog';
import {AddTermDialog} from '../components/text/AddTermDialog';
import {SourceLanguageSelect, TargetLanguageSelect} from '../components/text/LanguageSelect';
import {useTranslateResources} from '../components/text/useResources';
import {guessLang, isUrlText} from '../lib/format';
import {WorkspaceCard} from '../components/layout/WorkspaceCard';
import {ExplainDialog} from '../components/text/ExplainDialog';
import {ResultHeader} from '../components/text/ResultHeader';
import {ResultPane} from '../components/text/ResultPane';
import {SourcePane} from '../components/text/SourcePane';
import {UrlBanner} from '../components/text/UrlBanner';
import {useFavorite} from '../components/text/useFavorite';
import {useSpeech, type SpeechTarget} from '../components/text/useSpeech';
import {useTextTranslation} from '../components/text/useTextTranslation';

const MAX_CHARS = 5000;
const PREF_KEY = 'yiyi_text_prefs';

interface Prefs {
  from: string;
  to: string;
  model: string;
  engineId: string;
  styleId: string;
  glossaryId: string;
}

function loadPrefs(): Partial<Prefs> {
  const defaults = {
    from: localStorage.getItem('yiyi.pref.from') ?? undefined,
    to: localStorage.getItem('yiyi.pref.to') ?? undefined,
    model: localStorage.getItem('yiyi.pref.model') ?? undefined,
  };
  try {
    return {...defaults, ...(JSON.parse(localStorage.getItem(PREF_KEY) ?? '{}') ?? {})};
  } catch {
    return defaults;
  }
}

export default function TextTranslate() {
  const {languages: allLanguages, models} = useConfig();
  const languages = useMemo(() => allLanguages.filter((l) => l.code !== 'auto'), [allLanguages]);
  const showToast = useToast();
  const notify = useNotify();
  const [sp, setSp] = useSearchParams();
  const isNarrow = useMediaQuery('(max-width: 800px)');
  const speech = useSpeech();
  const {requireLogin} = useAuth();
  const resources = useTranslateResources();

  const codes = useMemo(() => new Set(languages.map((l) => l.code)), [languages]);
  const validFrom = useCallback((c?: string | null) => (c === 'auto' || (c && codes.has(c)) ? (c as string) : 'auto'), [codes]);
  const validTo = useCallback(
    (c?: string | null) => (c && codes.has(c) ? c : codes.has('en') ? 'en' : (languages[0]?.code ?? 'en')),
    [codes, languages],
  );

  const prefs = useRef(loadPrefs()).current;
  const [text, setText] = useState(() => (sp.get('text') ?? '').slice(0, MAX_CHARS));
  const [from, setFrom] = useState(() => validFrom(sp.get('from') ?? prefs.from));
  const [to, setTo] = useState(() => validTo(sp.get('to') ?? prefs.to));
  const [modelId, setModelId] = useState(prefs.model ?? '');
  const [pickedEngine, setEngineId] = useState(prefs.engineId ?? '');
  const engineId = useValidEngineId(pickedEngine);
  const [styleId, setStyleId] = useState(prefs.styleId ?? '');
  const [glossaryId, setGlossaryId] = useState(prefs.glossaryId ?? '');
  const [multi, setMulti] = useState(false);
  const [detected, setDetected] = useState<string | null>(null);
  const [explainText, setExplainText] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [termSrc, setTermSrc] = useState<string | null>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);

  const model = models.find((m) => m.id === modelId)?.id ?? models[0]?.id ?? '';
  const {out, multiRes, banner, setBanner, translateNow, reset, applyEdit} = useTextTranslation({text, from, to, model, engineId, styleId, glossaryId, multi, models, setTo, setDetected});
  const favorite = useFavorite(out);

  useEffect(() => {
    if (!banner) return;
    notify.error(banner);
    setBanner(null);
  }, [banner, notify, setBanner]);

  useEffect(() => {
    localStorage.setItem(PREF_KEY, JSON.stringify({from, to, model, engineId, styleId, glossaryId} satisfies Prefs));
  }, [from, to, model, engineId, styleId, glossaryId]);

  const handledSearch = useRef('');
  useEffect(() => {
    const t = sp.get('text');
    if (t === null) return;
    const key = sp.toString();
    if (handledSearch.current !== key) {
      handledSearch.current = key;
      setText(t.slice(0, MAX_CHARS));
      const f = sp.get('from');
      const tt = sp.get('to');
      if (f) setFrom(validFrom(f));
      if (tt) setTo(validTo(tt));
      setDetected(null);
    }
    setSp({}, {replace: true});
  }, [sp, setSp, validFrom, validTo]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) {
        e.preventDefault();
        translateNow();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [translateNow]);

  const onTextChange = (v: string) => {
    const chars = [...v];
    if (chars.length > MAX_CHARS) {
      setText(chars.slice(0, MAX_CHARS).join(''));
      showToast({body: `已超出 ${MAX_CHARS} 字上限,多余内容已截断`, uniqueID: 'text-limit'});
    } else setText(v);
  };

  const changeFrom = (c: string) => {
    setFrom(c);
    if (c !== 'auto') setDetected(null);
    if (c === to && c !== 'auto') setTo(from !== 'auto' ? from : (detected ?? (c === 'zh' ? 'en' : 'zh')));
  };
  const changeTo = (c: string) => {
    setTo(c);
    if (c === from) setFrom('auto');
  };

  const shownDetected = from === 'auto' ? detected : null;
  const canSwap = from !== 'auto' || !!detected;
  const swap = () => {
    const newTo = from === 'auto' ? detected : from;
    if (!newTo) return;
    const dst = out.phase !== 'idle' && out.phase !== 'loading' ? out.text : '';
    reset();
    speech.stop();
    setFrom(to);
    setTo(newTo);
    setDetected(null);
    if (dst) setText(dst.slice(0, MAX_CHARS));
  };

  const clearAll = () => {
    reset();
    speech.stop();
    setText('');
    taRef.current?.focus();
  };

  const pasteFromClipboard = async () => {
    try {
      const t = await navigator.clipboard.readText();
      if (t) onTextChange(t);
    } catch {
      showToast({body: '无法读取剪贴板,请手动粘贴(Ctrl+V)', type: 'error'});
    }
  };

  const toggleSpeak = (which: SpeechTarget) => {
    if (speech.speaking === which) return speech.stop();
    const content = which === 'src' ? (out.src || text) : out.text;
    if (!content.trim()) return;
    const lang = which === 'src' ? (from !== 'auto' ? from : (shownDetected ?? guessLang(content) ?? 'en')) : out.to;
    speech.start(which, content, lang);
  };

  const openExplain = () => {
    const ta = taRef.current;
    let t = '';
    if (ta && ta.selectionStart !== ta.selectionEnd) t = ta.value.slice(ta.selectionStart, ta.selectionEnd).trim();
    if (!t) t = window.getSelection()?.toString().trim() ?? '';
    if (!t) t = (out.src || text).trim();
    if (t) setExplainText(t.slice(0, 2000));
  };

  const openAddTerm = () => {
    if (!requireLogin()) return;
    const ta = taRef.current;
    const picked = ta && ta.selectionStart !== ta.selectionEnd ? ta.value.slice(ta.selectionStart, ta.selectionEnd).trim() : '';
    setTermSrc(picked || window.getSelection()?.toString().trim() || '');
  };

  const trimmed = text.trim();
  const urlInput = isUrlText(trimmed);
  // The halves split the card equally; a pane's own content (long text, unbroken output) scrolls inside it and never sizes it.
  const panesFill = {flexBasis: 0, minWidth: 0, minHeight: 0};
  const hasOut = out.phase !== 'idle' && out.phase !== 'loading' && out.text.length > 0;

  return (
    <>
      <NoEngineNotice />
      <WorkspaceCard
        isFixedHeight
        tools={
          <>
            <Button label="译文调整" variant="ghost" size="sm" icon={<Glyph name="sparkle" />} isDisabled={multi || !hasOut} onClick={() => setEditing(true)} />
            <Button label="添加术语" variant="ghost" size="sm" icon={<Glyph name="plus" />} onClick={openAddTerm} />
            <Switch label="多模式对比" size="sm" value={multi} onChange={setMulti} />
          </>
        }
      >
        <VStack height="100%" gap={0}>
          {urlInput && <UrlBanner url={trimmed} from={from} to={to} model={model} engineId={engineId} glossaryId={glossaryId} styleId={styleId} onError={notify.error} />}
          <StackItem size="fill" style={panesFill}>
            <Stack direction={isNarrow ? 'vertical' : 'horizontal'} vAlign="stretch" height="100%">
              <StackItem size="fill" style={panesFill}>
                <SourcePane
                  languageBar={
                    <>
                      <SourceLanguageSelect languages={languages} value={from} detected={shownDetected} onChange={changeFrom} />
                      <IconButton
                        label="交换语言"
                        tooltip={canSwap ? '交换语言和文本' : '自动识别出语言后才能交换'}
                        variant="ghost"
                        size="sm"
                        isDisabled={!canSwap}
                        icon={<Glyph name="swap" />}
                        onClick={swap}
                      />
                      <TargetLanguageSelect languages={languages} value={to} onChange={changeTo} />
                    </>
                  }
                  text={text}
                  onText={onTextChange}
                  maxLength={MAX_CHARS}
                  inputRef={taRef}
                  isSpeaking={speech.speaking === 'src'}
                  isSpeechSupported={speech.supported}
                  onSpeak={() => toggleSpeak('src')}
                  onPaste={pasteFromClipboard}
                  onClear={clearAll}
                />
              </StackItem>
              <StackItem crossAlignSelf="stretch">
                <Divider orientation={isNarrow ? 'horizontal' : 'vertical'} />
              </StackItem>
              <StackItem size="fill" style={panesFill}>
                <ResultPane
                  header={
                    <ResultHeader
                      languages={languages}
                      models={models}
                      resources={resources}
                      multi={multi}
                      model={model}
                      onModel={setModelId}
                      engineId={engineId}
                      onEngine={setEngineId}
                      styleId={styleId}
                      onStyle={setStyleId}
                      glossaryId={glossaryId}
                      onGlossary={setGlossaryId}
                    />
                  }
                  out={out}
                  multi={multi}
                  models={models}
                  multiRes={multiRes}
                  isSpeaking={speech.speaking === 'dst'}
                  isSpeechSupported={speech.supported}
                  onSpeak={() => toggleSpeak('dst')}
                  onStopSpeak={speech.stop}
                  favorite={favorite}
                  onEdit={applyEdit}
                  editing={editing}
                  onEditingChange={setEditing}
                  onFeedback={() => setFeedbackOpen(true)}
                  canExplain={!!trimmed && !urlInput}
                  onExplain={openExplain}
                />
              </StackItem>
            </Stack>
          </StackItem>
        </VStack>
      </WorkspaceCard>

      <AddTermDialog isOpen={termSrc !== null} onClose={() => setTermSrc(null)} glossaries={resources.glossaries} defaultGlossaryId={glossaryId} initialSrc={termSrc ?? ''} onAdded={() => void resources.reload()} />
      <FeedbackDialog isOpen={feedbackOpen} onClose={() => setFeedbackOpen(false)} />
      <ExplainDialog isOpen={explainText !== null} onClose={() => setExplainText(null)} text={explainText ?? ''} engineId={engineId} to={out.phase === 'idle' ? to : out.to} />
    </>
  );
}
