import type { GuardRequest } from "@quasit/connections";

const handshake = new Set(["initialize", "notifications/initialized"]);

/** The same guard, which also tells when the host refuses the handshake. */
export function noticing(guardMessage: GuardRequest | undefined, onRefusal: () => void): GuardRequest | undefined {
  if (!guardMessage) {
    return undefined;
  }
  return method => {
    const guard = guardMessage(method);
    if (!handshake.has(method)) {
      return guard;
    }
    const { check, handOff } = guard;
    return {
      ...guard,
      check:
        check &&
        (async signal => {
          try {
            await check(signal);
          } catch (error) {
            onRefusal();
            throw error;
          }
        }),
      handOff:
        handOff &&
        (() => {
          try {
            handOff();
          } catch (error) {
            onRefusal();
            throw error;
          }
        }),
    };
  };
}
