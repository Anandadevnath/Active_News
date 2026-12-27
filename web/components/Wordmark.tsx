import { LogoMark } from "./icons";
import { FOCUS } from "./platformStyle";

/** The site's logo and name, as the button that leads back to the feed. */
export function Wordmark({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label="Active News home" className={`flex items-center gap-2 rounded-md px-1 py-1 ${FOCUS}`}>
      <LogoMark className="size-7" />
      <span className="hidden font-serif text-xl font-bold tracking-tight whitespace-nowrap text-white sm:inline">Active News</span>
    </button>
  );
}
