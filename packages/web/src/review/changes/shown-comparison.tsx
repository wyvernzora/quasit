import { type ComponentProps, lazy, Suspense } from "react";

import type { Comparison } from "./comparison.js";

/** Loaded when it is first shown, for the library that compares two texts. */
const Loaded = lazy(async () => ({ default: (await import("./comparison.js")).Comparison }));

export const ShownComparison = (props: ComponentProps<typeof Comparison>) => (
  <Suspense>
    <Loaded {...props} />
  </Suspense>
);
