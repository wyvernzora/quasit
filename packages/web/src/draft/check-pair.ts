/** A body and the scope it is checked in, as one text, or none while nothing can be checked. */
export const pairOf = (body: object | undefined, scope: string) => body && JSON.stringify([scope, body]);

/** The scope of a pair. */
export const scopeOf = (pair: string | undefined) => pair && (JSON.parse(pair) as [string, object])[0];
