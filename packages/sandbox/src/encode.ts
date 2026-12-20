// This factory also runs inside QuickJS. Capture intrinsics before loading the
// module. Read data descriptors only, so getters and toJSON never run.
export function createEncoder() {
  const { ownKeys, getPrototypeOf, getOwnPropertyDescriptor } = Reflect;
  const { hasOwn, prototype } = Object;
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
      if (depth > 64 || text.length > 1048576) invalid();
      if (value === null || typeof value === "string" || typeof value === "boolean" || isFinite(value)) {
        text += stringify(value);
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
    visit(input, 0);
    return text;
  };
}
