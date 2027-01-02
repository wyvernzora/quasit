import type { AppliedChanges } from "./apply.js";
import type { SavedConnection, SavedProvider, SavedSettings } from "./form.js";

/** A secret whose value would not be known to be of the account that the settings say, or to be for where they send it. */
export interface SecretFault {
  readonly code:
    /** The value is said to be of another account than a connection or provider that uses it. */
    | "account_mismatch"
    /** Nothing uses the secret, so nothing would say afterwards whose value it is. */
    | "unused_secret"
    /** A value would be used that was given for another account or origin, or for none that is known. */
    | "secret_required";
  readonly name: string;
}

/** What sends the value of a secret. */
type User = SavedConnection | SavedProvider;

const usersOf = ({ connections, providers }: SavedSettings) =>
  Map.groupBy(
    [...connections, ...providers].filter(({ auth }) => auth !== null),
    ({ auth }) => auth?.secret ?? "",
  );

const accountsOf = (users: readonly User[] = []) => new Set(users.map(({ auth }) => auth?.account ?? null));

/** An origin, or the provider whose address only the inference driver knows. */
const destinationOf = ({ id, address }: User) =>
  address === null ? { provider: id } : (URL.parse(address)?.origin ?? null);

/** As whom and where the value is sent. */
const useOf = (user: User) => JSON.stringify([user.auth?.account ?? null, destinationOf(user)]);

/**
 * Whose a value is can only be told with the value. So each secret that is used has to be given with the account that
 * its connections and providers name, or to have been sent to the same places for that very account until now. A value
 * that was left behind under a name is never taken up by what comes later, and no stored value is ever said to be of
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
