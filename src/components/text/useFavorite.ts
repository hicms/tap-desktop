import {useState} from 'react';
import {useToast} from '@astryxdesign/core/Toast';
import {api} from '../../api';
import {useAuth} from '../../auth';
import {errorMessage, guessLang} from '../../lib/format';
import type {Out} from './useTextTranslation';

/** Favorite state of the finished translation shown in the result pane. */
export function useFavorite(out: Out) {
  const {requireLogin} = useAuth();
  const showToast = useToast();
  const [fav, setFav] = useState<{key: string; id: string} | null>(null);
  const [busy, setBusy] = useState(false);

  const key = out.phase === 'done' && out.text ? `${out.from}|${out.to}|${out.src}|${out.text}` : '';
  const isFav = !!key && fav?.key === key;

  const toggle = async () => {
    if (!key || busy || !requireLogin()) return;
    setBusy(true);
    try {
      if (isFav && fav) {
        await api.deleteFavorite(fav.id);
        setFav(null);
        showToast({body: '已取消收藏'});
      } else {
        const r = await api.addFavorite({src: out.src, dst: out.text, from: out.detected ?? (out.from === 'auto' ? (guessLang(out.src) ?? 'auto') : out.from), to: out.to});
        setFav({key, id: r.favorite.id});
        showToast({body: '已加入收藏'});
      }
    } catch (e) {
      showToast({body: errorMessage(e), type: 'error'});
    } finally {
      setBusy(false);
    }
  };

  return {canFavorite: !!key, isFav, busy, toggle};
}
