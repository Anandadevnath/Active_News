import type { Platform, RawItem } from "../types.js";

/** A story with every optional field empty: sources set only what their platform has. */
export const rawItem = (platform: Platform, fields: Pick<RawItem, "title" | "url"> & Partial<RawItem>): RawItem => ({
  author: "",
  description: "",
  publishedAt: null,
  discussionUrl: null,
  video: null,
  thumbnail: null,
  metrics: {},
  platform,
  ...fields,
});

export const isoOrNull = (value: string | number | undefined): string | null => {
  const ms = typeof value === "number" ? value : Date.parse(value ?? "");
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
};
