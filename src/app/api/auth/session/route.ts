import {
  SESSION_COOKIE_NAME,
  UserRoleSchema,
  buildClearSessionCookieHeader,
  buildSessionCookieHeader,
  createSignedSessionToken,
  extractCookieValue,
  getRolePermissions,
  verifySignedSessionToken,
} from "@/core/auth";
import { getRequestLogger } from "@/lib/logger";
import { jsonResponse, problemResponse } from "@/lib/problem-details";
import { z } from "zod";

export const dynamic = "force-dynamic";

const SwitchRoleSchema = z.object({
  role: UserRoleSchema,
});

export async function GET(request: Request) {
  const { requestId } = getRequestLogger(request);
  const rawToken = extractCookieValue(
    request.headers.get("cookie"),
    SESSION_COOKIE_NAME,
  );

  if (rawToken) {
    const verified = verifySignedSessionToken(rawToken);
    if (!verified) {
      return problemResponse({
        status: 401,
        title: "Sesión inválida",
        detail: "Cookie de sesión inválida o expirada.",
        code: "INVALID_SESSION",
        requestId,
        instance: "/api/auth/session",
      });
    }
    return jsonResponse(
      {
        authenticated: true,
        role: verified.role,
        name: verified.name,
        permissions: getRolePermissions(verified.role),
      },
      { requestId },
    );
  }

  return jsonResponse(
    {
      authenticated: false,
      role: "admin",
      name: "Admin Demo",
      permissions: getRolePermissions("admin"),
    },
    { requestId },
  );
}

export async function POST(request: Request) {
  const { requestId, log } = getRequestLogger(request);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return problemResponse({
      status: 400,
      title: "JSON inválido",
      detail: "Envía { role: 'admin' | 'cashier' }.",
      code: "INVALID_JSON",
      requestId,
      instance: "/api/auth/session",
    });
  }

  const parsed = SwitchRoleSchema.safeParse(body);
  if (!parsed.success) {
    return problemResponse({
      status: 400,
      title: "Rol inválido",
      detail: "El rol debe ser 'admin' o 'cashier'.",
      code: "VALIDATION_ERROR",
      errors: parsed.error.flatten(),
      requestId,
      instance: "/api/auth/session",
    });
  }

  const { token, session } = createSignedSessionToken(parsed.data.role);
  log.info({ role: session.role }, "Issued signed HTTP-only RBAC session");

  const res = jsonResponse(
    {
      authenticated: true,
      role: session.role,
      name: session.name,
      permissions: getRolePermissions(session.role),
    },
    { requestId },
  );
  res.headers.set("Set-Cookie", buildSessionCookieHeader(token));
  return res;
}

export async function DELETE(request: Request) {
  const { requestId } = getRequestLogger(request);
  const res = jsonResponse({ authenticated: false }, { requestId });
  res.headers.set("Set-Cookie", buildClearSessionCookieHeader());
  return res;
}
