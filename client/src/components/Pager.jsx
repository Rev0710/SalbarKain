import { useEffect, useState } from 'react';

// Splits a list into pages and remembers the current one. Going back to the
// first page happens when the list is replaced by a different-length list.
export function usePaged(rows, size = 8) {
  const list = Array.isArray(rows) ? rows : [];
  const [page, setPage] = useState(0);
  const pageCount = Math.max(1, Math.ceil(list.length / size));
  const current = Math.min(page, pageCount - 1);
  useEffect(() => { setPage(0); }, [list.length]);
  return { rows: list.slice(current * size, current * size + size), page: current, pageCount, total: list.length, setPage };
}

// Previous / Next with "Page 2 of 5". Hidden when everything fits on one page.
export default function Pager({ paged, label = 'Pages', noun = 'items', className = '' }) {
  if (!paged || paged.pageCount <= 1) return null;
  const { page, pageCount, total, setPage } = paged;
  return <nav className={`app-pager ${className}`} aria-label={label}>
    <button type="button" className="secondary-button compact" onClick={() => setPage(page - 1)} disabled={page === 0}>Previous</button>
    <span aria-live="polite">Page {page + 1} of {pageCount} · {total} {noun}</span>
    <button type="button" className="secondary-button compact" onClick={() => setPage(page + 1)} disabled={page >= pageCount - 1}>Next</button>
  </nav>;
}
