// State only an embedded map has (src/embed): what the host draws, and the edges its own UI covers. The app
// itself never changes it, so there it stays empty / zero.

import { create } from "zustand";
import { EMPTY_OVERLAYS, HostInsets, HostOverlays, NO_INSETS } from "@/embed/overlays";

type EmbedStore = {
  insets: HostInsets;
  overlays: HostOverlays;
};

export const useEmbedStore = create<EmbedStore>(() => ({ insets: NO_INSETS, overlays: EMPTY_OVERLAYS }));
