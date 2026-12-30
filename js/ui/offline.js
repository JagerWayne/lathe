// Offline use and updates: registers the service worker for this version, shows
// "New version ready" when a newer build has installed, and the Add to home screen button.
import { notify } from './toast.js';
import { savePart } from '../project/part-save.js';

const notice = document.getElementById('update-note');
const addHome = document.getElementById('btn-add-home');
let installPrompt = null;

// A reload is only wanted when a worker takes over from an older one, not on the first visit
const hadWorker = !!navigator.serviceWorker?.controller;
navigator.serviceWorker?.addEventListener('controllerchange', () => { if (hadWorker) location.reload(); });

if ('serviceWorker' in navigator) {
  fetch('config/version.json?latest', { cache: 'no-store' })
    .then((r) => r.json())
    .then((v) => navigator.serviceWorker.register(`sw.js?v=${v.version}`))
    .then((reg) => {
      const offer = () => { notice.hidden = !(reg.waiting && navigator.serviceWorker.controller); };
      notice.onclick = async () => {
        await savePart();            // the reload must not lose the latest cuts
        reg.waiting?.postMessage('skip-waiting');
      };
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing;
        worker.addEventListener('statechange', () => { if (worker.state === 'installed') offer(); });
      });
      offer();
    })
    .catch(() => {});   // no network on the first visit: the app still runs, just not stored
}

window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; });
if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) addHome.hidden = true;
addHome.onclick = () => {
  if (installPrompt) { installPrompt.prompt(); installPrompt = null; }
  else notify('Chrome: menu, Install app. Safari: Share, Add to Home Screen.');
};
