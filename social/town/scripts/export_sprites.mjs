// Copies the agent mascots' pixel art out of the web app as plain JSON, so
// the Blender kit (lib/voxel.py) can build them as voxels without Node.
//
//   node social/town/scripts/export_sprites.mjs
//
// Writes social/town/sprites/{talon,poise,beaker}.json. Re-run it whenever a
// sprite in src/components/agents/sprites/ changes.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { BEAKER } from "../../../src/components/agents/sprites/beaker.js";
import { POISE } from "../../../src/components/agents/sprites/poise.js";
import { TALON } from "../../../src/components/agents/sprites/talon.js";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "sprites");
mkdirSync(out, { recursive: true });

for (const [name, sprite] of Object.entries({ talon: TALON, poise: POISE, beaker: BEAKER })) {
  for (const [state, s] of Object.entries(sprite.states)) {
    for (const [i, frame] of s.frames.entries()) {
      const bad = frame.length !== sprite.height || frame.some((row) => row.length !== sprite.width);
      if (bad) throw new Error(`${name}.${state} frame ${i} is not ${sprite.width}x${sprite.height}`);
    }
  }
  const path = join(out, `${name}.json`);
  writeFileSync(path, JSON.stringify(sprite, null, 1) + "\n");
  const states = Object.entries(sprite.states).map(([k, s]) => `${k}(${s.frames.length})`).join(" ");
  console.log(`${path}: ${states}`);
}
