import { useState } from "react";
import { useApiResource } from "./useApiResource";

export function usePagedCollection(path, revision = 0, pageSize = 50) {
  const [cursor, setCursor] = useState({ path, offset: 0 });
  const offset = cursor.path === path ? cursor.offset : 0;
  const query = path ? new URL(path, window.location.origin) : null;
  query?.searchParams.set("limit", pageSize + 1);
  query?.searchParams.set("offset", offset);
  const request = useApiResource(query ? `${query.pathname}${query.search}` : null, revision);
  const records = request.data?.items || [];
  return {
    ...request,
    items: records.slice(0, pageSize),
    offset,
    pageSize,
    hasMore: records.length > pageSize,
    goTo: (next) => setCursor({ path, offset: Math.max(0, next) }),
  };
}
