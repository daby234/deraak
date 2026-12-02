import assert from "node:assert/strict";
import { test } from "node:test";
import { createTsLoader } from "./helpers/load-ts.mjs";
const load = createTsLoader(process.cwd());
const { extractSocialUrls, parseSocialLink, analyzeMessage } = load("src/lib/social-verification.ts");
const directory = { instagram: ["netflix"], twitter: [], tiktok: [], youtube: [] };
test("fake domains do not become known social URLs", () => {
  assert.deepEqual(extractSocialUrls("fakeinstagram.com/netflix"), []);
  assert.deepEqual(extractSocialUrls("https://example.com/login instagram.com/netflix"), ["https://example.com/login", "instagram.com/netflix"]);
});
test("malformed account handles and credential-bearing URLs fail closed", () => {
  assert.equal(parseSocialLink("https://instagram.com/%ZZ").platform, null);
  assert.equal(parseSocialLink("https://visitor@instagram.com/netflix").platform, null);
});
test("a known account cannot make another unchecked link safe", () => {
  const r = analyzeMessage("https://instagram.com/netflix https://example.com/login", directory);
  assert.equal(r.details.length, 1);
  assert.equal(r.details[0].isVerified, true);
  assert.equal(r.other_urls.length, 1);
  assert.notEqual(r.summary.verdict, "safe");
  assert.match(r.summary.note, /غير مُفحوص/);
});
test("phishing keywords still matter when an account is listed", () => {
  const r = analyzeMessage("مبروك فزت بجائزة! ارسل رمز التحقق https://instagram.com/netflix", directory);
  assert.notEqual(r.summary.verdict, "safe");
  assert.match(r.summary.note, /احتيال/);
});
test("unlisted handles are not proven impersonators", () => {
  const r = analyzeMessage("https://instagram.com/not_in_the_directory", directory);
  assert.equal(r.details[0].status, "unverified");
  assert.match(r.summary.note, /لا يثبت انتحال/);
});
test("a non-social URL does not get a safe verdict from a social scan", () => {
  const r = analyzeMessage("https://example.com/login", directory);
  assert.equal(r.social_found, 0);
  assert.notEqual(r.summary.verdict, "safe");
});
