/** Obviously not a real key: 32 times one byte. */
export const fakeKey = (byte: number) => Buffer.alloc(32, byte);
