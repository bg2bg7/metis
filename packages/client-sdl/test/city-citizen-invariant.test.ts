import { describe, expect, test } from "bun:test";
import {
  assignCityWorkers,
  buildPlayerView,
  createGameState,
  execFoundCity,
  execSetCitySpecialists,
  execSetCityWorkers,
} from "@metis/engine";
import { createMemoryTransportPair } from "@metis/protocol";
import { ClientController } from "../src/client-state";

function totalCitizens(city: {
  ownDetails?: {
    workedTileIndices: readonly number[];
    specialists: { entertainer: number; taxman: number; scientist: number };
  };
}): number {
  const d = city.ownDetails!;
  return d.workedTileIndices.length + d.specialists.entertainer + d.specialists.taxman + d.specialists.scientist;
}

describe("City worked tiles + specialists === city.size invariant", () => {
  test("ClientController toggleCityWorkerTile and adjustCitySpecialist strictly preserve worked + specialists === city.size", () => {
    const state = createGameState({ seed: 77, hexRadius: 10, turnMode: "wego", maxTurns: 100, barbarians: false }, [
      { id: 1, name: "P1", isBot: false },
    ]);
    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    execFoundCity(state, 1, settler.id, "Athens", []);
    const city = [...state.cities.values()][0]!;
    city.size = 4;
    assignCityWorkers(state, city);

    const view = buildPlayerView(state, 1);
    const { client } = createMemoryTransportPair("test-1");
    const controller = new ClientController("P1", client);
    (controller as unknown as { view: typeof view }).view = view;
    controller.committed = false;

    const getCity = () => controller.getPreviewView()!.cities.find((c) => c.id === city.id)!;
    expect(totalCitizens(getCity())).toBe(4);
    expect(getCity().ownDetails!.workedTileIndices.length).toBe(4);

    // 1. Adding a scientist unworks a tile so worked + specialists === 4 AND updates live science/food yields immediately
    const foodBefore = getCity().ownDetails!.summary.foodOutput;
    const sciBefore = getCity().ownDetails!.summary.scienceOutput;
    controller.adjustCitySpecialist(city.id, "scientist", 1);
    expect(getCity().ownDetails!.specialists.scientist).toBe(1);
    expect(getCity().ownDetails!.workedTileIndices.length).toBe(3);
    expect(totalCitizens(getCity())).toBe(4);
    expect(getCity().ownDetails!.summary.scienceOutput).toBeGreaterThanOrEqual(sciBefore + 2);
    expect(getCity().ownDetails!.summary.foodOutput).toBeLessThanOrEqual(foodBefore);

    // 2. Adding a taxman unworks another tile so worked + specialists === 4
    controller.adjustCitySpecialist(city.id, "taxman", 1);
    expect(getCity().ownDetails!.specialists.taxman).toBe(1);
    expect(getCity().ownDetails!.workedTileIndices.length).toBe(2);
    expect(totalCitizens(getCity())).toBe(4);

    // 3. Unworking a tile converts that citizen into an Entertainer (worked + specialists === 4)
    const workedTile = getCity().ownDetails!.workedTileIndices[0]!;
    controller.toggleCityWorkerTile(city.id, workedTile);
    expect(getCity().ownDetails!.workedTileIndices.length).toBe(1);
    expect(getCity().ownDetails!.specialists.entertainer).toBe(1);
    expect(totalCitizens(getCity())).toBe(4);

    // 4. Re-working a tile pulls the Entertainer back to the tile (worked + specialists === 4)
    controller.toggleCityWorkerTile(city.id, workedTile);
    expect(getCity().ownDetails!.workedTileIndices.length).toBe(2);
    expect(getCity().ownDetails!.specialists.entertainer).toBe(0);
    expect(totalCitizens(getCity())).toBe(4);

    // 5. Removing a specialist reassigns that citizen to an available workable tile
    controller.adjustCitySpecialist(city.id, "scientist", -1);
    expect(getCity().ownDetails!.specialists.scientist).toBe(0);
    expect(getCity().ownDetails!.workedTileIndices.length).toBe(3);
    expect(totalCitizens(getCity())).toBe(4);
  });

  test("Engine execSetCityWorkers and execSetCitySpecialists enforce worked + specialists === city.size", () => {
    const state = createGameState({ seed: 78, hexRadius: 10, turnMode: "wego", maxTurns: 100, barbarians: false }, [
      { id: 1, name: "P1", isBot: false },
    ]);
    const settler = [...state.units.values()].find((u) => u.ownerId === 1 && u.type === "settlers")!;
    execFoundCity(state, 1, settler.id, "Sparta", []);
    const city = [...state.cities.values()][0]!;
    city.size = 3;
    assignCityWorkers(state, city);

    // Setting only 1 worked tile converts the remaining 2 citizens to entertainers
    const oneTile = city.workedTileIndices[0]!;
    expect(execSetCityWorkers(state, 1, city.id, [oneTile]).ok).toBe(true);
    expect(city.workedTileIndices.length).toBe(1);
    expect(city.specialists.entertainer).toBe(2);

    // Setting specialists to 0 reassigns citizens back onto workable tiles
    expect(execSetCitySpecialists(state, 1, city.id, { entertainer: 0, taxman: 0, scientist: 0 }).ok).toBe(true);
    expect(
      city.workedTileIndices.length +
        city.specialists.entertainer +
        city.specialists.taxman +
        city.specialists.scientist,
    ).toBe(3);
  });
});
