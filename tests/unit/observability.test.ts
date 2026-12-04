import { GET as getMetricsRoute } from "@/app/api/metrics/route";
import { GET as getReadyRoute } from "@/app/api/ready/route";
import { register } from "@/instrumentation";
import { describe, expect, it } from "vitest";

describe("CajaLedger — Readiness, Prometheus Metrics & OTel Instrumentation", () => {
  it("serves GET /api/ready with 200 and x-request-id", async () => {
    const res = await getReadyRoute(
      new Request("http://localhost:3009/api/ready", {
        headers: { "x-request-id": "req-ready-1" },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("x-request-id")).toBe("req-ready-1");
    const body = (await res.json()) as { ready: boolean; service: string };
    expect(body.ready).toBe(true);
    expect(body.service).toBe("cajaledger-pos");
  });

  it("exposes Prometheus text exposition format on GET /api/metrics", async () => {
    const res = await getMetricsRoute(
      new Request("http://localhost:3009/api/metrics"),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain(
      "text/plain; version=0.0.4",
    );
    const text = await res.text();
    expect(text).toContain("cajaledger_db_ready 1");
    expect(text).toContain("cajaledger_products_total");
    expect(text).toContain("process_uptime_seconds");
  });

  it("registers Next.js instrumentation hook safely across runtimes", async () => {
    const prev = process.env.NEXT_RUNTIME;
    process.env.NEXT_RUNTIME = "nodejs";
    await expect(register()).resolves.toBeUndefined();
    process.env.NEXT_RUNTIME = "edge";
    await expect(register()).resolves.toBeUndefined();
    process.env.NEXT_RUNTIME = prev ?? "";
  });
});
