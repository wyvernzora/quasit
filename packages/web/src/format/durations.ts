/** Milliseconds for reading: under a second as ms, under a minute as seconds to a tenth, beyond as minutes and seconds. */
export function formatDuration(ms: number) {
  if (ms < 1000) {
    return String(ms) + " ms";
  }
  if (Math.round(ms / 100) < 600) {
    return (ms / 1000).toFixed(1) + " s";
  }
  const seconds = Math.round(ms / 1000);
  return `${String(Math.floor(seconds / 60))} min ${String(seconds % 60)} s`;
}
