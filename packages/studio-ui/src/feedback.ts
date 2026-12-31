import { onBeforeUnmount, watch, type Ref } from 'vue';
import { Dialog, Message } from '@king-design/vue';
import { useStudioBridge } from './bridge';

export function notifySuccess(content: string, duration?: number): void {
  Message.success(content, duration);
}

export function notifyWarning(content: string, duration?: number): void {
  Message.warning(content, duration);
}

export function notifyError(content: string, duration?: number): void {
  Message.error(content, duration);
}

export interface ConfirmOptions {
  title?: string;
  content: string;
  okText?: string;
  cancelText?: string;
}

export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  return Dialog.confirm({
    title: options.title ?? '确认操作',
    content: options.content,
    okText: options.okText ?? '确定',
    cancelText: options.cancelText ?? '取消',
  }).then(
    () => true,
    () => false,
  );
}

/** Keep Windows desktop caption bar fill aligned when a KPC Dialog or Drawer is open. */
export function useCaptionSync(open: Ref<boolean>, drawer = false): void {
  const bridge = useStudioBridge();
  let release: (() => void) | void;

  const stop = () => {
    release?.();
    release = undefined;
  };

  watch(
    open,
    isOpen => {
      stop();
      if (isOpen && typeof document !== 'undefined') {
        release = bridge.syncWindowCaption?.(document.body, drawer);
      }
    },
    { immediate: true },
  );

  onBeforeUnmount(stop);
}
