import { useEffect, useRef } from "react";

/** Whether the component is still mounted, for a request's completion to tell whether its component is gone. */
export function useMounted() {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}
