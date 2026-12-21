// Inside the embedded map's Canvas: draws the host's overlays (HostOverlay.ts) and places its markers on every
// rendered frame. The view renders on demand, so a change of the overlays asks for a frame itself.

import { useEffect } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { useEmbedStore } from "@/state/embedStore";
import type { HostOverlay } from "./HostOverlay";

export function HostLayer({ overlay }: { overlay: HostOverlay }) {
  const invalidate = useThree((s) => s.invalidate);

  useEffect(() => {
    overlay.set(useEmbedStore.getState().overlays);
    invalidate();
    return useEmbedStore.subscribe((s, prev) => {
      if (s.overlays === prev.overlays) return;
      overlay.set(s.overlays);
      invalidate();
    });
  }, [overlay, invalidate]);

  useFrame(({ camera, size, scene }) => {
    overlay.update(camera, size.width, size.height, scene.fog instanceof THREE.Fog ? scene.fog : null);
  });

  return <primitive object={overlay.group} />;
}
