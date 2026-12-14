import { ulid } from "./ulid";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public body?: unknown) {
    super(message);
  }
}

/** A stable per-device id, kept across sign-ins (used for audit). */
export function deviceId(): string {
  let id = localStorage.getItem("isl.device_id");
  if (!id) {
    id = "dev_" + ulid().slice(-10).toLowerCase();
    localStorage.setItem("isl.device_id", id);
  }
  return id;
}

export type Purpose =
  | "classroom_instruction" | "family_communication" | "school_planning" | "school_administration"
  | "district_planning" | "data_rights";

/** Every request declares why it wants data (build guide §8); the server fails closed without it. */
export async function api<T>(path: string, token: string, init: RequestInit = {}, purpose: Purpose = "classroom_instruction", as: "json" | "text" = "json"): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  headers.set("X-Purpose-Code", purpose);
  headers.set("X-Device-Id", deviceId());
  headers.set("X-Request-Id", ulid());
  if (init.body) headers.set("Content-Type", "application/json");
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers });
  } catch {
    throw new ApiError(0, "network", "No connection to the school server");
  }
  if (!res.ok) {
    let code = "http_" + res.status;
    let msg = res.statusText;
    let body: unknown;
    try {
      const p = await res.json();
      body = p;
      code = p.code ?? code;
      msg = p.detail ?? p.title ?? msg;
    } catch {
      /* not problem+json */
    }
    throw new ApiError(res.status, code, msg, body);
  }
  return (as === "text" ? await res.text() : await res.json()) as T;
}
