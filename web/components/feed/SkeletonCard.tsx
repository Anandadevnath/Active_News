// a light passes over each placeholder; none for a reader who asked for less motion
const BLOCK =
  "relative overflow-hidden bg-white/[0.06] after:absolute after:inset-y-0 after:left-0 after:w-1/3 after:bg-linear-to-r after:from-transparent after:via-white/[0.07] after:to-transparent motion-safe:after:animate-sweep motion-reduce:after:hidden";
const BAR = `rounded ${BLOCK}`;

/** Placeholder with the same slots and sizes as NewsCard, so nothing jumps when stories arrive. */
export function SkeletonCard() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-3">
      <div className={`aspect-video w-full rounded-xl ${BLOCK}`} />
      <div className="flex gap-3">
        <div className={`mt-0.5 size-9 shrink-0 rounded-full ${BLOCK}`} />
        <div className="flex min-h-22 flex-1 flex-col gap-2 pt-1">
          <div className={`h-4 w-11/12 ${BAR}`} />
          <div className={`h-4 w-2/3 ${BAR}`} />
          <div className={`mt-1 h-3 w-1/3 ${BAR}`} />
          <div className={`h-3 w-1/2 ${BAR}`} />
        </div>
      </div>
    </div>
  );
}
