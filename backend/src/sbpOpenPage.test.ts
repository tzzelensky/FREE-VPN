/**
 * Запуск: npx tsx src/sbpOpenPage.test.ts
 */
import assert from "node:assert/strict";
import { renderSbpOpenPage, sanitizeSbpAmount, sanitizeSbpPhone } from "./sbpOpenPage.js";
import type { SbpBank } from "./sbpBanksStore.js";

const tbank: SbpBank = {
  id: "bank100000000004",
  name: "Т-Банк",
  logoUrl: "https://qr.nspk.ru/proxyapp/logo/bank100000000004.png",
  schema: "bank100000000004",
  packageName: "com.idamob.tinkoff.android",
};

// sanitizeSbpAmount
assert.equal(sanitizeSbpAmount("275"), 275);
assert.equal(sanitizeSbpAmount("275.50"), 275.5);
assert.equal(sanitizeSbpAmount("275,25"), 275.25);
assert.equal(sanitizeSbpAmount(199.999), 200);
assert.equal(sanitizeSbpAmount("0"), undefined);
assert.equal(sanitizeSbpAmount("-100"), undefined);
assert.equal(sanitizeSbpAmount("abc"), undefined);
assert.equal(sanitizeSbpAmount(""), undefined);
assert.equal(sanitizeSbpAmount(null), undefined);
assert.equal(sanitizeSbpAmount("2000000"), undefined);

// sanitizeSbpPhone
assert.equal(sanitizeSbpPhone("+79991234567"), "+79991234567");
assert.equal(sanitizeSbpPhone("89991234567"), "");

// renderSbpOpenPage with valid amount
const htmlWithAmount = renderSbpOpenPage(tbank, "+79991234567", { amount: 350 });
assert.ok(htmlWithAmount.includes("350 ₽"), "must display formatted amount");
assert.ok(htmlWithAmount.includes('id="copy-amount"'), "must render copy-amount button");
assert.ok(htmlWithAmount.includes("Скопировать сумму"), "must render copy-amount label");
assert.ok(htmlWithAmount.includes('"amount":"350"'), "must pass amount in JS config");
assert.ok(htmlWithAmount.includes("+7 999 123-45-67"), "must display formatted phone");

// renderSbpOpenPage with invalid amount — omitted safely
const htmlInvalidAmount = renderSbpOpenPage(tbank, "+79991234567", { amount: -50 });
assert.ok(!htmlInvalidAmount.includes('id="copy-amount"'), "must not render copy-amount for negative amount");
assert.ok(htmlInvalidAmount.includes('"amount":""'), "must pass empty amount in JS config");

// renderSbpOpenPage with amount only (no phone)
const htmlAmountOnly = renderSbpOpenPage(tbank, "", { amount: 150 });
assert.ok(htmlAmountOnly.includes("150 ₽"), "must render amount even without phone");
assert.ok(!htmlAmountOnly.includes('id="copy"'), "must not render phone copy button when phone is empty");

console.log("sbpOpenPage.test.ts: OK");
