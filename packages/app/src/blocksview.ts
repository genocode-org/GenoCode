// The blocks pane (docs/LANGUAGE.md section 21): the code as Blockly blocks, kept in step with the
// text. Text that reads is shown as blocks; while it has a syntax error the blocks stay as they
// were, marked out of date. Changing the blocks writes the code again with the standard formatter.
// Where the blocks sit is remembered for each creature, in this browser.

import * as Blockly from "blockly/core";
import * as En from "blockly/msg/en";
import { format, formatValue, parse, type Value } from "@genocode/core";
import { backgroundRamp, pixelsWhenReady } from "@genocode/render";
import {
  defineBlocks,
  DEFINITIONS,
  fromBlocks,
  MAIN,
  registerCategories,
  notAsBlocks,
  toBlocks,
  TOOLBOX,
  type WorkspaceState,
} from "@genocode/blocks";

/** What the blocks say while the code has a mistake. */
const STALE = "The code has a mistake: these blocks show the last version that read.";

/** Where Blockly's own pictures and cursors are served from (see vite.config.ts). */
const MEDIA = "./blockly-media/";

const DARK = Blockly.Theme.defineTheme("genocode-dark", {
  name: "genocode-dark",
  base: Blockly.Themes.Classic,
  componentStyles: {
    workspaceBackgroundColour: "#0b0e17",
    toolboxBackgroundColour: "#121725",
    toolboxForegroundColour: "#dfe5f2",
    flyoutBackgroundColour: "#1b2133",
    flyoutForegroundColour: "#dfe5f2",
    flyoutOpacity: 0.95,
    scrollbarColour: "#3a4560",
    scrollbarOpacity: 0.6,
    insertionMarkerColour: "#ffffff",
    insertionMarkerOpacity: 0.3,
    cursorColour: "#d0d0d0",
  },
  fontStyle: { family: "system-ui, sans-serif", size: 11 },
});

/** Space between blocks laid out automatically. */
const GAP = 40;

type Layout = Record<string, { x: number; y: number }>;

export class BlocksView {
  private readonly ws: Blockly.WorkspaceSvg;
  /** The code the blocks show, as the formatter writes it. */
  private shown: string | undefined;
  private loading = false;
  private timer = 0;
  private layoutTimer = 0;
  private name = "";
  private readonly stale: HTMLElement;

  /**
   * `onEdit` is given the code, as the formatter writes it, after the blocks change. `onPick` is
   * given a variant's name when one of its blocks is clicked, or nothing when a gene's is.
   */
  constructor(
    private readonly parent: HTMLElement,
    private readonly onEdit: (text: string) => void,
    private readonly onPick?: (variant: string | undefined) => void,
  ) {
    Blockly.setLocale(En as unknown as Record<string, string>);
    // Darker, calmer block colours than Blockly's, for the dark page (see style.css too).
    Blockly.utils.colour.setHsvSaturation(0.42);
    Blockly.utils.colour.setHsvValue(0.38);
    defineBlocks();
    const area = document.createElement("div");
    area.className = "blocks-area";
    this.stale = document.createElement("div");
    this.stale.className = "blocks-stale";
    this.stale.textContent = STALE;
    this.stale.hidden = true;
    parent.append(area, this.stale);
    this.ws = Blockly.inject(area, {
      toolbox: TOOLBOX as Blockly.utils.toolbox.ToolboxDefinition,
      theme: DARK,
      media: MEDIA,
      sounds: false,
      trashcan: false,
      renderer: "geras",
      move: { scrollbars: true, drag: true, wheel: false },
      zoom: { controls: false, wheel: true, startScale: 0.75, maxScale: 2, minScale: 0.3 },
    });
    registerCategories(this.ws);
    this.ws.addChangeListener((e) => this.changed(e));
    new ResizeObserver(() => Blockly.svgResize(this.ws)).observe(parent);
  }

  /** Shows code as blocks: at once if it reads, or marks the blocks out of date if it doesn't. */
  show(text: string): void {
    if (this.parent.hidden) {
      // Hidden blocks are brought up to date when they're shown.
      this.pending = text;
      return;
    }
    this.pending = undefined;
    const parsed = parse(text);
    const unshown = parsed.diagnostics.some((d) => d.severity === "error")
      ? undefined
      : notAsBlocks(parsed.file);
    const broken = parsed.diagnostics.some((d) => d.severity === "error") || unshown !== undefined;
    this.stale.textContent = unshown ?? STALE;
    this.stale.hidden = !broken;
    this.parent.classList.toggle("stale", broken);
    if (broken) return;
    const formatted = format(parsed.file);
    if (formatted === this.shown) return;
    const name = `${parsed.file.kind}:${parsed.file.name}`;
    const keep = name === this.name ? this.positions() : this.savedLayout(name);
    this.name = name;
    this.shown = formatted;
    this.previewed = "";
    this.loading = true;
    Blockly.Events.disable();
    try {
      this.ws.clear();
      Blockly.serialization.workspaces.load(toBlocks(parsed.file) as never, this.ws);
      this.place(keep);
    } finally {
      Blockly.Events.enable();
      this.loading = false;
    }
  }

  private pending: string | undefined;
  /** The background the preview shows, so it's only drawn again when it changes. */
  private previewed = "";

  /** Shows the creature's background on its background block, small. */
  setBackground(fill: Value | undefined): void {
    const block = this.ws.getAllBlocks(false).find((b) => b.type === "g_background");
    const key = fill === undefined ? "" : formatValue(fill);
    if (!block || key === this.previewed) return;
    this.previewed = key;
    void preview(fill).then((src) => {
      if (this.previewed === key && !block.isDisposed()) block.getField("PREVIEW")?.setValue(src);
    });
  }

  /** Brings the blocks up to date and sizes them, when the pane is shown. */
  revealed(): void {
    Blockly.svgResize(this.ws);
    if (this.pending !== undefined) this.show(this.pending);
  }

  /** The keys top-level blocks are known by, to put them back where they were. */
  private key(b: Blockly.BlockSvg, k: number): string {
    if (b.type === MAIN) return "main";
    const name = b.getField("NAME") ? String(b.getFieldValue("NAME")) : "";
    return `${b.type}:${name || k}`;
  }

  private positions(): Layout {
    const out: Layout = {};
    this.ws.getTopBlocks(false).forEach((b, k) => {
      const at = b.getRelativeToSurfaceXY();
      out[this.key(b, k)] = { x: at.x, y: at.y };
    });
    return out;
  }

  /**
   * Puts the blocks where they were, or else lays them out in the code's order: the main block,
   * then each definition, below one another.
   */
  private place(layout: Layout): void {
    let y = 20;
    this.ws.getTopBlocks(false).forEach((b, k) => {
      const at = layout[this.key(b, k)];
      if (at) {
        b.moveTo(new Blockly.utils.Coordinate(at.x, at.y));
      } else {
        b.moveTo(new Blockly.utils.Coordinate(20, y));
      }
      y = Math.max(y, b.getRelativeToSurfaceXY().y + b.getHeightWidth().height + GAP);
    });
  }

  private changed(e: Blockly.Events.Abstract): void {
    if (this.loading) return;
    if (e.type === Blockly.Events.SELECTED)
      this.picked((e as Blockly.Events.Selected).newElementId);
    if (e.isUiEvent) return;
    if (e.type === Blockly.Events.BLOCK_MOVE) {
      clearTimeout(this.layoutTimer);
      this.layoutTimer = window.setTimeout(() => this.saveLayout(), 500);
    }
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.write(), 250);
  }

  /** A block was clicked: a variant, or a gene, says which of the family to show. */
  private picked(id: string | undefined): void {
    let b = id ? this.ws.getBlockById(id) : null;
    while (b && b.type !== "g_variant" && b.type !== "g_gene") b = b.getSurroundParent();
    if (b?.type === "g_variant") this.onPick?.(b.getFieldValue("NAME") as string);
    else if (b?.type === "g_gene") this.onPick?.(undefined);
  }

  /** Writes the blocks as code, unless a slot is empty, which its block then says. */
  private write(): void {
    const state = Blockly.serialization.workspaces.save(this.ws) as unknown as WorkspaceState;
    const result = fromBlocks(state);
    const empty = new Set(result.empty.map((s) => s.block));
    for (const b of this.ws.getAllBlocks(false)) {
      b.setWarningText(empty.has(b.id) ? "Put a value in each slot." : null);
    }
    // Loose blocks, outside the main block and the definitions, aren't part of the code.
    for (const b of this.ws.getTopBlocks(false)) {
      const loose = b.type !== MAIN && !DEFINITIONS.includes(b.type);
      if (loose) b.setWarningText("Not part of the creature: put it under its main block.");
      else if (!empty.has(b.id)) b.setWarningText(null);
    }
    if (!result.file) return;
    const text = format(result.file);
    if (text === this.shown) return;
    this.shown = text;
    this.onEdit(text);
  }

  private storageKey(name: string): string {
    return `genocode.layout.${name}`;
  }

  private savedLayout(name: string): Layout {
    try {
      return JSON.parse(localStorage.getItem(this.storageKey(name)) ?? "{}") as Layout;
    } catch {
      return {};
    }
  }

  private saveLayout(): void {
    try {
      localStorage.setItem(this.storageKey(this.name), JSON.stringify(this.positions()));
    } catch {
      // Not remembered, then.
    }
  }
}

/** A small picture of a background: its pattern, colour or gradient. */
async function preview(fill: Value | undefined): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = 96;
  canvas.height = 48;
  const ctx = canvas.getContext("2d")!;
  if (typeof fill === "object" && fill.type === "pattern" && fill.kind !== null) {
    const size = 96;
    const pixels = await pixelsWhenReady(fill, size);
    // The middle of the square pattern, as the view shows it.
    ctx.putImageData(new ImageData(pixels, size, size), 0, -24);
  } else {
    const ramp = backgroundRamp(fill, 48);
    ramp.forEach(([r, g, b], i) => {
      ctx.fillStyle = `rgb(${r * 255}, ${g * 255}, ${b * 255})`;
      ctx.fillRect(0, 47 - i, 96, 1);
    });
  }
  return canvas.toDataURL();
}
