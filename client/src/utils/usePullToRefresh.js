import { useEffect, useRef, useState } from 'react';

// Pull down at the top of the page to refresh, like a chat app: drag on a
// phone, or keep scrolling up with a mouse wheel or trackpad on a computer.
// Returns how far the page is pulled (px) and the phase for the indicator.
export default function usePullToRefresh(onRefresh, { threshold = 70, maxPull = 120 } = {}) {
  const [distance, setDistance] = useState(0);
  const [phase, setPhase] = useState('idle'); // idle | pulling | ready | refreshing
  const refreshRef = useRef(onRefresh);
  refreshRef.current = onRefresh;

  useEffect(() => {
    let startY = null; let current = 0; let busy = false;
    let wheelTotal = 0; let wheelTimer = 0; let lastScrolledWheel = 0;
    const atTop = () => window.scrollY <= 0;
    // Dialogs, maps and other scroll areas keep their own gestures.
    const ignored = (target) => Boolean(document.querySelector('.overlay, [role="dialog"]') || target?.closest?.('.leaflet-container, [data-no-pull]'));
    const show = (value) => { current = Math.min(maxPull, value); setDistance(current); setPhase(current >= threshold ? 'ready' : current > 0 ? 'pulling' : 'idle'); };
    const reset = () => { current = 0; setDistance(0); setPhase('idle'); };
    async function run() {
      if (busy) return;
      busy = true; setPhase('refreshing'); setDistance(threshold * 0.8);
      try { await refreshRef.current?.(); } finally { busy = false; reset(); }
    }
    const finish = () => { if (busy) return; if (current >= threshold) void run(); else reset(); };

    function onTouchStart(event) {
      startY = !busy && atTop() && event.touches.length === 1 && !ignored(event.target) ? event.touches[0].clientY : null;
    }
    function onTouchMove(event) {
      if (startY === null || busy) return;
      const delta = event.touches[0].clientY - startY;
      if (delta <= 0 || !atTop()) { if (current) reset(); return; }
      show(delta * 0.5); // resistance, so the pull feels weighted
    }
    function onTouchEnd() { if (startY === null) return; startY = null; finish(); }
    function onWheel(event) {
      if (busy || ignored(event.target)) return;
      const now = Date.now();
      // Wheel momentum that carried the page up to the top does not count.
      if (!atTop() || event.deltaY >= 0) { lastScrolledWheel = now; if (current && event.deltaY > 0) { wheelTotal = 0; reset(); } return; }
      if (now - lastScrolledWheel < 450) { lastScrolledWheel = now; return; }
      wheelTotal += -event.deltaY;
      show(wheelTotal * 0.3);
      window.clearTimeout(wheelTimer);
      wheelTimer = window.setTimeout(() => { wheelTotal = 0; finish(); }, 220);
    }

    // Stop the browser's own pull-to-reload so this one runs instead.
    const root = document.documentElement; const previous = root.style.overscrollBehaviorY;
    root.style.overscrollBehaviorY = 'contain';
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchEnd, { passive: true });
    window.addEventListener('wheel', onWheel, { passive: true });
    return () => {
      root.style.overscrollBehaviorY = previous;
      window.clearTimeout(wheelTimer);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
      window.removeEventListener('wheel', onWheel);
    };
  }, [threshold, maxPull]);

  return { distance, phase, threshold };
}
