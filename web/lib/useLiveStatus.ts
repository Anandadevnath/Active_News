"use client";

import { useEffect, useRef, useState } from "react";

import { API_URL } from "./api";
import { isExtensionOnly } from "./extension";
import { PLATFORMS, type Platform, type SourceStatus } from "./types";

export type ConnectionStatus = "connecting" | "live" | "reconnecting";

const MAX_RETRY_MS = 30_000;

// what the guide lists until the server has said what it reads
const UNKNOWN_YET: Partial<Record<Platform, SourceStatus>> = Object.fromEntries(
  PLATFORMS.filter((p) => !isExtensionOnly(p)).map((p) => [p, { platform: p, count: 0, error: null, updatedAt: null, refreshing: false, exhausted: false }]),
);

/** Platform status + "new stories" pushes from the server's event stream. */
export function useLiveStatus(onNew: (platform: Platform, added: number) => void) {
  const [statuses, setStatuses] = useState(UNKNOWN_YET);
  const [connection, setConnection] = useState<ConnectionStatus>("connecting");
  const onNewRef = useRef(onNew);

  useEffect(() => {
    onNewRef.current = onNew;
  }, [onNew]);

  useEffect(() => {
    let es: EventSource;
    let timer: ReturnType<typeof setTimeout>;
    let delay = 1000;
    const connect = () => {
      es = new EventSource(`${API_URL}/api/stream`);
      es.onopen = () => {
        delay = 1000;
        setConnection("live");
      };
      es.onerror = () => {
        setConnection("reconnecting");
        // EventSource retries a dropped connection, but gives up for good on an error answer (502, 503)
        if (es.readyState !== EventSource.CLOSED) return;
        timer = setTimeout(connect, delay);
        delay = Math.min(delay * 2, MAX_RETRY_MS);
      };
      es.addEventListener("status", (e) => {
        const data = JSON.parse((e as MessageEvent<string>).data) as { sources?: SourceStatus[] };
        const valid = (data.sources ?? []).filter((s) => PLATFORMS.includes(s.platform));
        setStatuses(Object.fromEntries(valid.map((s) => [s.platform, s])));
      });
      es.addEventListener("new", (e) => {
        const data = JSON.parse((e as MessageEvent<string>).data) as { platform?: Platform; added?: number };
        if (data.platform && PLATFORMS.includes(data.platform) && typeof data.added === "number") {
          onNewRef.current(data.platform, data.added);
        }
      });
    };
    connect();
    return () => {
      clearTimeout(timer);
      es.close();
    };
  }, []);

  return { statuses, connection };
}
