import { useCallback, useEffect, useState } from "react";

const readLocation = () => ({
  pathname: window.location.pathname,
  search: window.location.search,
  state: window.history.state,
});

export function useLocation() {
  const [location, setLocation] = useState(readLocation);
  useEffect(() => {
    const onPop = () => setLocation(readLocation());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = useCallback((path, { replace = false, state = null } = {}) => {
    const next = new URL(path, window.location.origin);
    if (next.pathname === window.location.pathname && next.search === window.location.search && !replace) return;
    if (replace) window.history.replaceState(state, "", next);
    else window.history.pushState(state, "", next);
    setLocation(readLocation());
  }, []);
  return { ...location, navigate };
}
