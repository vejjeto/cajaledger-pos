import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const SESSION_COOKIE_NAME = "cl_session";
export const SESSION_TTL_SECONDS = 8 * 60 * 60; // 8 hours

export const UserRoleSchema = z.enum(["admin", "cashier"]);
export type UserRole = z.infer<typeof UserRoleSchema>;

export interface SessionPayload {
  sub: string;
  role: UserRole;
  name: string;
  exp: number;
}

export interface AuthzSuccess {
  ok: true;
  session: SessionPayload;
  viaCookie: boolean;
}

export interface AuthzFailure {
  ok: false;
  status: 401 | 403;
  code: "INVALID_SESSION" | "FORBIDDEN_ROLE";
  title: string;
  detail: string;
}

export type AuthzResult = AuthzSuccess | AuthzFailure;

const SessionPayloadSchema = z.object({
  sub: z.string().min(1),
  role: UserRoleSchema,
  name: z.string().min(1),
  exp: z.number().int().positive(),
});

const DEFAULT_DEMO_SESSION: SessionPayload = {
  sub: "demo-admin",
  role: "admin",
  name: "Admin Demo",
  exp: Number.MAX_SAFE_INTEGER,
};

function getSigningSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }
  if (
    process.env.NODE_ENV === "production" &&
    process.env.AUTH_REQUIRE_SESSION === "true"
  ) {
    throw new Error(
      "SESSION_SECRET (>= 16 chars) is required when NODE_ENV=production and AUTH_REQUIRE_SESSION=true",
    );
  }
  return "cajaledger-local-dev-session-signing-key";
}

function signSegment(encodedPayload: string, secret: string): string {
  return createHmac("sha256", secret)
    .update(encodedPayload)
    .digest("base64url");
}

/** Issue a signed HMAC-SHA256 session token for an HTTP-only cookie. */
export function createSignedSessionToken(
  role: UserRole,
  nowMs = Date.now(),
  ttlSeconds = SESSION_TTL_SECONDS,
): { token: string; session: SessionPayload } {
  const session: SessionPayload = {
    sub: role === "admin" ? "user-admin" : "user-cashier",
    role,
    name: role === "admin" ? "Admin Caja" : "Cajero Turno",
    exp: Math.floor(nowMs / 1000) + ttlSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(session), "utf8").toString(
    "base64url",
  );
  const sig = signSegment(encoded, getSigningSecret());
  return { token: `${encoded}.${sig}`, session };
}

/** Verify an HMAC-SHA256 signed session token in constant time. */
export function verifySignedSessionToken(
  token: string,
  nowMs = Date.now(),
): SessionPayload | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, providedSig] = parts;
  if (!encoded || !providedSig) return null;

  const expectedSig = signSegment(encoded, getSigningSecret());
  const a = Buffer.from(providedSig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const raw: unknown = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    );
    const parsed = SessionPayloadSchema.safeParse(raw);
    if (!parsed.success) return null;
    if (parsed.data.exp <= Math.floor(nowMs / 1000)) {
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

export function extractCookieValue(
  cookieHeader: string | null,
  name: string,
): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function buildSessionCookieHeader(
  token: string,
  maxAgeSeconds = SESSION_TTL_SECONDS,
): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

export function buildClearSessionCookieHeader(): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

/**
 * Resolve session from HTTP-only cookie and verify server-side RBAC role.
 * - If a cookie is present, invalid/expired signatures always fail with 401.
 * - If no cookie is present, strict mode (AUTH_REQUIRE_SESSION=true) returns 401;
 *   otherwise local/demo mode defaults to demo admin for 1-click evaluation.
 */
export function authorizeRole(
  request: Request,
  requiredRole: UserRole,
  nowMs = Date.now(),
): AuthzResult {
  const rawToken = extractCookieValue(
    request.headers.get("cookie"),
    SESSION_COOKIE_NAME,
  );

  let session: SessionPayload;
  let viaCookie = false;

  if (rawToken !== null) {
    const verified = verifySignedSessionToken(rawToken, nowMs);
    if (!verified) {
      return {
        ok: false,
        status: 401,
        code: "INVALID_SESSION",
        title: "Sesión inválida o expirada",
        detail:
          "La cookie de sesión HTTP-only no tiene una firma HMAC válida o ha expirado.",
      };
    }
    session = verified;
    viaCookie = true;
  } else if (process.env.AUTH_REQUIRE_SESSION === "true") {
    return {
      ok: false,
      status: 401,
      code: "INVALID_SESSION",
      title: "Autenticación requerida",
      detail:
        "Debes iniciar sesión vía POST /api/auth/session para operar este endpoint.",
    };
  } else {
    session = DEFAULT_DEMO_SESSION;
  }

  if (requiredRole === "admin" && session.role !== "admin") {
    return {
      ok: false,
      status: 403,
      code: "FORBIDDEN_ROLE",
      title: "Permisos insuficientes (RBAC)",
      detail: `El rol '${session.role}' no tiene permisos para esta operación. Se requiere rol 'admin'.`,
    };
  }

  return { ok: true, session, viaCookie };
}

export function getRolePermissions(role: UserRole): string[] {
  return role === "admin"
    ? ["sales:create", "sales:void", "inventory:restock", "exports:read"]
    : ["sales:create", "exports:read"];
}
