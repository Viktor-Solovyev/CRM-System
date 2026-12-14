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
