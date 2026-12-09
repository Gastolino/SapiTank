/**
 * Takes each older generation of the game's source out of git into lab-gens/<id>/src, for the
 * movement page to play side by side with the latest (src/lab/theatreGens.json lists them). Into
 * each it copies the page's runner, scenarios and save, and adds the same read-only record-keeping
 * the latest code has (the body's rules each frame, the creature's last command and drawing), so
 * the page can say what moved the fish in every generation. Nothing the fish does is changed.
 * Run by npm run build:theatre; lab-gens/ is not kept in git.
 */
import { execSync } from 'node:child_process';
import fs from 'node:fs';

const gens = JSON.parse(fs.readFileSync('src/lab/theatreGens.json', 'utf8'));

const BODY = [
  ['  flipAway = false;', '  flipAway = false;\n  rules: string[] = [];'],
  ['    this.holding = !this.limp && !!cmd.hold;\n', "    this.holding = !this.limp && !!cmd.hold;\n    this.rules.length = 0;\n    if (this.limp) this.rules.push('limp');\n    else if (this.airborne) this.rules.push('air');\n"],
  ['    if (carry > 0) {\n', "    if (carry > 0) {\n      this.rules.push('carried');\n"],
  ['      // Nosing into a crevice or the gravel', "      this.rules.push('nose');\n      // Nosing into a crevice or the gravel"],
  ['    if (this.flipping) {\n      // Mid-turn the fish pivots', "    if (this.flipping) {\n      this.rules.push('turning');\n      // Mid-turn the fish pivots"],
  ['    if (cmd.hold) {\n      this.holdStill(dt, cmd, b);', "    if (cmd.hold) {\n      this.rules.push('hold');\n      this.holdStill(dt, cmd, b);"],
  ['      this.backing = true;\n      this.burst = 0;', "      this.backing = true;\n      this.rules.push('back-to-spot');\n      this.burst = 0;"],
  ['      this.startFlip(cmd);\n      return;\n    }\n    // Just turned', "      this.rules.push('turn-start');\n      this.startFlip(cmd);\n      return;\n    }\n    // Just turned"],
  ['    if (wantsRound) dx = this.facing * Math.max(Math.abs(dx), this.length);', "    if (wantsRound) {\n      this.rules.push('carry-on');\n      dx = this.facing * Math.max(Math.abs(dx), this.length);\n    }"],
  ['      dx = facing * Math.abs(dy) * 0.8;', "      this.rules.push('slant');\n      dx = facing * Math.abs(dy) * 0.8;"],
  ['      desired = (facing > 0 ? 0 : Math.PI) + noise1(time * 0.2 + this.seed, this.seed + 1) * 0.12;\n', "      desired = (facing > 0 ? 0 : Math.PI) + noise1(time * 0.2 + this.seed, this.seed + 1) * 0.12;\n      this.rules.push('hover');\n"],
  ['    desired = Math.atan2(ay, ax);\n', "    if (Math.hypot(ax - Math.cos(desired), ay - Math.sin(desired)) > 0.05) this.rules.push('wall');\n    desired = Math.atan2(ay, ax);\n"],
  ['    const before = this.heading;\n    this.heading += clamp(angleDiff(desired, this.heading), -turnNow * dt, turnNow * dt);', "    if (Math.abs(angleDiff(desired, this.heading)) > turnNow * dt + 1e-6) this.rules.push('turn-limited');\n    const before = this.heading;\n    this.heading += clamp(angleDiff(desired, this.heading), -turnNow * dt, turnNow * dt);"],
  ['      lift = Math.sign(dy)', "      this.rules.push('fin-lift');\n      lift = Math.sign(dy)"],
  ['dist < 2 * r * s) want = Math.min(want, (0.9 * maxTurnSlow * dist) / (2 * s));', "dist < 2 * r * s) {\n        this.rules.push('brake');\n        want = Math.min(want, (0.9 * maxTurnSlow * dist) / (2 * s));\n      }"],
  ['      // Finning backwards: the pectoral fins push gently; no tail bursts.\n', "      // Finning backwards: the pectoral fins push gently; no tail bursts.\n      this.rules.push('back-asked');\n"],
  ['    } else if (this.burst > 0) {\n', "    } else if (this.burst > 0) {\n      this.rules.push('burst');\n"],
  ['    } else {\n      this.speed *= Math.exp(-dt * 1.1);\n', "    } else {\n      this.rules.push(want <= 0.4 ? 'fins' : 'coast');\n      this.speed *= Math.exp(-dt * 1.1);\n"],
  ['    if (rate > 0) this.straightenAbout(MID_PIVOT, Math.exp(-dt * rate));', "    if (rate > 0) {\n      this.rules.push(fold > Math.PI / 2 ? 'unfold' : 'straighten');\n      this.straightenAbout(MID_PIVOT, Math.exp(-dt * rate));\n    }"],
  ['    if (halted > 0 && !this.nosing) {\n', "    if (halted > 0 && !this.nosing) {\n      this.rules.push('level');\n"],
];

const CREATURE = [
  ['\n  time = 0;\n', '\n  time = 0;\n  lastCmd: unknown = null;\n  lastDrawn: unknown = null;\n'],
  ['    const cmd = this.brain.think(dt, body, senses, out);\n', '    const cmd = this.brain.think(dt, body, senses, out);\n    this.lastCmd = cmd;\n'],
  ['    const look = {\n', '    this.lastDrawn = view;\n    const look = {\n'],
];

const patch = (file, edits, label) => {
  let s = fs.readFileSync(file, 'utf8');
  for (const [from, to] of edits) {
    const n = s.split(from).length - 1;
    if (n !== 1) {
      console.warn(`theatre-gens: ${label}: ${file}: ${n} matches for ${JSON.stringify(from.slice(0, 60))}`);
      continue;
    }
    s = s.replace(from, to);
  }
  fs.writeFileSync(file, s);
};

fs.mkdirSync('lab-gens', { recursive: true });
for (const g of gens) {
  if (g.sha === 'HEAD') continue;
  const dir = `lab-gens/${g.id}`;
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  execSync(`git archive ${g.sha} src | tar -x -C ${dir}`);
  fs.mkdirSync(`${dir}/src/lab`, { recursive: true });
  for (const f of ['theatreEngine.ts', 'scenarios.ts', 'theatreSave.ts']) fs.copyFileSync(`src/lab/${f}`, `${dir}/src/lab/${f}`);
  // Already kept by the latest code; patched in only where the generation lacks it.
  const body = `${dir}/src/creature/body.ts`;
  if (!fs.readFileSync(body, 'utf8').includes('rules: string[]')) patch(body, BODY, g.id);
  const creature = `${dir}/src/creature/creature.ts`;
  if (!fs.readFileSync(creature, 'utf8').includes('lastDrawn')) patch(creature, CREATURE, g.id);
  console.log(`theatre-gens: ${g.id} from ${g.sha}`);
}
