import { Icon } from "../controls/icon.js";

export function endedBeforeFirstCall(error: string) {
  return (
    <div className="flex items-start gap-1.5 font-semibold text-bad">
      <Icon name="failed" className="mt-0.5" />
      <span>The run ended with {error} before its first call.</span>
    </div>
  );
}

export function writeBannerBox(banner: string) {
  return (
    <div className="flex items-start gap-2.5 rounded-lg border-[1.5px] border-bad bg-bad-fill px-3.5 py-2.5 text-bad-ink">
      <Icon name="write" className="mt-0.5" />
      <strong>{banner}</strong>
    </div>
  );
}
