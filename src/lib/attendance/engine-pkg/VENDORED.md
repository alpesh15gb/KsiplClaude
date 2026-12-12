# Vendored build of packages/attendance-engine

This folder is the compiled output (`dist/`, ES2020 JavaScript + type declarations) of
`/mnt/project-files/hrms/packages/attendance-engine`. It is copied in because Turbopack only
compiles files inside the app root and the app's TypeScript target (ES2017) can't compile the
package's BigInt literals from source. Do not edit these files; change the package and re-copy.

Refresh after a change to the package:

```sh
cd packages/attendance-engine && npm ci && npm run build
rm -rf <app>/src/lib/attendance/engine-pkg/{*.js,*.d.ts,ebioserver,engine,intake,mobile,relay,sync}
cp -r dist/. <app>/src/lib/attendance/engine-pkg/
find <app>/src/lib/attendance/engine-pkg -name '*.map' -delete
for f in $(find <app>/src/lib/attendance/engine-pkg -name '*.js' -o -name '*.d.ts'); do sed -i '1i /* eslint-disable */' "$f"; done
```

`tests/attendance/engine-vendored.test.ts` fails when the package's source is newer than this copy
(it compares the exported names), so a stale copy is caught.

The app imports it only through `src/lib/attendance/engine-pkg/index.js` (see `src/lib/services/attendance/`).
