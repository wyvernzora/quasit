/** A secret's name: 1 to 64 ASCII letters, digits, `_` and `-`, so it can stand in a URL path and a message. */
export const isSecretName = (name: string) => /^[A-Za-z0-9_-]{1,64}$/.test(name);

/**
 * Whether `value` can be sent as a header value: visible ASCII and inner spaces, not empty. A value that fetch rejects
 * would be quoted in its error, so it is checked before it is ever sent.
 */
export const isHeaderValue = (value: string) => /^[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?$/.test(value);
