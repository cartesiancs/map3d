import { css } from "@emotion/react";
import { useViewStore } from "@/state/viewStore";
import { useEmbedStore } from "@/state/embedStore";
import { LoadProgress } from "./LoadProgress";
import { UI } from "./styles";

/** Credits required by the data licenses, shown while each source is on screen. */
function Attribution() {
  // the land / sea map is OpenStreetMap data too (coastline), covered by the first credit
  const terrain = useViewStore((s) => s.terrain);
  const streetMap = useViewStore((s) => s.streetMap);
  const link = css({ color: "inherit", pointerEvents: "auto" });
  return (
    <>
      © <a css={link} href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors · map3d
      contributors (<a css={link} href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noreferrer">ODbL</a>)
      {terrain && (
        <>
          {" · Elevation: "}
          <a css={link} href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noreferrer">
            Terrain Tiles
          </a>{" "}
          (USGS, NOAA, Copernicus …)
        </>
      )}
      {streetMap && (
        <>
          {" · Street map: "}
          <a css={link} href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a>{" "}
          <a css={link} href="https://www.openmaptiles.org/" target="_blank" rel="noreferrer">© OpenMapTiles</a> Data from{" "}
          <a css={link} href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>
        </>
      )}
    </>
  );
}

/**
 * Bottom edge, one row: the loading ring in the bottom left corner, the credits on the right. The ring keeps its
 * place while hidden, so the credits never reflow, and they wrap beside it (phones) instead of under it.
 * Also in embedded maps (src/embed), where the license credits must stay visible.
 */
export function Credits() {
  // an embedding page can cover the map's edges with its own UI (src/embed): the credits stay clear of it
  const insets = useEmbedStore((s) => s.insets);
  return (
    <div
      css={css({
        position: "fixed",
        right: 10 + insets.right,
        bottom: 6 + insets.bottom,
        left: 10 + insets.left,
        zIndex: 10,
        display: "flex",
        alignItems: "flex-end",
        gap: 8,
        pointerEvents: "none",
      })}
    >
      <LoadProgress />
      <div
        css={css({
          flex: 1,
          minWidth: 0,
          fontSize: 11,
          lineHeight: 1.4,
          textAlign: "right",
          color: UI.icon,
          textShadow: `0 0 3px ${UI.halo}`,
        })}
      >
        <Attribution />
      </div>
    </div>
  );
}
