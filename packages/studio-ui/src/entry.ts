import type { Component } from 'vue';
import './tokens.css';
import { mountVuePage, type StudioBridgeInput, type StudioPageHandle } from './bridge';
import { ensureStudioTheme } from './theme';

export { studioPinia } from './pinia';
export { STUDIO_BRIDGE_KEY, useHostEvent, useStudioBridge } from './bridge';
export { confirmAction, notifyError, notifySuccess, notifyWarning, useCaptionSync } from './feedback';

const pageLoaders: Record<string, () => Promise<{ default: Component }>> = {};

export function listStudioPages(): string[] {
  return Object.keys(pageLoaders);
}

export function mountStudioPage(
  page: string,
  container: HTMLElement,
  initialBridge: StudioBridgeInput = {},
): StudioPageHandle {
  const load = pageLoaders[page];
  if (!load) throw new Error(`Unknown Studio Vue page: ${page}`);
  ensureStudioTheme();

  let cancelled = false;
  let latest: StudioBridgeInput = {
    ...initialBridge,
    pageProps: { ...(initialBridge.pageProps ?? {}) },
  };
  let mounted: StudioPageHandle | null = null;

  void load().then(mod => {
    if (cancelled) return;
    mounted = mountVuePage(container, mod.default, latest);
  });

  return {
    update(next) {
      if (cancelled) return;
      if (mounted) {
        mounted.update(next);
        return;
      }
      latest = {
        ...latest,
        ...next,
        pageProps: 'pageProps' in next ? { ...(next.pageProps ?? {}) } : latest.pageProps,
      };
    },
    unmount() {
      cancelled = true;
      mounted?.unmount();
      mounted = null;
    },
  };
}
