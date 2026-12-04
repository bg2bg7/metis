import { describe, expect, test } from "bun:test";
import {
  createDefaultEventFilters,
  createEmptyEventFilters,
  createMajorEventFilters,
  EventFeedRenderer,
  type EventLogEntry,
  EventLogModalRenderer,
  filterEventEntries,
} from "../src/event-feed";
import { Sdl3Context, setSdlHint } from "../src/sdl3";

function createHeadlessSdl(): Sdl3Context {
  setSdlHint("SDL_VIDEO_DRIVER", "dummy");
  setSdlHint("SDL_RENDER_DRIVER", "software");
  return Sdl3Context.create("Metis Event Log Filters Test", 1280, 720, null);
}

const SAMPLE_ENTRIES: readonly EventLogEntry[] = [
  {
    id: 1,
    turn: 12,
    category: "combat",
    filterKey: "city_conquest",
    text: "Rome captured Athens!",
    coord: { col: 5, row: 4 },
  },
  { id: 2, turn: 11, category: "diplo", filterKey: "war_dec", text: "Rome & Greece: WAR!" },
  { id: 3, turn: 10, category: "tech", filterKey: "tech", text: "Rome discovered Iron Working" },
  {
    id: 4,
    turn: 9,
    category: "city",
    filterKey: "wonder",
    text: "Egypt completed Pyramids!",
    coord: { col: 9, row: 6 },
  },
  { id: 5, turn: 8, category: "city", filterKey: "city", text: "Rome founded Antium", coord: { col: 3, row: 3 } },
  {
    id: 6,
    turn: 7,
    category: "combat",
    filterKey: "combat",
    text: "Combat victory (8 HP left)",
    coord: { col: 4, row: 4 },
  },
  { id: 7, turn: 6, category: "diplo", filterKey: "diplomacy", text: "First contact with Egypt!" },
  { id: 8, turn: 5, category: "world", filterKey: "world", text: "Barbarian Camp cleared: +150g bounty!" },
];

describe("Event Log Filtering & Expanded Events Modal", () => {
  test("filters entries by fine-grained keys and All / Major / None presets", () => {
    expect(filterEventEntries(SAMPLE_ENTRIES, createDefaultEventFilters()).length).toBe(8);
    expect(filterEventEntries(SAMPLE_ENTRIES, createEmptyEventFilters()).length).toBe(0);

    const major = filterEventEntries(SAMPLE_ENTRIES, createMajorEventFilters());
    // Major includes city_conquest, war_dec, tech, wonder, world (5 entries) and excludes city, combat, diplomacy
    expect(major.map((e) => e.filterKey)).toEqual(["city_conquest", "war_dec", "tech", "wonder", "world"]);

    const custom = { ...createEmptyEventFilters(), city_conquest: true, war_dec: true };
    expect(filterEventEntries(SAMPLE_ENTRIES, custom).map((e) => e.id)).toEqual([1, 2]);
  });

  test("EventFeedRenderer renders Expand button next to Hide [Q] and emits expand hit", () => {
    const sdl = createHeadlessSdl();
    try {
      const feed = new EventFeedRenderer(sdl);
      const drawn: Array<{ text: string; x: number; y: number }> = [];
      feed.render(
        SAMPLE_ENTRIES.slice(0, 2),
        true,
        0,
        1280,
        36,
        (text, x, y) => {
          drawn.push({ text, x, y });
        },
        "Turn Events",
        SAMPLE_ENTRIES.length,
      );

      const expandBtn = drawn.find((d) => d.text === "Expand");
      const hideBtn = drawn.find((d) => d.text === "Hide [Q]");
      expect(expandBtn).toBeDefined();
      expect(hideBtn).toBeDefined();
      expect(expandBtn!.x).toBeLessThan(hideBtn!.x);

      const hit = feed.hitTest(expandBtn!.x + 12, expandBtn!.y + 10);
      expect(hit).toEqual({ kind: "expand" });
    } finally {
      sdl.destroy();
    }
  });

  test("EventLogModalRenderer renders filter toggles, presets, and click-to-center entries headlessly", () => {
    const sdl = createHeadlessSdl();
    try {
      const modal = new EventLogModalRenderer(sdl);
      const filters = createMajorEventFilters();
      const drawn: Array<{ text: string; x: number; y: number }> = [];
      modal.render(SAMPLE_ENTRIES, filters, 0, 1280, 720, (text, x, y) => {
        drawn.push({ text, x, y });
      });

      const cityConquestLabel = drawn.find((d) => d.text === "City Conquests");
      const majorPreset = drawn.find((d) => d.text === "Major");
      const closeBtn = drawn.find((d) => d.text === "Close [Esc]");
      const conquestRow = drawn.find((d) => d.text.includes("Rome captured Athens!"));
      expect(cityConquestLabel).toBeDefined();
      expect(majorPreset).toBeDefined();
      expect(closeBtn).toBeDefined();
      expect(conquestRow).toBeDefined();

      expect(modal.hitTest(cityConquestLabel!.x + 10, cityConquestLabel!.y + 12)).toEqual({
        kind: "toggle_filter",
        key: "city_conquest",
      });
      expect(modal.hitTest(majorPreset!.x + 10, majorPreset!.y + 10)).toEqual({
        kind: "preset",
        preset: "major",
      });
      expect(modal.hitTest(closeBtn!.x + 10, closeBtn!.y + 10)).toEqual({ kind: "close" });
      expect(modal.hitTest(conquestRow!.x + 20, conquestRow!.y + 10)).toEqual({
        kind: "center",
        coord: { col: 5, row: 4 },
      });
    } finally {
      sdl.destroy();
    }
  });
});
