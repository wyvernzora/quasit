/** For a request whose caller stays. */
export const staying = (): AbortSignal => new AbortController().signal;
