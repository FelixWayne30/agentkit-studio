import { leaseDocumentResource } from '../dsh/document-resource.mjs';
import { syncAgentCaption } from './resource-dialog.mjs';

export const STUDIO_UI_ENTRY_PATH = '/agentkit/ui/entry.js';
export const STUDIO_UI_STYLE_PATH = '/agentkit/ui/style.css';

function installStudioUiStylesheet(doc, styleUrl) {
  if (!doc?.head) return () => {};
  return leaseDocumentResource(doc, 'agentkit-studio:vue-ui-style', () => {
    const existing = doc.querySelector('link[data-agentkit-studio-vue-ui]');
    if (existing) return () => {};
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = styleUrl;
    link.setAttribute('data-agentkit-studio-vue-ui', 'true');
    doc.head.append(link);
    return () => link.remove();
  });
}

/**
 * Thin React wrapper that dynamically imports and mounts a Vue 3 + KPC page
 * served by the Host at `/agentkit/ui/`. Mounts once per `page` and pushes
 * subsequent `pageProps` / `onNavigate` changes in-place without unmounting.
 */
export function createVuePage({
  React,
  hostRemote,
  actions,
  showError,
  window = globalThis.window,
  document = globalThis.document,
  importModule = url => import(url),
  entryUrl = STUDIO_UI_ENTRY_PATH,
  styleUrl = STUDIO_UI_STYLE_PATH,
}) {
  const { createElement: h, useEffect, useRef, useState } = React;

  return function VuePage({ page, onNavigate, pageProps, className }) {
    const containerRef = useRef(null);
    const handleRef = useRef(null);
    const latestRef = useRef({ onNavigate, pageProps });
    latestRef.current = { onNavigate, pageProps };
    const [loadError, setLoadError] = useState(null);

    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;
      let cancelled = false;
      const releaseStyle = installStudioUiStylesheet(container.ownerDocument || document, styleUrl);
      const openSettings = detail => window?.dispatchEvent?.(
        new (window.CustomEvent || globalThis.CustomEvent)('agentkit-studio:open-settings', { detail }),
      );
      setLoadError(null);

      void Promise.resolve()
        .then(() => importModule(entryUrl))
        .then(mod => {
          if (cancelled) return;
          if (typeof mod?.mountStudioPage !== 'function') {
            throw new Error('Studio UI 入口缺少 mountStudioPage');
          }
          const result = mod.mountStudioPage(page, container, {
            hostRemote,
            actions,
            showError,
            openSettings,
            syncWindowCaption: syncAgentCaption,
            onNavigate: latestRef.current.onNavigate,
            pageProps: latestRef.current.pageProps,
          });
          handleRef.current = typeof result === 'function' ? { update() {}, unmount: result } : result;
        })
        .catch(error => {
          if (cancelled) return;
          const message = error instanceof Error ? error.message : String(error);
          setLoadError(message);
          showError?.(message);
        });

      return () => {
        cancelled = true;
        handleRef.current?.unmount?.();
        handleRef.current = null;
        releaseStyle();
      };
    }, [page]);

    useEffect(() => {
      handleRef.current?.update?.({ onNavigate, pageProps });
    }, [onNavigate, pageProps]);

    return h('div', {
      className: className ? `ak-vue-host ${className}` : 'ak-vue-host',
      'data-studio-vue-page': page,
    },
    loadError ? h('div', { role: 'alert', className: 'af-note', 'data-tone': 'danger' }, `页面加载失败：${loadError}`) : null,
    h('div', { ref: containerRef, className: 'ak-vue-mount' }));
  };
}
