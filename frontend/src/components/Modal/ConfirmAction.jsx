import { useSubmit } from "../../hooks/useSubmit";
import Modal from "./Modal";

export default function ConfirmAction({ title, children, buttonLabel, onConfirm, onClose }) {
  const { pending, error, submit } = useSubmit();
  const close = () => { if (!pending) onClose(); };
  return (
    <Modal title={title} width={460} onClose={close}>
      <form className="form-stack" onSubmit={(event) => {
        event.preventDefault();
        submit(async () => {
          await onConfirm();
          onClose();
        });
      }}>
        {children}
        {error && <p className="notice notice-error" role="alert">{error}</p>}
        <div className="form-actions">
          <button type="button" className="btn" disabled={pending} onClick={close}>Отмена</button>
          <button className="btn btn-danger" disabled={pending}>{buttonLabel}</button>
        </div>
      </form>
    </Modal>
  );
}
