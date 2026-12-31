import {
  createApp,
  inject,
  onBeforeUnmount,
  onMounted,
  reactive,
  type Component,
  type InjectionKey,
} from 'vue';
import { studioPinia } from './pinia';

export type StudioHostRemote = Record<string, (...args: unknown[]) => Promise<unknown>>;
export type StudioActions = Record<string, (...args: unknown[]) => unknown>;
export type SyncCaptionFn = (backdrop: Element | null, drawer?: boolean) => (() => void) | void;

export interface StudioBridgeInput {
  hostRemote?: StudioHostRemote;
  actions?: StudioActions;
  onNavigate?: (page: string, kind?: string) => void;
  showError?: (message: string) => void;
  openSettings?: (sectionId: string) => void;
  syncWindowCaption?: SyncCaptionFn;
  pageProps?: Record<string, unknown>;
}

export interface StudioBridge extends StudioBridgeInput {
  pageProps: Record<string, unknown>;
}

export interface StudioPageHandle {
  update: (next: Partial<StudioBridgeInput>) => void;
  unmount: () => void;
}

export const STUDIO_BRIDGE_KEY: InjectionKey<StudioBridge> = Symbol('agentkit-studio:vue-bridge');

export function useStudioBridge(): StudioBridge {
  const bridge = inject(STUDIO_BRIDGE_KEY);
  if (!bridge) throw new Error('useStudioBridge must be called inside a Studio Vue page');
  return bridge;
}

export function useHostEvent<T = unknown>(
  eventName: string,
  handler: (detail: T, event: Event) => void,
): void {
  const listener = (event: Event) => handler((event as CustomEvent<T>).detail, event);
  onMounted(() => window.addEventListener(eventName, listener));
  onBeforeUnmount(() => window.removeEventListener(eventName, listener));
}

function syncRecord(target: Record<string, unknown>, next?: Record<string, unknown>): void {
  const incoming = next ?? {};
  for (const key of Object.keys(target)) {
    if (!Object.hasOwn(incoming, key)) delete target[key];
  }
  Object.assign(target, incoming);
}

export function mountVuePage(
  container: HTMLElement,
  pageComponent: Component,
  initial: StudioBridgeInput = {},
): StudioPageHandle {
  const state = reactive<StudioBridge>({
    hostRemote: initial.hostRemote,
    actions: initial.actions,
    onNavigate: initial.onNavigate,
    showError: initial.showError,
    openSettings: initial.openSettings,
    syncWindowCaption: initial.syncWindowCaption,
    pageProps: { ...(initial.pageProps ?? {}) },
  });

  const app = createApp(pageComponent);
  app.use(studioPinia);
  app.provide(STUDIO_BRIDGE_KEY, state);
  app.mount(container);

  let unmounted = false;
  return {
    update(next) {
      if (unmounted) return;
      if ('hostRemote' in next) state.hostRemote = next.hostRemote;
      if ('actions' in next) state.actions = next.actions;
      if ('onNavigate' in next) state.onNavigate = next.onNavigate;
      if ('showError' in next) state.showError = next.showError;
      if ('openSettings' in next) state.openSettings = next.openSettings;
      if ('syncWindowCaption' in next) state.syncWindowCaption = next.syncWindowCaption;
      if ('pageProps' in next) syncRecord(state.pageProps, next.pageProps);
    },
    unmount() {
      if (unmounted) return;
      unmounted = true;
      app.unmount();
    },
  };
}
