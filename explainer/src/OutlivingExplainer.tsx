import React from "react";
import { AbsoluteFill, Audio, interpolate, staticFile } from "remotion";
import { linearTiming, TransitionSeries } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { Outliving01Churn } from "./scenes/outliving/Outliving01Churn";
import { Outliving02DurableLayer } from "./scenes/outliving/Outliving02DurableLayer";
import { Outliving03ClothesForRobot } from "./scenes/outliving/Outliving03ClothesForRobot";
import { Outliving04SwapAndMix } from "./scenes/outliving/Outliving04SwapAndMix";
import { Outliving05OwnState } from "./scenes/outliving/Outliving05OwnState";
import { BrandEndCard } from "./scenes/BrandEndCard";
import {
  DARK_PALETTE,
  ExplainerMode,
  ExplainerThemeProvider,
  LIGHT_PALETTE,
} from "./theme";
import { getOutlivingScene, OUTLIVING_TIMING } from "./timingOutliving";

export interface OutlivingExplainerProps {
  mode?: ExplainerMode;
}

export const OutlivingExplainer: React.FC<OutlivingExplainerProps> = ({
  mode = "dark",
}) => {
  const s1 = getOutlivingScene("oh-01-churn");
  const s2 = getOutlivingScene("oh-02-durable-layer");
  const s3 = getOutlivingScene("oh-03-identities");
  const s4 = getOutlivingScene("oh-04-swap-and-mix");
  const s5 = getOutlivingScene("oh-05-own-the-state");

  const tFrames = OUTLIVING_TIMING.transitionFrames;
  const endT = OUTLIVING_TIMING.endCardTransitionFrames;
  const endFrames = OUTLIVING_TIMING.endCardFrames;
  const total = OUTLIVING_TIMING.totalFrames;
  const endCardStart = total - endFrames;
  const palette = mode === "light" ? LIGHT_PALETTE : DARK_PALETTE;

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
        <Audio src={staticFile(OUTLIVING_TIMING.music)} volume={musicVolume} />

        <TransitionSeries>
          <TransitionSeries.Sequence durationInFrames={s1.durationFrames}>
            <Outliving01Churn />
          </TransitionSeries.Sequence>
          <TransitionSeries.Transition
            presentation={fade()}
            timing={linearTiming({ durationInFrames: tFrames })}
          />

          <TransitionSeries.Sequence durationInFrames={s2.durationFrames}>
            <Outliving02DurableLayer />
          </TransitionSeries.Sequence>
          <TransitionSeries.Transition
            presentation={fade()}
            timing={linearTiming({ durationInFrames: tFrames })}
          />

          <TransitionSeries.Sequence durationInFrames={s3.durationFrames}>
            <Outliving03ClothesForRobot />
          </TransitionSeries.Sequence>
          <TransitionSeries.Transition
            presentation={fade()}
            timing={linearTiming({ durationInFrames: tFrames })}
          />

          <TransitionSeries.Sequence durationInFrames={s4.durationFrames}>
            <Outliving04SwapAndMix />
          </TransitionSeries.Sequence>
          <TransitionSeries.Transition
            presentation={fade()}
            timing={linearTiming({ durationInFrames: tFrames })}
          />

          <TransitionSeries.Sequence durationInFrames={s5.durationFrames}>
            <Outliving05OwnState />
          </TransitionSeries.Sequence>
          <TransitionSeries.Transition
            presentation={fade()}
            timing={linearTiming({ durationInFrames: endT })}
          />

          <TransitionSeries.Sequence durationInFrames={endFrames}>
            <BrandEndCard tagline="KNOWLEDGE  ·  SECRETS  ·  ROLES  ·  ISSUES" />
          </TransitionSeries.Sequence>
        </TransitionSeries>
      </AbsoluteFill>
    </ExplainerThemeProvider>
  );
};
