import { test } from "node:test";
import assert from "node:assert/strict";
import { adminDisplayNameSchema, displayNameSchema, displayNameOr } from "../src/display-name.ts";

const ok = (value) => displayNameSchema.safeParse(value);

test("accepts ordinary names in any script", () => {
  for (const name of ["Ada", "José Ñúñez", "O’Brien", "Jean-Luc", "李小龙", "Тоня", "R2D2", "Ana █", "snake_case", "_ada_", "Ada_Lovelace 2"])
    assert.equal(ok(name).success, true, name);
});

test("normalizes whitespace", () => {
  assert.equal(ok("  Ada   Lovelace ").data, "Ada Lovelace");
});

test("rejects names that look empty", () => {
  for (const name of ["", "   ", "ㅤ", "ㅤㅤ", "ᅟᅠ", "ﾠ", "Adaㅤ", "-", "_", "__", "_ -_", "' -", "██", "́́", "a​b"])
    assert.equal(ok(name).success, false, JSON.stringify(name));
});

test("rejects stacked combining marks", () => {
  assert.equal(ok("x̂̃̄̅").success, false);
  assert.equal(ok("é").success, true);
});

test("onboarding falls back to the handle for unusable provider names", () => {
  assert.equal(displayNameOr("", "ada"), "ada");
  assert.equal(displayNameOr(null, "ada"), "ada");
  assert.equal(displayNameOr("ㅤ", "ada"), "ada");
  assert.equal(displayNameOr(" Ada ", "ada"), "Ada");
  assert.equal(displayNameOr("x".repeat(40), "ada"), "x".repeat(32));
});

const admin = (value) => adminDisplayNameSchema.safeParse(value);

test("admins may use punctuation, symbols, and emoji", () => {
  for (const name of ["ySocial Team ✓", "Support (official)", "Q&A Bot!", "AT&T", "👩‍💻 Dev", "🇩🇪 Berlin", "Ada ❤️", "#1 Fan", "José Ñúñez"])
    assert.equal(admin(name).success, true, name);
});

test("admin names still reject invisible, control, and direction characters", () => {
  for (const name of ["", "   ", "ㅤ", "a​b", "a\u202Eb", "a\u200Db", "a\uFE0Fb", "\u2800", "a\nb", "a\tb", "a\u0000b", "a\uE000b", "x̂̃̄̅", "x".repeat(33)])
    assert.equal(admin(name).success, false, JSON.stringify(name));
});

test("the user schema stays strict", () => {
  for (const name of ["Q&A Bot!", "👩‍💻 Dev", "Team ✓"])
    assert.equal(ok(name).success, false, name);
});
