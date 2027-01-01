/* eslint-disable no-console */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

// Prefer a root TypeScript install, then the compiler already installed for the
// CDK project, then whatever `tsc` is on PATH. CI runs the infra copy.
const candidates = [
  path.resolve(__dirname, '../node_modules/typescript/bin/tsc'),
  path.resolve(__dirname, '../infra/node_modules/typescript/bin/tsc'),
];

const root = path.resolve(__dirname, '..');
const tsconfig = path.resolve(root, 'sdk/tsconfig.json');

const local = candidates.find((candidate) => fs.existsSync(candidate));
if (!local) {
  console.error(
    'TypeScript is not installed. Run `npm ci` in infra/ (or add typescript as a devDependency), then retry `yarn sdk:typecheck`.'
  );
  process.exit(1);
}

const result = spawnSync(process.execPath, [local, '-p', tsconfig, '--noEmit'], {
  cwd: root,
  stdio: 'inherit',
});
process.exit(result.status === null ? 1 : result.status);
