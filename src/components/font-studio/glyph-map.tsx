import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { CircleHelp, Copy, Delete, Plus, Power, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { FontPicker } from "./font-picker";
import { HelpTip } from "./help-tip";
import { cssFamilyStack, loadFont } from "@/lib/fonts/loader";
import { copyText } from "@/lib/copy-text";
import { notifyIfUnusual, colorKindOf, shouldWarnColor } from "@/lib/fonts/color-font";
import {
  filterGlyphs,
  glyphDisplay,
  glyphLabel,
  loadGlyphAtlas,
  peekGlyphAtlas,
  unicodeHex,
  type GlyphAtlas,
  type GlyphBlock,
  type GlyphEntry,
} from "@/lib/fonts/glyph-map";
import { findFont, useFontStore } from "@/lib/fonts/store";
import type { FontRecord } from "@/lib/fonts/types";
import { cn } from "@/lib/utils";

const GLYPH_CELL_TARGET = 44;
const GLYPH_GAP = 1;
const GLYPH_OVERSCAN_ROWS = 3;

export function GlyphMap() {
  const localFonts = useFontStore((s) => s.localFonts);
  const googleFonts = useFontStore((s) => s.googleFonts);
  const systemFonts = useFontStore((s) => s.systemFonts);
  const activatedSet = useFontStore((s) => s.activatedSet);
  const diskFamilySet = useFontStore((s) => s.diskFamilySet);
  const storeSelectedId = useFontStore((s) => s.selectedId);
  const toggleActivated = useFontStore((s) => s.toggleActivated);

  const inspectable = useMemo(() => {
    const out: FontRecord[] = [
      ...localFonts,
      ...googleFonts.filter(
        (f) => activatedSet.has(f.id) || diskFamilySet.has(f.family.trim().toLowerCase()),
      ),
      ...systemFonts,
    ];
    out.sort((a, b) => {
      const ra = activatedSet.has(a.id) ? 0 : a.source === "local" ? 1 : a.source === "google" ? 2 : 3;
      const rb = activatedSet.has(b.id) ? 0 : b.source === "local" ? 1 : b.source === "google" ? 2 : 3;
      return ra - rb || a.family.localeCompare(b.family);
    });
    return out;
  }, [localFonts, googleFonts, systemFonts, activatedSet, diskFamilySet]);

  const [fontId, setFontId] = useState(() => {
    if (storeSelectedId && (storeSelectedId.startsWith("s:") || findFont(storeSelectedId, localFonts, googleFonts))) {
      return storeSelectedId;
    }
    return inspectable[0]?.id ?? "";
  });
  const [atlas, setAtlas] = useState<GlyphAtlas | null>(() => (fontId ? peekGlyphAtlas(fontId) : null));
  const [busy, setBusy] = useState(false);
  const [blockLabel, setBlockLabel] = useState("Basic Latin");
  const [selected, setSelected] = useState<GlyphEntry | null>(null);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [copied, setCopied] = useState("");
  const [grouped, setGrouped] = useState(true);
  const [virt, setVirt] = useState({ scrollTop: 0, height: 420, cols: 8, rowHeight: 45 });
  const gridRef = useRef<HTMLDivElement>(null);

  const font = useMemo(
    () =>
      fontId.startsWith("s:")
        ? systemFonts.find((f) => f.id === fontId)
        : findFont(fontId, localFonts, googleFonts),
    [fontId, systemFonts, localFonts, googleFonts],
  );

  useEffect(() => {
    if (font) return;
    if (!inspectable.length) {
      if (fontId) setFontId("");
      return;
    }
    setFontId(inspectable[0]!.id);
  }, [font, inspectable, fontId]);

  const activeFontId = font?.id;
  const fontRef = useRef(font);
  fontRef.current = font;

  useEffect(() => {
    const cur = fontRef.current;
    if (!cur) {
      return;
    }
    if (cur.source !== "system") {
      void loadFont(cur);
    }
    const cached = peekGlyphAtlas(cur.id);
    if (cached) {
      setAtlas(cached);
      setBusy(false);
      setBlockLabel((label) => cached.blocks.some((b) => b.label === label) ? label : cached.blocks[0]?.label ?? "Basic Latin");
      setSelected((prev) => {
        if (prev && cached.glyphs.some((g) => g.cp === prev.cp)) return prev;
        return cached.blocks[0]?.glyphs[0] ?? cached.glyphs[0] ?? null;
      });
      return;
    }
    let cancelled = false;
    setBusy(true);
    void loadGlyphAtlas(cur)
      .then((next) => {
        if (cancelled) return;
        setAtlas(next);
        setBlockLabel((label) => next.blocks.some((b) => b.label === label) ? label : next.blocks[0]?.label ?? "Basic Latin");
        setSelected((prev) => prev ?? next.blocks[0]?.glyphs[0] ?? next.glyphs[0] ?? null);
        notifyIfUnusual(cur, "glyphs");
        if (!next.glyphs.length && shouldWarnColor(colorKindOf(cur))) {
          const isEmoji = /emoji/i.test(cur.family) || cur.script === "emoji";
          toast.message(`${cur.family} didn’t expose a cmap`, {
            description: isEmoji
              ? "COLRv1 / OpenType-SVG emoji often need the outline fallback. Activate so Documents has the outline sidecar, then open Glyphs again."
              : `Activate ${cur.family} so Fonths can read the local TTF/OTF glyph table from Documents, then open Glyphs again.`,
          });
        }
      })
      .catch(() => {
        if (!cancelled) setAtlas({ glyphs: [], byFont: [], blocks: [], fromFile: false, faceName: "" });
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeFontId]);

  const searchHits = useMemo(
    () => (deferredQuery.trim() && atlas ? filterGlyphs(atlas.glyphs, deferredQuery, grouped ? "unicode" : "font") : null),
    [atlas, deferredQuery, grouped],
  );
  const activeBlock: GlyphBlock | null = useMemo(() => {
    if (!atlas || !grouped) return null;
    return atlas.blocks.find((b) => b.label === blockLabel) ?? atlas.blocks[0] ?? null;
  }, [atlas, blockLabel, grouped]);
  const cells = useMemo(() => {
    if (searchHits) return searchHits;
    if (grouped) return activeBlock?.glyphs ?? [];
    return atlas?.byFont ?? [];
  }, [searchHits, grouped, activeBlock, atlas]);

  const filterKey = `${fontId}|${grouped}|${deferredQuery}|${blockLabel}`;

  useEffect(() => {
    const box = gridRef.current;
    const scroller = box?.closest("[data-radix-scroll-area-viewport]") as HTMLElement | null;
    if (scroller) scroller.scrollTop = 0;
    setVirt((v) => ({ ...v, scrollTop: 0 }));
  }, [filterKey]);

  useEffect(() => {
    const box = gridRef.current;
    if (!box) return;
    const scroller = box.closest("[data-radix-scroll-area-viewport]") as HTMLElement | null;
    let raf = 0;
    const syncLayout = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const hostW = (scroller ?? box).clientWidth || 480;
        const innerW = Math.max(200, hostW - 16);
        const cols = Math.max(4, Math.floor((innerW + GLYPH_GAP) / (GLYPH_CELL_TARGET + GLYPH_GAP)));
        const cellPx = (innerW - (cols - 1) * GLYPH_GAP) / cols;
        const rowHeight = Math.max(40, cellPx + GLYPH_GAP);
        const height = scroller?.clientHeight || Math.max(280, window.innerHeight - 280);
        const scrollTop = scroller?.scrollTop ?? 0;
        setVirt((prev) =>
          prev.scrollTop === scrollTop &&
          prev.height === height &&
          prev.cols === cols &&
          Math.abs(prev.rowHeight - rowHeight) < 0.5
            ? prev
            : { scrollTop, height, cols, rowHeight },
        );
      });
    };
    syncLayout();
    const ro = new ResizeObserver(syncLayout);
    ro.observe(scroller ?? box);
    const onScroll = () => syncLayout();
    scroller?.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      scroller?.removeEventListener("scroll", onScroll);
    };
  }, [fontId, grouped, inspectable.length]);

  function append(entry: GlyphEntry) {
    setCopied((s) => s + entry.char);
    setSelected(entry);
  }

  async function copyField() {
    const text = copied || selected?.char || "";
    if (!text) {
      toast.message("Nothing to copy", { description: "Click a glyph, then Select or Copy." });
      return;
    }
    try {
      await copyText(text);
      toast.success(text.length === 1 ? `Copied ${unicodeHex(text.codePointAt(0)!)}` : `Copied ${text.length} characters`);
    } catch {
      toast.error("Clipboard blocked", { description: "Select the field and press Ctrl+C." });
    }
  }

  if (!inspectable.length) {
    return (
      <div className="fm-empty-pane flex flex-1 flex-col items-center justify-center text-center" data-testid="glyphs-empty">
        <p className="font-heading text-3xl">Character Map</p>
        <p className="mt-2 max-w-sm text-sm text-muted-foreground">
          Add local font files, download a Google font, or load System fonts to browse every glyph without activating first.
        </p>
      </div>
    );
  }

  const stack = font ? cssFamilyStack(font) : undefined;
  const glyphFace = atlas?.faceName
    ? `"${atlas.faceName.replace(/["\\]/g, "")}"`
    : stack;
  const totalRows = Math.ceil(cells.length / virt.cols);
  const startRow = Math.max(0, Math.floor(virt.scrollTop / virt.rowHeight) - GLYPH_OVERSCAN_ROWS);
  const endRow = Math.min(totalRows, Math.ceil((virt.scrollTop + virt.height) / virt.rowHeight) + GLYPH_OVERSCAN_ROWS);
  const startIdx = startRow * virt.cols;
  const endIdx = Math.min(cells.length, endRow * virt.cols);
  const visibleCells = cells.slice(startIdx, endIdx);
  const padTop = startRow * virt.rowHeight;
  const padBottom = Math.max(0, (totalRows - endRow) * virt.rowHeight);
  const isInactiveFont = Boolean(font && font.source !== "system" && !activatedSet.has(font.id));

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex flex-wrap items-end gap-3 border-b border-border p-3 md:px-4">
        <div className="min-w-56 flex-1">
          <Label className="mb-1.5 block">Font</Label>
          <FontPicker value={fontId} onChange={setFontId} label="Font" prefetchAtlas pageSize={48} />
        </div>
        <div className="min-w-48 flex-1">
          <Label className="mb-1.5 block">Search</Label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Name, character, or U+0041"
              className="h-11 bg-card pl-8"
              aria-label="Search glyphs"
            />
          </div>
        </div>
        <div className="flex flex-col gap-1 pb-0.5">
          <Label>View</Label>
          <div className="flex h-11 rounded-md border border-border p-0.5">
            <button
              type="button"
              onClick={() => setGrouped(true)}
              className={cn(
                "rounded-sm px-3 text-xs",
                grouped ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              Blocks
            </button>
            <button
              type="button"
              onClick={() => setGrouped(false)}
              className={cn(
                "rounded-sm px-3 text-xs",
                !grouped ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              Whole font
            </button>
          </div>
        </div>
        <p className="flex items-center gap-1 pb-2 text-xs text-muted-foreground">
          {busy
            ? "Reading cmap…"
            : atlas
              ? `${atlas.glyphs.length.toLocaleString()} glyphs${atlas.fromFile ? "" : " (from rendered font)"}`
              : ""}
          {atlas && !busy ? (
            <HelpTip
              wide
              label="Hollow square (tofu) = this codepoint is in the file, but this window has nothing to draw (empty outline or color-only). It still counts in the total. We do not fill it with Noto or Segoe — that would fake a glyph. To view it for real: Activate the family, click the cell, Copy, then paste into Word or Notepad."
            >
              <button
                type="button"
                className="inline-flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-secondary hover:text-foreground"
                aria-label="About empty glyph boxes"
              >
                <CircleHelp className="size-3" />
              </button>
            </HelpTip>
          ) : null}
        </p>
        {isInactiveFont && font ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-9 gap-1.5"
            data-testid="glyphs-activate-btn"
            onClick={() => toggleActivated(font.id)}
          >
            <Power className="size-3.5" />
            Activate
          </Button>
        ) : null}
      </div>

      <div className="flex min-h-0 flex-1">
        {!deferredQuery.trim() && grouped ? (
          <ScrollArea className="hidden w-52 shrink-0 border-r border-border md:block">
            <nav className="flex flex-col py-2 pr-1">
              {(atlas?.blocks ?? []).map((block) => (
                <button
                  key={block.label}
                  type="button"
                  onClick={() => setBlockLabel(block.label)}
                  className={cn(
                    "px-3 py-1.5 text-left text-xs hover:bg-accent",
                    block.label === activeBlock?.label
                      ? "bg-accent font-medium text-foreground"
                      : "text-muted-foreground",
                  )}
                >
                  <span className="block truncate">{block.label}</span>
                  <span className="tabular-nums opacity-70">{block.glyphs.length}</span>
                </button>
              ))}
            </nav>
          </ScrollArea>
        ) : null}

        <ScrollArea className="min-w-0 flex-1">
          <div style={{ paddingTop: padTop, paddingBottom: padBottom }}>
            <div
              ref={gridRef}
              data-testid="glyphs-grid"
              className="grid gap-px p-2"
              style={{ gridTemplateColumns: `repeat(${virt.cols}, minmax(0, 1fr))` }}
            >
              {visibleCells.map((entry) => (
                <button
                  key={`${entry.gid}-${entry.cp}`}
                  type="button"
                  title={`${unicodeHex(entry.cp)} ${glyphLabel(entry)}`}
                  aria-label={`${unicodeHex(entry.cp)} ${glyphLabel(entry)}`}
                  onClick={() => setSelected(entry)}
                  onDoubleClick={() => append(entry)}
                  className={cn(
                    "flex aspect-square items-center justify-center rounded-md text-xl hover:bg-accent",
                    selected?.cp === entry.cp ? "bg-primary text-primary-foreground" : "bg-card",
                  )}
                  style={{ fontFamily: glyphFace, fontSynthesis: "none" }}
                >
                  {glyphDisplay(entry)}
                </button>
              ))}
            </div>
          </div>
          {cells.length ? (
            <p className="px-3 pb-4 text-center text-xs text-muted-foreground">
              {cells.length.toLocaleString()} glyphs
            </p>
          ) : null}
          {!busy && atlas && cells.length === 0 ? (
            <p className="px-6 py-16 text-center text-sm text-muted-foreground">
              {atlas.glyphs.length
                ? "No glyphs match that search."
                : "Couldn’t read this file. Activate Google families (so TTF/OTF/WOFF land in Documents) or re-upload TTF, OTF, WOFF, WOFF2, or TTC."}
            </p>
          ) : null}
        </ScrollArea>

        <aside className="flex w-full shrink-0 flex-col border-t border-border p-3 lg:w-64 lg:border-l lg:border-t-0 lg:p-4">
          <p
            className="flex h-28 items-center justify-center rounded-lg border border-border bg-card text-6xl"
            style={{ fontFamily: glyphFace, fontSynthesis: "none" }}
          >
            {selected ? glyphDisplay(selected) : " "}
          </p>
          {selected ? (
            <dl className="mt-3 space-y-1 text-xs">
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Unicode</dt>
                <dd className="font-mono">{unicodeHex(selected.cp)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Decimal</dt>
                <dd className="font-mono">{selected.cp}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">HTML</dt>
                <dd className="font-mono">{`&#x${selected.cp.toString(16)};`}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Glyph</dt>
                <dd className="font-mono">{selected.gid}</dd>
              </div>
              <p className="pt-1 text-muted-foreground">{glyphLabel(selected)}</p>
            </dl>
          ) : null}
          <div className="mt-auto space-y-2 pt-4">
            <Label>Characters to copy</Label>
            <Input
              value={copied}
              onChange={(e) => setCopied(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void copyField();
                }
              }}
              className="font-mono"
              aria-label="Characters to copy"
            />
            <div className="flex flex-wrap gap-1">
              <Button size="sm" onClick={() => selected && append(selected)} disabled={!selected}>
                <Plus />
                Select
              </Button>
              <Button size="sm" variant="secondary" onClick={() => void copyField()} disabled={!copied && !selected}>
                <Copy />
                Copy
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setCopied("")} disabled={!copied}>
                <Delete />
                Clear
              </Button>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Click a cell, then Copy (or Select to build a string). Blocks = Unicode groups. Whole font = every glyph in font order, ungrouped.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
