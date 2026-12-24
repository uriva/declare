import React from "react";
import { Composition } from "remotion";
import { DeclareExplainer } from "./DeclareExplainer";
import { TIMING } from "./timing";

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
    </>
  );
};
