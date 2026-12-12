const standalone = matchMedia('(display-mode: standalone)');
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let deferredPrompt;
let installed = false;
let refresh = () => {};

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferredPrompt = event;
  refresh();
});
window.addEventListener('appinstalled', () => {
  installed = true;
  deferredPrompt = undefined;
  refresh();
});
standalone.addEventListener('change', () => refresh());

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {});
}

export function enableInstallation(container) {
  const button = container.querySelector('button');
  const help = container.querySelector('#install-help');
  refresh = () => {
    container.hidden = installed || standalone.matches || navigator.standalone || (!deferredPrompt && !ios);
    if (ios && !deferredPrompt) {
      button.setAttribute('aria-controls', help.id);
      button.setAttribute('aria-expanded', String(!help.hidden));
    }
  };
  button.onclick = async () => {
    if (!deferredPrompt) {
      help.hidden = !help.hidden;
      button.setAttribute('aria-expanded', String(!help.hidden));
      return;
    }
    const prompt = deferredPrompt;
    deferredPrompt = undefined;
    button.disabled = true;
    try {
      const { outcome } = await prompt.prompt();
      installed ||= outcome === 'accepted';
    } catch {
      // The browser may dismiss the dialog before a choice is made.
    } finally {
      button.disabled = false;
      refresh();
    }
  };
  refresh();
}
