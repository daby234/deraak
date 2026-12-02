import assert from "node:assert/strict";
import { test } from "node:test";
import { createTsLoader } from "./helpers/load-ts.mjs";

const load = createTsLoader(process.cwd());
const { extractSocialUrls, parseSocialLink, analyzeMessage } = load("src/lib/social-verification.ts");
const directory = { instagram: ["netflix"], twitter: [], tiktok: [], youtube: [] };

test("embedded fake hosts cannot impersonate social domain", () => {
  assert.deepEqual(extractSocialUrls("fakeinstagram.com/netflix"), []);
});
test("malformed handles or URLs containing userinfo fail closed", () => {
  assert.equal(parseSocialLink("https://instagram.com/%ZZ").platform, null);
  assert.equal(parseSocialLink("https://visitor@instagram.com/netflix").platform, null);
});
test("an official-directory match cannot make an unchecked URL appear safe", () => {
  const result = analyzeMessage("https://instagram.com/netflix https://example.com/login", directory);
  assert.equal(result.details.length, 1);
  assert.ok(result.other_urls.length > 0);
  assert.notEqual(result.summary.verdict, "safe");
});
test("phishing text is not neutralized by a known profile", () => {
  const result = analyzeMessage("مبروك فزت بجائزة! أرسل رمز التحقق https://instagram.com/netflix", directory);
  assert.notEqual(result.summary.verdict, "safe");
});
test("unknown handle is not proof of impersonation", () => {
  const result = analyzeMessage("https://instagram.com/not_in_the_directory", directory);
  assert.equal(result.details[0].status, "unverified");
  assert.match(result.summary.note, /لا يثبت انتحال/);
});
test("unrecognized external links receive a cautious verdict", () => {
  const result = analyzeMessage("https://example.com/login", directory);
  assert.equal(result.social_found, 0);
  assert.notEqual(result.summary.verdict, "safe");
});
