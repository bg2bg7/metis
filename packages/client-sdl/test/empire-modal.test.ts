import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { dlopen, FFIType } from "bun:ffi";
import { ReplayRecorder } from "@metis/engine";
import { createMemoryTransportPair } from "@metis/protocol";
import { GameRoom } from "@metis/server";
import { HexemplioAtlas } from "../src/atlas";
import { ClientController } from "../src/client-state";
import { classifyUnitRole, EmpireModalState, getUnitStatusLabel, GRAPH_METRICS } from "../src/empire-modal";
import { Camera } from "../src/hex-projection";
import { InputHandler } from "../src/input";
import { ClientRenderer } from "../src/renderer";
import { ReplayViewerController } from "../src/replay-viewer";
import { Sdl3Context, SDLK_ESCAPE, SDLK_F1, SDLK_F2, SDLK_F9 } from "../src/sdl3";
import { selectInitialResearch } from "./test-helpers";

async function flushMicrotasks(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await new Promise((r) => setTimeout(r, 1));
  }
}

describe("Milestone 15 — Empire Advisors, Demographics & Graphs SDL3 Modal", () => {
  test("EmpireModalState manages tabs, sorting, graph metrics & dynamic unit role classification", () => {
    const st = new EmpireModalState();
    expect(st.open).toBe(false);

    st.openTo("cities");
    expect(st.open).toBe(true);
    expect(st.tab).toBe("cities");

    st.toggleCitySort("size");
    expect(st.citySortCol).toBe("size");
    expect(st.citySortAsc).toBe(true);

    st.toggleCitySort("name");
    expect(st.citySortCol).toBe("name");
    expect(st.citySortAsc).toBe(true);

    st.setTab("graphs");
    st.setGraphMetric("militaryPower");
    expect(st.graphMetric).toBe("militaryPower");

    expect(classifyUnitRole("legion")).toBe("Infantry");
    expect(classifyUnitRole("knights")).toBe("Mounted / Armor");
    expect(classifyUnitRole("catapult")).toBe("Siege");
    expect(classifyUnitRole("frigate")).toBe("Naval");
    expect(classifyUnitRole("fighter")).toBe("Air / Missile");
    expect(classifyUnitRole("settlers")).toBe("Civilian / Support");
  });

  test("renders all 4 tabs headlessly in-game (with city/focus interaction + F2/F9/F1 stacking) and in Replay Viewer", async () => {
    const lib = dlopen("libSDL3.so.0", {
      SDL_SetHint: { args: [FFIType.cstring, FFIType.cstring], returns: FFIType.bool },
    });
    lib.symbols.SDL_SetHint(Buffer.from("SDL_VIDEO_DRIVER\0"), Buffer.from("dummy\0"));
    lib.symbols.SDL_SetHint(Buffer.from("SDL_RENDER_DRIVER\0"), Buffer.from("software\0"));

    const assetsRoot = resolve(import.meta.dir, "../../../assets/hexemplio");
    const sdl = Sdl3Context.create("Metis M15 Empire Modal Test", 1180, 760, null);
    const atlas = new HexemplioAtlas(sdl, assetsRoot);
    const renderer = new ClientRenderer(sdl, atlas);
    const camera = new Camera(1180, 760);
    const input = new InputHandler();

    const room = new GameRoom({
      minPlayers: 2,
      config: {
        seed: 155,
        width: 20,
        height: 14,
        wrapX: true,
        wrapY: false,
        turnMode: "wego",
        maxTurns: 30,
      },
    });
    const p1Pair = createMemoryTransportPair("p1");
    const p2Pair = createMemoryTransportPair("p2");
    room.attachConnection(p1Pair.server);
    room.attachConnection(p2Pair.server);

    const p1 = new ClientController("Caesar", p1Pair.client, { nationId: "rome", leaderId: "julius_caesar" });
    const p2 = new ClientController("Pericles", p2Pair.client, { nationId: "greece", leaderId: "pericles" });
    p1.connect();
    p2.connect();
    await flushMicrotasks();

    // Found a city on turn 1 so Cities tab has a live row
    const settler = p1.view!.units.find((u) => u.ownerId === p1.view!.self.id && u.type === "settlers")!;
    p1.selectUnitById(settler.id);
    p1.issueUnitOrder("found_city");
    selectInitialResearch(p1);
    selectInitialResearch(p2);
    p1.endTurn();
    p2.endTurn();
    await flushMicrotasks();
    expect(p1.view!.turn).toBe(2);
    expect(p1.view!.cities.some((c) => c.ownerId === p1.view!.self.id)).toBe(true);

    // Open Cities tab via F2
    input.processEvents(
      [{ type: "key_down", key: SDLK_F2, repeat: false }],
      p1,
      camera,
      renderer.hudButtons,
      renderer.cityModal,
      renderer.techModal,
      renderer.optionsModal,
      renderer.govModal,
      renderer.diploModal,
      renderer.spyModal,
      renderer.spaceModal,
      renderer.minimap,
      renderer.eventFeed,
      renderer.stackPanel,
      renderer.civilopediaModal,
      renderer.empireModal,
    );
    expect(p1.empireModal.open).toBe(true);
    expect(p1.empireModal.tab).toBe("cities");

    // Render all 4 tabs headlessly
    for (const tab of ["cities", "military", "demographics", "graphs"] as const) {
      p1.empireModal.setTab(tab);
      renderer.render(p1, camera);
      expect(renderer.empireModal.hitBoxes.some((b) => b.action.kind === "close")).toBe(true);
    }

    // Cycle all graph metrics
    for (const m of GRAPH_METRICS) {
      p1.empireModal.setGraphMetric(m.id);
      renderer.render(p1, camera);
    }

    // Click Focus pill on Cities tab -> cycles governorFocus inline
    p1.empireModal.setTab("cities");
    renderer.render(p1, camera);
    const focusBox = renderer.empireModal.hitBoxes.find((b) => b.action.kind === "cycle_focus")!;
    expect(focusBox).toBeDefined();
    input.processEvents(
      [{ type: "mouse_down", button: 1, x: focusBox.x + 5, y: focusBox.y + 5 }],
      p1,
      camera,
      renderer.hudButtons,
      renderer.cityModal,
      renderer.techModal,
      renderer.optionsModal,
      renderer.govModal,
      renderer.diploModal,
      renderer.spyModal,
      renderer.spaceModal,
      renderer.minimap,
      renderer.eventFeed,
      renderer.stackPanel,
      renderer.civilopediaModal,
      renderer.empireModal,
    );
    const ownCity = p1.getPreviewView()!.cities.find((c) => c.ownerId === p1.view!.self.id)!;
    expect(ownCity.ownDetails!.governorFocus).toBe("growth");

    // Military tab: expand a unit type, then click an individual unit row to select + center
    p1.empireModal.setTab("military");
    renderer.render(p1, camera);
    const ownUnit = p1.view!.units.find((u) => u.ownerId === p1.view!.self.id)!;
    const typeBox = renderer.empireModal.hitBoxes.find(
      (b) => b.action.kind === "toggle_unit_type" && b.action.unitType === ownUnit.type,
    )!;
    expect(typeBox).toBeDefined();
    input.processEvents(
      [{ type: "mouse_down", button: 1, x: typeBox.x + 5, y: typeBox.y + 5 }],
      p1,
      camera,
      renderer.hudButtons,
      renderer.cityModal,
      renderer.techModal,
      renderer.optionsModal,
      renderer.govModal,
      renderer.diploModal,
      renderer.spyModal,
      renderer.spaceModal,
      renderer.minimap,
      renderer.eventFeed,
      renderer.stackPanel,
      renderer.civilopediaModal,
      renderer.empireModal,
    );
    expect(p1.empireModal.isUnitTypeExpanded(ownUnit.type)).toBe(true);
    renderer.render(p1, camera);
    const unitBox = renderer.empireModal.hitBoxes.find(
      (b) => b.action.kind === "center_unit_id" && b.action.unitId === ownUnit.id,
    )!;
    expect(unitBox).toBeDefined();
    input.processEvents(
      [{ type: "mouse_down", button: 1, x: unitBox.x + 5, y: unitBox.y + 5 }],
      p1,
      camera,
      renderer.hudButtons,
      renderer.cityModal,
      renderer.techModal,
      renderer.optionsModal,
      renderer.govModal,
      renderer.diploModal,
      renderer.spyModal,
      renderer.spaceModal,
      renderer.minimap,
      renderer.eventFeed,
      renderer.stackPanel,
      renderer.civilopediaModal,
      renderer.empireModal,
    );
    expect(p1.empireModal.open).toBe(false);
    expect(p1.selectedUnitId).toBe(ownUnit.id);

    // getUnitStatusLabel stays in lockstep with getIdleUnits() (cargo & drafted orders are not "Idle")
    expect(getUnitStatusLabel(ownUnit)).toBe("Idle");
    expect(getUnitStatusLabel({ ...ownUnit, transportId: 999 })).toBe("Cargo");
    p1.issueUnitOrder("fortify");
    expect(getUnitStatusLabel(ownUnit, p1.getUnitPlans())).toBe("Planned: fortify");
    p1.resetTurn();

    // Reopen for the F1 stacking checks below
    p1.openEmpireModal("cities");
    renderer.render(p1, camera);

    // Pressing F1 stacks Civilopedia on top of Empire modal
    input.processEvents(
      [{ type: "key_down", key: SDLK_F1, repeat: false }],
      p1,
      camera,
      renderer.hudButtons,
      renderer.cityModal,
      renderer.techModal,
      renderer.optionsModal,
      renderer.govModal,
      renderer.diploModal,
      renderer.spyModal,
      renderer.spaceModal,
      renderer.minimap,
      renderer.eventFeed,
      renderer.stackPanel,
      renderer.civilopediaModal,
      renderer.empireModal,
    );
    expect(p1.civilopedia.open).toBe(true);
    expect(p1.empireModal.open).toBe(true);
    renderer.render(p1, camera);

    // Esc closes Civilopedia first, then second Esc closes Empire modal
    input.processEvents(
      [{ type: "key_down", key: SDLK_ESCAPE, repeat: false }],
      p1,
      camera,
      renderer.hudButtons,
      renderer.cityModal,
      renderer.techModal,
      renderer.optionsModal,
      renderer.govModal,
      renderer.diploModal,
      renderer.spyModal,
      renderer.spaceModal,
      renderer.minimap,
      renderer.eventFeed,
      renderer.stackPanel,
      renderer.civilopediaModal,
      renderer.empireModal,
    );
    expect(p1.civilopedia.open).toBe(false);
    expect(p1.empireModal.open).toBe(true);

    input.processEvents(
      [{ type: "key_down", key: SDLK_ESCAPE, repeat: false }],
      p1,
      camera,
      renderer.hudButtons,
      renderer.cityModal,
      renderer.techModal,
      renderer.optionsModal,
      renderer.govModal,
      renderer.diploModal,
      renderer.spyModal,
      renderer.spaceModal,
      renderer.minimap,
      renderer.eventFeed,
      renderer.stackPanel,
      renderer.civilopediaModal,
      renderer.empireModal,
    );
    expect(p1.empireModal.open).toBe(false);

    // Replay Viewer Graphs [F9] integration
    const replayLog = room.exportReplayLog()!;
    expect(replayLog).not.toBeNull();
    const replay = new ReplayViewerController(replayLog, "m15-test");
    replay.processEvents([{ type: "key_down", key: SDLK_F9, repeat: false }], camera, renderer.replayHud, renderer.empireModal);
    expect(replay.empireModal.open).toBe(true);
    expect(replay.empireModal.tab).toBe("graphs");
    renderer.renderReplay(replay, camera);
    expect(renderer.empireModal.hitBoxes.some((b) => b.action.kind === "graph_metric")).toBe(true);

    // Switch to Player POV in replay & render Demographics
    replay.setPov(1);
    replay.empireModal.setTab("demographics");
    renderer.renderReplay(replay, camera);
    expect(replay.empireModal.open).toBe(true);

    // Cleanup
    void ReplayRecorder;
    renderer.destroy();
    atlas.destroy();
    sdl.destroy();
  });
});
