import { getSeededDbContext } from "@/db/ensure-ready";
import { getRequestLogger } from "@/lib/logger";
import { jsonResponse, problemResponse } from "@/lib/problem-details";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { requestId } = getRequestLogger(request);
  const start = performance.now();
  try {
    const ctx = await getSeededDbContext();
    ctx.sqlite.prepare("SELECT 1 AS ok").get();
    return jsonResponse(
      {
        ready: true,
        service: "cajaledger-pos",
        dbLatencyMs: Number((performance.now() - start).toFixed(2)),
        timestamp: new Date().toISOString(),
      },
      { requestId },
    );
  } catch {
    return problemResponse({
      status: 503,
      title: "Not Ready",
      detail: "SQLite readiness probe failed",
      requestId,
      instance: "/api/ready",
    });
  }
}
