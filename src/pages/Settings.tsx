import {useMemo, useState, type ReactNode} from 'react';
import {useNavigate} from 'react-router-dom';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {Heading} from '@astryxdesign/core/Heading';
import {Button} from '@astryxdesign/core/Button';
import {AlertDialog} from '@astryxdesign/core/AlertDialog';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Selector} from '@astryxdesign/core/Selector';
import {Divider} from '@astryxdesign/core/Divider';
import {MetadataList, MetadataListItem} from '@astryxdesign/core/MetadataList';
import {useToast} from '@astryxdesign/core/Toast';
import {api, setToken} from '../api';
import {useAuth} from '../auth';
import {useConfig} from '../config';
import type {User} from '../types';
import {AuthGate, PageHeader, errMsg, fmtDate} from '../components/account/common';
import {EnginesSection} from '../components/account/EnginesSection';
import {DEFAULT_OCR_ENGINE, OCR_ENGINE_KEY, getOcrEngine, type OcrEngine} from '../lib/ocr-engine';

const PREF_FROM = 'yiyi.pref.from';
const PREF_TO = 'yiyi.pref.to';
const PREF_MODEL = 'yiyi.pref.model';
const NICKNAME_MAX = 20;

const OCR_ENGINE_OPTIONS = [
  {value: 'paddle', label: 'PP-OCRv6 识别(默认)', description: '本地运行,更准更快,支持中文、日文、英文和多种拉丁字母语言;其他语言自动改用 Tesseract'},
  {value: 'tesseract', label: 'Tesseract 识别', description: '支持更多语言,首次使用需要联网下载语言数据'},
];
const TEXT_PREFS = 'yiyi_text_prefs';

/** The text page restores its last-used choices first, so a changed default must reach that copy too. */
function patchTextPrefs(field: 'from' | 'to' | 'model', value: string | null) {
  try {
    const saved = JSON.parse(localStorage.getItem(TEXT_PREFS) ?? '{}') ?? {};
    if (value === null) delete saved[field];
    else saved[field] = value;
    localStorage.setItem(TEXT_PREFS, JSON.stringify(saved));
  } catch {
    localStorage.removeItem(TEXT_PREFS);
  }
}

export default function Settings() {
  return (
    <AuthGate description="登录后可以管理个人资料与偏好设置">
      <SettingsInner />
    </AuthGate>
  );
}

function SettingsInner() {
  const {user} = useAuth();
  if (!user) return null;
  return (
    <VStack gap={5}>
      <PageHeader title="账号设置" />
      <ProfileSection user={user} />
      <Divider />
      <PasswordSection user={user} />
      <Divider />
      <EnginesSection />
      <Divider />
      <PrefsSection />
      <Divider />
      <DangerSection />
    </VStack>
  );
}

function FormSection({title, children}: {title: string; children: ReactNode}) {
  return (
    <VStack gap={3} maxWidth={480}>
      <Heading level={4}>{title}</Heading>
      {children}
    </VStack>
  );
}

function ProfileSection({user}: {user: User}) {
  const {setUser} = useAuth();
  const showToast = useToast();
  const [nickname, setNickname] = useState(user.nickname);
  const [busy, setBusy] = useState(false);
  const isDirty = nickname.trim() !== user.nickname;

  const save = async () => {
    const n = nickname.trim();
    if (!n) return showToast({body: '昵称不能为空', type: 'error'});
    if ([...n].length > NICKNAME_MAX) return showToast({body: `昵称最多 ${NICKNAME_MAX} 个字`, type: 'error'});
    setBusy(true);
    try {
      setUser((await api.updateMe({nickname: n})).user);
      showToast({body: '昵称已更新'});
    } catch (e) {
      showToast({body: errMsg(e), type: 'error'});
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormSection title="个人资料">
      <TextInput label="昵称" value={nickname} onChange={setNickname} onEnter={save} />
      <MetadataList>
        <MetadataListItem label="账号">{user.account}</MetadataListItem>
        <MetadataListItem label="手机号">{user.phone ?? '未绑定'}</MetadataListItem>
        <MetadataListItem label="邮箱">{user.email ?? '未绑定'}</MetadataListItem>
        <MetadataListItem label="注册时间">{fmtDate(user.createdAt)}</MetadataListItem>
      </MetadataList>
      <HStack>
        <Button label="保存" variant={isDirty ? 'primary' : 'secondary'} isLoading={busy} isDisabled={!isDirty} onClick={save} />
      </HStack>
    </FormSection>
  );
}

function PasswordSection({user}: {user: User}) {
  const {refresh} = useAuth();
  const showToast = useToast();
  const [oldPw, setOldPw] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const isDirty = !!(oldPw || pw || pw2);

  const submit = async () => {
    const fail = (body: string) => showToast({body, type: 'error'});
    if (user.hasPassword && !oldPw) return fail('请输入原密码');
    if (pw.length < 6) return fail('新密码至少 6 位');
    if (pw !== pw2) return fail('两次输入的新密码不一致');
    setBusy(true);
    try {
      await api.setPassword({oldPassword: user.hasPassword ? oldPw : undefined, password: pw});
      setOldPw('');
      setPw('');
      setPw2('');
      showToast({body: user.hasPassword ? '密码已修改' : '密码已设置,之后可使用账号密码登录'});
      await refresh();
    } catch (e) {
      fail(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <FormSection title="登录密码">
      {user.hasPassword ? <TextInput label="原密码" type="password" value={oldPw} onChange={setOldPw} autoComplete="current-password" /> : null}
      <TextInput label="新密码" type="password" value={pw} onChange={setPw} autoComplete="new-password" description="至少 6 位" />
      <TextInput label="确认新密码" type="password" value={pw2} onChange={setPw2} autoComplete="new-password" onEnter={submit} />
      <HStack>
        <Button label={user.hasPassword ? '修改密码' : '设置密码'} variant={isDirty ? 'primary' : 'secondary'} isLoading={busy} isDisabled={!isDirty} onClick={submit} />
      </HStack>
    </FormSection>
  );
}

function PrefsSection() {
  const {languages, models} = useConfig();
  const showToast = useToast();
  const [from, setFrom] = useState(() => localStorage.getItem(PREF_FROM) ?? 'auto');
  const [to, setTo] = useState(() => localStorage.getItem(PREF_TO) ?? 'en');
  const [model, setModel] = useState(() => localStorage.getItem(PREF_MODEL) ?? models[0]?.id ?? '');
  const [ocrEngine, setOcrEngine] = useState<OcrEngine>(getOcrEngine);

  const fromOptions = useMemo(
    () => [{value: 'auto', label: '自动识别'}, ...languages.map((l) => ({value: l.code, label: l.nameZh}))],
    [languages],
  );
  const toOptions = useMemo(() => languages.map((l) => ({value: l.code, label: l.nameZh})), [languages]);
  const modelOptions = useMemo(() => models.map((m) => ({value: m.id, label: m.name, description: m.description})), [models]);

  const persist = (key: string, field: 'from' | 'to' | 'model', set: (v: string) => void) => (v: string) => {
    localStorage.setItem(key, v);
    patchTextPrefs(field, v);
    set(v);
    showToast({body: '已保存'});
  };

  const changeOcrEngine = (v: string) => {
    const next = v === 'tesseract' ? 'tesseract' : 'paddle';
    localStorage.setItem(OCR_ENGINE_KEY, next);
    setOcrEngine(next);
    showToast({body: '已保存'});
  };

  const reset = () => {
    [PREF_FROM, PREF_TO, PREF_MODEL, OCR_ENGINE_KEY].forEach((k) => localStorage.removeItem(k));
    setOcrEngine(DEFAULT_OCR_ENGINE);
    (['from', 'to', 'model'] as const).forEach((k) => patchTextPrefs(k, null));
    setFrom('auto');
    setTo('en');
    setModel(models[0]?.id ?? '');
    showToast({body: '已恢复默认'});
  };

  return (
    <FormSection title="偏好设置">
      <Selector label="默认源语言" options={fromOptions} value={from} onChange={persist(PREF_FROM, 'from', setFrom)} hasSearch />
      <Selector label="默认目标语言" options={toOptions} value={to} onChange={persist(PREF_TO, 'to', setTo)} hasSearch />
      <Selector label="默认翻译模式" options={modelOptions} value={model} onChange={persist(PREF_MODEL, 'model', setModel)} />
      <Selector
        label="图片文字识别引擎"
        description="用于图片翻译和图文翻译的文字识别"
        options={OCR_ENGINE_OPTIONS}
        value={ocrEngine}
        onChange={changeOcrEngine}
      />
      <HStack>
        <Button label="恢复默认" variant="ghost" onClick={reset} />
      </HStack>
    </FormSection>
  );
}

function DangerSection() {
  const navigate = useNavigate();
  const {refresh} = useAuth();
  const showToast = useToast();
  const [isOpen, setIsOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      await api.deleteMe();
      // The token is already invalid server-side; clearing it directly avoids a pointless 401 from /auth/logout.
      setToken(null);
      await refresh();
      navigate('/');
    } catch (e) {
      showToast({body: errMsg(e), type: 'error'});
      setBusy(false);
      setIsOpen(false);
    }
  };

  return (
    <FormSection title="注销账号">
      <HStack>
        <Button label="注销账号" variant="destructive" onClick={() => setIsOpen(true)} />
      </HStack>
      <AlertDialog
        isOpen={isOpen}
        onOpenChange={(o) => !o && !busy && setIsOpen(false)}
        title="确认注销账号?"
        description="账号及全部数据(历史、收藏、术语库、风格)将被永久删除,无法恢复。"
        actionLabel="永久注销"
        cancelLabel="取消"
        isActionLoading={busy}
        onAction={submit}
      />
    </FormSection>
  );
}
