import { readFileSync } from "node:fs";
import { hashGameState, parseReplayLog, ReplaySession, verifyReplayLog } from "@metis/engine";

function getArg(name: string, fallback: string): string {
  const idx = process.argv.indexOf(`--${name}`);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1]! : fallback;
}

function main(): void {
  const filePath = getArg("file", process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : "");
  const inspectTurnStr = getArg("turn", "");

  if (!filePath) {
    console.error("Usage: bun run replay --file <path.metis-replay.json> [--turn <N>]");
    process.exit(1);
  }

  const raw = readFileSync(filePath, "utf8");
  const log = parseReplayLog(raw);

  console.log(`=== Metis Deterministic Replay Verifier ===`);
  console.log(
    `File: ${filePath} | Seed: ${log.config.seed} | Map: ${log.config.width}x${log.config.height} | Players: ${log.players.length} | Turns: ${log.turns.length}`,
  );

  const t0 = performance.now();
  const verification = verifyReplayLog(log);
  const elapsedMs = (performance.now() - t0).toFixed(1);

  if (!verification.valid) {
    console.error(
      `[FAIL] Hash mismatch at turn ${verification.firstMismatchTurn}: expected ${verification.expectedHash}, got ${verification.actualHash}`,
    );
    process.exit(1);
  }

  console.log(
    `[OK] All ${verification.verifiedTurns}/${verification.totalTurns} turn checkpoints VERIFIED in ${elapsedMs}ms (final hash=${hashGameState(verification.finalState)})`,
  );

  let inspectState = verification.finalState;
  if (inspectTurnStr) {
    const targetStep = Math.max(0, Math.min(log.turns.length, Number(inspectTurnStr) || 0));
    const session = new ReplaySession(log);
    session.jumpToStep(targetStep);
    inspectState = session.getState();
    console.log(
      `\n--- Snapshot at Step ${targetStep} (Turn ${inspectState.turn}, hash=${session.getActualHash()}) ---`,
    );
  } else {
    console.log(`\n--- Final Standings (Turn ${inspectState.turn}) ---`);
  }

  for (const pid of inspectState.playerOrder) {
    const p = inspectState.players.get(pid)!;
    const cities = [...inspectState.cities.values()].filter((c) => c.ownerId === pid);
    const units = [...inspectState.units.values()].filter((u) => u.ownerId === pid);
    const totalPop = cities.reduce((acc, c) => acc + c.size, 0);
    console.log(
      `  ${p.name.padEnd(10)} | alive=${String(p.alive).padEnd(5)} | gov=${p.government.padEnd(11)} | cities=${String(cities.length).padEnd(2)} | pop=${String(totalPop).padEnd(3)} | units=${String(units.length).padEnd(2)} | techs=${p.knownTechs.size} | gold=${p.gold}`,
    );
  }
}

if (import.meta.main) {
  main();
}
