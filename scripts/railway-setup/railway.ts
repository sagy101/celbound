import { z } from "zod";
import { hostname, id, type Installation } from "./local.ts";

export type Railway = (args: string[], input?: string) => string;

function api<T>(run: Railway, document: string, variables: object, schema: z.ZodType<T>) {
  const output = run(["api", document, "--variables", "@-"], JSON.stringify(variables));
  return z.object({ data: schema }).parse(JSON.parse(output)).data;
}
const resource = z.object({ id });
const serviceInstance = z.object({
  serviceId: id,
  environmentId: id,
  numReplicas: z.literal(1).nullable(),
  source: z.object({ repo: z.null(), image: z.null() }).nullable(),
  startCommand: z.null(),
  buildCommand: z.null(),
  preDeployCommand: z.null(),
  cronSchedule: z.null(),
  latestDeployment: z.object({ id, status: z.string() }).nullable(),
  domains: z.object({
    serviceDomains: z.array(z.object({ id, domain: hostname, targetPort: z.literal(3000) })).max(1),
    customDomains: z.array(
      z.object({
        id,
        projectId: id,
        environmentId: id,
        serviceId: id,
        targetPort: z.literal(3000),
      }),
    ),
  }),
});
function nodes<T>(schema: z.ZodType<T>) {
  return z
    .object({ edges: z.array(z.object({ node: schema })) })
    .transform((value) => value.edges.map((edge) => edge.node));
}
const environment = z.object({
  id,
  name: z.literal("production"),
  canAccess: z.literal(true),
  deletedAt: z.null(),
  serviceInstances: nodes(serviceInstance),
  volumeInstances: nodes(
    z.object({
      volumeId: id,
      serviceId: id,
      mountPath: z.literal("/data"),
      state: z.literal("READY"),
      deletedAt: z.null(),
      isPendingDeletion: z.literal(false),
    }),
  ),
  variables: nodes(z.object({ name: z.string(), serviceId: id, isSealed: z.boolean() })),
});
const project = z.object({
  id,
  name: z.string(),
  workspaceId: id,
  deletedAt: z.null(),
  isPublic: z.literal(false),
  services: nodes(resource.extend({ name: z.literal("celbound") })),
  volumes: nodes(resource),
  environments: nodes(environment),
});

// Ask only for metadata. Never fetch the values of variables on the service.
const inspect = `query Inspect($id:String!){
 project(id:$id){
   id name workspaceId deletedAt isPublic
   services { edges { node { id name } } }
   volumes { edges { node { id } } }
   environments { edges { node {
     id name canAccess deletedAt
     variables { edges { node { name serviceId isSealed } } }
     volumeInstances { edges { node { volumeId serviceId mountPath state deletedAt isPendingDeletion } } }
     serviceInstances { edges { node {
       serviceId environmentId numReplicas startCommand buildCommand preDeployCommand cronSchedule
       source { repo image } latestDeployment { id status }
       domains { customDomains { id projectId environmentId serviceId targetPort } serviceDomains { id domain targetPort } }
     } } }
   } } }
 }
}`;

export function checkTarget(run: Railway, state: Installation, reviewRedeploy = false) {
  const { project: p } = api(run, inspect, { id: state.project }, z.object({ project }));
  const [env] = p.environments;
  if (
    !env ||
    p.environments.length !== 1 ||
    p.id !== state.project ||
    p.name !== state.name ||
    p.workspaceId !== state.workspace ||
    env.id !== state.environment
  )
    throw Error("Private project, environment or workspace changed.");
  const [app] = env.serviceInstances;
  const [disk] = env.volumeInstances;
  const domain = app?.domains.serviceDomains[0];
  if (
    p.services.length > 1 ||
    env.serviceInstances.length > 1 ||
    p.services[0]?.id !== state.service ||
    app?.serviceId !== state.service ||
    (app && app.environmentId !== state.environment) ||
    p.volumes.length > 1 ||
    env.volumeInstances.length > 1 ||
    p.volumes[0]?.id !== state.volume ||
    disk?.volumeId !== state.volume ||
    (disk && disk.serviceId !== state.service) ||
    app?.domains.customDomains.some(
      (custom) =>
        !state.deployment ||
        custom.projectId !== state.project ||
        custom.environmentId !== state.environment ||
        custom.serviceId !== state.service,
    ) ||
    domain?.id !== state.domainId ||
    domain?.domain !== state.domain ||
    (!reviewRedeploy && app?.latestDeployment?.id !== state.deployment) ||
    env.variables.some((v) => v.serviceId !== state.service)
  )
    throw Error(
      "Occupied or changed target. Inspect the recorded service, deployment, domain and volume.",
    );
  if (state.phase === "install" && state.staged === "new" && env.variables.length)
    throw Error("Unexpected settings on new service.");
  return {
    variables: env.variables,
    replicas: app?.numReplicas,
    status: app?.latestDeployment?.status,
    deployment: app?.latestDeployment?.id,
  };
}

export function createResource(
  run: Railway,
  state: Installation,
  kind: "project" | "service" | "volume" | "domain",
) {
  const target = {
    projectId: state.project,
    environmentId: state.environment,
    serviceId: state.service,
  };
  switch (kind) {
    case "project": {
      const result = api(
        run,
        `mutation Create($input:ProjectCreateInput!){
 projectCreate(input:$input){id environments{edges{node{id}}}}
 }`,
        {
          input: {
            workspaceId: state.workspace,
            name: state.name,
            isPublic: false,
            defaultEnvironmentName: "production",
          },
        },
        z.object({ projectCreate: resource.extend({ environments: nodes(resource) }) }),
      );
      const [env] = result.projectCreate.environments;
      if (!env || result.projectCreate.environments.length !== 1)
        throw Error("Expected one environment.");
      return { project: result.projectCreate.id, environment: env.id };
    }
    case "service": {
      const result = api(
        run,
        "mutation Add($input:ServiceCreateInput!){serviceCreate(input:$input){id}}",
        { input: { projectId: state.project, environmentId: state.environment, name: "celbound" } },
        z.object({ serviceCreate: resource }),
      );
      return { service: result.serviceCreate.id };
    }
    case "volume": {
      const result = api(
        run,
        "mutation Mount($input:VolumeCreateInput!){volumeCreate(input:$input){id}}",
        { input: { ...target, mountPath: "/data" } },
        z.object({ volumeCreate: resource }),
      );
      return { volume: result.volumeCreate.id };
    }
    case "domain": {
      const { serviceDomainCreate } = api(
        run,
        "mutation Route($input:ServiceDomainCreateInput!){serviceDomainCreate(input:$input){id domain}}",
        { input: { serviceId: state.service, environmentId: state.environment, targetPort: 3000 } },
        z.object({ serviceDomainCreate: resource.extend({ domain: hostname }) }),
      );
      return { domain: serviceDomainCreate.domain, domainId: serviceDomainCreate.id };
    }
  }
}

export function configure(run: Railway, state: Installation) {
  api(
    run,
    `mutation Configure($service:String!,$environment:String!){
 serviceInstanceUpdate(serviceId:$service,environmentId:$environment,input:{
 numReplicas:1 healthcheckPath:"/health" healthcheckTimeout:60
 restartPolicyType:ON_FAILURE restartPolicyMaxRetries:5
 })}`,
    { service: state.service, environment: state.environment },
    z.object({ serviceInstanceUpdate: z.literal(true) }),
  );
}

export function stage(run: Railway, state: Installation, variables: object) {
  api(
    run,
    `mutation Stage($input:VariableCollectionUpsertInput!){
 variableCollectionUpsert(input:$input)}`,
    {
      input: {
        projectId: state.project,
        environmentId: state.environment,
        serviceId: state.service,
        skipDeploys: true,
        variables,
      },
    },
    z.object({ variableCollectionUpsert: z.literal(true) }),
  );
}

export function deploy(run: Railway, state: Installation) {
  const output = run([
    "up",
    "--detach",
    "--json",
    "--no-gitignore",
    "--project",
    id.parse(state.project),
    "--environment",
    id.parse(state.environment),
    "--service",
    id.parse(state.service),
    "--message",
    state.version + " " + state.source,
  ]);
  return z.object({ deploymentId: id }).parse(JSON.parse(output)).deploymentId;
}
