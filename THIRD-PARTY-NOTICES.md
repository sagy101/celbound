# Third-party notices

This index records third-party material in the dependency graph of the independent self-hosting package. It grants no rights to the application. The original terms for each included component apply separately. Do not impose a project restriction on third-party code, data, fonts or other material.

The companion `licenses/` directory is part of this index. It contains original copyright and permission notices, license texts, disclaimers and applicable supplemental notices. Keep that directory with the index. Verify copies using the accompanying `SHA256SUMS`. This index describes the pinned source dependencies. Recheck it when updating dependencies or distributing a build.

## Fonts and geographic lookup

| Component | Attribution | Included terms |
| --- | --- | --- |
| Dela Gothic One 5.3.1 | Copyright 2020 The Dela Gothic Project Authors | [SIL OFL 1.1](licenses/fonts/dela-gothic-one/OFL.txt) |
| Zen Kaku Gothic New 5.3.2 | Copyright 2022 The Zen Project Authors | [SIL OFL 1.1 and full face credits](licenses/fonts/zen-kaku-gothic-new/OFL.txt) |
| M PLUS 1 Code 5.3.2 | Copyright 2021 The M+ FONTS Project Authors | [SIL OFL 1.1](licenses/fonts/m-plus-1-code/OFL.txt) |
| Local country lookup | country-coder contributors, Mapbox and Vladimir Agafonkin | [ISC and MIT credits for country-coder, which-polygon, lineclip, quickselect and rbush](licenses/maps/location-map-licenses.txt) |

The reviewed font binaries matched the supplied packages. Retain each font's own terms and complete copyright header. Keep the geographic lookup notices accessible from the application.

## Additional attribution and source information

- [Can I use](https://caniuse.com/ciu/about) support data by Alexis Deveria and contributors is available under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). This dependency set includes the condensed [caniuse-lite 1.0.30001833 package](https://github.com/browserslist/caniuse-lite/tree/1.0.30001833) by Ben Briggs and contributors. [Full license](licenses/npm/caniuse-lite/1.0.30001833/LICENSE). Verify final data inclusion and identify any additional changes.
- [Lightning CSS 1.33.0 source](https://github.com/parcel-bundler/lightningcss/tree/v1.33.0) is available under [MPL 2.0](https://www.mozilla.org/en-US/MPL/2.0/). Verify distribution of any covered files, exact corresponding sources, modifications and access for each target. A build dependency by itself establishes no final inclusion.
- The MIT license for better-sqlite3 applies separately from the [SQLite public domain statement](https://www.sqlite.org/copyright.html). Verify every supplied native binary and its linked dependencies.
- The Node.js and Litestream texts below concern the tagged upstream projects. An image also needs its own inventory for Debian packages, other compiled dependencies, CA data, copied tools and any required source delivery. This repository distributes source only.

## Scope of these notices

React Three Fiber declares MIT in the registry. The tag and published manifest differ as described below. Platform-specific packages outside the inspected install are listed separately. Review inline copyright and modification notices, bundled third-party code and source availability against actual distributed files.

These notices cover third-party components. Refer to the project LICENSE and README for Celbound’s own materials. Provider data, logos and linked media remain subject to separate terms. Preserve required visible [TMDB](https://developer.themoviedb.org/docs/faq) and [JustWatch](https://developer.themoviedb.org/reference/tv-series-watch-providers) credits in the application when applicable. The project and the suppliers make no endorsement claims through this index.

## Additional license sources

Tagged texts matched the listed commit bytes. Component provenance has separate limits.

| Component | Local copy | Tag | Commit | Evidence and outstanding checks |
| --- | --- | --- | --- | --- |
| @react-three/fiber@9.8.2 | [source text](licenses/upstream/fiber/LICENSE.txt) | [v9.8.2](https://github.com/pmndrs/react-three-fiber/blob/v9.8.2/LICENSE) | [d74622ea8ed7](https://github.com/pmndrs/react-three-fiber/blob/d74622ea8ed717f7212d7e19d65ff3e325508389/LICENSE) | The tagged manifest reports 9.8.1. The 9.8.2 registry artifact declares MIT and names a different commit. The included upstream text preserves the attribution without claiming identical revisions. |
| drizzle-orm@0.45.4 | [source text](licenses/upstream/drizzle/LICENSE.txt) | [0.45.4](https://github.com/drizzle-team/drizzle-orm/blob/0.45.4/LICENSE) | [eab8bedbb65d](https://github.com/drizzle-team/drizzle-orm/blob/eab8bedbb65d5429c54e612ddbd88aa23091d398/LICENSE) | Tag manifest version matches. The package omits a separate license file. |
| @esbuild/linux-x64@0.28.2 | [source text](licenses/upstream/esbuild/LICENSE.txt) | [v0.28.2](https://github.com/evanw/esbuild/blob/v0.28.2/LICENSE.md) | [609683d89297](https://github.com/evanw/esbuild/blob/609683d892977362a0f99026cb74b96263d728a9/LICENSE.md) | Tag matches the registry commit and installed parent license. |
| @rolldown/binding-linux-x64-gnu@1.4.0 | [source text](licenses/upstream/rolldown/LICENSE.txt) | [v1.4.0](https://github.com/rolldown/rolldown/blob/v1.4.0/LICENSE) | [ba05c3458789](https://github.com/rolldown/rolldown/blob/ba05c3458789d3912127f8e8cf183130a67ced7f/LICENSE) | Tag matches the installed parent license and bundled third-party file. Confirm binding-specific notices before shipping. |
| Litestream 0.5.20 | [source text](licenses/runtime/litestream/LICENSE.txt) | [v0.5.20](https://github.com/benbjohnson/litestream/blob/v0.5.20/LICENSE) | [f0d0c5de5cb2](https://github.com/benbjohnson/litestream/blob/f0d0c5de5cb274932a64e719302478e2710988ba/LICENSE) | Upstream project text only. Inventory compiled Go dependencies separately. |
| Node.js 24.24.0 | [source text](licenses/runtime/node/LICENSE.txt) | [v24.24.0](https://github.com/nodejs/node/blob/v24.24.0/LICENSE) | [5ce7963b998f](https://github.com/nodejs/node/blob/5ce7963b998f5e944b6f18def1dbe23e7e2e164d/LICENSE) | Matches the installed Node.js 24.24.0 license. Check the actual image, OS packages and copied certificate bundle separately. |

## Reviewed local component texts

The 172 entries include build paths and peer dependencies. A package on this list may be absent from a particular artifact. The linked files preserve each original credit and license. Compressed third-party notices have adjacent readable copies.

| Package and version | Scope | Declared license | Local texts |
| --- | --- | --- | --- |
| `@babel/code-frame@7.29.17` | transitive | MIT | [LICENSE](licenses/npm/@babel/code-frame/7.29.17/LICENSE) |
| `@babel/code-frame@7.29.7` | transitive | MIT | [LICENSE](licenses/npm/@babel/code-frame/7.29.7/LICENSE) |
| `@babel/compat-data@7.29.17` | transitive | MIT | [LICENSE](licenses/npm/@babel/compat-data/7.29.17/LICENSE) |
| `@babel/core@7.29.19` | transitive | MIT | [LICENSE](licenses/npm/@babel/core/7.29.19/LICENSE) |
| `@babel/generator@7.29.19` | transitive | MIT | [LICENSE](licenses/npm/@babel/generator/7.29.19/LICENSE) |
| `@babel/helper-compilation-targets@7.29.17` | transitive | MIT | [LICENSE](licenses/npm/@babel/helper-compilation-targets/7.29.17/LICENSE) |
| `@babel/helper-globals@7.29.17` | transitive | MIT | [LICENSE](licenses/npm/@babel/helper-globals/7.29.17/LICENSE) |
| `@babel/helper-module-imports@7.29.17` | transitive | MIT | [LICENSE](licenses/npm/@babel/helper-module-imports/7.29.17/LICENSE) |
| `@babel/helper-module-transforms@7.29.17` | transitive | MIT | [LICENSE](licenses/npm/@babel/helper-module-transforms/7.29.17/LICENSE) |
| `@babel/helper-string-parser@7.29.17` | transitive | MIT | [LICENSE](licenses/npm/@babel/helper-string-parser/7.29.17/LICENSE) |
| `@babel/helper-validator-identifier@7.29.17` | transitive | MIT | [LICENSE](licenses/npm/@babel/helper-validator-identifier/7.29.17/LICENSE) |
| `@babel/helper-validator-option@7.29.17` | transitive | MIT | [LICENSE](licenses/npm/@babel/helper-validator-option/7.29.17/LICENSE) |
| `@babel/helpers@7.29.19` | transitive | MIT | [LICENSE](licenses/npm/@babel/helpers/7.29.19/LICENSE) |
| `@babel/parser@7.29.19` | transitive | MIT | [LICENSE](licenses/npm/@babel/parser/7.29.19/LICENSE) |
| `@babel/runtime@7.29.19` | transitive | MIT | [LICENSE](licenses/npm/@babel/runtime/7.29.19/LICENSE) |
| `@babel/template@7.29.17` | transitive | MIT | [LICENSE](licenses/npm/@babel/template/7.29.17/LICENSE) |
| `@babel/traverse@7.29.18` | transitive | MIT | [LICENSE](licenses/npm/@babel/traverse/7.29.18/LICENSE) |
| `@babel/types@7.29.18` | transitive | MIT | [LICENSE](licenses/npm/@babel/types/7.29.18/LICENSE) |
| `@esbuild/linux-x64@0.28.2` | transitive | MIT | [source text](licenses/upstream/esbuild/LICENSE.txt) |
| `@fontsource/dela-gothic-one@5.3.1` | direct | OFL-1.1 | [OFL.txt](licenses/fonts/dela-gothic-one/OFL.txt) |
| `@fontsource/m-plus-1-code@5.3.2` | direct | OFL-1.1 | [OFL.txt](licenses/fonts/m-plus-1-code/OFL.txt) |
| `@fontsource/zen-kaku-gothic-new@5.3.2` | direct | OFL-1.1 | [OFL.txt](licenses/fonts/zen-kaku-gothic-new/OFL.txt) |
| `@jridgewell/gen-mapping@0.3.13` | transitive | MIT | [LICENSE](licenses/npm/@jridgewell/gen-mapping/0.3.13/LICENSE) |
| `@jridgewell/remapping@2.3.5` | transitive | MIT | [LICENSE](licenses/npm/@jridgewell/remapping/2.3.5/LICENSE) |
| `@jridgewell/resolve-uri@3.1.3` | transitive | MIT | [LICENSE](licenses/npm/@jridgewell/resolve-uri/3.1.3/LICENSE) |
| `@jridgewell/sourcemap-codec@1.6.0` | transitive | MIT | [LICENSE](licenses/npm/@jridgewell/sourcemap-codec/1.6.0/LICENSE) |
| `@jridgewell/trace-mapping@0.3.31` | transitive | MIT | [LICENSE](licenses/npm/@jridgewell/trace-mapping/0.3.31/LICENSE) |
| `@oozcitak/dom@3.0.1` | transitive | MIT | [LICENSE](licenses/npm/@oozcitak/dom/3.0.1/LICENSE) |
| `@oozcitak/infra@3.0.1` | transitive | MIT | [LICENSE](licenses/npm/@oozcitak/infra/3.0.1/LICENSE) |
| `@oozcitak/url@4.0.2` | transitive | MIT | [LICENSE](licenses/npm/@oozcitak/url/4.0.2/LICENSE) |
| `@oozcitak/util@11.0.3` | transitive | MIT | [LICENSE](licenses/npm/@oozcitak/util/11.0.3/LICENSE) |
| `@oxc-project/types@0.161.0` | transitive | MIT | [LICENSE](licenses/npm/@oxc-project/types/0.161.0/LICENSE) |
| `@pinojs/redact@0.4.0` | transitive | MIT | [LICENSE](licenses/npm/@pinojs/redact/0.4.0/LICENSE) |
| `@radix-ui/react-compose-refs@1.1.7` | transitive | MIT | [LICENSE](licenses/npm/@radix-ui/react-compose-refs/1.1.7/LICENSE) |
| `@radix-ui/react-slot@1.5.3` | direct | MIT | [LICENSE](licenses/npm/@radix-ui/react-slot/1.5.3/LICENSE) |
| `@radix-ui/utils@0.0.5` | transitive | MIT | [LICENSE](licenses/npm/@radix-ui/utils/0.0.5/LICENSE) |
| `@rapideditor/country-coder@6.0.0` | direct | ISC | [LICENSE.md](licenses/npm/@rapideditor/country-coder/6.0.0/LICENSE.md) |
| `@react-three/fiber@9.8.2` | direct | MIT | [source text](licenses/upstream/fiber/LICENSE.txt) |
| `@rolldown/binding-linux-x64-gnu@1.4.0` | transitive | MIT | [source text](licenses/upstream/rolldown/LICENSE.txt) |
| `@rolldown/pluginutils@1.1.2` | transitive | MIT | [LICENSE](licenses/npm/@rolldown/pluginutils/1.1.2/LICENSE) |
| `@tanstack/history@1.162.5` | transitive | MIT | [LICENSE](licenses/npm/@tanstack/history/1.162.5/LICENSE) |
| `@tanstack/react-router@1.171.0` | direct | MIT | [LICENSE](licenses/npm/@tanstack/react-router/1.171.0/LICENSE) |
| `@tanstack/react-start-client@1.168.46` | transitive | MIT | [LICENSE](licenses/npm/@tanstack/react-start-client/1.168.46/LICENSE) |
| `@tanstack/react-start-rsc@0.1.70` | transitive | MIT | [LICENSE](licenses/npm/@tanstack/react-start-rsc/0.1.70/LICENSE) |
| `@tanstack/react-start-server@1.167.53` | transitive | MIT | [LICENSE](licenses/npm/@tanstack/react-start-server/1.167.53/LICENSE) |
| `@tanstack/react-start@1.170.1` | direct | MIT | [LICENSE](licenses/npm/@tanstack/react-start/1.170.1/LICENSE) |
| `@tanstack/react-store@0.11.4` | transitive | MIT | [LICENSE](licenses/npm/@tanstack/react-store/0.11.4/LICENSE) |
| `@tanstack/router-core@1.172.0` | transitive | MIT | [LICENSE](licenses/npm/@tanstack/router-core/1.172.0/LICENSE) |
| `@tanstack/router-generator@1.169.1` | transitive | MIT | [LICENSE](licenses/npm/@tanstack/router-generator/1.169.1/LICENSE) |
| `@tanstack/router-plugin@1.170.1` | transitive | MIT | [LICENSE](licenses/npm/@tanstack/router-plugin/1.170.1/LICENSE) |
| `@tanstack/router-utils@1.163.0` | transitive | MIT | [LICENSE](licenses/npm/@tanstack/router-utils/1.163.0/LICENSE) |
| `@tanstack/start-client-core@1.170.40` | transitive | MIT | [LICENSE](licenses/npm/@tanstack/start-client-core/1.170.40/LICENSE) |
| `@tanstack/start-fn-stubs@1.162.0` | transitive | MIT | [LICENSE](licenses/npm/@tanstack/start-fn-stubs/1.162.0/LICENSE) |
| `@tanstack/start-plugin-core@1.173.1` | transitive | MIT | [LICENSE](licenses/npm/@tanstack/start-plugin-core/1.173.1/LICENSE) |
| `@tanstack/start-server-core@1.169.46` | transitive | MIT | [LICENSE](licenses/npm/@tanstack/start-server-core/1.169.46/LICENSE) |
| `@tanstack/start-storage-context@1.167.42` | transitive | MIT | [LICENSE](licenses/npm/@tanstack/start-storage-context/1.167.42/LICENSE) |
| `@tanstack/store@0.11.3` | transitive | MIT | [LICENSE](licenses/npm/@tanstack/store/0.11.3/LICENSE) |
| `@tanstack/virtual-file-routes@1.162.0` | transitive | MIT | [LICENSE](licenses/npm/@tanstack/virtual-file-routes/1.162.0/LICENSE) |
| `@types/better-sqlite3@9.6.0` | transitive | MIT | [LICENSE](licenses/npm/@types/better-sqlite3/9.6.0/LICENSE) |
| `@types/geojson@7946.0.16` | transitive | MIT | [LICENSE](licenses/npm/@types/geojson/7946.0.16/LICENSE) |
| `@types/node@24.19.5` | transitive | MIT | [LICENSE](licenses/npm/@types/node/24.19.5/LICENSE) |
| `@types/react-dom@19.3.0` | transitive | MIT | [LICENSE](licenses/npm/@types/react-dom/19.3.0/LICENSE) |
| `@types/react-reconciler@0.28.9` | transitive | MIT | [LICENSE](licenses/npm/@types/react-reconciler/0.28.9/LICENSE) |
| `@types/react@19.3.3` | transitive | MIT | [LICENSE](licenses/npm/@types/react/19.3.3/LICENSE) |
| `@types/webxr@0.5.24` | transitive | MIT | [LICENSE](licenses/npm/@types/webxr/0.5.24/LICENSE) |
| `ansis@4.5.0` | transitive | ISC | [LICENSE](licenses/npm/ansis/4.5.0/LICENSE) |
| `argparse@2.0.1` | transitive | Python-2.0 | [LICENSE](licenses/npm/argparse/2.0.1/LICENSE) |
| `atomic-sleep@1.0.0` | transitive | MIT | [LICENSE](licenses/npm/atomic-sleep/1.0.0/LICENSE) |
| `babel-dead-code-elimination@1.0.12` | transitive | MIT | [LICENSE](licenses/npm/babel-dead-code-elimination/1.0.12/LICENSE) |
| `base64-js@1.5.1` | transitive | MIT | [LICENSE](licenses/npm/base64-js/1.5.1/LICENSE) |
| `baseline-browser-mapping@2.11.44` | transitive | Apache-2.0 | [LICENSE.txt](licenses/npm/baseline-browser-mapping/2.11.44/LICENSE.txt) |
| `better-sqlite3@13.2.0` | direct | MIT | [LICENSE](licenses/npm/better-sqlite3/13.2.0/LICENSE) |
| `browserslist@4.29.6` | transitive | MIT | [LICENSE](licenses/npm/browserslist/4.29.6/LICENSE) |
| `buffer@6.0.3` | transitive | MIT | [AUTHORS.md](licenses/npm/buffer/6.0.3/AUTHORS.md) · [LICENSE](licenses/npm/buffer/6.0.3/LICENSE) |
| `caniuse-lite@1.0.30001833` | transitive | CC-BY-4.0 | [LICENSE](licenses/npm/caniuse-lite/1.0.30001833/LICENSE) |
| `chokidar@5.0.0` | transitive | MIT | [LICENSE](licenses/npm/chokidar/5.0.0/LICENSE) |
| `convert-source-map@2.0.0` | transitive | MIT | [LICENSE](licenses/npm/convert-source-map/2.0.0/LICENSE) |
| `cookie-es@3.1.1` | transitive | MIT | [LICENSE](licenses/npm/cookie-es/3.1.1/LICENSE) |
| `croner@11.1.0` | direct | MIT | [LICENSE](licenses/npm/croner/11.1.0/LICENSE) |
| `crossws@0.4.17` | transitive | MIT | [LICENSE](licenses/npm/crossws/0.4.17/LICENSE) · [THIRD-PARTY-LICENSES.md.txt](licenses/npm/crossws/0.4.17/dist/THIRD-PARTY-LICENSES.md.txt) |
| `csstype@3.2.4` | transitive | MIT | [LICENSE](licenses/npm/csstype/3.2.4/LICENSE) |
| `csv-parse@7.0.3` | direct | MIT | [LICENSE](licenses/npm/csv-parse/7.0.3/LICENSE) |
| `debug@4.4.3` | transitive | MIT | [LICENSE](licenses/npm/debug/4.4.3/LICENSE) |
| `detect-libc@2.1.2` | transitive | Apache-2.0 | [LICENSE](licenses/npm/detect-libc/2.1.2/LICENSE) |
| `diff@9.0.0` | transitive | BSD-3-Clause | [LICENSE](licenses/npm/diff/9.0.0/LICENSE) |
| `drizzle-orm@0.45.4` | direct | Apache-2.0 | [source text](licenses/upstream/drizzle/LICENSE.txt) |
| `electron-to-chromium@1.5.506` | transitive | ISC | [LICENSE](licenses/npm/electron-to-chromium/1.5.506/LICENSE) |
| `entities@6.0.1` | transitive | BSD-2-Clause | [LICENSE](licenses/npm/entities/6.0.1/LICENSE) |
| `env-runner@0.3.11` | transitive | MIT | [LICENSE](licenses/npm/env-runner/0.3.11/LICENSE) · [THIRD-PARTY-LICENSES.md.txt](licenses/npm/env-runner/0.3.11/dist/THIRD-PARTY-LICENSES.md.txt) |
| `esbuild@0.28.2` | transitive | MIT | [LICENSE.md](licenses/npm/esbuild/0.28.2/LICENSE.md) |
| `escalade@3.2.0` | transitive | MIT | [license](licenses/npm/escalade/3.2.0/license) |
| `exsolve@1.3.1` | transitive | MIT | [LICENSE](licenses/npm/exsolve/1.3.1/LICENSE) |
| `fdir@6.5.0` | transitive | MIT | [LICENSE](licenses/npm/fdir/6.5.0/LICENSE) |
| `fetchdts@0.2.2` | transitive | MIT | [LICENCE](licenses/npm/fetchdts/0.2.2/LICENCE) |
| `framer-motion@15.0.2` | transitive | MIT | [LICENSE.md](licenses/npm/framer-motion/15.0.2/LICENSE.md) |
| `gensync@1.0.0-beta.2` | transitive | MIT | [LICENSE](licenses/npm/gensync/1.0.0-beta.2/LICENSE) |
| `h3@2.1.1` | transitive | MIT | [LICENSE](licenses/npm/h3/2.1.1/LICENSE) · [THIRD-PARTY-LICENSES.md.txt](licenses/npm/h3/2.1.1/dist/THIRD-PARTY-LICENSES.md.txt) |
| `has-flag@4.0.0` | transitive | MIT | [license](licenses/npm/has-flag/4.0.0/license) |
| `ieee754@1.2.1` | transitive | BSD-3-Clause | [LICENSE](licenses/npm/ieee754/1.2.1/LICENSE) |
| `ipaddr.js@2.2.0` | direct | MIT | [LICENSE](licenses/npm/ipaddr.js/2.2.0/LICENSE) |
| `isbot@5.2.5` | transitive | Unlicense | [AUTHORS](licenses/npm/isbot/5.2.5/AUTHORS) · [LICENSE](licenses/npm/isbot/5.2.5/LICENSE) |
| `its-fine@2.1.1` | transitive | MIT | [LICENSE](licenses/npm/its-fine/2.1.1/LICENSE) |
| `jiti@2.7.0` | transitive | MIT | [LICENSE](licenses/npm/jiti/2.7.0/LICENSE) |
| `js-tokens@4.0.0` | transitive | MIT | [LICENSE](licenses/npm/js-tokens/4.0.0/LICENSE) |
| `js-yaml@4.3.3` | transitive | MIT | [LICENSE](licenses/npm/js-yaml/4.3.3/LICENSE) |
| `jsesc@3.1.0` | transitive | MIT | [LICENSE-MIT.txt](licenses/npm/jsesc/3.1.0/LICENSE-MIT.txt) |
| `json5@2.2.3` | transitive | MIT | [LICENSE.md](licenses/npm/json5/2.2.3/LICENSE.md) |
| `lightningcss-linux-x64-gnu@1.33.0` | transitive | MPL-2.0 | [LICENSE](licenses/npm/lightningcss-linux-x64-gnu/1.33.0/LICENSE) |
| `lightningcss@1.33.0` | transitive | MPL-2.0 | [LICENSE](licenses/npm/lightningcss/1.33.0/LICENSE) |
| `lineclip@1.1.5` | transitive | ISC | [LICENSE](licenses/npm/lineclip/1.1.5/LICENSE) |
| `lru-cache@5.1.1` | transitive | ISC | [LICENSE](licenses/npm/lru-cache/5.1.1/LICENSE) |
| `magic-string@0.30.21` | transitive | MIT | [LICENSE](licenses/npm/magic-string/0.30.21/LICENSE) |
| `motion-dom@15.0.2` | transitive | MIT | [LICENSE.md](licenses/npm/motion-dom/15.0.2/LICENSE.md) |
| `motion-utils@15.0.0` | transitive | MIT | [LICENSE.md](licenses/npm/motion-utils/15.0.0/LICENSE.md) |
| `motion@15.0.2` | direct | MIT | [LICENSE.md](licenses/npm/motion/15.0.2/LICENSE.md) |
| `ms@2.1.3` | transitive | MIT | [license.md](licenses/npm/ms/2.1.3/license.md) |
| `nanoid@3.3.20` | transitive | MIT | [LICENSE](licenses/npm/nanoid/3.3.20/LICENSE) |
| `nitro@3.0.261211-rc` | direct | MIT | [LICENSE](licenses/npm/nitro/3.0.261211-rc/LICENSE) · [THIRD-PARTY-LICENSES.md.txt](licenses/npm/nitro/3.0.261211-rc/dist/THIRD-PARTY-LICENSES.md.txt) |
| `node-addon-api@8.9.2` | transitive | MIT | [LICENSE.md](licenses/npm/node-addon-api/8.9.2/LICENSE.md) |
| `node-releases@2.0.69` | transitive | MIT | [LICENSE](licenses/npm/node-releases/2.0.69/LICENSE) |
| `ocache@0.3.2` | transitive | MIT | [LICENSE](licenses/npm/ocache/0.3.2/LICENSE) |
| `on-exit-leak-free@2.1.2` | transitive | MIT | [LICENSE](licenses/npm/on-exit-leak-free/2.1.2/LICENSE) |
| `parse5@8.0.0` | direct | MIT | [LICENSE](licenses/npm/parse5/8.0.0/LICENSE) |
| `pathe@2.0.3` | transitive | MIT | [LICENSE](licenses/npm/pathe/2.0.3/LICENSE) |
| `picocolors@1.1.1` | transitive | ISC | [LICENSE](licenses/npm/picocolors/1.1.1/LICENSE) |
| `picomatch@4.0.7` | transitive | MIT | [LICENSE](licenses/npm/picomatch/4.0.7/LICENSE) |
| `pino-abstract-transport@3.0.0` | transitive | MIT | [LICENSE](licenses/npm/pino-abstract-transport/3.0.0/LICENSE) |
| `pino-std-serializers@7.1.0` | transitive | MIT | [LICENSE](licenses/npm/pino-std-serializers/7.1.0/LICENSE) |
| `pino@10.4.0` | direct | MIT | [LICENSE](licenses/npm/pino/10.4.0/LICENSE) |
| `postcss@8.5.35` | transitive | MIT | [LICENSE](licenses/npm/postcss/8.5.35/LICENSE) |
| `prettier@3.10.2` | transitive | MIT | [LICENSE](licenses/npm/prettier/3.10.2/LICENSE) · [THIRD-PARTY-NOTICES.md](licenses/npm/prettier/3.10.2/THIRD-PARTY-NOTICES.md) |
| `process-warning@5.1.1` | transitive | MIT | [LICENSE](licenses/npm/process-warning/5.1.1/LICENSE) |
| `quick-format-unescaped@4.0.4` | transitive | MIT | [LICENSE](licenses/npm/quick-format-unescaped/4.0.4/LICENSE) |
| `quickselect@1.1.1` | transitive | ISC | [LICENSE](licenses/npm/quickselect/1.1.1/LICENSE) |
| `rbush@2.0.2` | transitive | MIT | [LICENSE](licenses/npm/rbush/2.0.2/LICENSE) |
| `react-dom@19.3.1` | direct | MIT | [LICENSE](licenses/npm/react-dom/19.3.1/LICENSE) |
| `react-use-measure@2.1.7` | transitive | MIT | [LICENSE](licenses/npm/react-use-measure/2.1.7/LICENSE) |
| `react@19.3.1` | direct | MIT | [LICENSE](licenses/npm/react/19.3.1/LICENSE) |
| `readdirp@5.1.1` | transitive | MIT | [LICENSE](licenses/npm/readdirp/5.1.1/LICENSE) |
| `real-require@1.0.0` | transitive | MIT | [LICENSE.md](licenses/npm/real-require/1.0.0/LICENSE.md) |
| `rolldown@1.4.0` | transitive | MIT | [LICENSE](licenses/npm/rolldown/1.4.0/LICENSE) · [THIRD-PARTY-LICENSE](licenses/npm/rolldown/1.4.0/THIRD-PARTY-LICENSE) |
| `rou3@1.0.0` | transitive | MIT | [LICENSE](licenses/npm/rou3/1.0.0/LICENSE) |
| `safe-stable-stringify@2.5.0` | transitive | MIT | [LICENSE](licenses/npm/safe-stable-stringify/2.5.0/LICENSE) |
| `scheduler@0.28.0` | transitive | MIT | [LICENSE](licenses/npm/scheduler/0.28.0/LICENSE) |
| `semver@6.3.2` | transitive | ISC | [LICENSE](licenses/npm/semver/6.3.2/LICENSE) |
| `seroval-plugins@1.9.0` | transitive | MIT | [LICENSE](licenses/npm/seroval-plugins/1.9.0/LICENSE) |
| `seroval@1.9.2` | transitive | MIT | [LICENSE](licenses/npm/seroval/1.9.2/LICENSE) |
| `sonic-boom@4.2.1` | transitive | MIT | [LICENSE](licenses/npm/sonic-boom/4.2.1/LICENSE) |
| `source-map-js@1.3.0` | transitive | BSD-3-Clause | [LICENSE](licenses/npm/source-map-js/1.3.0/LICENSE) |
| `source-map@0.7.6` | transitive | BSD-3-Clause | [LICENSE](licenses/npm/source-map/0.7.6/LICENSE) |
| `split2@4.2.0` | transitive | ISC | [LICENSE](licenses/npm/split2/4.2.0/LICENSE) |
| `srvx@1.0.10` | transitive | MIT | [LICENSE](licenses/npm/srvx/1.0.10/LICENSE) |
| `supports-color@7.2.0` | transitive | MIT | [license](licenses/npm/supports-color/7.2.0/license) |
| `suspend-react@0.1.3` | transitive | MIT | [LICENSE](licenses/npm/suspend-react/0.1.3/LICENSE) |
| `thread-stream@4.2.1` | transitive | MIT | [LICENSE](licenses/npm/thread-stream/4.2.1/LICENSE) |
| `three@0.187.0` | direct | MIT | [LICENSE](licenses/npm/three/0.187.0/LICENSE) · [SculptGL.LICENSE.txt](licenses/npm/three/0.187.0/examples/jsm/misc/SculptGL.LICENSE.txt) |
| `tinyglobby@0.2.17` | transitive | MIT | [LICENSE](licenses/npm/tinyglobby/0.2.17/LICENSE) |
| `tsx@4.23.15` | transitive | MIT | [LICENSE](licenses/npm/tsx/4.23.15/LICENSE) |
| `ufo@1.6.4` | transitive | MIT | [LICENSE](licenses/npm/ufo/1.6.4/LICENSE) |
| `undici-types@7.24.6` | transitive | MIT | [LICENSE](licenses/npm/undici-types/7.24.6/LICENSE) |
| `unplugin@3.7.0` | transitive | MIT | [LICENSE](licenses/npm/unplugin/3.7.0/LICENSE) |
| `update-browserslist-db@1.4.0` | transitive | MIT | [LICENSE](licenses/npm/update-browserslist-db/1.4.0/LICENSE) |
| `use-sync-external-store@1.7.0` | transitive | MIT | [LICENSE](licenses/npm/use-sync-external-store/1.7.0/LICENSE) |
| `vite@8.4.2` | transitive | MIT | [LICENSE.md](licenses/npm/vite/8.4.2/LICENSE.md) |
| `vitefu@1.1.4` | transitive | MIT | [LICENSE](licenses/npm/vitefu/1.1.4/LICENSE) |
| `webpack-virtual-modules@0.6.2` | transitive | MIT | [LICENSE](licenses/npm/webpack-virtual-modules/0.6.2/LICENSE) |
| `which-polygon@2.2.1` | transitive | ISC | [LICENSE.txt](licenses/npm/which-polygon/2.2.1/LICENSE.txt) |
| `xmlbuilder2@4.1.0` | transitive | MIT | [LICENSE.txt](licenses/npm/xmlbuilder2/4.1.0/LICENSE.txt) · [xmlbuilder2.min.js.LICENSE.txt](licenses/npm/xmlbuilder2/4.1.0/lib/xmlbuilder2.min.js.LICENSE.txt) |
| `yallist@3.1.1` | transitive | ISC | [LICENSE](licenses/npm/yallist/3.1.1/LICENSE) |
| `yaml@2.9.1` | transitive | ISC | [LICENSE](licenses/npm/yaml/2.9.1/LICENSE) |
| `zod@4.6.7` | direct | MIT | [LICENSE](licenses/npm/zod/4.6.7/LICENSE) |
| `zustand@5.1.0` | transitive | MIT | [LICENSE](licenses/npm/zustand/5.1.0/LICENSE) |

## Unverified target packages

These 52 lock entries were outside this platform inventory. Before distributing a target that includes any of them, verify its license, notices, bundled code and source obligations.

- `@esbuild/aix-ppc64@0.28.2` — platform package unverified
- `@esbuild/android-arm64@0.28.2` — platform package unverified
- `@esbuild/android-arm@0.28.2` — platform package unverified
- `@esbuild/android-x64@0.28.2` — platform package unverified
- `@esbuild/darwin-arm64@0.28.2` — platform package unverified
- `@esbuild/darwin-x64@0.28.2` — platform package unverified
- `@esbuild/freebsd-arm64@0.28.2` — platform package unverified
- `@esbuild/freebsd-x64@0.28.2` — platform package unverified
- `@esbuild/linux-arm64@0.28.2` — platform package unverified
- `@esbuild/linux-arm@0.28.2` — platform package unverified
- `@esbuild/linux-ia32@0.28.2` — platform package unverified
- `@esbuild/linux-loong64@0.28.2` — platform package unverified
- `@esbuild/linux-mips64el@0.28.2` — platform package unverified
- `@esbuild/linux-ppc64@0.28.2` — platform package unverified
- `@esbuild/linux-riscv64@0.28.2` — platform package unverified
- `@esbuild/linux-s390x@0.28.2` — platform package unverified
- `@esbuild/netbsd-arm64@0.28.2` — platform package unverified
- `@esbuild/netbsd-x64@0.28.2` — platform package unverified
- `@esbuild/openbsd-arm64@0.28.2` — platform package unverified
- `@esbuild/openbsd-x64@0.28.2` — platform package unverified
- `@esbuild/openharmony-arm64@0.28.2` — platform package unverified
- `@esbuild/sunos-x64@0.28.2` — platform package unverified
- `@esbuild/win32-arm64@0.28.2` — platform package unverified
- `@esbuild/win32-ia32@0.28.2` — platform package unverified
- `@esbuild/win32-x64@0.28.2` — platform package unverified
- `@rolldown/binding-android-arm-eabi@1.4.0` — platform package unverified
- `@rolldown/binding-android-arm64@1.4.0` — platform package unverified
- `@rolldown/binding-darwin-arm64@1.4.0` — platform package unverified
- `@rolldown/binding-darwin-x64@1.4.0` — platform package unverified
- `@rolldown/binding-freebsd-x64@1.4.0` — platform package unverified
- `@rolldown/binding-linux-arm-gnueabihf@1.4.0` — platform package unverified
- `@rolldown/binding-linux-arm64-gnu@1.4.0` — platform package unverified
- `@rolldown/binding-linux-arm64-musl@1.4.0` — platform package unverified
- `@rolldown/binding-linux-ppc64-gnu@1.4.0` — platform package unverified
- `@rolldown/binding-linux-s390x-gnu@1.4.0` — platform package unverified
- `@rolldown/binding-linux-x64-musl@1.4.0` — platform package unverified
- `@rolldown/binding-openharmony-arm64@1.4.0` — platform package unverified
- `@rolldown/binding-wasm32-wasi@1.4.0` — platform package unverified
- `@rolldown/binding-win32-arm64-msvc@1.4.0` — platform package unverified
- `@rolldown/binding-win32-x64-msvc@1.4.0` — platform package unverified
- `fsevents@2.3.3` — platform package unverified
- `lightningcss-android-arm64@1.33.0` — platform package unverified
- `lightningcss-darwin-arm64@1.33.0` — platform package unverified
- `lightningcss-darwin-x64@1.33.0` — platform package unverified
- `lightningcss-freebsd-x64@1.33.0` — platform package unverified
- `lightningcss-linux-arm-gnueabihf@1.33.0` — platform package unverified
- `lightningcss-linux-arm64-gnu@1.33.0` — platform package unverified
- `lightningcss-linux-arm64-musl@1.33.0` — platform package unverified
- `lightningcss-linux-x64-musl@1.33.0` — platform package unverified
- `lightningcss-win32-arm64-msvc@1.33.0` — platform package unverified
- `lightningcss-win32-x64-msvc@1.33.0` — platform package unverified
- `napi-windows-process-start-time@0.1.0` — platform package unverified
