import { getSeededDbContext } from "@/db/ensure-ready";
import { getRequestLogger } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const { requestId } = getRequestLogger(request);
  const start = performance.now();
  let dbReady = 0;
  let productsCount = 0;
  let salesCount = 0;
  let ledgerCount = 0;

  try {
    const ctx = await getSeededDbContext();
    const row = ctx.sqlite
      .prepare(
        "SELECT (SELECT COUNT(*) FROM products) AS p, (SELECT COUNT(*) FROM sales) AS s, (SELECT COUNT(*) FROM ledger_entries) AS l",
      )
      .get() as { p?: number; s?: number; l?: number } | undefined;
    dbReady = 1;
    productsCount = Number(row?.p ?? 0);
    salesCount = Number(row?.s ?? 0);
    ledgerCount = Number(row?.l ?? 0);
  } catch {
    dbReady = 0;
  }

  const dbPingMs = Number((performance.now() - start).toFixed(2));
  const mem = process.memoryUsage();
  const lines = [
    "# HELP cajaledger_db_ready SQLite readiness status (1 = ready, 0 = down)",
    "# TYPE cajaledger_db_ready gauge",
    `cajaledger_db_ready ${dbReady}`,
    "# HELP cajaledger_db_ping_ms SQLite probe latency in milliseconds",
    "# TYPE cajaledger_db_ping_ms gauge",
    `cajaledger_db_ping_ms ${dbPingMs}`,
    "# HELP cajaledger_products_total Total products in catalog",
    "# TYPE cajaledger_products_total gauge",
    `cajaledger_products_total ${productsCount}`,
    "# HELP cajaledger_sales_total Total recorded sales",
    "# TYPE cajaledger_sales_total gauge",
    `cajaledger_sales_total ${salesCount}`,
    "# HELP cajaledger_ledger_entries_total Total immutable ledger entries",
    "# TYPE cajaledger_ledger_entries_total gauge",
    `cajaledger_ledger_entries_total ${ledgerCount}`,
    "# HELP process_uptime_seconds Process uptime in seconds",
    "# TYPE process_uptime_seconds gauge",
    `process_uptime_seconds ${Math.round(process.uptime())}`,
    "# HELP process_resident_memory_bytes Resident set size in bytes",
    "# TYPE process_resident_memory_bytes gauge",
    `process_resident_memory_bytes ${mem.rss}`,
    "",
  ];

  return new Response(lines.join("\n"), {
    status: 200,
    headers: {
      "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
      "Cache-Control": "no-store",
      "x-request-id": requestId,
    },
  });
}
