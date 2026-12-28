// The wall deadline starts at API entry. Arm the active-time limit only
// after bootstrap, before acknowledging the worker's ready message.
export function executionBudget(deadline: number, cpuMs: number, activeMs: () => number) {
  let cpuDeadline: number | undefined;

  return {
    startGuest() {
      cpuDeadline = activeMs() + cpuMs;
    },
    exceeded(now: number) {
      if (now >= deadline) {
        return "timeout";
      }
      if (cpuDeadline !== undefined && activeMs() >= cpuDeadline) {
        return "cpu";
      }
    },
  };
}
