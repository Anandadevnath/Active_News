"use client";

import { setSafeguard, useSafeguard, useSafeguardSupported } from "@/lib/safeguard";

import { ShieldIcon } from "./icons";
import { FOCUS } from "./platformStyle";

/** Header switch for the extension's account protection; shown only when the extension supports it. */
export function SafeguardToggle() {
  const on = useSafeguard();
  if (!useSafeguardSupported()) return null;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label="Safeguard"
      title={on ? "Safeguard is on: your accounts are read less often, and saved posts fill in" : "Safeguard is off: live reads without an hourly limit"}
      onClick={() => setSafeguard(!on)}
      className={`flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors hover:bg-white/10 ${on ? "border-rising/50 text-rising" : "border-white/15 text-zinc-400"} ${FOCUS}`}
    >
      <ShieldIcon className="size-3.5" />
      <span className="hidden md:inline">Safeguard</span>
      <span>{on ? "On" : "Off"}</span>
    </button>
  );
}
