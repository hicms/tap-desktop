import {useCallback, useEffect, useState} from 'react';
import {useToast} from '@astryxdesign/core/Toast';
import {isTtsSupported, speak, stopSpeaking} from '../../lib/tts';

export type SpeechTarget = 'src' | 'dst';

export function useSpeech() {
  const showToast = useToast();
  const [speaking, setSpeaking] = useState<SpeechTarget | null>(null);

  const stop = useCallback(() => {
    stopSpeaking();
    setSpeaking(null);
  }, []);

  const start = useCallback(
    (which: SpeechTarget, content: string, lang: string) => {
      setSpeaking(which);
      speak(content, lang, (failed) => {
        setSpeaking((cur) => (cur === which ? null : cur));
        if (failed) showToast({body: '当前浏览器无法朗读该语言', type: 'error'});
      });
    },
    [showToast],
  );

  useEffect(() => stopSpeaking, []);

  return {speaking, supported: isTtsSupported(), start, stop};
}
