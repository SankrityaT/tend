import { placeHeaders, putOut } from "./place";
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
  ) {
    super(message);
  }
}
export async function api<T>(path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch("/api" + path, {
      method: body === undefined ? "GET" : "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "X-Tend-Client": "local-ui",
        ...placeHeaders(),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(
      "Connection interrupted. Check your connection and reload the saved version before retrying.",
      0,
      "NETWORK_UNAVAILABLE",
    );
  }
  let data;
  try {
    data = await response.json();
  } catch {
    throw new ApiError(
      "The server response could not be confirmed. Reload the saved version before retrying.",
      response.status,
      "INVALID_RESPONSE",
    );
  }
  if (data?.code === "NOT_SHARED") putOut();
  if (!response.ok)
    throw new ApiError(
      typeof data?.error === "string"
        ? data.error
        : typeof data?.message === "string"
          ? data.message
          : "The request could not be completed.",
      response.status,
      typeof data?.code === "string" ? data.code : undefined,
    );
  return data;
}
export const money = (n: number, decimals = 0) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: decimals,
  }).format(n);
export const month = (p: string) =>
  new Date(p + "-02T12:00:00Z").toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });
export const shortMonth = (p: string) =>
  new Date(p + "-02T12:00:00Z").toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
  });
export function bytes64(bytes: Uint8Array) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
export function from64(value: string) {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
}
