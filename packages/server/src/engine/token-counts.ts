export const hourMs = 3_600_000;

/** The most whole UTC hours that are told at once: eight days, which hold today and the six days before in any zone. */
export const tokenHours = 192;

/** Where that many hours begin and end, of which the last one holds `now`. */
export function toldHours(now: number) {
  const to = (Math.floor(now / hourMs) + 1) * hourMs;
  return { from: to - tokenHours * hourMs, to };
}
