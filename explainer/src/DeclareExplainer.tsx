import React from "react";
import {
  AbsoluteFill,
  Audio,
  interpolate,
  staticFile,
} from "remotion";
import { linearTiming, TransitionSeries } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { Scene01Hook } from "./scenes/Scene01Hook";
import { Scene02LivingDoc } from "./scenes/Scene02LivingDoc";
import { Scene03IssuesAndMetrics } from "./scenes/Scene03IssuesAndMetrics";
import { Scene04HumanResource } from "./scenes/Scene04HumanResource";
import { Scene05SteerRecap } from "./scenes/Scene05SteerRecap";
import { BrandEndCard } from "./scenes/BrandEndCard";
import {
  DARK_PALETTE,
  ExplainerMode,
  ExplainerThemeProvider,
  LIGHT_PALETTE,
} from "./theme";
import { getScene, TIMING } from "./timing";

export interface DeclareExplainerProps {
  mode?: ExplainerMode;
}

export const DeclareExplainer: React.FC<DeclareExplainerProps> = ({
  mode = "dark",
}) => {
  const s1 = getScene("01-hook");
  const s2 = getScene("02-living-doc");
  const s3 = getScene("03-issues-and-metrics");
  const s4 = getScene("04-human-resource");
  const s5 = getScene("05-steer-and-recap");

  const tFrames = TIMING.transitionFrames;
  const endT = TIMING.endCardTransitionFrames;
  const endFrames = TIMING.endCardFrames;
  const total = TIMING.totalFrames;
  const endCardStart = total - endFrames;
  const palette = mode === "light" ? LIGHT_PALETTE : DARK_PALETTE;

  // Music volume envelope: soft fade-in, ducked cleanly at 0.13 under speech,
  // swelling smoothly to 0.25 into the closing brand card, then fading cleanly to 0.
  const musicVolume = (f: number) => {
    if (f < 24) {
      return interpolate(f, [0, 24], [0, 0.13], { extrapolateRight: "clamp" });
    }
    if (f < endCardStart - 10) {
      return 0.13;
    }
    if (f < endCardStart + 24) {
      return interpolate(f, [endCardStart - 10, endCardStart + 24], [0.13, 0.25], {
        extrapolateLeft: "clamp",
        extrapolateRight: "clamp",
      });
    }
    return interpolate(f, [total - 36, total - 2], [0.25, 0], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    });
  };

  return (
    <ExplainerThemeProvider mode={mode}>
      <AbsoluteFill style={{ backgroundColor: palette.canvasBg }}>
        <link rel="stylesheet" href={staticFile("fonts.css")} />
        <Audio src={staticFile(TIMING.music)} volume={musicVolume} />

        <TransitionSeries>
          <TransitionSeries.Sequence durationInFrames={s1.durationFrames}>
            <Scene01Hook />
          </TransitionSeries.Sequence>
          <TransitionSeries.Transition
            presentation={fade()}
            timing={linearTiming({ durationInFrames: tFrames })}
          />

          <TransitionSeries.Sequence durationInFrames={s2.durationFrames}>
            <Scene02LivingDoc />
          </TransitionSeries.Sequence>
          <TransitionSeries.Transition
            presentation={fade()}
            timing={linearTiming({ durationInFrames: tFrames })}
          />

          <TransitionSeries.Sequence durationInFrames={s3.durationFrames}>
            <Scene03IssuesAndMetrics />
          </TransitionSeries.Sequence>
          <TransitionSeries.Transition
            presentation={fade()}
            timing={linearTiming({ durationInFrames: tFrames })}
          />

          <TransitionSeries.Sequence durationInFrames={s4.durationFrames}>
            <Scene04HumanResource />
          </TransitionSeries.Sequence>
          <TransitionSeries.Transition
            presentation={fade()}
            timing={linearTiming({ durationInFrames: tFrames })}
          />

          <TransitionSeries.Sequence durationInFrames={s5.durationFrames}>
            <Scene05SteerRecap />
          </TransitionSeries.Sequence>
          <TransitionSeries.Transition
            presentation={fade()}
            timing={linearTiming({ durationInFrames: endT })}
          />

          <TransitionSeries.Sequence durationInFrames={endFrames}>
            <BrandEndCard />
          </TransitionSeries.Sequence>
        </TransitionSeries>
      </AbsoluteFill>
    </ExplainerThemeProvider>
  );
};
