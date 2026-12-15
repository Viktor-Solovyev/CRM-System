import { useId, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import Icon from "../Icon/Icon";

const FOCUSABLE = "button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex='0']";

export default function Modal({ title, onClose, children, footer, compact = false, className = "" }) {
  const titleId = useId();
  const dialogRef = useRef(null);
  const closeRef = useRef(onClose);

  useLayoutEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    const trigger = document.activeElement;
    const elements = () => [...dialog.querySelectorAll(FOCUSABLE)].filter((item) => item.getClientRects().length);
    dialog.focus({ preventScroll: true });
    const onKey = (event) => {
      if ([...document.querySelectorAll("[aria-modal='true']")].at(-1) !== dialog) return;
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
      }
      if (event.key === "Tab") {
        const items = elements();
        const first = items[0];
        const last = items.at(-1);
        const active = document.activeElement;
        if (active === dialog || !dialog.contains(active) || (event.shiftKey ? active === first : active === last)) {
          event.preventDefault();
          ((event.shiftKey ? last : first) || dialog).focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <div className="modal-overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div
        ref={dialogRef}
        className={`modal${compact ? " modal-compact" : ""} ${className}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
      >
        {title !== undefined && (
          <div className="modal-head">
            <h3 id={titleId}>{title}</h3>
            <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={onClose} aria-label="Закрыть">
              <Icon name="close" size={16} />
            </button>
          </div>
        )}
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
