import assert from "node:assert/strict";
import test from "node:test";
import { wallapopUrl, displayedPriceMinor } from "../src/marketplaces/wallapop.ts";

test("deletion accepts only HTTPS Wallapop item links", () => {
  assert.equal(wallapopUrl("https://pt.wallapop.com/item/caderno-123"), "https://pt.wallapop.com/item/caderno-123");
  for (const url of ["https://wallapop.com.evil.com/item/123", "http://pt.wallapop.com/item/123", "https://pt.wallapop.com/app/search", "javascript:alert(1)", "https://evil.com/item/123"]) assert.throws(() => wallapopUrl(url));
});

test("reads the price shown in Portuguese and English without losing cents", () => {
  for (const [text, cents] of [["5 €", 500], ["5,50 €", 550], ["€5.50", 550], ["1.000,25 €", 100025], ["€1,000.25", 100025]]) assert.equal(displayedPriceMinor(String(text)), cents);
});
