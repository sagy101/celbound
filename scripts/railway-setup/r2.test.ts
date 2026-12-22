import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { r2Schema, setupR2, verifyEmptyR2 } from "./r2.ts";

import { config, empty, fakeCurl } from "./r2.fixture.ts";

function prompts(choice: string, confirmed = "yes") {
  const answers = [choice, confirmed];
  const privateValues = Object.values(config);
  const messages: string[] = [];
  return {
    messages,
    log: (message: string) => {
      messages.push(message);
    },
    ask: (message: string) => {
      messages.push(message);
      const answer = answers.shift();
      assert.ok(answer !== undefined);
      return Promise.resolve(answer);
    },
    secret: (message: string) => {
      messages.push(message);
      const answer = privateValues.shift();
      assert.ok(answer);
      return Promise.resolve(answer);
    },
  };
}

void test("R2 accepts Cloudflare endpoints only and requires the complete private set", () => {
  for (const jurisdiction of ["", "eu.", "us.", "fedramp."]) {
    const endpoint = config.R2_ENDPOINT.replace(".r2.", "." + jurisdiction + "r2.");
    assert.ok(r2Schema.safeParse({ ...config, R2_ENDPOINT: endpoint }).success);
  }
  for (const field of Object.keys(config)) {
    assert.equal(r2Schema.safeParse({ ...config, [field]: "" }).success, false);
    assert.equal(r2Schema.safeParse({ ...config, [field]: undefined }).success, false);
  }
  assert.equal(r2Schema.safeParse({ ...config, CF_API_TOKEN: "canary" }).success, false);
});

void test("R2 rejects wrong hosts, path overrides, malformed keys and config injection before curl", (t) => {
  const dir = fakeCurl(t);
  const endpoint = config.R2_ENDPOINT;
  for (const invalid of [
    endpoint.replace("https:", "http:"),
    endpoint.replace("https://", "https://user@"),
    endpoint + ".invalid",
    endpoint + ":443",
    endpoint + "/bucket",
    endpoint + "?x",
    endpoint + "#x",
    endpoint + "@example.invalid",
    endpoint + '\nurl = "https://example.invalid"',
  ])
    assert.throws(() => {
      verifyEmptyR2({ ...config, R2_ENDPOINT: invalid });
    }, /R2/);
  for (const bucket of ["AbC", "ab", "-bad", "bad-", "a".repeat(64), "a/b", "a.b"]) {
    assert.throws(() => {
      verifyEmptyR2({ ...config, R2_BUCKET: bucket });
    }, /R2/);
  }
  assert.throws(() => {
    verifyEmptyR2({ ...config, R2_ACCESS_KEY_ID: "wrong" });
  }, /R2/);
  assert.throws(() => {
    verifyEmptyR2({ ...config, R2_SECRET_ACCESS_KEY: 'abc"\ntrace = "-"' });
  }, /R2/);
  assert.ok(!existsSync(join(dir, "argv")));
});

void test("R2 explicitly reports skipping and stops when scope is unconfirmed", async (t) => {
  const dir = fakeCurl(t);
  const skip = prompts("");
  assert.equal(await setupR2(skip), undefined);
  assert.match(skip.messages.join("\n"), /skipped/i);
  await assert.rejects(setupR2(prompts("yes", "no")), /R2/);
  assert.ok(!existsSync(join(dir, "argv")));
});

void test("R2 asks privately and signs a bounded whole-bucket listing using stdin", async (t) => {
  const dir = fakeCurl(t);
  writeFileSync(join(dir, "response"), empty);
  const io = prompts("yes");
  assert.deepEqual(await setupR2(io), config);
  const argv = readFileSync(join(dir, "argv"), "utf8");
  const input = readFileSync(join(dir, "stdin"), "utf8");
  for (const value of Object.values(config)) {
    assert.ok(input.includes(value));
    assert.ok(!(argv + io.messages.join("\n")).includes(value));
  }
  assert.match(argv, /^--disable /);
  assert.match(argv + input, /aws:amz:auto:s3/);
  assert.ok(input.includes(config.R2_ENDPOINT + "/celbound-35?list-type=2&max-keys=1"));
  assert.doesNotMatch(input, /prefix=|redirect|location/);
});

void test("R2 refuses non-empty, ambiguous, wrong-bucket and failed results without exposing data", (t) => {
  const dir = fakeCurl(t);
  for (const response of [
    empty.replace("<KeyCount>0", "<KeyCount>1"),
    empty.replace("<Prefix/>", "").replace("<KeyCount>0", "<KeyCount><Prefix/>0"),
    empty.replace("<Prefix/>", "<Contents><Key>canary</Key></Contents>"),
    empty.replace("false", "true"),
    empty.replace("celbound-35", "other"),
    empty.replace("<Prefix/>", "<Prefix>tracktv</Prefix>"),
    empty.replace("<Prefix/>", "<KeyCount>1</KeyCount>"),
    empty.replace("</ListBucketResult>", ""),
    empty.replace("\n200", "\n302"),
    "canary\n403",
    "canary\n200",
  ]) {
    writeFileSync(join(dir, "response"), response);
    assert.throws(
      () => {
        verifyEmptyR2(config);
      },
      (error: Error) => {
        assert.match(error.message, /R2/);
        assert.ok(!error.message.includes("canary"));
        assert.ok(!error.message.includes(config.R2_SECRET_ACCESS_KEY));
        return true;
      },
    );
  }
  writeFileSync(join(dir, "curl"), "#!/bin/sh\ncat >&2\nexit 28\n");
  assert.throws(() => {
    verifyEmptyR2(config);
  }, /R2/);
});
