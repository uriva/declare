import rawTiming from "./timing-outliving.json";
import type { SceneTiming, TimingData } from "./timing";

export const OUTLIVING_TIMING = rawTiming as TimingData;

export function getOutlivingScene(id: string): SceneTiming {
  const found = OUTLIVING_TIMING.scenes.find((s) => s.id === id);
  if (!found) throw new Error(`Outliving scene timing not found: ${id}`);
  return found;
}
