/** What keeps one trigger from overlapping itself. */
export interface TriggerState {
  /** A poll, or the start of the run it found items for, is in flight, until the source's execution has stopped. */
  polling: boolean;
  /** Runs the trigger started whose execution has not stopped. */
  running: number;
  /** The trigger's last run was refused, so a further refusal is not notified again. */
  refusing: boolean;
}

/**
 * The state of each trigger by its ID, kept by the scheduler rather than by the trigger, so that a trigger which keeps its
 * ID when the set of triggers is replaced still sees the polls and runs it started before.
 */
export function triggerStates() {
  const states = new Map<string, TriggerState>();
  return (id: string) => {
    let state = states.get(id);
    if (!state) {
      states.set(id, (state = { polling: false, running: 0, refusing: false }));
    }
    return state;
  };
}
