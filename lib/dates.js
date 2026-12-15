// lib/dates.js
// Turns "2027-03-12" + "14:30" in a timezone (e.g. New York) into an exact moment the database understands.

/**
 * @param {string} date  YYYY-MM-DD
 * @param {string|null} time  HH:MM (24h). Defaults to 23:59 (end of day) when the syllabus gives no time.
 * @param {string} timeZone  e.g. "America/New_York"
 * @returns {string} ISO timestamp in UTC, e.g. "2027-03-13T03:59:00.000Z"
 */
export function zonedToISO(date, time, timeZone = "America/New_York") {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = (time || "23:59").split(":").map(Number);

  // Start by pretending the wall-clock time is UTC, then correct by the zone's offset at that moment.
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const offset = zoneOffsetMs(guess, timeZone);
  let result = guess - offset;
  // Second pass handles the rare case where the offset changes (daylight saving) between guess and result.
  const offset2 = zoneOffsetMs(result, timeZone);
  if (offset2 !== offset) result = guess - offset2;
  return new Date(result).toISOString();
}

function zoneOffsetMs(utcMs, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  const asUTC = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUTC - utcMs;
}
