/* Layer rules from SPEC section 7: routes -> features -> (domain, db, integrations) -> lib.
   ui is importable by routes/features only. domain is pure. */

const layers = ["routes", "features", "domain", "db", "integrations", "jobs", "ui", "lib"];
const layer = (name) => `^src/${name}/`;
const except = (...keep) => layers.filter((l) => !keep.includes(l)).map(layer);

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment: "Dependencies must flow one way.",
      from: {},
      to: { circular: true },
    },
    {
      name: "lib-imports-no-layer",
      severity: "error",
      comment: "lib is the leaf: it imports no other layer.",
      from: { path: layer("lib") },
      to: { path: except("lib").join("|") },
    },
    {
      name: "domain-is-pure",
      severity: "error",
      comment:
        "domain imports only itself, and src/lib for types. No db, integrations, features, routes, ui, jobs.",
      from: { path: layer("domain") },
      to: { path: except("domain", "lib").join("|") },
    },
    {
      name: "domain-lib-types-only",
      severity: "error",
      comment: "domain may use src/lib only for types (import type).",
      from: { path: layer("domain") },
      to: { path: layer("lib"), dependencyTypesNot: ["type-only"] },
    },
    {
      name: "domain-no-node-io",
      severity: "error",
      comment: "domain does no I/O: no Node core modules.",
      from: { path: layer("domain") },
      to: { dependencyTypes: ["core"] },
    },
    {
      name: "domain-no-npm",
      severity: "error",
      comment: "domain imports nothing from npm: pure TypeScript only.",
      from: { path: layer("domain") },
      to: {
        dependencyTypes: [
          "npm",
          "npm-dev",
          "npm-peer",
          "npm-optional",
          "npm-no-pkg",
          "npm-unknown",
        ],
      },
    },
    {
      name: "db-integrations-stay-below-features",
      severity: "error",
      comment: "db and integrations never import features, routes, ui or jobs.",
      from: { path: `${layer("db")}|${layer("integrations")}` },
      to: { path: ["routes", "features", "ui", "jobs"].map(layer).join("|") },
    },
    {
      name: "db-integrations-are-siblings",
      severity: "error",
      comment: "db and integrations are parallel siblings: neither imports the other.",
      from: { path: layer("db") },
      to: { path: layer("integrations") },
    },
    {
      name: "integrations-not-import-db",
      severity: "error",
      comment: "db and integrations are parallel siblings: neither imports the other.",
      from: { path: layer("integrations") },
      to: { path: layer("db") },
    },
    {
      name: "ui-stays-presentational",
      severity: "error",
      comment: "ui never imports features, routes, db, integrations or jobs.",
      from: { path: layer("ui") },
      to: { path: ["routes", "features", "db", "integrations", "jobs"].map(layer).join("|") },
    },
    {
      name: "jobs-not-import-ui",
      severity: "error",
      comment: "jobs never import ui (routes are covered by only-routes-import-routes).",
      from: { path: layer("jobs") },
      to: { path: layer("ui") },
    },
    {
      name: "only-routes-import-routes",
      severity: "error",
      comment: "Nothing but the router itself imports routes (the generated tree is exempt).",
      from: {
        path: "^src/",
        pathNot: [layer("routes"), "^src/router\\.tsx$", "^src/routeTree\\.gen\\.ts$"],
      },
      to: { path: layer("routes") },
    },
  ],
  options: {
    tsConfig: { fileName: "tsconfig.json" },
    tsPreCompilationDeps: true,
    doNotFollow: { path: "node_modules" },
    exclude: { path: "\\.gen\\.ts$" },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default", "types"],
    },
  },
};
