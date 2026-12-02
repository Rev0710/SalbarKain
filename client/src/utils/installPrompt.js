import { useEffect, useState } from 'react';

// Browsers fire `beforeinstallprompt` once, early, so it is captured as soon as
// the app loads (this module is imported from main.jsx) and kept for later.
let deferredPrompt = null;
const listeners = new Set();
const notify = () => listeners.forEach((listener) => listener());

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    notify();
  });
}

function isStandalone() {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

function isIos() {
  if (typeof navigator === 'undefined') return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

// 'installed' | 'prompt' (one-tap install available) | 'ios' (manual steps) | 'unsupported'
export function useInstallPrompt() {
  const read = () => (isStandalone() ? 'installed' : deferredPrompt ? 'prompt' : isIos() ? 'ios' : 'unsupported');
  const [state, setState] = useState(read);
  useEffect(() => {
    const update = () => setState(read());
    listeners.add(update);
    update();
    return () => listeners.delete(update);
  }, []);
  async function install() {
    if (!deferredPrompt) return 'unavailable';
    const prompt = deferredPrompt;
    deferredPrompt = null;
    await prompt.prompt();
    const choice = await prompt.userChoice.catch(() => ({ outcome: 'dismissed' }));
    notify();
    return choice?.outcome || 'dismissed';
  }
  return { state, install };
}
