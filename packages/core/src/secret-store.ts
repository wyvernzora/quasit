/** One secret as `list` gives it, which never carries its value: `unreadable` when the value cannot be recovered. */
export interface ListedSecret {
  readonly name: string;
  readonly updatedAt: number;
  readonly unreadable?: true;
}

/**
 * Secret values by name, for a host that sends them on its connections' behalf. The host checks names and values; a
 * store keeps what it is given.
 */
export interface SecretStore {
  /** Every secret, in code point order of its name, without its value. */
  list(): Promise<ListedSecret[]>;
  /** Every value by name, for the host to send, and undefined for one that cannot be recovered. */
  values(): Promise<Map<string, string | undefined>>;
  /** Store the value under the name, replacing any earlier one. Its `updatedAt` becomes the store's time. */
  set(name: string, value: string): Promise<void>;
  /** Remove the name. A name that holds nothing is not an error. */
  delete(name: string): Promise<void>;
}
