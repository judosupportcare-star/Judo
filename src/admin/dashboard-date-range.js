const maxRangeDays = 366;
const maxBuckets = 366;
const dayMs = 24 * 60 * 60 * 1000;

function startOfLocalDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function parseLocalDate(value, label) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`Choose a valid ${label} date.`);
  }
  const [year, month, day] = value.split("-").map(Number);
  const result = new Date(year, month - 1, day);
  if (result.getFullYear() !== year || result.getMonth() !== month - 1 || result.getDate() !== day) {
    throw new Error(`Choose a valid ${label} date.`);
  }
  return result;
}

function formatBucketLabel(date, unit) {
  if (unit === "yearly") {
    return new Intl.DateTimeFormat("en-IN", { year: "numeric" }).format(date);
  }
  if (unit === "monthly") {
    return new Intl.DateTimeFormat("en-IN", { month: "short", year: "2-digit" }).format(date);
  }
  const label = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" }).format(date);
  return unit === "weekly" ? `Week of ${label}` : label;
}

function getNextBucketStart(date, unit) {
  const next = new Date(date);
  if (unit === "daily") {
    next.setDate(next.getDate() + 1);
  } else if (unit === "weekly") {
    next.setDate(next.getDate() + 7);
  } else if (unit === "monthly") {
    next.setDate(1);
    next.setMonth(next.getMonth() + 1);
  } else {
    next.setMonth(0, 1);
    next.setFullYear(next.getFullYear() + 1);
  }
  return next;
}

function buildBuckets(startAt, endAt, unit) {
  const buckets = [];
  let cursor = new Date(startAt);

  while (cursor < endAt) {
    const next = getNextBucketStart(cursor, unit);
    const bucketEnd = next < endAt ? next : endAt;
    buckets.push({
      label: formatBucketLabel(cursor, unit),
      startAt: cursor.toISOString(),
      endAt: bucketEnd.toISOString(),
    });
    cursor = next;
    if (buckets.length > maxBuckets) {
      throw new Error("Choose a shorter date range or a wider chart interval.");
    }
  }

  return buckets;
}

export function getDashboardFilters(period, startDateValue, endDateValue, now = new Date(), chartInterval = "daily") {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error("Dashboard time is invalid.");
  }
  if (!["daily", "weekly", "monthly", "yearly"].includes(chartInterval)) {
    throw new Error("Choose a valid chart interval.");
  }

  const todayStart = startOfLocalDay(now);
  let startAt;
  let endAt = now;

  if (period === "today") {
    startAt = todayStart;
  } else if (period === "yesterday") {
    endAt = todayStart;
    startAt = new Date(todayStart);
    startAt.setDate(startAt.getDate() - 1);
  } else if (period === "last7") {
    startAt = new Date(todayStart);
    startAt.setDate(startAt.getDate() - 6);
  } else if (period === "last30") {
    startAt = new Date(todayStart);
    startAt.setDate(startAt.getDate() - 29);
  } else if (period === "thisMonth") {
    startAt = new Date(now.getFullYear(), now.getMonth(), 1);
  } else if (period === "lastMonth") {
    startAt = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    endAt = new Date(now.getFullYear(), now.getMonth(), 1);
  } else if (period === "thisYear") {
    startAt = new Date(now.getFullYear(), 0, 1);
  } else if (period === "custom") {
    if (!startDateValue || !endDateValue) {
      throw new Error("Choose both a start and end date.");
    }
    startAt = parseLocalDate(startDateValue, "start");
    const selectedEnd = parseLocalDate(endDateValue, "end");
    if (selectedEnd < startAt || selectedEnd > todayStart) {
      throw new Error("Choose a valid date range that ends today or earlier.");
    }
    endAt = new Date(selectedEnd);
    endAt.setDate(endAt.getDate() + 1);
    if (endAt > now) endAt = now;
  } else {
    throw new Error("Choose a valid dashboard date filter.");
  }

  if (endAt <= startAt) {
    throw new Error("The selected date range has no available time.");
  }
  if (endAt.getTime() - startAt.getTime() > maxRangeDays * dayMs) {
    throw new Error("Custom date ranges are limited to 366 days.");
  }

  const previousEndAt = new Date(startAt);
  const previousStartAt = new Date(startAt.getTime() - (endAt.getTime() - startAt.getTime()));
  const buckets = buildBuckets(startAt, endAt, chartInterval);
  if (buckets.length === 0) {
    throw new Error("The selected date range has no chart data.");
  }

  return {
    startAt: startAt.toISOString(),
    endAt: endAt.toISOString(),
    previousStartAt: previousStartAt.toISOString(),
    previousEndAt: previousEndAt.toISOString(),
    timeZoneOffsetMinutes: now.getTimezoneOffset(),
    buckets,
  };
}
