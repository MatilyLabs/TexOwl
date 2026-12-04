import React, {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
} from 'react';
import { AlertTriangle, Info, MessageSquareText, X } from 'lucide-react';

const DialogContext = createContext(null);

export function useDialog() {
  const value = useContext(DialogContext);
  if (!value) throw new Error('useDialog must be used inside DialogProvider.');
  return value;
}

export function DialogProvider({ children }) {
  const [dialog, setDialog] = useState(null);
  const [inputValue, setInputValue] = useState('');
  const [validationError, setValidationError] = useState('');
  const inputRef = useRef(null);

  const open = useCallback((config) => new Promise((resolve) => {
    setInputValue(config.defaultValue || '');
    setValidationError('');
    setDialog({ ...config, resolve });
  }), []);

  const api = useMemo(() => ({
    prompt: (config) => open({ type: 'prompt', confirmLabel: 'Continue', ...config }),
    confirm: (config) => open({ type: 'confirm', confirmLabel: 'Confirm', ...config }),
    alert: (config) => open({ type: 'alert', confirmLabel: 'Close', ...config }),
  }), [open]);

  const close = useCallback((value) => {
    setDialog((current) => {
      current?.resolve(value);
      return null;
    });
  }, []);

  const cancel = useCallback(() => {
    if (!dialog) return;
    close(dialog.type === 'confirm' ? false : dialog.type === 'prompt' ? null : undefined);
  }, [close, dialog]);

  const submit = useCallback(() => {
    if (!dialog) return;
    if (dialog.type === 'prompt') {
      const value = inputValue.trim();
      if (dialog.required !== false && !value) {
        setValidationError(dialog.requiredMessage || 'Please enter a value.');
        inputRef.current?.focus();
        return;
      }
      const error = dialog.validate?.(value);
      if (error) {
        setValidationError(error);
        inputRef.current?.focus();
        return;
      }
      close(value);
      return;
    }
    close(dialog.type === 'confirm' ? true : undefined);
  }, [close, dialog, inputValue]);

  useEffect(() => {
    if (!dialog) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') cancel();
      if (event.key === 'Enter' && (dialog.type !== 'prompt' || !event.shiftKey)) {
        event.preventDefault();
        submit();
      }
    };
    window.addEventListener('keydown', onKey);
    const timer = setTimeout(() => inputRef.current?.focus(), 0);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', onKey);
    };
  }, [cancel, dialog, submit]);

  const danger = dialog?.tone === 'danger';
  const warning = dialog?.tone === 'warning';
  const Icon = danger || warning ? AlertTriangle : dialog?.type === 'prompt' ? MessageSquareText : Info;

  return (
    <DialogContext.Provider value={api}>
      {children}
      {dialog && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4" role="presentation">
          <div className="absolute inset-0 bg-well/75 backdrop-blur-sm" onClick={cancel} />
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="texowl-dialog-title"
            className="relative w-full max-w-md overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl"
          >
            <div className={`h-1 w-full ${danger ? 'bg-danger' : warning ? 'bg-warn' : 'bg-accent'}`} />
            <div className="p-6">
              <div className="flex items-start gap-4">
                <div className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl ${danger ? 'bg-danger/15 text-danger' : warning ? 'bg-warn/15 text-warn' : 'bg-accent/15 text-accent'}`}>
                  <Icon size={20} />
                </div>
                <div className="min-w-0 flex-1">
                  <h2 id="texowl-dialog-title" className="text-lg font-bold text-ink">
                    {dialog.title}
                  </h2>
                  {dialog.message && (
                    <p className="mt-1.5 whitespace-pre-line text-sm leading-5 text-muted">{dialog.message}</p>
                  )}
                </div>
                <button
                  onClick={cancel}
                  aria-label="Close dialog"
                  title="Close"
                  className="rounded-lg p-1.5 text-muted transition-colors hover:bg-sel hover:text-ink"
                >
                  <X size={17} />
                </button>
              </div>

              {dialog.type === 'prompt' && (
                <div className="mt-5">
                  {dialog.label && (
                    <label htmlFor="texowl-dialog-input" className="mb-2 block text-[11px] font-bold uppercase tracking-wider text-muted">
                      {dialog.label}
                    </label>
                  )}
                  <input
                    ref={inputRef}
                    id="texowl-dialog-input"
                    value={inputValue}
                    placeholder={dialog.placeholder}
                    onChange={(event) => { setInputValue(event.target.value); setValidationError(''); }}
                    className={`w-full rounded-xl border bg-surface px-3.5 py-2.5 text-sm text-ink outline-none transition-shadow placeholder:text-muted/60 ${validationError ? 'border-danger ring-2 ring-danger/15' : 'border-line focus:border-accent focus:ring-2 focus:ring-accent/15'}`}
                  />
                  {dialog.hint && !validationError && <p className="mt-2 text-xs text-muted">{dialog.hint}</p>}
                  {validationError && <p className="mt-2 text-xs font-semibold text-danger">{validationError}</p>}
                </div>
              )}

              <div className="mt-6 flex items-center justify-end gap-2 border-t border-line pt-5">
                {dialog.type !== 'alert' && (
                  <button onClick={cancel} className="rounded-lg px-4 py-2 text-sm font-semibold text-muted transition-colors hover:bg-sel hover:text-ink">
                    {dialog.cancelLabel || 'Cancel'}
                  </button>
                )}
                <button
                  onClick={submit}
                  className={`rounded-lg px-5 py-2 text-sm font-bold transition-colors ${danger ? 'bg-danger text-white hover:bg-danger/85' : warning ? 'bg-warn text-well hover:opacity-90' : 'bg-accent text-accent-ink hover:bg-accent-hi'}`}
                >
                  {dialog.confirmLabel}
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
    </DialogContext.Provider>
  );
}
