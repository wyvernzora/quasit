// This factory also runs inside QuickJS, rebuilt from its own source text, so everything it calls is declared inside
// it. Capture intrinsics before loading the module. Read data descriptors only, so getters and toJSON never run.

/* eslint-disable max-lines-per-function, complexity, curly -- the guest compiles this function's own source text and
   runs it on its stack and within its memory budget, so its shape is the sandbox's behaviour. */
export function createEncoder(maxBytes: number) {
  const exceeded = new RangeError();
  const { ownKeys, getPrototypeOf, getOwnPropertyDescriptor } = Reflect;
  const { hasOwn, is, prototype } = Object;
  const decimal = String;
  const { isArray } = Array;
  const { isFinite } = Number;
  const { stringify } = JSON;
  const invalid = () => {
    throw new TypeError("Expected plain JSON");
  };

  return (input: unknown) => {
    let text = "";
    function visit(value: unknown, depth: number) {
      if (depth > 64 || text.length > maxBytes) throw exceeded;
      if (value === null || typeof value === "string" || typeof value === "boolean" || isFinite(value)) {
        // `stringify` alone writes a negative zero as `0`.
        text += is(value, -0) ? "-0" : stringify(value);
        return;
      }
      if (typeof value !== "object") return invalid();
      const array = isArray(value);
      const proto = getPrototypeOf(value);
      if (!array && proto !== null && proto !== prototype) invalid();
      const keys = ownKeys(value);
      if (array && keys.length !== value.length + 1) invalid();

      text += array ? "[" : "{";
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        if (array && key === "length") continue;
        if (typeof key !== "string" || (array && key !== decimal(i))) return invalid();
        const item = getOwnPropertyDescriptor(value, key);
        if (!item?.enumerable || !hasOwn(item, "value")) return invalid();
        if (i) text += ",";
        if (!array) text += stringify(key) + ":";
        visit(item.value, depth + 1);
      }
      text += array ? "]" : "}";
    }
    try {
      visit(input, 0);
      return text;
    } catch (error) {
      // Only the private marker denotes exhaustion. Invalid JSON still throws.
      if (error !== exceeded) throw error;
      return undefined;
    }
  };
}
/* eslint-enable max-lines-per-function, complexity, curly */
