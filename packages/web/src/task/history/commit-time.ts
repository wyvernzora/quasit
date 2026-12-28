const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const dayOfYear = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

/**
 * When a commit was made, in the browser's time zone: "Today 09:15", "12 Dec", "12 Dec 2025" in another year, or a
 * dash when git read no date.
 */
export function committedText(committedAt: number, now: number) {
  if (committedAt === 0) {
    return "—";
  }
  const then = new Date(committedAt);
  const today = new Date(now);
  if (then.toDateString() === today.toDateString()) {
    return "Today " + time.format(committedAt);
  }
  return (then.getFullYear() === today.getFullYear() ? day : dayOfYear).format(committedAt);
}
