import {
  DELETE as deleteSessionRoute,
  GET as getSessionRoute,
  POST as postSessionRoute,
} from "@/app/api/auth/session/route";
import { POST as restockRoute } from "@/app/api/products/[id]/restock/route";
import { POST as voidSaleRoute } from "@/app/api/sales/[id]/void/route";
import {
  SESSION_COOKIE_NAME,
  authorizeRole,
  createSignedSessionToken,
  verifySignedSessionToken,
} from "@/core/auth";
import { describe, expect, it, vi } from "vitest";

describe("CajaLedger — Signed HTTP-only Sessions & Server-Side RBAC", () => {
  it("signs, verifies, and rejects tampered or expired HMAC-SHA256 tokens", () => {
    const now = 1_760_000_000_000;
    const { token } = createSignedSessionToken("cashier", now, 60);

    const valid = verifySignedSessionToken(token, now + 30_000);
    expect(valid?.role).toBe("cashier");

    const tampered = `${token.slice(0, -2)}xx`;
    expect(verifySignedSessionToken(tampered, now + 30_000)).toBeNull();

    const expired = verifySignedSessionToken(token, now + 120_000);
    expect(expired).toBeNull();
  });

  it("issues HttpOnly SameSite=Lax cookie on POST /api/auth/session and clears on DELETE", async () => {
    const res = await postSessionRoute(
      new Request("http://localhost:3009/api/auth/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "cashier" }),
      }),
    );
    expect(res.status).toBe(200);
    const cookie = res.headers.get("Set-Cookie") ?? "";
    expect(cookie).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");

    const cookiePair = cookie.split(";")[0] ?? "";
    const sessionRes = await getSessionRoute(
      new Request("http://localhost:3009/api/auth/session", {
        headers: { cookie: cookiePair },
      }),
    );
    expect(sessionRes.status).toBe(200);
    const sessionJson = (await sessionRes.json()) as {
      authenticated: boolean;
      role: string;
      permissions: string[];
    };
    expect(sessionJson.authenticated).toBe(true);
    expect(sessionJson.role).toBe("cashier");
    expect(sessionJson.permissions).not.toContain("sales:void");

    const logoutRes = await deleteSessionRoute(
      new Request("http://localhost:3009/api/auth/session", {
        method: "DELETE",
      }),
    );
    expect(logoutRes.headers.get("Set-Cookie")).toContain("Max-Age=0");
  });

  it("blocks cashier role with 403 RFC 7807 on /void and /restock, and rejects tampered cookie with 401", async () => {
    const { token: cashierToken } = createSignedSessionToken("cashier");
    const cashierCookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(cashierToken)}`;

    const voidRes = await voidSaleRoute(
      new Request("http://localhost:3009/api/sales/any-sale/void", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: cashierCookie,
          "x-request-id": "req-rbac-void",
        },
        body: JSON.stringify({ reason: "Intento cajero" }),
      }),
      { params: Promise.resolve({ id: "any-sale" }) },
    );
    expect(voidRes.status).toBe(403);
    expect(voidRes.headers.get("content-type")).toContain(
      "application/problem+json",
    );
    expect(voidRes.headers.get("x-request-id")).toBe("req-rbac-void");

    const restockRes = await restockRoute(
      new Request("http://localhost:3009/api/products/any-prod/restock", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          cookie: cashierCookie,
        },
        body: JSON.stringify({ quantity: 5, unitCostCents: 1000 }),
      }),
      { params: Promise.resolve({ id: "any-prod" }) },
    );
    expect(restockRes.status).toBe(403);

    const badAuth = authorizeRole(
      new Request("http://localhost:3009/api/sales/any/void", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=forged.signature` },
      }),
      "admin",
    );
    expect(badAuth.ok).toBe(false);
    if (!badAuth.ok) {
      expect(badAuth.status).toBe(401);
    }

    const { token: adminToken } = createSignedSessionToken("admin");
    const adminAuth = authorizeRole(
      new Request("http://localhost:3009/api/sales/any/void", {
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(adminToken)}`,
        },
      }),
      "admin",
    );
    expect(adminAuth.ok).toBe(true);
  });

  it("fails fast in strict production mode when SESSION_SECRET is missing", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AUTH_REQUIRE_SESSION", "true");
    vi.stubEnv("SESSION_SECRET", "");
    try {
      expect(() => createSignedSessionToken("admin")).toThrow(/SESSION_SECRET/);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
