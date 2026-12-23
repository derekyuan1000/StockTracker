/** Sunday's date for Easter that year (the Anonymous Gregorian algorithm). */
function easter(year: number) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const h =
    (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return Date.UTC(year, Math.floor(n / 31) - 1, (n % 31) + 1);
}

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const weekday = (ms: number) => new Date(ms).getUTCDay();

/** Days London doesn't trade, apart from weekends. */
function londonHolidays(year: number) {
  const days = new Set<string>();
  // A holiday on a weekend moves to the next weekday that isn't one already.
  const add = (ms: number) => {
    while (weekday(ms) === 0 || weekday(ms) === 6 || days.has(iso(ms))) ms += DAY;
    days.add(iso(ms));
  };
  const firstMonday = (month: number) => {
    let ms = Date.UTC(year, month, 1);
    while (weekday(ms) !== 1) ms += DAY;
    return ms;
  };
  const lastMonday = (month: number) => {
    let ms = Date.UTC(year, month + 1, 0);
    while (weekday(ms) !== 1) ms -= DAY;
    return ms;
  };
  add(Date.UTC(year, 0, 1));
  days.add(iso(easter(year) - 2 * DAY));
  days.add(iso(easter(year) + DAY));
  days.add(iso(firstMonday(4)));
  days.add(iso(lastMonday(4)));
  days.add(iso(lastMonday(7)));
  add(Date.UTC(year, 11, 25));
  add(Date.UTC(year, 11, 26));
  return days;
}

const LONDON = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/London",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Whether the London Stock Exchange is open: 08:00 to 16:30, or 12:30 before Christmas and New Year. */
export function londonIsOpen(now: Date): boolean {
  const p = Object.fromEntries(LONDON.formatToParts(now).map((x) => [x.type, x.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  const at = Date.parse(`${date}T00:00:00Z`);
  if (weekday(at) === 0 || weekday(at) === 6) return false;
  const holidays = londonHolidays(Number(p.year));
  if (holidays.has(date)) return false;
  const minutes = Number(p.hour) * 60 + Number(p.minute);
  const early = date.endsWith("-12-24") || date.endsWith("-12-31");
  return minutes >= 8 * 60 && minutes < (early ? 12 * 60 + 30 : 16 * 60 + 30);
}
