/**
 * Takes each older version of the fish listed in src/lab/benchVersions.json out of git into
 * lab-gens/bench/<id>, for the movement bench (bench.html) to run beside the live code. Into each
 * it copies the bench's runner, which drives that version's own world, tank and fish, and the
 * pixel font the game's code reads, which git does not keep. Nothing the fish does is changed.
 * Run by npm run build:bench; lab-gens/ is not kept in git.
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';

const versions = JSON.parse(fs.readFileSync('src/lab/benchVersions.json', 'utf8'));
fs.mkdirSync('lab-gens/bench', { recursive: true });
for (const v of versions) {
  if (v.sha === 'WORKTREE') continue;
  const dir = `lab-gens/bench/${v.id}`;
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  execSync(`git archive ${v.sha} src | tar -x -C ${dir}`);
  fs.mkdirSync(`${dir}/src/lab`, { recursive: true });
  fs.copyFileSync('src/lab/benchRunner.ts', `${dir}/src/lab/benchRunner.ts`);
  if (fs.existsSync('site/public/fonts')) fs.cpSync('site/public/fonts', `${dir}/site/public/fonts`, { recursive: true });
  console.log(`bench-gens: ${v.id} from ${v.sha}`);
}
