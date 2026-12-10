import { useEffect, useRef } from 'react';

export default function ConfirmModal({
  isOpen,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'primary',
  isLoading = false,
  onConfirm,
  onCancel,
  confirmDisabled = false,
  children = null,
  icon = null,
}) {
  const cancelRef = useRef(null);
  const cancelHandlerRef = useRef(onCancel);
  const loadingRef = useRef(isLoading);
  cancelHandlerRef.current = onCancel;
  loadingRef.current = isLoading;

  useEffect(() => {
    if (!isOpen) return undefined;
    const previousFocus = document.activeElement;
    // Start on the first field when the dialog asks for input, otherwise on Cancel.
    const firstField = document.querySelector('.confirm-modal textarea, .confirm-modal input');
    (firstField || cancelRef.current)?.focus();
    const onKeyDown = event => {
      if (event.key === 'Escape' && !loadingRef.current) cancelHandlerRef.current?.();
      if (event.key === 'Tab') {
        const buttons = Array.from(document.querySelectorAll('.confirm-modal :is(button, textarea, input, select):not(:disabled)'));
        if (!buttons.length) return;
        const first = buttons[0]; const last = buttons[buttons.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      previousFocus?.focus?.();
    };
  }, [isOpen]);

  if (!isOpen) return null;
  return <div className="overlay confirm-modal-overlay" role="presentation" onMouseDown={event => event.target === event.currentTarget && !isLoading && onCancel?.()}>
    <section className="dialog confirm-modal" role="dialog" aria-modal="true" aria-labelledby="confirm-modal-title" aria-describedby="confirm-modal-message">
      <div className={`confirm-modal-mark ${variant === 'danger' ? 'is-danger' : ''}`} aria-hidden="true">{icon === 'signout' ? <SignOutIcon /> : variant === 'danger' ? '!' : '?'}</div>
      <h2 id="confirm-modal-title">{title}</h2>
      <p id="confirm-modal-message">{message}</p>
      {children}
      <div className="confirm-modal-actions">
        <button ref={cancelRef} type="button" className="secondary-button" onClick={onCancel} disabled={isLoading}>{cancelLabel}</button>
        <button type="button" className={`primary-button ${variant === 'danger' ? 'confirm-modal-danger-button' : ''}`} onClick={onConfirm} disabled={isLoading || confirmDisabled}>
          {isLoading ? 'Please wait…' : confirmLabel}
        </button>
      </div>
    </section>
  </div>;
}

function SignOutIcon() {
  return <svg viewBox="0 0 24 24" width="24" height="24" fill="none"><path d="M14 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
