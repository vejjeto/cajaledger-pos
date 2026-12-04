import {
  calculateGrossMarginPercent,
  calculateSaleTotals,
  calculateTaxCents,
  formatCents,
} from "@/core/money";
import { describe, expect, it } from "vitest";

describe("CajaLedger — Golden Monetary Rule (Integer Cents)", () => {
  it("computes tax in basis points and totals strictly in integer cents without float drift", () => {
    // Classic JS float trap: 0.1 + 0.2 !== 0.3, and 19.99 * 3 = 59.97
    const tax = calculateTaxCents(1999 * 3, 1600);
    expect(Number.isInteger(tax)).toBe(true);
    expect(tax).toBe(Math.round((5997 * 1600) / 10000)); // 960 cents

    const totals = calculateSaleTotals(
      [
        { quantity: 3, unitPriceCents: 1999, unitCostCents: 1000 },
        { quantity: 2, unitPriceCents: 2500, unitCostCents: 1200 },
      ],
      1600,
    );

    expect(totals.subtotalCents).toBe(10997);
    expect(totals.taxCents).toBe(1760);
    expect(totals.totalCents).toBe(12757);
    expect(totals.totalCostCents).toBe(5400);
    expect(totals.profitCents).toBe(5597);
    expect(totals.grossMarginPercent).toBe(50.9);
    expect(formatCents(totals.totalCents)).toContain("127.57");
  });

  it("returns 0% gross margin safely when revenue is zero", () => {
    expect(calculateGrossMarginPercent(0, 0)).toBe(0);
    expect(() => calculateTaxCents(100.5 as number)).toThrow(RangeError);
  });
});
