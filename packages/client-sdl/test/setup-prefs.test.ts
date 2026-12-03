import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_NEW_GAME_PREFS,
  DEFAULT_TOURNAMENT_PREFS,
  DEFAULT_WORLDGEN_PREFS,
  LobbyController,
  loadSetupPrefs,
  saveSetupPrefs,
  WorldGenController,
} from "@metis/client-sdl";

describe("Persisted Setup Preferences & Reset Defaults (New Game, AI Tournament, WorldGen)", () => {
  test("persists New Game and AI Tournament choices independently and resets each cleanly to defaults", () => {
    const dir = mkdtempSync(join(tmpdir(), "metis-setup-prefs-"));
    const prefsPath = join(dir, "setup.json");
    try {
      const lobby1 = new LobbyController("saves", prefsPath);

      // 1. Modify New Game settings
      lobby1.navigate("new_game");
      lobby1.playerName = "Caesar";
      lobby1.handleHit({ kind: "map_script", script: "continents" });
      lobby1.handleHit({ kind: "map_size", size: "large" });
      lobby1.handleHit({ kind: "world_shape", value: "hex_wrap" });
      lobby1.handleHit({ kind: "bots_delta", delta: 2 });
      lobby1.handleHit({ kind: "cycle_max_turns" });
      lobby1.handleHit({ kind: "toggle_barbarians" });

      // 2. Switch to AI Tournament and set distinct settings + slot nation
      lobby1.navigate("ai_tournament");
      lobby1.handleHit({ kind: "map_script", script: "lakes" });
      lobby1.handleHit({ kind: "map_size", size: "small" });
      lobby1.handleHit({ kind: "tournament_players_delta", delta: 2 });
      lobby1.handleHit({ kind: "tournament_slot_nation", slot: 0, delta: 1 });
      const chosenSlot0Nation = lobby1.tournamentSlots[0]!.nationId;
      expect(chosenSlot0Nation).not.toBeNull();

      // 3. Reload into a fresh LobbyController and verify both screens persisted independently
      const lobby2 = new LobbyController("saves", prefsPath);
      lobby2.navigate("new_game");
      expect(lobby2.playerName).toBe("Caesar");
      expect(lobby2.mapScript).toBe("continents");
      expect(lobby2.mapSize).toBe("large");
      expect(lobby2.worldShape).toBe("hex_wrap");
      expect(lobby2.bots).toBe(5);
      expect(lobby2.maxTurns).not.toBe(DEFAULT_NEW_GAME_PREFS.maxTurns);
      expect(lobby2.barbarians).toBe(false);

      lobby2.navigate("ai_tournament");
      expect(lobby2.mapScript).toBe("lakes");
      expect(lobby2.mapSize).toBe("small");
      expect(lobby2.tournamentPlayers).toBe(6);
      expect(lobby2.tournamentSlots[0]!.nationId).toBe(chosenSlot0Nation);

      // 4. Reset AI Tournament to defaults -> New Game prefs remain intact
      lobby2.handleHit({ kind: "reset_defaults" });
      expect(lobby2.mapScript).toBe(DEFAULT_TOURNAMENT_PREFS.mapScript);
      expect(lobby2.mapSize).toBe(DEFAULT_TOURNAMENT_PREFS.mapSize);
      expect(lobby2.tournamentPlayers).toBe(DEFAULT_TOURNAMENT_PREFS.tournamentPlayers);
      expect(lobby2.tournamentSlots[0]!.nationId).toBeNull();

      const reloaded = loadSetupPrefs(prefsPath);
      expect(reloaded.newGame.mapScript).toBe("continents");
      expect(reloaded.tournament.mapScript).toBe(DEFAULT_TOURNAMENT_PREFS.mapScript);

      // 5. Reset New Game to defaults
      lobby2.navigate("new_game");
      lobby2.handleHit({ kind: "reset_defaults" });
      expect(lobby2.playerName).toBe(DEFAULT_NEW_GAME_PREFS.playerName);
      expect(lobby2.mapScript).toBe(DEFAULT_NEW_GAME_PREFS.mapScript);
      expect(lobby2.mapSize).toBe(DEFAULT_NEW_GAME_PREFS.mapSize);
      expect(lobby2.worldShape).toBe(DEFAULT_NEW_GAME_PREFS.worldShape);
      expect(lobby2.bots).toBe(DEFAULT_NEW_GAME_PREFS.bots);
      expect(lobby2.maxTurns).toBe(DEFAULT_NEW_GAME_PREFS.maxTurns);
      expect(lobby2.barbarians).toBe(DEFAULT_NEW_GAME_PREFS.barbarians);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("persists World Generator choices across sessions and resets to defaults cleanly", () => {
    const dir = mkdtempSync(join(tmpdir(), "metis-wg-prefs-"));
    const prefsPath = join(dir, "setup.json");
    try {
      const wg1 = new WorldGenController({ seed: 42, prefsPath });
      wg1.handleHit({ kind: "cycle", field: "script", delta: 1 });
      wg1.handleHit({ kind: "cycle", field: "worldShape", delta: 1 });
      wg1.handleHit({ kind: "players_delta", delta: 1 });
      wg1.handleHit({ kind: "toggle_radius" });
      wg1.handleHit({ kind: "toggle_starts" });

      const expectedScript = wg1.mapScript;
      const expectedShape = wg1.worldShape;
      const expectedPlayers = wg1.players;

      // Fresh WorldGenController loads persisted choices
      const wg2 = new WorldGenController({ seed: 42, prefsPath });
      expect(wg2.mapScript).toBe(expectedScript);
      expect(wg2.worldShape).toBe(expectedShape);
      expect(wg2.players).toBe(expectedPlayers);
      expect(wg2.showRadius).toBe(true);
      expect(wg2.alwaysShowStarts).toBe(true);

      // Reset Defaults restores canonical defaults and persists them
      wg2.handleHit({ kind: "reset_defaults" });
      expect(wg2.mapScript).toBe(DEFAULT_WORLDGEN_PREFS.mapScript);
      expect(wg2.mapSize).toBe(DEFAULT_WORLDGEN_PREFS.mapSize);
      expect(wg2.worldShape).toBe(DEFAULT_WORLDGEN_PREFS.worldShape);
      expect(wg2.players).toBe(DEFAULT_WORLDGEN_PREFS.players);
      expect(wg2.showRadius).toBe(false);
      expect(wg2.alwaysShowStarts).toBe(false);

      const saved = loadSetupPrefs(prefsPath);
      expect(saved.worldGen.mapScript).toBe(DEFAULT_WORLDGEN_PREFS.mapScript);
      expect(saved.worldGen.worldShape).toBe(DEFAULT_WORLDGEN_PREFS.worldShape);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("headless runs ignore and never rewrite a persisted setup.json on disk", () => {
    const dir = mkdtempSync(join(tmpdir(), "metis-setup-ignore-"));
    const prevXdg = process.env.XDG_CONFIG_HOME;
    const poisonedPath = join(dir, "metis", "setup.json");
    try {
      mkdirSync(join(dir, "metis"), { recursive: true });
      writeFileSync(
        poisonedPath,
        JSON.stringify({
          newGame: { bots: 7, maxTurns: 1000, worldShape: "hex_ice_wall", barbarians: false },
          tournament: { tournamentPlayers: 8, maxTurns: 150 },
          worldGen: { worldShape: "hex_ice_wall", players: 8 },
        }),
        "utf8",
      );
      process.env.XDG_CONFIG_HOME = dir;

      // Defaults win over the poisoned file, so tests cannot depend on developer config.
      expect(loadSetupPrefs().newGame.bots).toBe(DEFAULT_NEW_GAME_PREFS.bots);
      expect(loadSetupPrefs().tournament.tournamentPlayers).toBe(DEFAULT_TOURNAMENT_PREFS.tournamentPlayers);
      expect(loadSetupPrefs().worldGen.worldShape).toBe(DEFAULT_WORLDGEN_PREFS.worldShape);

      const lobby = new LobbyController();
      expect(lobby.bots).toBe(DEFAULT_NEW_GAME_PREFS.bots);
      expect(lobby.maxTurns).toBe(DEFAULT_NEW_GAME_PREFS.maxTurns);
      expect(lobby.worldShape).toBe(DEFAULT_NEW_GAME_PREFS.worldShape);
      expect(lobby.tournamentPlayers).toBe(DEFAULT_TOURNAMENT_PREFS.tournamentPlayers);

      const worldgen = new WorldGenController();
      expect(worldgen.worldShape).toBe(DEFAULT_WORLDGEN_PREFS.worldShape);
      expect(worldgen.players).toBe(DEFAULT_WORLDGEN_PREFS.players);

      // Lobby interactions persist to memory only; the real file is never written.
      lobby.handleHit({ kind: "toggle_barbarians" });
      lobby.handleHit({ kind: "bots_delta", delta: 2 });
      expect(saveSetupPrefs({ newGame: { ...DEFAULT_NEW_GAME_PREFS, bots: 1 } })).toBe(false);
      const onDisk = JSON.parse(readFileSync(poisonedPath, "utf8")) as {
        newGame: { bots: number; maxTurns: number };
        tournament: { tournamentPlayers: number };
      };
      expect(onDisk.newGame.bots).toBe(7);
      expect(onDisk.newGame.maxTurns).toBe(1000);
      expect(onDisk.tournament.tournamentPlayers).toBe(8);
    } finally {
      if (prevXdg === undefined) delete process.env.XDG_CONFIG_HOME;
      else process.env.XDG_CONFIG_HOME = prevXdg;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
