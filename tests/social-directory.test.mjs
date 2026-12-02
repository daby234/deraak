import assert from "node:assert/strict";
import { test } from "node:test";
import { resolve } from "node:path";
import { createTsLoader } from "./helpers/load-ts.mjs";

const load = createTsLoader(resolve(import.meta.dirname, ".."));
const { parseSocialLink, analyzeMessage, FALLBACK_VERIFIED_ACCOUNTS, SOCIAL_PLATFORMS } =
  load("src/lib/social-verification.ts");

test("social profiles parse on every supported platform", () => {
  const samples = [
    ["instagram", "https://instagram.com/nasa", "nasa"],
    ["twitter", "https://x.com/NASA", "NASA"],
    ["tiktok", "https://tiktok.com/@tiktok", "tiktok"],
    ["youtube", "https://youtube.com/@NASA", "NASA"],
    ["facebook", "https://facebook.com/nasa", "nasa"],
    ["linkedin", "https://linkedin.com/company/microsoft", "microsoft"],
    ["snapchat", "https://snapchat.com/add/snapchat", "snapchat"],
    ["telegram", "https://t.me/telegram", "telegram"],
    ["reddit", "https://reddit.com/user/reddit", "reddit"],
    ["threads", "https://threads.net/@instagram", "instagram"],
    ["pinterest", "https://pinterest.com/pinterest", "pinterest"],
    ["twitch", "https://twitch.tv/twitch", "twitch"]
  ];
  assert.equal(SOCIAL_PLATFORMS.length, samples.length);
  for (const [platform, url, username] of samples) {
    const found = parseSocialLink(url);
    assert.equal(found.platform, platform, url);
    assert.equal(found.username, username, url);
  }
});

test("malformed and off-domain URLs are never verified profiles", () => {
  for (const url of [
    "https://instagram.com.evil.example/nasa",
    "https://evil.example/instagram.com/nasa",
    "https://login:pass@instagram.com/nasa",
    "https://instagram.com:8080/nasa",
    "https://instagram.com/%ZZ",
    "https://instagram.com/%2Fadmin",
    "https://instagram.com/p/not-a-profile",
    "https://youtube.com/watch?v=123"
  ]) {
    assert.equal(parseSocialLink(url).platform, null, url);
  }
});

test("unknown accounts are not automatically deemed scams", () => {
  const map = Object.fromEntries(
    SOCIAL_PLATFORMS.map(p => [p, FALLBACK_VERIFIED_ACCOUNTS[p]])
  );
  const result = analyzeMessage("Look https://instagram.com/unknown.account", map);
  assert.equal(result.social_found, 1);
  assert.equal(result.details[0].isVerified, false);
  assert.notEqual(result.summary.verdict, "dangerous");
  assert.match(result.summary.note, /غير مؤكدة|لا يمكن|غير معروفة|هوية/);
});
