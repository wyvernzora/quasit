import type { JsonObject } from "@quasit/core";

// The converter would expand a length bound into a tuple of one element per item: a bound of millions from a 100-byte
// schema. Only a tuple's `minItems` is kept, which marks its listed elements at and past it as optional.
export const isDroppedBound = (key: string, listed: boolean) => key === "maxItems" || (key === "minItems" && !listed);

export interface Listing {
  /** It is a 2020-12 tuple, whose keywords are renamed to the draft 2019-09 ones. */
  readonly tupled: boolean;
  readonly listed: boolean;
  /** The bound on `minItems`: the length of a closed tuple, which admits nothing longer. */
  readonly minItemsBound: number;
  /** It says nothing of further elements, so it admits any, where the converter would admit none. */
  readonly openTail: boolean;
}

export function listing(schema: JsonObject): Listing {
  const tupled = Array.isArray(schema.prefixItems);
  const elements = tupled ? schema.prefixItems : schema.items;
  const listed = Array.isArray(elements);
  const tail = listed ? schema[tupled ? "items" : "additionalItems"] : undefined;
  // A closed tuple whose `minItems` is past its length admits nothing. The converter would give it an open tail, so the
  // bound is cut to the length: the type is the tuple of the listed elements, all required.
  const minItemsBound = listed && tail === false ? elements.length : Infinity;
  return { tupled, listed, minItemsBound, openTail: listed && tail === undefined };
}
