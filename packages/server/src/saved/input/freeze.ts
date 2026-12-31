/** Freezes all of a JSON value. Recursive, which the limits on the depth of what is read make safe. */
export function freeze<Value>(value: Value): Value {
  if (typeof value === "object" && value !== null) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
