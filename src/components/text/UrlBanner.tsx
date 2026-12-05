import {useEffect, useRef} from 'react';
import {useNavigate} from 'react-router-dom';
import {Button} from '@astryxdesign/core/Button';
import {api} from '../../api';
import {useAuth} from '../../auth';
import {errorMessage} from '../../lib/format';
import {useNotify} from '../../lib/notice';

interface Props {
  url: string;
  from: string;
  to: string;
  model: string;
  engineId: string;
  glossaryId: string;
  styleId: string;
  onError: (message: string) => void;
}

export function UrlBanner(props: Props) {
  const navigate = useNavigate();
  const {requireLogin} = useAuth();
  const notify = useNotify();
  const latest = useRef(props);
  latest.current = props;
  const {url} = props;

  useEffect(() => {
    const translatePage = async () => {
      if (!requireLogin()) return;
      const {url, from, to, model, engineId, glossaryId, styleId, onError} = latest.current;
      try {
        const {doc} = await api.createDocFromUrl({
          url,
          kind: /\.pdf(\?|#|$)/i.test(url) ? 'pdf' : 'web',
          from,
          to,
          model: model || undefined,
          engineId: engineId || undefined,
          glossaryId: glossaryId || undefined,
          styleId: styleId || undefined,
        });
        navigate(`/read/${doc.id}`);
      } catch (e) {
        onError(errorMessage(e, '网页翻译失败'));
      }
    };
    return notify.info('检测到网址:可翻译整个网页,生成双语对照阅读页。', {
      action: <Button label="翻译此网页" variant="secondary" size="sm" clickAction={translatePage} />,
    });
  }, [url, notify, navigate, requireLogin]);

  return null;
}
