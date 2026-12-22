"use client";

import { memo } from "react";
import { Bloom, EffectComposer, Noise, Vignette } from "@react-three/postprocessing";
import { BlendFunction } from "postprocessing";

/**
 * The last step, on machines that can spare it. Only light itself glows: the
 * glint across the record, the brighter stars. Covers stay under the threshold
 * and keep their colours. The grain is a whisper, and it is what stops the dusk
 * showing its steps; with reduced motion it is left out, because it moves.
 */
function Finish({ still, samples }: { still: boolean; samples: number }) {
  return (
    <EffectComposer multisampling={samples}>
      <Bloom mipmapBlur luminanceThreshold={0.86} luminanceSmoothing={0.2} intensity={0.55} radius={0.7} />
      <Vignette eskil={false} offset={0.26} darkness={0.5} />
      {still ? <></> : <Noise opacity={0.16} blendFunction={BlendFunction.SOFT_LIGHT} />}
    </EffectComposer>
  );
}

export default memo(Finish);
