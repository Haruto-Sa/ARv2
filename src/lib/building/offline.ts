import { withBase } from '../paths';
export function enableFieldKit(button: HTMLButtonElement, status: HTMLElement) {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) {
    button.disabled = true;
    status.textContent = 'このブラウザでは現地用保存を利用できません。';
    return;
  }
  button.onclick = async () => {
    button.disabled = true;
    status.textContent = 'モデルと追跡ライブラリを端末に保存中…';
    try {
      const registration = await navigator.serviceWorker.register(
        withBase('/lab/building/offline-worker.js'),
        { scope: withBase('/lab/building/'), updateViaCache: 'none' },
      );
      if (!registration.installing && !registration.waiting) await registration.update();
      const worker = registration.installing;
      if (worker)
        await new Promise<void>((resolve, reject) => {
          const change = () => {
            if (worker.state === 'redundant')
              reject(Error('空き容量と通信を確認し、もう一度保存してください。'));
            else if (['installed', 'activating', 'activated'].includes(worker.state)) resolve();
          };
          worker.addEventListener('statechange', change);
          change();
        });
      if (!registration.waiting) await navigator.serviceWorker.ready;
      status.textContent = registration.waiting
        ? '更新を保存しました。この実験のタブをすべて閉じて開き直してください。'
        : '保存しました。このURLから方式A〜Dを通信なしで開けます。';
    } catch (e) {
      status.textContent = e instanceof Error ? e.message : '現地用保存に失敗しました。';
    } finally {
      button.disabled = false;
    }
  };
}
