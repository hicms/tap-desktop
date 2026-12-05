import {useEffect, useState} from 'react';
import {Dialog} from '@astryxdesign/core/Dialog';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {TextInput} from '@astryxdesign/core/TextInput';
import {InputGroup} from '@astryxdesign/core/InputGroup';
import {Button} from '@astryxdesign/core/Button';
import {Link} from '@astryxdesign/core/Link';
import {Text} from '@astryxdesign/core/Text';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Heading} from '@astryxdesign/core/Heading';
import {Divider} from '@astryxdesign/core/Divider';
import {Icon} from '@astryxdesign/core/Icon';
import {Illustration} from './layout/Illustration';
import {StackItem} from '@astryxdesign/core/Stack';
import {api} from '../api';
import {useAuth} from '../auth';
import {errorMessage} from '../lib/format';
import {useNotify} from '../lib/notice';
import {useCountdown} from '../lib/hooks';
import {validateAnyAccount, validateCode, type Channel} from '../lib/validators';

type Mode = 'code' | 'password';

const channelOf = (account: string): Channel => (account.includes('@') ? 'email' : 'sms');

export function LoginDialog({isOpen, onClose}: {isOpen: boolean; onClose: () => void}) {
  const {completeLogin} = useAuth();
  const notify = useNotify();
  const [mode, setMode] = useState<Mode>('code');
  const [account, setAccount] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [cooldown, setCooldown] = useCountdown();

  useEffect(() => {
    if (isOpen) return;
    setBusy(false);
    setCode('');
    setPassword('');
  }, [isOpen]);

  const channel = channelOf(account);
  const accountError = validateAnyAccount(account);
  const secretError = mode === 'code' ? validateCode(code) : password ? null : '请输入密码';

  const changeMode = () => {
    setMode(mode === 'code' ? 'password' : 'code');
  };

  const sendCode = async () => {
    if (accountError) return void notify.error(accountError);
    setSending(true);
    try {
      const r = await api.sendCode(account.trim(), channel, 'login');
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
    const invalid = accountError || secretError;
    if (invalid) return void notify.error(invalid);
    setBusy(true);
    try {
      const r =
        mode === 'code'
          ? await api.login({channel, account: account.trim(), code: code.trim()})
          : await api.login({channel: 'password', account: account.trim(), password});
      completeLogin(r.token, r.user);
    } catch (e) {
      notify.error(errorMessage(e, '登录失败'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog isOpen={isOpen} onOpenChange={(o) => !o && onClose()} width={720} padding={0} purpose="form" aria-label="登录 / 注册">
      <HStack align="stretch">
        <VStack width={260} align="center" justify="center">
          <Illustration src="/illustrations/login-brand.png" width={260} height={428} alt="云译 一站翻译" />
        </VStack>
        <HStack align="stretch">
          <Divider orientation="vertical" />
        </HStack>
        <StackItem size="fill">
          <VStack gap={8} padding={8} height="100%" justify="center">
            <HStack justify="between" align="start">
              <VStack gap={2}>
                <Heading level={1} type="display-3">登录 / 注册</Heading>
                <Text color="secondary">{mode === 'code' ? '未注册将自动创建账号' : '使用手机号或邮箱和密码登录'}</Text>
              </VStack>
              <IconButton label="关闭" variant="ghost" size="sm" icon={<Icon icon="close" />} onClick={onClose} />
            </HStack>
            <VStack gap={5}>
              <TextInput
                label="手机号或邮箱"
                isLabelHidden
                size="lg"
                inputMode={channel === 'sms' ? 'tel' : 'email'}
                autoComplete="username"
                placeholder="手机号或邮箱"
                value={account}
                onChange={setAccount}
                onEnter={submit}
                hasAutoFocus
              />
              {mode === 'code' ? (
                <InputGroup label="验证码" isLabelHidden size="lg">
                    <TextInput
                      label="验证码"
                      isLabelHidden
                      size="lg"
                      placeholder="验证码"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      value={code}
                      onChange={(v) => setCode(v.replace(/\D/g, '').slice(0, 8))}
                      onEnter={submit}
                    />
                    <Button
                      label={cooldown > 0 ? `${cooldown}s 后重发` : '获取验证码'}
                      variant="ghost"
                      isDisabled={cooldown > 0}
                      isLoading={sending}
                      onClick={sendCode}
                    />
                </InputGroup>
              ) : (
                <TextInput
                  label="密码"
                  isLabelHidden
                  size="lg"
                  type="password"
                  autoComplete="current-password"
                  placeholder="密码"
                  value={password}
                  onChange={setPassword}
                  onEnter={submit}
                />
              )}
            </VStack>

            <Button label={mode === 'code' ? '登录 / 注册' : '登录'} variant="primary" size="lg" width="100%" isLoading={busy} onClick={submit} />

            <HStack justify="center" align="center" gap={2}>
              <Button label={mode === 'code' ? '使用密码登录' : '使用验证码登录'} variant="ghost" onClick={changeMode} />
              {mode === 'password' && (
                <Link href="/forget-password" size="sm" onClick={onClose}>
                  忘记密码?
                </Link>
              )}
            </HStack>
          </VStack>
        </StackItem>
      </HStack>
    </Dialog>
  );
}
