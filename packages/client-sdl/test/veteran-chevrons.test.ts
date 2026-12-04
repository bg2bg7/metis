import { describe, expect, test } from "bun:test";
import { Sdl3Context, setSdlHint } from "../src/sdl3";
import { drawVeteranChevrons, getVeteranChevronStyle } from "../src/ui-theme";

describe("Unit Veterancy Chevrons", () => {
  test("maps veteran levels 0..3 to rank styles and clamps above 3", () => {
    expect(getVeteranChevronStyle(0)).toBeNull();
    expect(getVeteranChevronStyle(-1)).toBeNull();

    const v1 = getVeteranChevronStyle(1)!;
    expect(v1.label).toBe("Veteran");
    expect(v1.count).toBe(1);

    const v2 = getVeteranChevronStyle(2)!;
    expect(v2.label).toBe("Hardened");
    expect(v2.count).toBe(2);

    const v3 = getVeteranChevronStyle(3)!;
    expect(v3.label).toBe("Elite");
    expect(v3.count).toBe(3);

    const v5 = getVeteranChevronStyle(5)!;
    expect(v5.count).toBe(3);
    expect(v5.label).toBe("Elite");
  });

  test("renders progressively taller stacked chevrons on headless SDL3 software renderer", () => {
    setSdlHint("SDL_VIDEO_DRIVER", "dummy");
    setSdlHint("SDL_RENDER_DRIVER", "software");
    const sdl = Sdl3Context.create("VetChevronTest", 120, 80, null);
    try {
      sdl.setDrawColor(0, 0, 0, 255);
      sdl.clear();
      const d0 = drawVeteranChevrons(sdl, 10, 10, 0);
      expect(d0).toEqual({ w: 0, h: 0 });

      const d1 = drawVeteranChevrons(sdl, 10, 10, 1);
      const d2 = drawVeteranChevrons(sdl, 40, 10, 2);
      const d3 = drawVeteranChevrons(sdl, 70, 10, 3);
      expect(d1.w).toBeGreaterThan(0);
      expect(d2.w).toBe(d1.w);
      expect(d3.w).toBe(d1.w);
      expect(d2.h).toBeGreaterThan(d1.h);
      expect(d3.h).toBeGreaterThan(d2.h);

      const compact = drawVeteranChevrons(sdl, 100, 10, 2, true);
      expect(compact.w).toBeLessThan(d2.w);
      expect(compact.h).toBeLessThan(d2.h);
      sdl.present();
    } finally {
      sdl.destroy();
    }
  });
});
