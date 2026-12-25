import { createContext, useCallback, useContext, useId, type ReactNode } from 'react';
import { Toaster, Toast, ToastTitle, ToastBody, useToastController, type ToastIntent } from '@fluentui/react-components';

type Notify = (message: string, intent?: ToastIntent, body?: string) => void;
const ToastContext = createContext<Notify>(() => {});

export function useNotify(): Notify {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const toasterId = useId();
  const { dispatchToast } = useToastController(toasterId);
  const notify = useCallback<Notify>((message, intent = 'success', body) => {
    dispatchToast(
      <Toast>
        <ToastTitle>{message}</ToastTitle>
        {body ? <ToastBody>{body}</ToastBody> : null}
      </Toast>,
      { intent, timeout: intent === 'error' ? 5200 : 3200, pauseOnHover: true },
    );
  }, [dispatchToast]);
  return (
    <ToastContext.Provider value={notify}>
      {children}
      <Toaster toasterId={toasterId} position="bottom-end" pauseOnHover />
    </ToastContext.Provider>
  );
}
