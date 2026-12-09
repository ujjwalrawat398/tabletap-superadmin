'use client';

import * as React from 'react';

/** Registers the service worker so the app is installable (PWA). */
export function PwaRegister() {
  React.useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }
  }, []);
  return null;
}
