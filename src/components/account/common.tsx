import {useCallback, useEffect, useRef, useState, type ReactNode} from 'react';
import {VStack} from '@astryxdesign/core/VStack';
import {HStack} from '@astryxdesign/core/HStack';
import {Heading} from '@astryxdesign/core/Heading';
import {Text} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';
import {Spinner} from '@astryxdesign/core/Spinner';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {ApiError} from '../../api';
import {useAuth} from '../../auth';
import {useNotify} from '../../lib/notice';

export function errMsg(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error && e.message) return e.message;
  return '操作失败,请稍后重试';
}

/** Table rows must be string-keyed records; our API interfaces are structurally compatible. */
export function asRows<T extends object>(items: T[]): (T & Record<string, unknown>)[] {
  return items as (T & Record<string, unknown>)[];
}

export const fmtDate = (ms: number | null | undefined) => (ms ? new Date(ms).toLocaleDateString('zh-CN') : '-');

/** Renders children only for a logged-in user; re-renders as soon as one appears (e.g. after the login dialog). */
export function AuthGate({children, description = '登录后即可使用该功能'}: {children: ReactNode; description?: string}) {
  const {user, ready, openLogin} = useAuth();
  if (!ready) {
    return (
      <VStack align="center" padding={8}>
        <Spinner label="加载中" />
      </VStack>
    );
  }
  if (!user) {
    return <EmptyState title="请先登录" description={description} actions={<Button label="登录" variant="primary" onClick={openLogin} />} />;
  }
  return <>{children}</>;
}

export function PageHeader({title, description, actions}: {title: string; description?: string; actions?: ReactNode}) {
  return (
    <HStack justify="between" align="center" wrap="wrap" gap={3}>
      <VStack gap={1}>
        <Heading level={2}>{title}</Heading>
        {description ? <Text color="secondary">{description}</Text> : null}
      </VStack>
      {actions ? <HStack gap={2} wrap="wrap">{actions}</HStack> : null}
    </HStack>
  );
}

/** Toasts a load error once per new error, with a retry action. */
export function useErrorToast(error: string | null, onRetry?: () => void) {
  const notify = useNotify();
  const retry = useRef(onRetry);
  retry.current = onRetry;
  useEffect(() => {
    if (error) notify.error(error, {action: retry.current ? <Button label="重试" size="sm" onClick={() => retry.current?.()} /> : undefined});
  }, [error, notify]);
}

export function useLoad<T>(loader: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    loader()
      .then(
        (d) => {
          if (!alive) return;
          setData(d);
          setError(null);
        },
        (e) => alive && setError(errMsg(e)),
      )
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return {data, setData, error, loading, reload};
}

export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function copyText(text: string): Promise<boolean> {
  return navigator.clipboard.writeText(text).then(
    () => true,
    () => false,
  );
}
