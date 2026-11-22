import { useCallback, useEffect, useRef, useState } from 'react';
import { afterHistorySettles, historyBack, historyBackPending, pageState } from './backStack';

/**
 * Open state for a full-screen page that lives in the browser history, so the Android back
 * button, the iOS back swipe and the browser's Back all close it like a native pushed screen.
 * Opening pushes an entry tagged with `key`; closing pops it (or just closes if it isn't on top).
 * Pushes wait for a pop already in flight (`backStack`), so closing one page and opening the next
 * in the same tap can't pop the new one.
 */
export function useHistoryPage(key: string): [open: boolean, show: () => void, hide: () => void] {
  const isOurs = useCallback(
    () => Boolean((window.history.state as Record<string, unknown> | null)?.[key]),
    [key]
  );
  const [open, setOpen] = useState(false);
  // Opened, but its entry is waiting for a pop in flight
  const pushPending = useRef(false);

  useEffect(() => {
    // A reload while the page was open starts back on the main screen: untag the entry
    if (isOurs()) {
      const rest = { ...(window.history.state as Record<string, unknown>) };
      delete rest[key];
      window.history.replaceState(rest, '');
    }
  }, [isOurs, key]);

  useEffect(() => {
    const onPop = () => {
      if (pushPending.current) return;
      setOpen(isOurs());
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [isOurs]);

  const show = useCallback(() => {
    setOpen(true);
    if (historyBackPending()) pushPending.current = true;
    afterHistorySettles(() => {
      pushPending.current = false;
      if (!isOurs()) window.history.pushState(pageState(key), '');
    });
  }, [isOurs, key]);

  const hide = useCallback(() => {
    if (isOurs()) historyBack(1);
    else setOpen(false);
  }, [isOurs]);

  return [open, show, hide];
}
