import { getAvailableTechs } from "@metis/shared";
import type { ClientController } from "../src/client-state";

/** Selects the first researchable technology; no-op when research is already active. */
export function selectInitialResearch(controller: ClientController): void {
  const view = controller.view;
  if (!view || view.self.currentResearch !== null) return;
  const pick = getAvailableTechs(new Set(view.self.knownTechs))[0];
  if (pick) controller.setResearch(pick);
}
