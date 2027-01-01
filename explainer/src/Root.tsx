import React from "react";
import { Composition } from "remotion";
import { DeclareExplainer } from "./DeclareExplainer";
import { OutlivingExplainer } from "./OutlivingExplainer";
import { TIMING } from "./timing";
import { OUTLIVING_TIMING } from "./timingOutliving";

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="DeclareExplainer"
        component={DeclareExplainer}
        durationInFrames={TIMING.totalFrames}
        fps={TIMING.fps}
        width={TIMING.width}
        height={TIMING.height}
        defaultProps={{ mode: "dark" as const }}
      />
      <Composition
        id="DeclareExplainerLight"
        component={DeclareExplainer}
        durationInFrames={TIMING.totalFrames}
        fps={TIMING.fps}
        width={TIMING.width}
        height={TIMING.height}
        defaultProps={{ mode: "light" as const }}
      />
      <Composition
        id="OutlivingExplainer"
        component={OutlivingExplainer}
        durationInFrames={OUTLIVING_TIMING.totalFrames}
        fps={OUTLIVING_TIMING.fps}
        width={OUTLIVING_TIMING.width}
        height={OUTLIVING_TIMING.height}
        defaultProps={{ mode: "dark" as const }}
      />
      <Composition
        id="OutlivingExplainerLight"
        component={OutlivingExplainer}
        durationInFrames={OUTLIVING_TIMING.totalFrames}
        fps={OUTLIVING_TIMING.fps}
        width={OUTLIVING_TIMING.width}
        height={OUTLIVING_TIMING.height}
        defaultProps={{ mode: "light" as const }}
      />
    </>
  );
};
