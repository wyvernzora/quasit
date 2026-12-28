import type { TaskDriver } from "@quasit/core";

/**
 * Stands in for the inference driver: a task of model `fake/<n>` reports `n` tokens, calls its `child` tool when it
 * has one, and fails after reporting them when its model is `fake/<n>/fail`.
 */
export const tokenDriver: TaskDriver = {
  versions: [1],
  close: () => Promise.resolve(),
  open({ payload }, _contract, invocation) {
    const [, tokens, fails] = (payload.model as string).split("/");
    return Promise.resolve({
      async run() {
        const totalTokens = Number(tokens);
        invocation.emit({ type: "usage", usage: { complete: false, totalTokens } });
        if (invocation.tools.some(tool => tool.name === "child")) {
          await invocation.call("child", {}).catch(() => ({}));
        }
        if (fails) {
          throw new Error("planted");
        }
        return {};
      },
      dispose: () => Promise.resolve(),
    });
  },
};
