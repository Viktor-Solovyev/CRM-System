export default function RequestState({ request, empty = "" }) {
  if (request.error) {
    return (
      <div className="notice notice-error request-state" role="alert">
        <span>{request.error.message}</span>
        <button type="button" className="btn btn-sm" onClick={request.reload}>Повторить</button>
      </div>
    );
  }
  if (request.loading) return <p className="muted" role="status">Загрузка…</p>;
  return empty ? <p className="muted">{empty}</p> : null;
}
