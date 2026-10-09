import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

function selectAnchors(runtimeMap, category) {
  return runtimeMap.modules.flatMap((module) => module.anchors
    .filter((anchor) => anchor.category === category)
    .map((anchor) => ({ module: module.file, moduleSha256: module.sha256, ...anchor })));
}

async function main() {
  const projectRoot = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), ".."));
  const runtimeMap = JSON.parse(await readFile(join(projectRoot, "build", "host-runtime-map.json"), "utf8"));
  const playerAnchors = selectAnchors(runtimeMap, "player-limits");
  const weaponAnchors = selectAnchors(runtimeMap, "weapon-registry");
  const coopAnchors = selectAnchors(runtimeMap, "coop-state");
  const modeAnchors = selectAnchors(runtimeMap, "mode-routing");
  const plan = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    product: "cod.city",
    hostDiscId: "SC7E52",
    status: "research-plan-no-patches-applied",
    invariants: [
      "A patch must match the expected source module SHA-256.",
      "Every byte edit must declare expected original bytes and replacement bytes.",
      "The patched image must boot and the edited mode must pass a Dolphin smoke test.",
      "Retail executables are never distributed; patches apply to a user-owned local extraction.",
    ],
    milestones: [
      {
        id: "eight-player-core",
        state: playerAnchors.length ? "anchors-located" : "blocked-no-anchors",
        targetPlayers: 8,
        anchors: playerAnchors,
        validation: ["eight unique client slots", "spawn and spectator flow", "downed and revive state", "HUD and score replication", "AI target selection", "snapshot and entity limits"],
      },
      {
        id: "ray-gun-multiplayer",
        state: weaponAnchors.length ? "registry-anchors-located" : "blocked-no-anchors",
        sourceAsset: "host common_zombie.ff",
        targetMode: "multiplayer",
        anchors: weaponAnchors,
        validation: ["weapon registration", "view and world model", "projectile and damage", "effects and sounds", "ammo and pickup", "remote-client replication"],
      },
      {
        id: "shared-coop-state",
        state: coopAnchors.length && modeAnchors.length ? "anchors-located" : "blocked-no-anchors",
        anchors: [...coopAnchors, ...modeAnchors],
        validation: ["per-client revive state", "per-client objectives", "checkpoint restore", "mission trigger ownership"],
      },
    ],
    nextRequiredEvidence: [
      "Resolve the registration functions around the mapped anchors to PowerPC code addresses.",
      "Determine the Wii T5 fastfile asset table endianness and pointer encoding.",
      "Dump one complete WeaponVariantDef from common_zombie.ff and common_mp.ff.",
      "Create the first hash-locked patch recipe only after original bytes are understood.",
    ],
  };
  await writeFile(join(projectRoot, "build", "native-patch-plan.json"), `${JSON.stringify(plan, null, 2)}\n`, "utf8");
  console.log(`Native plan: ${playerAnchors.length} player-limit, ${weaponAnchors.length} weapon, ${coopAnchors.length} co-op, and ${modeAnchors.length} mode anchors.`);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) await main();
