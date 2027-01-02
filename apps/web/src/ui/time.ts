const clockFormat = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit"
});
const dateTimeFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short"
});

type Moment = string | number;

export const clock = (value: Moment) => clockFormat.format(new Date(value));
export const dateTime = (value: Moment) =>
  dateTimeFormat.format(new Date(value));

const dayFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric"
});
/** Such as "Friday, 13 November 2026". */
export const day = (value: Moment) => dayFormat.format(new Date(value));

export const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

const UNITS = [
  ["day", 86_400],
  ["hr", 3_600],
  ["min", 60],
  ["sec", 1]
] as const;

/** The two largest units, such as "2 hr 5 min". */
export function duration(milliseconds: number): string {
  let seconds = Math.max(0, Math.round(milliseconds / 1000));
  const first = UNITS.findIndex(([, size]) => seconds >= size);

  if (first === -1) return "0 sec";

  return UNITS.slice(first, first + 2)
    .map(([name, size]) => {
      const value = Math.floor(seconds / size);
      seconds %= size;
      return value === 0
        ? null
        : `${value} ${name === "day" && value > 1 ? "days" : name}`;
    })
    .filter(Boolean)
    .join(" ");
}
