import { useEffect } from 'react';

/**
 * Escape closes the modal `ref` points at while it is the dialog on top
 * (a question opened from inside it handles its own keys). The modal's
 * element needs role="dialog".
 */
export function useEscapeToClose(ref, onClose, active = true) {
  useEffect(() => {
    if (!active) return undefined;
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      const dialogs = document.querySelectorAll('[role=dialog]');
      if (dialogs[dialogs.length - 1] === ref.current) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
}
