'use client';

import { useSyncExternalStore } from 'react';

const CLOCK_REFRESH_MS = 30_000;

// Module clock: the server snapshot is 0 (unknown) so prerendering never
// reads the current time. The first client subscription switches to the
// real clock and React re-renders the subscriber.
let currentTime = 0;
let intervalId: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();

function emit() {
  currentTime = Date.now();

  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  currentTime = Date.now();

  if (intervalId === null) {
    intervalId = setInterval(emit, CLOCK_REFRESH_MS);
  }

  return () => {
    listeners.delete(listener);

    if (listeners.size === 0 && intervalId !== null) {
      clearInterval(intervalId);
      intervalId = null;
    }
  };
}

function getSnapshot() {
  return currentTime;
}

function getServerSnapshot() {
  return 0;
}

/** Epoch milliseconds, refreshed every 30s. 0 until the client subscribes. */
export function useNow(): number {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
