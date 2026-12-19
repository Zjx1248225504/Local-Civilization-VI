// Run Stage A automated checks in isolated Node.js processes.
const { readdirSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');

const root = join(__dirname, '..');
const suites = readdirSync(__dirname).filter(f => f.endsWith('.cjs') && f !== 'run.cjs').sort();
const failed = [];
for (const file of suites) {
  console.log('\n--- ' + file + ' ---');
  const r = spawnSync(process.execPath, [join(__dirname, file)], { cwd: root, stdio: 'inherit' });
  if (r.error) console.error(r.error);
  if (r.status !== 0) failed.push(file);
}
console.log('\nPassed ' + (suites.length - failed.length) + '/' + suites.length);
if (failed.length) { console.error('Failed: ' + failed.join(', ')); process.exitCode = 1; }
