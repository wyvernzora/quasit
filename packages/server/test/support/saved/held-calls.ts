/** Calls that each wait until the test answers them, by the order in which they come. */
export function heldCalls<Request, Answer>() {
  const requests: Request[] = [];
  const calls: ReturnType<typeof callAt>[] = [];
  const callAt = () => ({ begun: Promise.withResolvers<Request>(), answer: Promise.withResolvers<Answer>() });
  const call = (index: number) => (calls[index] ??= callAt());
  return {
    requests,
    ask: (request: Request) => {
      const { begun, answer } = call(requests.push(request) - 1);
      begun.resolve(request);
      return answer.promise;
    },
    /** Resolves once so many requests have come before this one and it has too. */
    begun: (index: number) => call(index).begun.promise,
    answer: (index: number, answer: Answer) => {
      call(index).answer.resolve(answer);
    },
    fail: (index: number, error: Error) => {
      call(index).answer.reject(error);
    },
  };
}
