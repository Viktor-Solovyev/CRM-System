export default function Pagination({ collection }) {
  const { offset, pageSize, hasMore, loading, goTo } = collection;
  if (!offset && !hasMore) return null;
  return (
    <nav className="pagination" aria-label="Страницы списка">
      <button className="btn btn-sm" type="button" disabled={!offset || loading} onClick={() => goTo(offset - pageSize)}>Предыдущая</button>
      <span className="muted">Страница {Math.floor(offset / pageSize) + 1}</span>
      <button className="btn btn-sm" type="button" disabled={!hasMore || loading} onClick={() => goTo(offset + pageSize)}>Следующая</button>
    </nav>
  );
}
