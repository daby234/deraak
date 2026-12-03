import test from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { verifyAuthenticationResponse } from "@simplewebauthn/server";

const encode = (v) => Buffer.from(v).toString("base64url");
const sha256 = (v) => createHash("sha256").update(v).digest();
const rpID = "example.com";
const origin = "https://example.com";

// P-256 public key in COSE_Key format (CBOR map), independent of the app DB.
function coseP256(publicKey) {
  const { x, y } = publicKey.export({ format: "jwk" });
  return Buffer.concat([
    Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
    Buffer.from(x, "base64url"),
    Buffer.from([0x22, 0x58, 0x20]),
    Buffer.from(y, "base64url"),
  ]);
}

function fixture({ originValue = origin, challengeValue, flags = 0x05, counter = 1 } = {}) {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const id = encode(randomBytes(32));
  const challenge = encode(randomBytes(32));
  const clientData = Buffer.from(JSON.stringify({
    type: "webauthn.get", challenge: challengeValue ?? challenge, origin: originValue,
  }));
  const authData = Buffer.alloc(37);
  sha256(rpID).copy(authData, 0);
  authData[32] = flags; // UP and UV, with no attested credential data.
  authData.writeUInt32BE(counter, 33);
  const signature = sign("sha256", Buffer.concat([authData, sha256(clientData)]), privateKey);
  return {
    challenge,
    credential: {
      id, publicKey: new Uint8Array(coseP256(publicKey)), counter: 0, transports: ["internal"],
    },
    response: {
      id, rawId: id, type: "public-key", clientExtensionResults: {},
      response: {
        clientDataJSON: encode(clientData),
        authenticatorData: encode(authData),
        signature: encode(signature),
        userHandle: null,
      },
    },
  };
}
async function verify(f, overrides = {}) {
  return verifyAuthenticationResponse({
    response: f.response, expectedChallenge: f.challenge,
    expectedOrigin: origin, expectedRPID: rpID,
    requireUserVerification: true, credential: f.credential,
    ...overrides,
  });
}

test("valid P-256 assertion with user verification passes", async () => {
  const f = fixture();
  const result = await verify(f);
  assert.equal(result.verified, true);
  assert.equal(result.authenticationInfo.userVerified, true);
  assert.equal(result.authenticationInfo.newCounter, 1);
});

test("wrong origin is rejected", async () => {
  const f = fixture({ originValue: "https://evil.example" });
  await assert.rejects(verify(f));
});

test("wrong signed challenge is rejected", async () => {
  const f = fixture({ challengeValue: encode(randomBytes(32)) });
  await assert.rejects(verify(f));
});

test("assertion without user verification is rejected", async () => {
  const f = fixture({ flags: 0x01 });
  await assert.rejects(verify(f));
});

test("stale authenticator counter is rejected", async () => {
  const f = fixture({ counter: 1 });
  f.credential.counter = 2;
  await assert.rejects(verify(f));
});

test("assertion signed for different RP ID is rejected", async () => {
  const f = fixture();
  await assert.rejects(verify(f, { expectedRPID: "other.example.com" }));
});
