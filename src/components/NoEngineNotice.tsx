import {useEffect} from 'react';
import {useNavigate} from 'react-router-dom';
import {Button} from '@astryxdesign/core/Button';
import {useAuth} from '../auth';
import {useEngines} from '../engines';
import {useNotify} from '../lib/notice';

/** Points a logged-in user without any translation engine to the settings page. */
export function NoEngineNotice() {
  const {user} = useAuth();
  const {engines, loaded} = useEngines();
  const notify = useNotify();
  const navigate = useNavigate();
  const missing = !!user && loaded && engines.length === 0;

  useEffect(() => {
    if (!missing) return;
    notify.info('还没有可用的翻译引擎,请先在账号设置中添加。', {
      action: <Button label="去设置" variant="secondary" size="sm" onClick={() => navigate('/setting')} />,
    });
  }, [missing, notify, navigate]);

  return null;
}
