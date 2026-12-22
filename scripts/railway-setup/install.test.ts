import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { z } from "zod";
import { config, empty, fakeCurl } from "./r2.fixture.ts";
import { runSetup, type Setup } from "./install.ts";

const release = { version: "v1.0.0-rc.10", source: "a".repeat(40) };
const workspace = randomUUID(),
  project = randomUUID(),
  environment = randomUUID(),
  service = randomUUID(),
  volume = randomUUID(),
  domainId = randomUUID();
const domain = "fixture.up.railway.app";
const edges = <T>(...items: T[]) => ({ edges: items.map((node) => ({ node })) });

function fixture(t: TestContext) {
  const base = mkdtempSync(join(tmpdir(), "railway-installer-"));
  t.after(() => {
    rmSync(base, { recursive: true, force: true });
  });
  const directory = join(base, "private");
  const calls: string[] = [],
    logs: string[] = [],
    staged: string[] = [];
  const customDomains: {
    id: string;
    projectId: string;
    serviceId: string;
    environmentId: string;
    targetPort: number;
  }[] = [];
  const remote = {
    customDomains,
    name: "",
    workspaceId: workspace,
    service: "",
    volume: "",
    domain: "",
    replicas: 1,
    deployment: "",
    healthy: true,
    fail: "",
    sealed: true,
    variables: new Set<string>(),
  };
  function status() {
    const instance = {
      serviceId: remote.service,
      environmentId: environment,
      numReplicas: remote.replicas,
      source: null,
      startCommand: null,
      buildCommand: null,
      preDeployCommand: null,
      cronSchedule: null,
      latestDeployment: remote.deployment ? { id: remote.deployment, status: "SUCCESS" } : null,
      domains: {
        customDomains: remote.customDomains,
        serviceDomains: remote.domain
          ? [{ domain: remote.domain, id: domainId, targetPort: 3000 }]
          : [],
      },
    };
    const env = {
      id: environment,
      name: "production",
      canAccess: true,
      deletedAt: null,
      serviceInstances: remote.service ? edges(instance) : edges(),
      volumeInstances: remote.volume
        ? edges({
            volumeId: remote.volume,
            serviceId: service,
            mountPath: "/data",
            state: "READY",
            isPendingDeletion: false,
            deletedAt: null,
          })
        : edges(),
      variables: edges(
        ...[...remote.variables].map((name) => ({
          name,
          serviceId: service,
          isSealed: remote.sealed,
        })),
      ),
    };
    return {
      id: project,
      name: remote.name,
      workspaceId: remote.workspaceId,
      deletedAt: null,
      isPublic: false,
      environments: edges(env),
      services: remote.service ? edges({ id: remote.service, name: "celbound" }) : edges(),
      volumes: remote.volume ? edges({ id: remote.volume }) : edges(),
    };
  }
  const setup: Setup = {
    mode: "install",
    release,
    directory,
    io: {
      log: (message) => {
        logs.push(message);
      },
      ask: (message) => {
        logs.push(message);
        if (message.includes("workspace")) return Promise.resolve(workspace);
        if (message.includes("R2")) return Promise.resolve("");
        return Promise.resolve("yes");
      },
      secret: () => Promise.resolve(""),
    },
    railway: (args, stdin) => {
      logs.push(...args);
      if (args[0] === "whoami")
        return JSON.stringify({ workspaces: [{ name: "Personal", id: workspace }] });
      if (args[0] === "list") return "[]";
      if (args[0] === "up") {
        assert.ok([project, environment, service].every((id) => args.includes(id)));
        calls.push("up");
        remote.deployment = randomUUID();
        return JSON.stringify({ deploymentId: remote.deployment });
      }
      const operation = args[1]?.match(
        /\b(projectCreate|serviceCreate|volumeCreate|serviceDomainCreate|serviceInstanceUpdate|variableCollectionUpsert|project)\b/,
      )?.[0];
      assert.ok(operation);
      calls.push(operation);
      const data = (value: object | boolean) => JSON.stringify({ data: { [operation]: value } });
      assert.ok(stdin);
      if (operation === remote.fail) throw Error("Permission denied");
      if (operation === "projectCreate") {
        const { input } = z
          .object({ input: z.object({ name: z.string(), workspaceId: z.literal(workspace) }) })
          .parse(JSON.parse(stdin));
        remote.name = input.name;
        return data(status());
      }
      if (operation === "project") return data(status());
      if (operation === "serviceCreate") {
        remote.service = service;
        return data({ id: service });
      }
      if (operation === "volumeCreate") {
        remote.volume = volume;
        return data({ id: volume });
      }
      if (operation === "serviceDomainCreate") {
        remote.domain = domain;
        return data({ id: domainId, domain });
      }
      if (operation === "variableCollectionUpsert") {
        const { input } = z
          .object({
            input: z.object({
              projectId: z.literal(project),
              serviceId: z.literal(service),
              environmentId: z.literal(environment),
              skipDeploys: z.literal(true),
              variables: z.record(z.string(), z.string()),
            }),
          })
          .parse(JSON.parse(stdin));
        staged.push(JSON.stringify(input.variables));
        for (const key of Object.keys(input.variables)) remote.variables.add(key);
      }
      return data(true);
    },
    health: (url) => {
      assert.equal(url, "https://" + domain + "/health");
      return Promise.resolve(remote.healthy);
    },
  };
  return { setup, remote, calls, logs, staged, directory };
}
void test("preview and cancellation leave the workspace and local credentials untouched", async (t) => {
  const { setup, calls, directory, logs } = fixture(t);
  await runSetup({ ...setup, mode: "preview" });
  assert.match(logs.join(" "), /\$5/);
  setup.io.ask = () => Promise.resolve("no");
  await assert.rejects(runSetup(setup));
  assert.deepEqual(calls, []);
  assert.ok(!existsSync(directory));
});

void test("stages privately and verifies the exact target before one upload, even on duplicate runs", async (t) => {
  const { setup, calls, logs, staged, directory } = fixture(t);
  await runSetup(setup);
  await runSetup(setup);
  assert.equal(calls.filter((v) => v === "up").length, 1);
  const owner = readdirSync(directory).find((name) => name.startsWith("owner-"));
  assert.ok(owner);
  const output = logs.join(" ");
  for (const file of ["install.json", owner, "railway.env"])
    assert.equal(statSync(join(directory, file)).mode & 0o777, 0o600);
  const pass = readFileSync(join(directory, owner), "utf8").trim();
  assert.ok(!(output + staged.join("")).includes(pass));
  for (const line of readFileSync(join(directory, "railway.env"), "utf8").trim().split("\n")) {
    const value = line.slice(line.indexOf("=") + 1);
    assert.ok(staged[0]?.includes(value));
    assert.ok(!output.includes(value));
  }
  assert.ok(staged[0]?.includes(release.version));
});

void test("interrupted staging reuses credentials and recorded IDs", async (t) => {
  const { setup, calls, directory, remote } = fixture(t);
  remote.fail = "variableCollectionUpsert";
  await assert.rejects(runSetup(setup));
  const saved = readFileSync(join(directory, "railway.env"), "utf8");
  remote.fail = "";
  await runSetup(setup);
  for (const op of ["projectCreate", "serviceCreate", "volumeCreate", "serviceDomainCreate", "up"])
    assert.equal(calls.filter((v) => v === op).length, 1);
  assert.equal(readFileSync(join(directory, "railway.env"), "utf8"), saved);
});

void test("an unacknowledged resource creation is never repeated automatically", async (t) => {
  const { setup, calls, remote } = fixture(t);
  remote.fail = "volumeCreate";
  await assert.rejects(runSetup(setup));
  remote.fail = "";
  await assert.rejects(runSetup(setup));
  assert.equal(calls.filter((v) => v === "volumeCreate").length, 1);
  assert.ok(!calls.includes("up"));
});

void test("failed health can be retried without a second upload", async (t) => {
  const { setup, calls, remote } = fixture(t);
  remote.healthy = false;
  await assert.rejects(runSetup(setup), /health/i);
  remote.healthy = true;
  await runSetup(setup);
  assert.equal(calls.filter((v) => v === "up").length, 1);
});

void test("reviewed upgrade preserves the volume and stages only version metadata", async (t) => {
  const { setup, remote, staged } = fixture(t);
  await runSetup(setup);
  const next = {
    ...setup,
    mode: "upgrade" as const,
    release: { version: "v1.0.0-rc.11", source: "b".repeat(40) },
  };
  remote.volume = randomUUID();
  await assert.rejects(runSetup(next));
  assert.equal(staged.length, 1);
  remote.volume = volume;
  await runSetup(next);
  assert.equal(staged.length, 2);
  assert.doesNotMatch(staged[1] ?? "", /SECRET|HASH/);
});

for (const [field, value] of Object.entries({
  workspaceId: randomUUID(),
  service: randomUUID(),
  volume: randomUUID(),
  domain: "other.up.railway.app",
  replicas: 2,
  deployment: randomUUID(),
})) {
  void test("refuses changed or occupied " + field, async (t) => {
    const { setup, calls, remote } = fixture(t);
    remote.fail = "variableCollectionUpsert";
    await assert.rejects(runSetup(setup));
    remote.fail = "";
    calls.length = 0;
    Object.assign(remote, { [field]: value });
    await assert.rejects(runSetup(setup));
    assert.ok(!calls.includes("variableCollectionUpsert") && !calls.includes("up"));
  });
}

void test("accepts a successful owner redeploy only after the operator verifies its new ID", async (t) => {
  const { setup, remote, staged } = fixture(t);
  await runSetup(setup);
  remote.deployment = randomUUID();
  const next: Setup = {
    ...setup,
    mode: "upgrade",
    release: { version: "v1.0.0", source: "b".repeat(40) },
  };
  await assert.rejects(runSetup(next));
  assert.equal(staged.length, 1);
  setup.io.ask = (message) =>
    Promise.resolve(message.includes("redeploy") ? remote.deployment : "yes");
  await runSetup(next);
  assert.equal(staged.length, 2);
});

void test("seal verification blocks upload and resumes without replacing secrets", async (t) => {
  const { setup, remote, staged, calls } = fixture(t);
  remote.sealed = false;
  await assert.rejects(runSetup(setup), /seal/);
  assert.ok(!calls.includes("up"));
  remote.sealed = true;
  await runSetup(setup);
  assert.equal(staged.length, 1);
  assert.ok(calls.includes("up"));
});

void test("invalid TMDB input stops before cloud changes and is never echoed", async (t) => {
  const { setup, calls, logs } = fixture(t);
  setup.io.secret = () => Promise.resolve("private-canary");
  await assert.rejects(runSetup(setup), /TMDB/);
  assert.deepEqual(calls, []);
  assert.ok(!logs.join("").includes("private-canary"));
});

void test("a lost staging response resumes without writing the same secrets twice", async (t) => {
  const { setup, calls, staged } = fixture(t);
  const run = setup.railway;
  setup.railway = (args, input) => {
    const response = run(args, input);
    if (args[1]?.includes("variableCollectionUpsert")) throw Error("Lost response");
    return response;
  };
  await assert.rejects(runSetup(setup), /Lost response/);
  setup.railway = run;
  await runSetup(setup);
  assert.equal(staged.length, 1);
  assert.equal(calls.filter((call) => call === "up").length, 1);
});

void test("reconcile a lost volume receipt only with the exact ID", async (t) => {
  const { setup, calls } = fixture(t);
  const run = setup.railway;
  setup.railway = (args, input) => {
    const response = run(args, input);
    if (args[1]?.includes("volumeCreate")) throw Error("Lost response");
    return response;
  };
  await assert.rejects(runSetup(setup), /Lost response/);
  setup.railway = run;
  setup.io.ask = (message) => Promise.resolve(message.includes("Recovered") ? randomUUID() : "yes");
  await assert.rejects(runSetup(setup));
  setup.io.ask = (message) => Promise.resolve(message.includes("Recovered") ? volume : "yes");
  await runSetup(setup);
  assert.equal(calls.filter((call) => call === "volumeCreate").length, 1);
  assert.equal(calls.filter((call) => call === "up").length, 1);
});

void test("upgrade reports R2 variables added manually after skipping guided backup", async (t) => {
  const { setup, remote, logs } = fixture(t);
  await runSetup(setup);
  assert.match(logs.at(-1) ?? "", /Run backup later/);
  for (const name of Object.keys(config)) remote.variables.add(name);
  const upgrade: Setup = {
    ...setup,
    mode: "upgrade",
    release: { version: "v1.0.0", source: "b".repeat(40) },
  };
  await runSetup(upgrade);
  const summary = logs.at(-1) ?? "";
  assert.doesNotMatch(summary, /R2 skipped|Run backup later/);
  assert.match(summary, /Railway lists all required R2 variables/);
  assert.match(summary, /No local R2 settings/);
  assert.match(summary, /Replication and isolated restore still need verification/);

  remote.variables.delete("R2_BUCKET");
  await runSetup(upgrade);
  assert.match(logs.at(-1) ?? "", /Missing R2_BUCKET/);
  assert.doesNotMatch(logs.at(-1) ?? "", /R2 configured|Run backup later/);
});

void test("backup refuses existing provider settings before changing the installation record", async (t) => {
  const { setup, remote, directory, staged } = fixture(t);
  await runSetup(setup);
  const before = readFileSync(join(directory, "install.json"), "utf8");
  remote.variables.add("R2_BUCKET");
  await assert.rejects(runSetup({ ...setup, mode: "backup" }), /R2/);
  assert.equal(readFileSync(join(directory, "install.json"), "utf8"), before);
  assert.equal(staged.length, 1);
});

void test("new install rejects unrelated variables added before upload", async (t) => {
  const { setup, calls, remote } = fixture(t);
  const ask = setup.io.ask;
  setup.io.ask = (message) => {
    if (message.includes("upload now")) remote.variables.add("UNRELATED");
    return ask(message);
  };
  await assert.rejects(runSetup(setup));
  assert.ok(!calls.includes("up"));
});

void test("interrupted backup needs a fresh successful deployment before reporting R2", async (t) => {
  const { setup, remote, calls, logs } = fixture(t);
  await runSetup(setup);
  const previous = remote.deployment;
  writeFileSync(join(fakeCurl(t), "response"), empty);
  const inputs = Object.values(config);
  setup.io.secret = () => {
    const answer = inputs.shift();
    assert.ok(answer);
    return Promise.resolve(answer);
  };
  setup.io.ask = (message) =>
    Promise.resolve(message.includes("Recovered") ? remote.deployment : "yes");
  const run = setup.railway;
  setup.railway = (args, input) => {
    if (args[0] === "up") throw Error("No deployment receipt");
    return run(args, input);
  };
  const backup: Setup = { ...setup, mode: "backup" };
  await assert.rejects(runSetup(backup), /No deployment receipt/);
  assert.equal(remote.deployment, previous);
  await assert.rejects(runSetup(backup), /previous deployment/);
  assert.ok(!logs.some((message) => message.includes("R2 configured")));
  remote.deployment = randomUUID();
  await runSetup(backup);
  assert.ok(logs.some((message) => message.includes("R2 configured")));
  assert.equal(calls.filter((op) => op === "up").length, 1);

  for (const name of Object.keys(config)) remote.variables.delete(name);
  await runSetup(backup);
  assert.match(logs.at(-1) ?? "", /Missing .*R2_BUCKET/);
  assert.doesNotMatch(logs.at(-1) ?? "", /R2 configured|Run backup later/);
});

void test("upgrade permits a custom domain on the same target and still checks the original hostname", async (t) => {
  const { setup, remote, staged } = fixture(t);
  await runSetup(setup);
  const upgrade: Setup = {
    ...setup,
    mode: "upgrade",
    release: { source: "b".repeat(40), version: "v1.0.0" },
  };
  const custom = {
    id: randomUUID(),
    projectId: project,
    environmentId: environment,
    serviceId: randomUUID(),
    targetPort: 3000,
  };
  remote.customDomains.push(custom);
  await assert.rejects(runSetup(upgrade));
  custom.serviceId = service;
  remote.domain = "replacement.up.railway.app";
  await assert.rejects(runSetup(upgrade));
  assert.equal(staged.length, 1);
  remote.domain = domain;
  await runSetup(upgrade);
  assert.equal(staged.length, 2);
});

void test("new install refuses an existing custom domain", async (t) => {
  const { setup, remote, calls } = fixture(t);
  remote.customDomains.push({
    id: randomUUID(),
    projectId: project,
    environmentId: environment,
    serviceId: service,
    targetPort: 3000,
  });
  await assert.rejects(runSetup(setup));
  assert.ok(!calls.includes("variableCollectionUpsert"));
});

void test("a healthy endpoint cannot certify a deployment still building", async (t) => {
  const { setup, remote } = fixture(t);
  const run = setup.railway;
  let checks = 0;
  setup.railway = (args, input) => {
    const json = run(args, input);
    if (remote.deployment && args[1]?.includes("query Inspect") && checks++ === 0)
      return json.replace('"status":"SUCCESS"', '"status":"BUILDING"');
    return json;
  };
  const health = setup.health;
  setup.health = (url, version) => {
    assert.ok(checks >= 2);
    return health(url, version);
  };
  await runSetup(setup);
});
