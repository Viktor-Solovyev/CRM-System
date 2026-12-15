import { expandPermissions } from "../utils/permissions.js";

const TOKEN_KEY = "crm_auth_token";

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (token) => localStorage.setItem(TOKEN_KEY, token);
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export async function api(path, { method = "GET", body, headers, signal } = {}) {
  const token = getToken();
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: {
        ...(body !== undefined && { "Content-Type": "application/json" }),
        ...(token && { Authorization: `Bearer ${token}` }),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError("Сервер недоступен. Проверьте подключение.", 0);
  }

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const detail = data?.detail;
    const message = Array.isArray(detail)
      ? detail.map(({ loc, msg }) => [loc?.slice(1).join("."), msg].filter(Boolean).join(" — ")).join(". ")
      : typeof detail === "string" ? detail : "";
    throw new ApiError(message || `Ошибка сервера (${res.status})`, res.status);
  }
  return data;
}

export function can(user, permission) {
  if (!user?.permissions) return false;
  if (user.permissions["*"] || user.permissions[permission]) return true;
  return Boolean(expandPermissions(user.permissions)[permission]);
}
