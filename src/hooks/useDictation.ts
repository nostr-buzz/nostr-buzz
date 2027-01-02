import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { useAi } from '@/hooks/useAi';
import { useChatSettings } from '@/hooks/useChatSettings';
import { useToast } from '@/hooks/useToast';
import { browserCanListen, checkModel, deviceCanListen, type Dictation, type DictationEngine, modelState, startDictation, subscribeModel } from '@/lib/dictation/engine';
import { t } from '@/lib/i18n';

/** Which ways of speaking instead of typing there are here, and the state of the model for the first. */
export function useDictationSupport() {
  const [device, setDevice] = useState<boolean>();
  const [browser] = useState(browserCanListen);
  const model = useSyncExternalStore(subscribeModel, modelState, modelState);
  useEffect(() => {
    let gone = false;
    void deviceCanListen().then((can) => {
      if (gone) return;
      setDevice(can);
      if (can && modelState().status === 'unknown') void checkModel();
    });
    return () => { gone = true; };
  }, []);
  return { device: !!device, browser, model, offered: !!device || browser, known: device !== undefined };
}

export type DictationPhase = 'off' | 'starting' | 'listening' | 'ending';

/**
 * Speaking into a text field. `insert` gets each finished sentence, to put where the caret is; nothing is
 * ever sent by itself. Draw it with DictationButton and DictationBar.
 */
export function useDictation(insert: (text: string) => void) {
  const { settings: { dictationEngine, dictationLanguage }, updateSettings } = useChatSettings();
  const support = useDictationSupport();
  const ai = useAi();
  const { toast } = useToast();
  const [phase, setPhase] = useState<DictationPhase>('off');
  const [partial, setPartial] = useState('');
  const [choosing, setChoosing] = useState(false);
  const session = useRef<Dictation | undefined>(undefined);
  const newest = useRef<object | undefined>(undefined);
  const write = useRef(insert);
  useEffect(() => { write.current = insert; });

  const listen = (engine: DictationEngine) => {
    setChoosing(false);
    setPartial('');
    setPhase('starting');
    // Only the newest one is listened to. Some browsers answer before they have even started.
    const mine = {};
    newest.current = mine;
    const now = () => newest.current === mine;
    session.current = startDictation(engine, dictationLanguage, ai.offered, {
      onListening: () => { if (now()) setPhase('listening'); },
      onPartial: (text) => { if (now()) setPartial(text); },
      onText: (text) => { if (now()) write.current(text); },
      onEnd: (error) => {
        if (!now()) return;
        session.current = undefined;
        setPhase('off');
        setPartial('');
        if (error) toast({ title: t('Could not listen'), description: error.message, variant: 'destructive' });
      },
    });
  };
  const start = () => {
    if (session.current) return;
    if (dictationEngine === 'browser' && support.browser) listen('browser');
    else if (dictationEngine === 'device' && support.device) {
      // The field can be gone, or the wish given up, before the answer is here.
      const mine = {};
      newest.current = mine;
      void checkModel().then((here) => {
        if (newest.current !== mine) return;
        if (here) listen('device');
        else setChoosing(true);
      });
    }
    else setChoosing(true);
  };
  const stop = () => {
    if (!session.current) return;
    setPhase('ending');
    session.current.stop();
  };
  const discard = () => {
    if (session.current) session.current.discard();
    else newest.current = undefined;
  };

  // The field is gone: so is the microphone.
  useEffect(() => () => {
    newest.current = undefined;
    session.current?.discard();
    session.current = undefined;
  }, []);

  return {
    offered: support.offered, active: phase !== 'off', phase, partial, start, stop, discard,
    level: () => session.current?.level(),
    language: dictationLanguage,
    setLanguage: (language: string) => {
      updateSettings({ dictationLanguage: language });
      session.current?.setLanguage(language);
    },
    choosing, setChoosing,
    choose: (engine: DictationEngine) => {
      updateSettings({ dictationEngine: engine });
      listen(engine);
    },
    engine: dictationEngine,
  };
}
export type DictationControl = ReturnType<typeof useDictation>;
