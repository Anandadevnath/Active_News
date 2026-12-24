const BAR = "rounded-full bg-white/[0.07]";

/** Placeholder with the same slots and sizes as NewsCard, so nothing jumps when stories arrive. */
export function SkeletonCard() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-3 motion-safe:animate-pulse">
      <div className="aspect-video w-full rounded-xl bg-white/[0.05] ring-1 ring-white/10" />
      <div className="flex gap-3">
        <div className="flex min-h-22 flex-1 flex-col gap-2.5 pt-1">
          <div className={`h-4 w-full ${BAR}`} />
          <div className={`h-4 w-3/4 ${BAR}`} />
          <div className={`mt-1 h-3 w-1/2 ${BAR}`} />
          <div className={`h-3 w-2/3 ${BAR}`} />
        </div>
      </div>
    </div>
  );
}
