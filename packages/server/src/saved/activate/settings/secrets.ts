import type { AppliedChanges } from "./apply.js";
import type { SavedConnection, SavedSettings } from "./form.js";

/** A secret whose value would not be known to be of the account that the settings say, or to be for where they send it. */
export interface SecretFault {
  readonly code:
    /** The value is said to be of another account than a connection that uses it. */
    | "account_mismatch"
    /** No connection uses the secret, so nothing would say afterwards whose value it is. */
    | "unused_secret"
    /** A connection would use a value that was given for another account or origin, or for none that is known. */
    | "secret_required";
  readonly name: string;
}

const usersOf = ({ connections }: SavedSettings) =>
  Map.groupBy(
    connections.filter(({ auth }) => auth !== null),
    ({ auth }) => auth?.secret ?? "",
  );

const accountsOf = (connections: readonly SavedConnection[] = []) =>
  new Set(connections.map(({ auth }) => auth?.account ?? null));

/** As whom and to which origin a connection sends the value. */
const useOf = ({ address, auth }: SavedConnection) =>
  JSON.stringify([auth?.account ?? null, URL.parse(address)?.origin ?? null]);

/**
 * Whose a value is can only be told with the value. So each secret that is used has to be given with the account that
 * its connections name, or to have been sent to the same origins for that very account until now. A value that was left
 * behind under a name is never taken up by a connection that comes later, and no stored value is ever said to be of
 * another account or sent to another scheme, host or port.
 */
export function secretFaults(before: SavedSettings, { settings, set }: AppliedChanges): SecretFault[] {
  const earlier = usersOf(before);
  const later = usersOf(settings);
  const given = [...set].flatMap(([name, account]): SecretFault[] => {
    const accounts = accountsOf(later.get(name));
    if (accounts.size === 0) {
      return [{ code: "unused_secret", name }];
    }
    return [...accounts].every(one => one === account) ? [] : [{ code: "account_mismatch", name }];
  });
  const kept = [...later].flatMap(([name, users]): SecretFault[] => {
    const known = new Set(earlier.get(name)?.map(useOf));
    const isKnown = users.every(user => known.has(useOf(user)));
    return set.has(name) || isKnown ? [] : [{ code: "secret_required", name }];
  });
  return [...given, ...kept];
}
