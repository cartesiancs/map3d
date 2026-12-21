import { css, keyframes } from "@emotion/react";
import { Fragment, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { useViewStore } from "@/state/viewStore";
import { useEmbedStore } from "@/state/embedStore";
import type { HostInsets } from "@/embed/overlays";
import { LoadProgress } from "./LoadProgress";
import { UI } from "./styles";

/** Embedded maps fold the credits this long after they first show, unless a touch, scroll or key folds them first. */
const FOLD_AFTER_MS = 5000;
const FOLD_EVENTS = ["pointerdown", "wheel", "keydown"] as const;
/** The folded credits: one button that opens the full license. */
const LICENSE_LABEL = "License @ map3d";

const link = css({ color: "inherit", pointerEvents: "auto" });

/** Credits required by the data licenses, one line per source on screen. */
function useCreditLines(): ReactNode[] {
  // the land / sea map is OpenStreetMap data too (coastline), covered by the first credit
  const terrain = useViewStore((s) => s.terrain);
  const streetMap = useViewStore((s) => s.streetMap);
  const lines: ReactNode[] = [
    <>
      © <a css={link} href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors · map3d
      contributors (<a css={link} href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noreferrer">ODbL</a>)
    </>,
  ];
  if (terrain)
    lines.push(
      <>
        {"Elevation: "}
        <a css={link} href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noreferrer">
          Terrain Tiles
        </a>{" "}
        (USGS, NOAA, Copernicus …)
      </>,
    );
  if (streetMap)
    lines.push(
      <>
        {"Street map: "}
        <a css={link} href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a>{" "}
        <a css={link} href="https://www.openmaptiles.org/" target="_blank" rel="noreferrer">© OpenMapTiles</a> Data from{" "}
        <a css={link} href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>
      </>,
    );
  return lines;
}

/**
 * True once the credits should fold: the first touch, scroll or key outside them, or FOLD_AFTER_MS after they show.
 * This is the "fade/collapse" the OSMF attribution guidelines allow, with the license one tap away.
 */
function useFolded(root: RefObject<HTMLElement | null>, foldable: boolean): boolean {
  const [folded, setFolded] = useState(false);
  useEffect(() => {
    if (!foldable || folded) return;
    // a tap on one of the credits' own links keeps them open
    const fold = (e: Event) => {
      if (e.target instanceof Node && root.current?.contains(e.target)) return;
      setFolded(true);
    };
    const timer = setTimeout(() => setFolded(true), FOLD_AFTER_MS);
    for (const type of FOLD_EVENTS) document.addEventListener(type, fold, { capture: true, passive: true });
    return () => {
      clearTimeout(timer);
      for (const type of FOLD_EVENTS) document.removeEventListener(type, fold, { capture: true });
    };
  }, [foldable, folded, root]);
  return folded;
}

const fadeIn = keyframes`
from { opacity: 0; }
to { opacity: 1; }
`;

// the card of the right-click menu (MapContextMenu)
const licenseCard = css({
  position: "absolute",
  right: 0,
  bottom: "calc(100% + 6px)",
  width: "max-content",
  padding: "8px 10px",
  overflowY: "auto",
  backgroundColor: UI.menu,
  color: UI.text,
  border: `1px solid ${UI.menuBorder}`,
  borderRadius: 8,
  boxShadow: `0 4px 6px -1px ${UI.shadowStrong}, 0 2px 4px -2px ${UI.shadowStrong}`,
  fontSize: 12,
  lineHeight: 1.5,
  textAlign: "left",
  textShadow: "none",
  pointerEvents: "auto",
  animation: "map3d-menu-in .1s ease-out",
  "@keyframes map3d-menu-in": { from: { opacity: 0, transform: "scale(.96)" }, to: { opacity: 1, transform: "none" } },
});

// a floating chip (DownloadMap) so the label reads over any ground, light or dark
const licenseButton = css({
  position: "relative",
  display: "block",
  padding: "3px 8px",
  border: "none",
  borderRadius: 999,
  backgroundColor: UI.floating,
  font: "inherit",
  color: "inherit",
  textShadow: "none",
  whiteSpace: "nowrap",
  cursor: "pointer",
  pointerEvents: "auto",
  // a taller hit area than the 11px chip shows
  "::before": { content: '""', position: "absolute", inset: "-8px -4px" },
});

/** The folded credits: a button that opens the full license above it, closed again by a tap elsewhere or Escape. */
function License({ lines, insets }: { lines: ReactNode[]; insets: HostInsets }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && box.current?.contains(e.target)) return;
      setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  // the card stays inside the map, clear of the embedding page's UI (insets)
  const maxWidth = `min(320px, calc(100vw - ${20 + insets.left + insets.right}px))`;
  const maxHeight = `calc(100vh - ${insets.top + insets.bottom + 40}px)`;
  return (
    <span ref={box} css={css({ position: "relative", display: "inline-block", animation: `${fadeIn} .2s ease-out` })}>
      {open && (
        <div id={id} role="dialog" aria-label="Licenses" css={[licenseCard, css({ maxWidth, maxHeight })]}>
          {lines.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </div>
      )}
      <button ref={button} type="button" aria-expanded={open} aria-controls={id} css={licenseButton} onClick={() => setOpen((o) => !o)}>
        {LICENSE_LABEL}
      </button>
    </span>
  );
}

/**
 * Bottom edge, one row: the loading ring in the bottom left corner, the credits on the right. The ring keeps its
 * place while hidden, so the credits never reflow, and they wrap beside it (phones) instead of under it.
 * Embedded maps (src/embed) pass `foldable`: the full credits show first, then fold into one button (useFolded).
 */
export function Credits({ foldable = false }: { foldable?: boolean } = {}) {
  // an embedding page can cover the map's edges with its own UI (src/embed): the credits stay clear of it
  const insets = useEmbedStore((s) => s.insets);
  const root = useRef<HTMLDivElement>(null);
  const folded = useFolded(root, foldable);
  const lines = useCreditLines();
  return (
    <div
      ref={root}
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
        {folded ? (
          <License lines={lines} insets={insets} />
        ) : (
          lines.map((line, i) => (
            <Fragment key={i}>
              {i > 0 && " · "}
              {line}
            </Fragment>
          ))
        )}
      </div>
    </div>
  );
}
