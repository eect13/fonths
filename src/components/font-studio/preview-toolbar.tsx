import { startTransition, useEffect, useRef, useState } from "react";
import { AlignCenter, AlignLeft, AlignRight, ArrowUpDown, Check, ChevronsUpDown, Italic, LayoutGrid, List, MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { HelpTip } from "./help-tip";
import { SearchChips } from "./search-chips";
import { ALIGN_LABEL, SAMPLE_PRESETS, SORT_LABEL, type LibrarySort, type PreviewAlign, type PreviewTextTransform, type PreviewTheme } from "@/lib/fonts/types";
import { useFontStore } from "@/lib/fonts/store";
import { cn } from "@/lib/utils";

const CASE_ORDER: { id: PreviewTextTransform; short: string; label: string }[] = [
  { id: "none", short: "Aa", label: "Original case" },
  { id: "uppercase", short: "AA", label: "Uppercase" },
  { id: "lowercase", short: "aa", label: "Lowercase" },
  { id: "capitalize", short: "Ti", label: "Title case" },
];

const PREVIEW_WEIGHTS: (number | null)[] = [null, 300, 400, 600, 700, 900];

const PRIMARY_THEMES: { id: PreviewTheme; label: string; hint: string }[] = [
  { id: "paper", label: "Paper", hint: "Light paper specimen" },
  { id: "ink", label: "Ink", hint: "Inverted ink on black" },
];

const EXTRA_THEMES: { id: PreviewTheme; label: string }[] = [
  { id: "newsprint", label: "Newsprint proof" },
  { id: "blueprint", label: "Blueprint proof" },
];

const SORTS: LibrarySort[] = ["name-asc", "name-desc", "popular", "recent"];

const ALIGNS: { id: PreviewAlign; icon: typeof AlignLeft }[] = [
  { id: "left", icon: AlignLeft },
  { id: "center", icon: AlignCenter },
  { id: "right", icon: AlignRight },
];

export function PreviewToolbar() {
  const preview = useFontStore((s) => s.preview);
  const setPreview = useFontStore((s) => s.setPreview);
  const sort = preview.sort ?? "name-asc";
  const align = preview.align ?? "left";
  const textTransform = preview.textTransform ?? "none";
  const previewWeight = preview.previewWeight ?? null;
  const trueSize = Boolean(preview.trueSize);
  const groupLocalFamilies = Boolean(preview.groupLocalFamilies);
  const caseIdx = Math.max(0, CASE_ORDER.findIndex((c) => c.id === textTransform));
  const currentCase = CASE_ORDER[caseIdx]!;

  const [sampleText, setSampleText] = useState(preview.sampleText);
  const [fontSize, setFontSize] = useState(preview.fontSize);
  const [letterSpacing, setLetterSpacing] = useState(preview.letterSpacing);
  const [lineHeight, setLineHeight] = useState(preview.lineHeight);

  const sampleTimer = useRef<number | null>(null);
  const sizeTimer = useRef<number | null>(null);
  const spacingTimer = useRef<number | null>(null);
  const lineHeightTimer = useRef<number | null>(null);

  const latestSample = useRef(preview.sampleText);
  const latestSize = useRef(preview.fontSize);
  const latestSpacing = useRef(preview.letterSpacing);
  const latestLineHeight = useRef(preview.lineHeight);
  const setPreviewRef = useRef(setPreview);
  setPreviewRef.current = setPreview;

  useEffect(() => {
    if (sampleTimer.current === null) {
      latestSample.current = preview.sampleText;
      setSampleText(preview.sampleText);
    }
  }, [preview.sampleText]);
  useEffect(() => {
    if (sizeTimer.current === null) {
      latestSize.current = preview.fontSize;
      setFontSize(preview.fontSize);
    }
  }, [preview.fontSize]);
  useEffect(() => {
    if (spacingTimer.current === null) {
      latestSpacing.current = preview.letterSpacing;
      setLetterSpacing(preview.letterSpacing);
    }
  }, [preview.letterSpacing]);
  useEffect(() => {
    if (lineHeightTimer.current === null) {
      latestLineHeight.current = preview.lineHeight;
      setLineHeight(preview.lineHeight);
    }
  }, [preview.lineHeight]);

  function flushPending() {
    const patch: Partial<{ sampleText: string; fontSize: number; letterSpacing: number; lineHeight: number }> = {};
    let dirty = false;
    if (sampleTimer.current !== null) {
      window.clearTimeout(sampleTimer.current);
      sampleTimer.current = null;
      patch.sampleText = latestSample.current;
      dirty = true;
    }
    if (sizeTimer.current !== null) {
      window.clearTimeout(sizeTimer.current);
      sizeTimer.current = null;
      patch.fontSize = latestSize.current;
      dirty = true;
    }
    if (spacingTimer.current !== null) {
      window.clearTimeout(spacingTimer.current);
      spacingTimer.current = null;
      patch.letterSpacing = latestSpacing.current;
      dirty = true;
    }
    if (lineHeightTimer.current !== null) {
      window.clearTimeout(lineHeightTimer.current);
      lineHeightTimer.current = null;
      patch.lineHeight = latestLineHeight.current;
      dirty = true;
    }
    if (dirty) setPreviewRef.current(patch);
  }

  useEffect(() => {
    return () => {
      flushPending();
    };
  }, []);

  function commitSampleDebounced(next: string) {
    latestSample.current = next;
    setSampleText(next);
    if (sampleTimer.current !== null) window.clearTimeout(sampleTimer.current);
    sampleTimer.current = window.setTimeout(() => {
      sampleTimer.current = null;
      startTransition(() => setPreview({ sampleText: next }));
    }, 60);
  }

  function commitSampleImmediate(next: string) {
    if (sampleTimer.current !== null) {
      window.clearTimeout(sampleTimer.current);
      sampleTimer.current = null;
    }
    latestSample.current = next;
    setSampleText(next);
    startTransition(() => setPreview({ sampleText: next }));
  }

  function scheduleSizeCommit(next: number) {
    setFontSize(next);
    latestSize.current = next;
    if (sizeTimer.current !== null) return;
    sizeTimer.current = window.setTimeout(() => {
      sizeTimer.current = null;
      startTransition(() => setPreview({ fontSize: latestSize.current }));
    }, 32);
  }

  function scheduleSpacingCommit(next: number) {
    setLetterSpacing(next);
    latestSpacing.current = next;
    if (spacingTimer.current !== null) return;
    spacingTimer.current = window.setTimeout(() => {
      spacingTimer.current = null;
      startTransition(() => setPreview({ letterSpacing: latestSpacing.current }));
    }, 32);
  }

  function scheduleLineHeightCommit(next: number) {
    setLineHeight(next);
    latestLineHeight.current = next;
    if (lineHeightTimer.current !== null) return;
    lineHeightTimer.current = window.setTimeout(() => {
      lineHeightTimer.current = null;
      startTransition(() => setPreview({ lineHeight: latestLineHeight.current }));
    }, 32);
  }

  function resetTypography() {
    if (sizeTimer.current !== null) {
      window.clearTimeout(sizeTimer.current);
      sizeTimer.current = null;
    }
    if (spacingTimer.current !== null) {
      window.clearTimeout(spacingTimer.current);
      spacingTimer.current = null;
    }
    if (lineHeightTimer.current !== null) {
      window.clearTimeout(lineHeightTimer.current);
      lineHeightTimer.current = null;
    }
    latestSize.current = 36;
    latestLineHeight.current = 1.3;
    latestSpacing.current = 0;
    setFontSize(36);
    setLineHeight(1.3);
    setLetterSpacing(0);
    setPreview({
      fontSize: 36,
      lineHeight: 1.3,
      letterSpacing: 0,
      textTransform: "none",
      previewWeight: null,
      trueSize: false,
    });
  }

  return (
    <div className="fm-preview-toolbar flex flex-col border-b border-border bg-background/90 backdrop-blur-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <div className="flex min-w-[180px] flex-1 items-center gap-1">
          <Input
            value={sampleText}
            onChange={(e) => commitSampleDebounced(e.target.value)}
            onBlur={flushPending}
            placeholder="Type to preview…"
            className="h-8 bg-card"
            aria-label="Preview text"
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" className="size-7 shrink-0" aria-label="Sample presets">
                <ChevronsUpDown className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-w-80">
              <DropdownMenuLabel>Sample</DropdownMenuLabel>
              {SAMPLE_PRESETS.map((preset) => (
                <DropdownMenuItem key={preset} onSelect={() => commitSampleImmediate(preset)}>
                  <span className="min-w-0 flex-1 truncate font-serif">{preset}</span>
                  {sampleText === preset ? <Check className="size-3.5" /> : null}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* Gestalt proximity group: live specimen typography controls (size, tracking, italic) */}
        <div className="flex shrink-0 items-center gap-2 rounded-md bg-secondary px-2 py-0.5">
          <div className="flex w-28 items-center gap-1.5" onPointerDown={(e) => e.stopPropagation()}>
            <span className="w-6 shrink-0 text-right text-xs tabular-nums text-muted-foreground" title="Preview size (px)">
              {fontSize}
            </span>
            <Slider
              min={14}
              max={96}
              step={1}
              value={[fontSize]}
              onValueChange={([next]) => {
                if (typeof next === "number") scheduleSizeCommit(next);
              }}
              aria-label="Font size"
            />
          </div>
          <div className="hidden w-24 items-center gap-1.5 lg:flex" onPointerDown={(e) => e.stopPropagation()}>
            <span className="w-8 shrink-0 text-right font-mono text-[10px] tabular-nums text-muted-foreground" title="Letter spacing (em)">
              {letterSpacing.toFixed(2)}
            </span>
            <Slider
              min={-0.06}
              max={0.25}
              step={0.005}
              value={[letterSpacing]}
              onValueChange={([next]) => {
                if (typeof next === "number") scheduleSpacingCommit(next);
              }}
              aria-label="Letter spacing"
            />
          </div>
          <Button
            type="button"
            size="icon-sm"
            variant={preview.italic ? "default" : "ghost"}
            className="size-7"
            aria-pressed={Boolean(preview.italic)}
            aria-label="Preview italic"
            title="Italic — only families with a real italic face"
            onClick={() => setPreview({ italic: !preview.italic })}
          >
            <Italic />
          </Button>
          <Button
            type="button"
            size="sm"
            variant={textTransform !== "none" ? "default" : "ghost"}
            className="h-7 min-w-7 px-1.5 font-mono text-[11px]"
            aria-label={`Text case: ${currentCase.label}`}
            title={`Case: ${currentCase.label} — click to cycle (Original / UPPER / lower / Title)`}
            data-testid="toolbar-case-btn"
            onClick={() => {
              const next = CASE_ORDER[(caseIdx + 1) % CASE_ORDER.length]!;
              setPreview({ textTransform: next.id });
            }}
          >
            {currentCase.short}
          </Button>
        </div>

        {/* Streamlined Light/Dark surface switch (proof themes folded into More menu) */}
        <div className="flex shrink-0 items-center gap-0.5 rounded-md bg-secondary p-0.5">
          {PRIMARY_THEMES.map((theme) => (
            <HelpTip key={theme.id} label={theme.hint}>
              <button
                type="button"
                onClick={() => setPreview({ theme: theme.id })}
                className={cn(
                  "h-7 rounded-full px-2.5 text-xs font-medium transition-colors duration-150",
                  preview.theme === theme.id
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {theme.label}
              </button>
            </HelpTip>
          ))}
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                aria-label={`Sort: ${SORT_LABEL[sort]}`}
                data-testid="toolbar-sort-btn"
              >
                <ArrowUpDown className="size-3.5" />
                <span className="hidden sm:inline">{SORT_LABEL[sort]}</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-40">
              <DropdownMenuLabel>Sort</DropdownMenuLabel>
              {SORTS.map((id) => (
                <DropdownMenuItem key={id} onSelect={() => setPreview({ sort: id })}>
                  <span className="flex-1">{SORT_LABEL[id]}</span>
                  {sort === id && <Check className="size-3.5" />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" className="size-7" aria-label="More specimen options">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel className="flex items-center justify-between">
                <span>Line height</span>
                <span className="font-mono text-xs tabular-nums text-muted-foreground">
                  {lineHeight.toFixed(2)}
                </span>
              </DropdownMenuLabel>
              <div className="px-2 py-1.5" onPointerDown={(e) => e.stopPropagation()}>
                <Slider
                  min={0.9}
                  max={2}
                  step={0.05}
                  value={[lineHeight]}
                  onValueChange={([next]) => {
                    if (typeof next === "number") scheduleLineHeightCommit(next);
                  }}
                  aria-label="Line height"
                />
              </div>
              <div className="lg:hidden">
                <DropdownMenuLabel className="flex items-center justify-between">
                  <span>Letter spacing</span>
                  <span className="font-mono text-xs tabular-nums text-muted-foreground">
                    {letterSpacing.toFixed(2)}em
                  </span>
                </DropdownMenuLabel>
                <div className="px-2 py-1.5" onPointerDown={(e) => e.stopPropagation()}>
                  <Slider
                    min={-0.06}
                    max={0.25}
                    step={0.005}
                    value={[letterSpacing]}
                    onValueChange={([next]) => {
                      if (typeof next === "number") scheduleSpacingCommit(next);
                    }}
                    aria-label="Letter spacing"
                  />
                </div>
              </div>
              {fontSize !== 36 || lineHeight !== 1.3 || letterSpacing !== 0 || textTransform !== "none" || previewWeight !== null || trueSize ? (
                <div className="px-2 pb-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 w-full text-xs"
                    onClick={resetTypography}
                  >
                    Reset size &amp; spacing
                  </Button>
                </div>
              ) : null}
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Preview weight</DropdownMenuLabel>
              <div
                className="flex flex-wrap gap-1 px-2 pb-1.5"
                role="group"
                aria-label="Global preview weight"
                data-testid="toolbar-weight-group"
                onPointerDown={(e) => e.stopPropagation()}
              >
                {PREVIEW_WEIGHTS.map((w) => (
                  <button
                    key={w ?? "auto"}
                    type="button"
                    aria-pressed={previewWeight === w}
                    onClick={() => setPreview({ previewWeight: w })}
                    className={cn(
                      "h-6 rounded px-1.5 font-mono text-[10px] tabular-nums transition-colors",
                      previewWeight === w
                        ? "bg-primary text-primary-foreground"
                        : "bg-secondary text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {w ?? "Auto"}
                  </button>
                ))}
              </div>
              <DropdownMenuSeparator />
              <label
                className="flex cursor-pointer items-center justify-between gap-2 px-2 py-1.5 text-xs"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <span>True size (no auto-fit)</span>
                <Switch
                  data-testid="toolbar-true-size-toggle"
                  checked={trueSize}
                  onCheckedChange={(on) => setPreview({ trueSize: on })}
                />
              </label>
              <label
                className="flex cursor-pointer items-center justify-between gap-2 px-2 py-1.5 text-xs"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <span>Group local families</span>
                <Switch
                  data-testid="toolbar-group-families-toggle"
                  checked={groupLocalFamilies}
                  onCheckedChange={(on) => setPreview({ groupLocalFamilies: on })}
                />
              </label>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>More surfaces</DropdownMenuLabel>
              {EXTRA_THEMES.map((t) => (
                <DropdownMenuItem key={t.id} onSelect={() => setPreview({ theme: t.id })}>
                  <span className="flex-1">{t.label}</span>
                  {preview.theme === t.id && <Check className="size-3.5" />}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Align</DropdownMenuLabel>
              <div className="flex gap-0.5 px-2 pb-1.5">
                {ALIGNS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <Button
                      key={item.id}
                      size="icon-sm"
                      variant={align === item.id ? "default" : "ghost"}
                      className="size-7"
                      aria-label={ALIGN_LABEL[item.id]}
                      onClick={() => setPreview({ align: item.id })}
                    >
                      <Icon />
                    </Button>
                  );
                })}
              </div>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Sort</DropdownMenuLabel>
              {SORTS.map((id) => (
                <DropdownMenuItem key={id} onSelect={() => setPreview({ sort: id })}>
                  <span className="flex-1">{SORT_LABEL[id]}</span>
                  {sort === id && <Check className="size-3.5" />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <HelpTip label="Grid view">
            <Button
              size="icon-sm"
              variant={preview.view === "grid" ? "secondary" : "ghost"}
              className="size-7"
              aria-label="Grid view"
              onClick={() => setPreview({ view: "grid" })}
            >
              <LayoutGrid />
            </Button>
          </HelpTip>
          <HelpTip label="List view">
            <Button
              size="icon-sm"
              variant={preview.view === "list" ? "secondary" : "ghost"}
              className="size-7"
              aria-label="List view"
              onClick={() => setPreview({ view: "list" })}
            >
              <List />
            </Button>
          </HelpTip>
        </div>
      </div>
      <SearchChips />
    </div>
  );
}
