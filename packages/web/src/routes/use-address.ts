import { useEffect, useState } from "react";

import { route } from "./hashes.js";

/** Where the URL's hash points, followed as it changes. */
export function useRoute() {
  const [at, setAt] = useState(() => route(location.hash));
  useEffect(() => {
    const changed = () => {
      setAt(route(location.hash));
    };
    addEventListener("hashchange", changed);
    return () => {
      removeEventListener("hashchange", changed);
    };
  }, []);
  return at;
}
