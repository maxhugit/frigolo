"use client";

import { useEffect, type RefObject } from "react";

export function useScreenWakeLock(enabled: boolean, content?: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!enabled || !navigator.wakeLock) return;
    const element = content?.current;
    if (content && !element) return;

    let active = true;
    let requesting = false;
    let lock: WakeLockSentinel | undefined;
    const isDisplayed = () => !element || element.getClientRects().length > 0;
    const shouldKeepAwake = () => active && document.visibilityState === "visible" && isDisplayed();

    function release() {
      const current = lock;
      lock = undefined;
      if (current && !current.released) void current.release().catch(() => {});
    }

    async function sync() {
      if (!shouldKeepAwake()) {
        release();
        return;
      }
      if (requesting || (lock && !lock.released)) return;
      requesting = true;
      try {
        const acquired = await navigator.wakeLock.request("screen");
        if (shouldKeepAwake()) lock = acquired;
        else await acquired.release();
      } catch {
        // The browser can deny a wake lock, for instance in low-power mode.
      } finally {
        requesting = false;
      }
    }

    let displayed = isDisplayed();
    const observer = element && new ResizeObserver(() => {
      const next = isDisplayed();
      if (next === displayed) return;
      displayed = next;
      void sync();
    });
    if (element && observer) observer.observe(element);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("pageshow", sync);
    void sync();
    return () => {
      active = false;
      observer?.disconnect();
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("pageshow", sync);
      release();
    };
  }, [enabled, content]);
}
