import {useState} from 'react';
import {Glyph} from '../components/layout/Illustration';
import {useNavigate} from 'react-router-dom';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {StackItem} from '@astryxdesign/core/Stack';
import {Card} from '@astryxdesign/core/Card';
import {Heading} from '@astryxdesign/core/Heading';
import {Button} from '@astryxdesign/core/Button';
import {TextInput} from '@astryxdesign/core/TextInput';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {api} from '../api';
import {useAuth} from '../auth';
import {errorMessage} from '../lib/format';
import {useNotify} from '../lib/notice';
import {useCountdown} from '../lib/hooks';
import {validateAccount, validateCode, validateNewPassword, type Channel} from '../lib/validators';

export default function ForgotPassword() {
  const navigate = useNavigate();
  const {openLogin} = useAuth();
  const notify = useNotify();
  const [channel, setChannel] = useState<Channel>('sms');
  const [account, setAccount] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);
  const [cooldown, setCooldown] = useCountdown();

  const accountError = validateAccount(channel, account);
  const codeError = validateCode(code);
  const passwordError = validateNewPassword(password);
  const confirmError = !confirm ? '请再次输入新密码' : confirm !== password ? '两次输入的密码不一致' : null;

  const changeChannel = (c: string) => {
    setChannel(c as Channel);
    setAccount('');
    setCode('');
  };

  const sendCode = async () => {
    if (accountError) return void notify.error(accountError);
    setSending(true);
    try {
      const r = await api.sendCode(account.trim(), channel, 'reset');
      notify.info(r.hint || '演示环境验证码固定为 000000');
      setCooldown(60);
    } catch (e) {
      notify.error(errorMessage(e, '验证码发送失败'));
    } finally {
      setSending(false);
    }
  };

  const submit = async () => {
    if (busy) return;
    const invalid = accountError || codeError || passwordError || confirmError;
    if (invalid) return void notify.error(invalid);
    setBusy(true);
    try {
      await api.resetPassword({account: account.trim(), code: code.trim(), password});
      setDone(true);
    } catch (e) {
      notify.error(errorMessage(e, '重置密码失败'));
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <VStack align="center" padding={6}>
        <EmptyState
          icon={<Glyph name="check" size={32} />}
          title="密码已重置"
          description="请使用新密码登录你的账号。"
          actions={
            <Button
              label="去登录"
              variant="primary"
              onClick={() => {
                navigate('/');
                openLogin();
              }}
            />
          }
        />
      </VStack>
    );
  }

  return (
    <VStack align="center" padding={4}>
      <Card padding={6} width="100%" maxWidth={480}>
        <VStack gap={4}>
          <Heading level={2}>找回密码</Heading>

          <VStack gap={2}>
            <SegmentedControl label="账号类型" value={channel} onChange={changeChannel} size="sm" layout="fill">
              <SegmentedControlItem value="sms" label="手机号" />
              <SegmentedControlItem value="email" label="邮箱" />
            </SegmentedControl>
            <TextInput
              label={channel === 'sms' ? '手机号' : '邮箱'}
              isLabelHidden
              type={channel === 'email' ? 'email' : 'text'}
              inputMode={channel === 'sms' ? 'tel' : undefined}
              placeholder={channel === 'sms' ? '请输入注册时使用的手机号' : '请输入注册时使用的邮箱'}
              value={account}
              onChange={setAccount}
            />
          </VStack>

          <HStack gap={2} align="start">
            <StackItem size="fill">
              <TextInput
                label="验证码"
                isLabelHidden
                placeholder="请输入验证码"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(v) => setCode(v.replace(/\D/g, '').slice(0, 8))}
              />
            </StackItem>
            <Button label={cooldown > 0 ? `${cooldown}s 后重发` : '获取验证码'} isDisabled={cooldown > 0} isLoading={sending} onClick={sendCode} />
          </HStack>

          <VStack gap={2}>
            <TextInput label="新密码" isLabelHidden type="password" autoComplete="new-password" placeholder="新密码(6-32 位)" value={password} onChange={setPassword} />
            <TextInput
              label="确认新密码"
              isLabelHidden
              type="password"
              autoComplete="new-password"
              placeholder="再次输入新密码"
              value={confirm}
              onChange={setConfirm}
              onEnter={submit}
            />
          </VStack>

          <Button label="重置密码" variant="primary" width="100%" isLoading={busy} onClick={submit} />
        </VStack>
      </Card>
    </VStack>
  );
}
