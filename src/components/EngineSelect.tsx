import {useMemo} from 'react';
import {Selector} from '@astryxdesign/core/Selector';
import {Glyph} from './layout/Illustration';
import {useAuth} from '../auth';
import {useEngines} from '../engines';

interface Props {
  /** '' selects the account's default engine. */
  value: string;
  onChange: (id: string) => void;
  isDisabled?: boolean;
  withIcon?: boolean;
}

export function EngineSelect({value, onChange, isDisabled, withIcon}: Props) {
  const {user} = useAuth();
  const {engines} = useEngines();
  const options = useMemo(() => engines.map((e) => ({value: e.id, label: e.name, description: e.model})), [engines]);
  const fallback = engines.find((e) => e.isDefault)?.id ?? engines[0]?.id ?? '';
  const current = engines.some((e) => e.id === value) ? value : fallback;
  const unavailable = !user || !engines.length;

  return (
    <Selector
      label="翻译引擎"
      isLabelHidden
      variant="ghost"
      size="sm"
      startIcon={withIcon ? <Glyph name="engine" /> : undefined}
      options={unavailable ? [{value: '', label: '未配置引擎', description: ''}] : options}
      value={unavailable ? '' : current}
      onChange={(v) => onChange(v ?? '')}
      isDisabled={isDisabled || unavailable}
      disabledMessage={isDisabled ? undefined : user ? '请先在账号设置中添加翻译引擎' : '登录后可用'}
    />
  );
}
