import { LogoMark } from "@/components/icons";

/** The mark, the name and a moving bar, for while there is no story to show. */
export function LoadingScreen({ className }: { className: string }) {
  return (
    <div aria-hidden="true" className={`flex-col items-center gap-3 ${className}`}>
      <LogoMark className="size-16 motion-safe:animate-pulse" />
      <p className="font-serif text-2xl font-bold tracking-tight text-white">Active News</p>
      <div className="h-1 w-40 overflow-hidden rounded-full bg-white/10">
        <div className="h-full w-1/3 rounded-full bg-live motion-safe:animate-sweep" />
      </div>
      <p className="text-sm text-zinc-400">Gathering stories</p>
    </div>
  );
}
