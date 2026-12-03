import type { createAnimationPlayback } from './animationPlayback';

type Playback = ReturnType<typeof createAnimationPlayback>;
export type GatePhase = 'open' | 'warning' | 'closing' | 'closed' | 'opening';
export const gateCaptions: Record<GatePhase, string> = {
  open: '水門が開いています。',
  warning: '訓練です。災害が発生しました。避難してください。',
  closing: '水門がしまっています。',
  closed: '水門がしまりました。',
  opening: '水門を開いています。',
};

// 閉伊川水門GLBは全クリップの開始姿勢が開門、終了姿勢が閉門。
export function createGateDrill(playback: Playback, speed: number, changed: (phase: GatePhase, silent: boolean) => void) {
  let phase: GatePhase = 'open';
  let utterance: SpeechSynthesisUtterance | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let silent = false;

  function clearSpeech(interrupt = true) {
    clearTimeout(timer);
    if (utterance) {
      utterance.onend = utterance.onerror = null;
      utterance = null;
      if (interrupt) window.speechSynthesis.cancel();
    }
  }

  function enter(next: GatePhase) {
    clearSpeech();
    phase = next;
    changed(phase, silent);
    if (next === 'open' || next === 'opening') return;
    function finish(failed: boolean) {
      if (phase !== next) return;
      clearSpeech(failed);
      if (failed) {
        silent = true;
        changed(phase, silent);
      }
      if (next === 'warning') {
        if (failed) timer = setTimeout(() => enter('closing'), 1800);
        else enter('closing');
      }
    }
    if (silent || !window.speechSynthesis || !window.SpeechSynthesisUtterance) {
      finish(true);
      return;
    }
    try {
      const cue = new SpeechSynthesisUtterance(gateCaptions[next]);
      cue.lang = 'ja-JP';
      cue.voice = speechSynthesis.getVoices().find(voice => /^ja\b/i.test(voice.lang)) ?? null;
      cue.onend = () => finish(false);
      cue.onerror = () => finish(true);
      utterance = cue;
      // 端末側の音声エンジンが応答しなくても、字幕と扉は進む。
      timer = setTimeout(() => finish(true), 8000);
      speechSynthesis.speak(cue);
    } catch {
      finish(true);
    }
  }

  return {
    get phase() { return phase; },
    start() {
      if (!playback.available || (phase !== 'open' && phase !== 'closed')) return;
      silent = false;
      playback.seek(0);
      enter('warning');
    },
    open() {
      if (phase === 'closed') enter('opening');
    },
    update(delta: number) {
      if (phase !== 'closing' && phase !== 'opening') return;
      const direction = phase === 'closing' ? 1 : -1;
      playback.seek(playback.progress + direction * delta * speed / playback.duration);
      if (playback.progress === 1 && direction === 1) enter('closed');
      if (playback.progress === 0 && direction === -1) enter('open');
    },
    stop() {
      clearSpeech();
      phase = 'open';
    },
  };
}
