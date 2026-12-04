import { randomUUID } from "node:crypto";
import { GET as getHealthRoute } from "@/app/api/health/route";
import {
  buildCsv,
  buildInventoryCsv,
  buildLedgerCsv,
  escapeCsvCell,
} from "@/core/csv";
import { MemoryOfflineStore } from "@/core/offline-db";
import {
  adjustConflictedSaleToAvailable,
  syncPendingSales,
} from "@/core/offline-sync";
import { buildMinimalPdfReceipt, generateReceiptPdfBuffer } from "@/core/pdf";
import { createDatabase } from "@/db";
import { seedDatabase } from "@/db/seed";
import { parseEnv } from "@/lib/env";
import { translations } from "@/lib/i18n";
import { buildCajaLedgerOpenApiSpec } from "@/lib/openapi";
import { describe, expect, it } from "vitest";

function setupInMemoryDb() {
  return createDatabase(":memory:");
}

describe("CajaLedger — Offline-First FIFO Queue & 409 Conflict Resolution", () => {
  it("syncs queued offline sales in strict FIFO order and marks 409 conflicts", async () => {
    const store = new MemoryOfflineStore();
    await store.enqueue({
      id: "off-2",
      idempotencyKey: randomUUID(),
      paymentMethod: "card",
      taxBps: 1600,
      createdOfflineAt: "2026-11-25T10:05:00.000Z",
      totalCents: 58000,
      status: "pending",
      attempts: 0,
      items: [
        {
          productId: "prod-02",
          productName: "Hub",
          quantity: 1,
          unitPriceCents: 50000,
        },
      ],
    });
    await store.enqueue({
      id: "off-1",
      idempotencyKey: randomUUID(),
      paymentMethod: "cash",
      taxBps: 1600,
      createdOfflineAt: "2026-11-25T10:01:00.000Z",
      totalCents: 116000,
      status: "pending",
      attempts: 0,
      items: [
        {
          productId: "prod-15",
          productName: "Funda",
          quantity: 4,
          unitPriceCents: 25000,
        },
      ],
    });

    const callOrder: string[] = [];
    const summary = await syncPendingSales(store, async (payload) => {
      callOrder.push(payload.createdOfflineAt ?? "");
      if (payload.items[0]?.productId === "prod-15") {
        return {
          ok: false,
          status: 409,
          conflictMessage: "Stock insuficiente",
          conflictDetails: [
            {
              productId: "prod-15",
              productName: "Funda",
              requested: 4,
              available: 2,
            },
          ],
        };
      }
      return { ok: true, status: 201 };
    });

    expect(callOrder).toEqual([
      "2026-11-25T10:01:00.000Z",
      "2026-11-25T10:05:00.000Z",
    ]);
    expect(summary.syncedCount).toBe(1);
    expect(summary.conflictCount).toBe(1);

    const remaining = await store.listPending();
    expect(remaining).toHaveLength(1);
    const firstConflict = remaining[0]!;
    expect(firstConflict.status).toBe("conflict");

    const adjusted = await adjustConflictedSaleToAvailable(
      store,
      firstConflict,
    );
    expect(adjusted).not.toBeNull();
    expect(adjusted?.status).toBe("pending");
    expect(adjusted?.items[0]?.quantity).toBe(2);
    expect(adjusted?.totalCents).toBe(58000);
  });
});

describe("CajaLedger — Exports (CSV, PDF) & Observability Contracts", () => {
  it("escapes RFC 4180 CSV cells and builds inventory & ledger exports", () => {
    expect(escapeCsvCell('Funda "Pro", 14"')).toBe('"Funda ""Pro"", 14"""');
    const csv = buildCsv(["col1", "col2"], [["a,b", "line1\nline2"]]);
    expect(csv).toBe('col1,col2\r\n"a,b","line1\nline2"\r\n');

    const invCsv = buildInventoryCsv([
      {
        id: "p1",
        sku: "SKU-1",
        name: 'Cable "100W", 2m',
        category: "Cables",
        costCents: 6500,
        priceCents: 18900,
        stock: 10,
        minStock: 3,
        isActive: true,
        updatedAt: "2026-11-25T12:00:00.000Z",
      },
    ]);
    expect(invCsv).toContain('"Cable ""100W"", 2m"');

    const ledgerCsv = buildLedgerCsv([
      {
        id: "l1",
        type: "income",
        category: "venta_pos",
        amountCents: 18900,
        description: "Venta CL-100",
        referenceId: "s1",
        createdAt: "2026-11-25T12:00:00.000Z",
      },
    ]);
    expect(ledgerCsv).toContain("venta_pos,18900");
  });

  it("generates valid %PDF- receipt buffers (react-pdf + deterministic fallback)", async () => {
    const sampleSale = {
      id: "sale-pdf-1",
      idempotencyKey: randomUUID(),
      receiptNumber: "CL-2026-9999",
      paymentMethod: "cash" as const,
      status: "completed" as const,
      subtotalCents: 10000,
      taxCents: 1600,
      totalCents: 11600,
      profitCents: 4000,
      createdOfflineAt: null,
      voidedAt: null,
      voidReason: null,
      createdAt: "2026-11-25T12:00:00.000Z",
    };
    const sampleItems = [
      {
        id: "si-1",
        saleId: "sale-pdf-1",
        productId: "prod-01",
        productName: "Cargador GaN 65W",
        sku: "TECH-USB-C65",
        quantity: 1,
        unitPriceCents: 10000,
        unitCostCents: 6000,
      },
    ];

    const fallbackBytes = buildMinimalPdfReceipt(sampleSale, sampleItems);
    expect(Buffer.from(fallbackBytes.subarray(0, 5)).toString("ascii")).toBe(
      "%PDF-",
    );

    const renderedBytes = await generateReceiptPdfBuffer(
      sampleSale,
      sampleItems,
    );
    expect(Buffer.from(renderedBytes.subarray(0, 5)).toString("ascii")).toBe(
      "%PDF-",
    );
  });

  it("validates env fail-fast, serves /api/health, and builds OpenAPI 3.1.0 specification", async () => {
    expect(() =>
      parseEnv({ NEXT_PUBLIC_APP_URL: "not-a-url" }, { forceValidate: true }),
    ).toThrow(/Invalid environment configuration/);

    const skipped = parseEnv({
      SKIP_ENV_VALIDATION: "true",
      NEXT_PUBLIC_APP_URL: "not-a-url",
    });
    expect(skipped.DATABASE_URL).toBe("file:./data/cajaledger.db");

    const res = await getHealthRoute(
      new Request("http://localhost:3009/api/health"),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("x-request-id")).toBeTruthy();
    const healthBody = (await res.json()) as {
      status: string;
      service: string;
    };
    expect(healthBody.status).toBe("ok");
    expect(healthBody.service).toBe("cajaledger-pos");

    const spec = buildCajaLedgerOpenApiSpec("http://localhost:3009");
    expect(spec.openapi).toBe("3.1.0");
    expect(Object.keys(spec.paths as Record<string, unknown>)).toContain(
      "/api/sales",
    );
    expect(Object.keys(spec.paths as Record<string, unknown>)).toContain(
      "/api/sales/{id}/void",
    );
  });

  it("maintains full ES/EN i18n dictionary key parity with non-empty values", () => {
    const esKeys = Object.keys(translations.es).sort();
    const enKeys = Object.keys(translations.en).sort();
    expect(esKeys).toEqual(enKeys);

    for (const key of esKeys) {
      const k = key as keyof typeof translations.es;
      expect(translations.es[k].trim().length).toBeGreaterThan(0);
      expect(translations.en[k].trim().length).toBeGreaterThan(0);
    }
  });
});
