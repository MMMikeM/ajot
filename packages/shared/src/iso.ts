import type { ISODateOnly, ISODateString } from "./iso-schema";

export type { ISODateOnly, ISODateString } from "./iso-schema";

const pad = (n: number) => String(n).padStart(2, "0");

export const now = (): ISODateString => new Date().toISOString() as ISODateString;

/**
 * A row's `updatedAt` is the clock a later write must beat, so a change to it is stamped after
 * `previous`, the row's own, even by a device whose clock runs slow.
 */
export const stampAfter = (previous: string, at: string = now()): string => {
  const next = new Date(Date.parse(previous) + 1).toISOString();
  return at > next ? at : next;
};

export const today = (): ISODateOnly => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` as ISODateOnly;
};

export const hoursFromNow = (hours: number): ISODateString =>
  new Date(Date.now() + hours * 3_600_000).toISOString() as ISODateString;
