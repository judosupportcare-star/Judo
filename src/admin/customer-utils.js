const maxSearchLength = 120;
const maxNameLength = 120;
const maxEmailLength = 254;

export function normalizeCustomerSearch(value) {
  return typeof value === "string" ? value.trim().slice(0, maxSearchLength) : "";
}

export function isCustomerEmailSearch(term) {
  return normalizeCustomerSearch(term).includes("@");
}

export function looksLikeCustomerUid(term) {
  return /^[A-Za-z0-9]{20,128}$/.test(normalizeCustomerSearch(term));
}

export function customerNameRange(term) {
  const start = normalizeCustomerSearch(term);
  return { start, end: start ? `${start}\uf8ff` : "" };
}

function isTimestamp(value) {
  return value && typeof value.toDate === "function" && Number.isFinite(value.toDate().getTime());
}

export function normalizeCustomerRecord(id, data) {
  if (typeof id !== "string" || !id) {
    return null;
  }
  const source = data && typeof data === "object" ? data : {};
  const name = typeof source.name === "string" && source.name.trim()
    ? source.name.trim().slice(0, maxNameLength)
    : "Name unavailable";
  const email = typeof source.email === "string" && source.email.trim()
    ? source.email.trim().slice(0, maxEmailLength)
    : "Email unavailable";
  return {
    id,
    name,
    email,
    createdAt: isTimestamp(source.createdAt) ? source.createdAt : null,
  };
}

export function sortCustomersByJoined(records) {
  return [...records].sort((left, right) => {
    const leftMs = isTimestamp(left.createdAt) ? left.createdAt.toDate().getTime() : -Infinity;
    const rightMs = isTimestamp(right.createdAt) ? right.createdAt.toDate().getTime() : -Infinity;
    if (leftMs !== rightMs) {
      return rightMs - leftMs;
    }
    return left.id.localeCompare(right.id);
  });
}

export function customerErrorMessage(error) {
  switch (error?.code) {
    case "permission-denied":
      return "Your account does not have permission to view customers.";
    case "failed-precondition":
      return "Customer data needs an index that is not available yet.";
    case "unavailable":
      return "Customer data is temporarily unavailable. Please try again.";
    default:
      return "Could not load customer data. Please try again.";
  }
}
