export function initials(name) {
  return (
    String(name || "")
      .split(/[\s-]+/)
      .filter(Boolean)
      .map((part) => part[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "?"
  );
}

export function formatMoney(amount, currency = "RUB") {
  const num = Number(amount || 0);
  const symbol = currency === "RUB" ? "₽" : currency;
  return `${num.toLocaleString("ru-RU")} ${symbol}`;
}

export function formatDay(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 10);
  return date.toLocaleDateString("ru-RU", { day: "numeric", month: "short", year: "numeric" });
}

export function formatDateTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("ru-RU", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function isOverdue(deadlineAt, isClosed = false) {
  if (!deadlineAt || isClosed) return false;
  return new Date(deadlineAt).getTime() < Date.now();
}

export function localDateInput(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function deadlineFromDate(value) {
  return value ? new Date(`${value}T23:59:59.999`).toISOString() : null;
}

export function httpLink(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}
