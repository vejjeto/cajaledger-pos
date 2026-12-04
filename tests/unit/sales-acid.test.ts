import { randomUUID } from "node:crypto";
import { DELETE as deleteSaleRoute } from "@/app/api/sales/[id]/route";
import {
  SaleServiceError,
  createProduct,
  createSale,
  getAnalytics,
  listProducts,
  restockProduct,
  voidSale,
} from "@/core/sales-service";
import { createDatabase } from "@/db";
import { seedDatabase } from "@/db/seed";
import { describe, expect, it } from "vitest";

function setupInMemoryDb() {
  return createDatabase(":memory:");
}

describe("CajaLedger — ACID Transactions, Rollback & Idempotency", () => {
  it("seeds 15 realistic products and 14 days of sales idempotently", async () => {
    const ctx = setupInMemoryDb();
    const first = await seedDatabase(ctx);
    const second = await seedDatabase(ctx);

    expect(first.productsSeeded).toBe(15);
    expect(first.salesSeeded).toBeGreaterThanOrEqual(28);
    expect(second.productsSeeded).toBe(0);

    const prods = await listProducts(ctx);
    expect(prods).toHaveLength(15);
  });

  it("prevents duplicate charges via idempotencyKey replay returning original sale", async () => {
    const ctx = setupInMemoryDb();
    await seedDatabase(ctx);
    const prods = await listProducts(ctx);
    const p1 = prods[0]!;
    const initialStock = p1.stock;
    const key = randomUUID();

    const first = await createSale(ctx, {
      idempotencyKey: key,
      paymentMethod: "card",
      items: [{ productId: p1.id, quantity: 2 }],
    });
    expect(first.idempotentReplay).toBe(false);

    const replay = await createSale(ctx, {
      idempotencyKey: key,
      paymentMethod: "card",
      items: [{ productId: p1.id, quantity: 2 }],
    });
    expect(replay.idempotentReplay).toBe(true);
    expect(replay.sale.id).toBe(first.sale.id);
    expect(replay.sale.receiptNumber).toBe(first.sale.receiptNumber);

    const after = (await listProducts(ctx)).find((p) => p.id === p1.id)!;
    expect(after.stock).toBe(initialStock - 2);
  });

  it("rolls back the entire sale atomically on insufficient stock with zero partial mutations", async () => {
    const ctx = setupInMemoryDb();
    await seedDatabase(ctx);
    const prods = await listProducts(ctx);
    const okProduct = prods.find((p) => p.stock >= 10)!;
    const lowProduct = prods.find((p) => p.stock <= 5)!;

    const beforeAnalytics = await getAnalytics(ctx);
    const beforeSalesCount = beforeAnalytics.salesCount;
    const beforeLedgerCount = beforeAnalytics.ledger.length;

    await expect(
      createSale(ctx, {
        idempotencyKey: randomUUID(),
        paymentMethod: "cash",
        items: [
          { productId: okProduct.id, quantity: 3 },
          { productId: lowProduct.id, quantity: lowProduct.stock + 50 },
        ],
      }),
    ).rejects.toMatchObject({
      name: "SaleServiceError",
      code: "INSUFFICIENT_STOCK",
      statusCode: 409,
    });

    const afterProds = await listProducts(ctx);
    const okAfter = afterProds.find((p) => p.id === okProduct.id)!;
    const lowAfter = afterProds.find((p) => p.id === lowProduct.id)!;
    expect(okAfter.stock).toBe(okProduct.stock);
    expect(lowAfter.stock).toBe(lowProduct.stock);

    const afterAnalytics = await getAnalytics(ctx);
    expect(afterAnalytics.salesCount).toBe(beforeSalesCount);
    expect(afterAnalytics.ledger.length).toBe(beforeLedgerCount);
  });

  it("aggregates duplicate productIds in one sale before checking stock", async () => {
    const ctx = setupInMemoryDb();
    await seedDatabase(ctx);
    const prods = await listProducts(ctx);
    const target = prods.find((p) => p.stock > 0 && p.stock <= 5)!;

    await expect(
      createSale(ctx, {
        idempotencyKey: randomUUID(),
        paymentMethod: "transfer",
        items: [
          { productId: target.id, quantity: target.stock },
          { productId: target.id, quantity: 1 },
        ],
      }),
    ).rejects.toBeInstanceOf(SaleServiceError);
  });

  it("restocks inventory atomically and records a ledger expense entry", async () => {
    const ctx = setupInMemoryDb();
    await seedDatabase(ctx);
    const prods = await listProducts(ctx);
    const target = prods[0]!;
    const beforeStock = target.stock;

    const updated = await restockProduct(ctx, target.id, {
      quantity: 5,
      note: "Factura #991",
      recordExpense: true,
    });

    expect(updated.stock).toBe(beforeStock + 5);
    const analytics = await getAnalytics(ctx);
    expect(analytics.ledger[0]?.type).toBe("expense");
    expect(analytics.ledger[0]?.amountCents).toBe(target.costCents * 5);
  });

  it("handles concurrent 2-sale race condition on the last 1 unit in stock (1 succeeds, 1 rejects 409, stock = 0)", async () => {
    const ctx = setupInMemoryDb();
    const scarce = await createProduct(ctx, {
      sku: "RACE-LAST-1",
      name: "Última Unidad",
      category: "Test",
      costCents: 1000,
      priceCents: 2000,
      stock: 1,
      minStock: 1,
    });

    const [r1, r2] = await Promise.allSettled([
      createSale(ctx, {
        idempotencyKey: randomUUID(),
        paymentMethod: "cash",
        items: [{ productId: scarce.id, quantity: 1 }],
      }),
      createSale(ctx, {
        idempotencyKey: randomUUID(),
        paymentMethod: "card",
        items: [{ productId: scarce.id, quantity: 1 }],
      }),
    ]);

    const fulfilled = [r1, r2].filter((r) => r.status === "fulfilled");
    const rejected = [r1, r2].filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      name: "SaleServiceError",
      code: "INSUFFICIENT_STOCK",
      statusCode: 409,
    });

    const after = (await listProducts(ctx)).find((p) => p.id === scarce.id)!;
    expect(after.stock).toBe(0);
  });

  it("voids a sale atomically via append-only counter-entry, restores stock, and blocks double-void", async () => {
    const ctx = setupInMemoryDb();
    await seedDatabase(ctx);
    const prods = await listProducts(ctx);
    const target = prods[0]!;
    const initialStock = target.stock;

    const created = await createSale(ctx, {
      idempotencyKey: randomUUID(),
      paymentMethod: "cash",
      items: [{ productId: target.id, quantity: 3 }],
    });

    const afterSaleStock = (await listProducts(ctx)).find(
      (p) => p.id === target.id,
    )!.stock;
    expect(afterSaleStock).toBe(initialStock - 3);

    const voided = await voidSale(
      ctx,
      created.sale.id,
      "Cliente devolvió producto",
    );
    expect(voided.sale.status).toBe("voided");
    expect(voided.sale.voidReason).toBe("Cliente devolvió producto");
    expect(voided.restoredItems).toBe(3);
    expect(voided.ledgerEntry.type).toBe("expense");
    expect(voided.ledgerEntry.category).toBe("devolucion");
    expect(voided.ledgerEntry.amountCents).toBe(created.sale.totalCents);
    expect(voided.ledgerEntry.referenceId).toBe(created.sale.id);

    const afterVoidStock = (await listProducts(ctx)).find(
      (p) => p.id === target.id,
    )!.stock;
    expect(afterVoidStock).toBe(initialStock);

    await expect(
      voidSale(ctx, created.sale.id, "Segundo intento"),
    ).rejects.toMatchObject({
      name: "SaleServiceError",
      code: "ALREADY_VOIDED",
      statusCode: 409,
    });
  });

  it("rejects DELETE /api/sales/[id] with 405 Method Not Allowed RFC 7807 Problem Details", async () => {
    const req = new Request("http://localhost:3009/api/sales/sale-123", {
      method: "DELETE",
      headers: { "x-request-id": "req-test-405" },
    });
    const res = await deleteSaleRoute(req, {
      params: Promise.resolve({ id: "sale-123" }),
    });
    expect(res.status).toBe(405);
    expect(res.headers.get("content-type")).toContain(
      "application/problem+json",
    );
    expect(res.headers.get("x-request-id")).toBe("req-test-405");
    const body = (await res.json()) as {
      status: number;
      code: string;
      detail: string;
    };
    expect(body.status).toBe(405);
    expect(body.code).toBe("IMMUTABLE_LEDGER");
  });
});
