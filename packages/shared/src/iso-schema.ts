import { z } from "zod/v4";

export const isoDatetime = z.iso.datetime({ precision: 3 }).brand<"iso", "inout">();
export type ISODateString = z.output<typeof isoDatetime>;

export const isoDate = z.iso.date().brand<"isoDate", "inout">();
export type ISODateOnly = z.output<typeof isoDate>;

const isTimeOfDay = (text: string) => z.regexes.time({ precision: -1 }).test(text);

/** A due date is on its owner's own clock: a day, or a day and a time as `2026-11-01T09:00`. */
export const isDueDate = (text: string) => {
  const [day, time] = [text.slice(0, 10), text.slice(10)];
  const timeIsReal = time === "" || (time.startsWith("T") && isTimeOfDay(time.slice(1)));
  return z.regexes.date.test(day) && timeIsReal;
};
