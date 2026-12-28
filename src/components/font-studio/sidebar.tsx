import {
  Asterisk,
  Barcode,
  BookOpen,
  Brush,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  Code2,
  Cpu,
  Crown,
  BadgeCheck,
  Briefcase,
  CircleHelp,
  Eye,
  Feather,
  FoldHorizontal,
  Gem,
  Gift,
  Globe,
  Grid2x2,
  Heart,
  Languages,
  Library,
  Link2,
  Music,
  Newspaper,
  Palette,
  PenLine,
  PenTool,
  Power,
  Puzzle,
  Radio,
  RectangleHorizontal,
  RefreshCw,
  Search,
  Shapes,
  Sigma,
  Signature,
  Smile,
  Heading,
  Square,
  Tag,
  Terminal,
  Type,
  User,
  Monitor,
  FolderOpen,
} from "lucide-react";
import { useDeferredValue, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { LibraryGroups } from "./folder-tree";
import { GfontsActivateMenuItem, LibraryActivateMenuItem, ActivatedDeactivateMenuItem } from "./activate-toggle";
import { SidebarRow } from "./sidebar-row";
import { HelpTip } from "./help-tip";
import { GOOGLE_DIRECTORY, isVariableCatalogFamily } from "@/lib/fonts/catalog";
import { getCatalogSyncState, subscribeCatalogSync, syncFontCatalog } from "@/lib/fonts/google-api";
import { fontLicense } from "@/lib/fonts/license";
import { openMetadataLookupPreview } from "./metadata-lookup-dialog";
import {
  hasFieldCorrection,
  METADATA_LOOKUP_GUIDE_TIP,
  resolveFontsWithCorrections,
} from "@/lib/fonts/metadata-lookup";
import { UNTRUSTED_FONT_SOURCES } from "@/lib/fonts/style-tags";
import { filterLibrary, poolForScope, tagsFor, useFontStore, visibleSettledFamilies } from "@/lib/fonts/store";
import { openSystemFontsFolder } from "@/lib/fonts/system-fonts";
import type { FontCategory, FontLicense, FontRecord, LibraryFacet, LibraryScope } from "@/lib/fonts/types";
import { CATEGORY_LABEL, CATEGORY_ORDER, LICENSE_LABEL, TAG_ORDER } from "@/lib/fonts/types";
import { cn } from "@/lib/utils";

const CATEGORY_ICON: Record<FontCategory, typeof Type> = {
  sans: Type,
  serif: BookOpen,
  display: Heading,
  handwriting: PenTool,
  mono: Code2,
  icons: Shapes,
  other: Puzzle,
};

const TAG_ICON: Record<string, typeof Tag> = {
  geometric: Shapes,
  humanist: Feather,
  grotesque: Square,
  "neo-grotesque": Square,
  editorial: Newspaper,
  condensed: FoldHorizontal,
  slab: RectangleHorizontal,
  didone: Gem,
  rounded: Circle,
  coding: Terminal,
  script: Signature,
  handwritten: PenLine,
  brush: Brush,
  blackletter: Crown,
  pixel: Grid2x2,
  retro: Radio,
  technical: Cpu,
  accessible: Eye,
  noto: Globe,
  emoji: Smile,
  color: Palette,
  symbols: Asterisk,
  ligatures: Link2,
  arabic: Languages,
  hebrew: Languages,
  thai: Languages,
  cjk: Languages,
  indic: Languages,
  cyrillic: Languages,
  greek: Languages,
  barcode: Barcode,
  math: Sigma,
  music: Music,
};

function renderTagIcon(tag: string) {
  const Icon = TAG_ICON[tag] ?? Tag;
  return <Icon className="size-3 shrink-0" />;
}

const LICENSE_NAV: { id: FontLicense; icon: typeof Library }[] = [
  { id: "free", icon: BadgeCheck },
  { id: "freeware", icon: Gift },
  { id: "personal", icon: User },
  { id: "commercial", icon: Briefcase },
  { id: "unknown", icon: CircleHelp },
];

const EMPTY_IDS: string[] = [];

function tallyFonts(
  list: FontRecord[],
  customTags: Record<string, string[]>,
  opts: { wantLicense?: boolean; wantTags?: boolean } = {},
) {
  const { wantLicense = true, wantTags = true } = opts;
  const license = { free: 0, freeware: 0, personal: 0, commercial: 0, unknown: 0 };
  const category = { sans: 0, serif: 0, display: 0, handwriting: 0, mono: 0, other: 0, icons: 0 };
  const tags = new Map<string, number>();
  let variable = 0;
  let italic = 0;
  for (const font of list) {
    if (wantLicense) license[fontLicense(font)] += 1;
    category[font.category] += 1;
    if (isVariableCatalogFamily(font)) variable += 1;
    if (font.italic) italic += 1;
    if (wantTags) {
      for (const tag of tagsFor(font, customTags)) {
        const key = tag.trim().toLowerCase();
        if (!key) continue;
        tags.set(key, (tags.get(key) ?? 0) + 1);
      }
    }
  }
  return { license, category, tags, variable, italic };
}

const STYLE_TIP =
  "Seven style categories: Sans Serif, Serif, Display, Handwriting, Monospace, Other, Icons. Category names are not tags. Uploads use the file name first. Dummy PANOSE from free-font sites is ignored: " +
  (UNTRUSTED_FONT_SOURCES ?? []).join(", ") +
  ".";

const LICENSE_TIP =
  "Open (OFL, Apache, UFL, MIT, CC0, Unlicense), Freeware, Personal, Commercial, or Unknown. Read from the font’s license name/URL (OpenType name IDs 13–14), then the file path. Dafont-style packs are personal-use until you confirm. Not legal advice — override in the inspector.";

const TAGS_TIP = `Canonical tags: ${TAG_ORDER.join(", ")}. Sourced from official Google Fonts typographic metadata for catalog fonts, and inferred for local files from family name + valid OS/2 tables (dummy PANOSE from free-font sites is ignored). Add your own in the inspector.`;

function SidebarHint({
  label,
  icon,
  ariaLabel,
}: {
  label: string;
  icon: ReactNode;
  ariaLabel: string;
}) {
  return (
    <HelpTip label={label} side="right" wide>
      <button
        type="button"
        className="inline-flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-secondary hover:text-foreground"
        aria-label={ariaLabel}
      >
        {icon}
      </button>
    </HelpTip>
  );
}

function relativeSync(at: number) {
  const sec = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (sec < 45) return "just now";
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 48) return `${hr}h ago`;
  return `${Math.round(hr / 24)}d ago`;
}

function ProviderRefresh() {
  const { busy, syncedAt } = useSyncExternalStore(subscribeCatalogSync, getCatalogSyncState, getCatalogSyncState);
  const label = busy
    ? "Updating Google Fonts…"
    : syncedAt
      ? `Check Google Fonts for catalog or CDN file updates and check the latest GitHub app release. Last updated ${relativeSync(syncedAt)}. Prompts before downloading updated font files.`
      : "Check Google Fonts for catalog or CDN file updates and check whether a newer app release is on GitHub. Prompts before downloading updated font files.";
  return (
    <HelpTip label={label} side="right" wide>
      <button
        type="button"
        className="inline-flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-40"
        aria-label="Refresh catalogs"
        disabled={busy}
        onClick={() => void syncFontCatalog({ force: true, notify: true })}
      >
        <RefreshCw className={cn("size-3", busy && "animate-spin motion-reduce:animate-none")} />
      </button>
    </HelpTip>
  );
}

export function Sidebar({
  onNewCollection,
  className,
}: {
  onNewCollection: () => void;
  className?: string;
}) {
  const scope = useFontStore((s) => s.scope);
  const setScope = useFontStore((s) => s.setScope);
  const facet = useFontStore((s) => s.facet);
  const setFacet = useFontStore((s) => s.setFacet);
  const favoriteCount = useFontStore((s) => s.favorites.length);
  const recentCount = useFontStore((s) => s.recentIds.length);
  const recentIds = useFontStore((s) => s.recentIds);
  const activated = useFontStore((s) => s.activated);
  const settledFamilies = useFontStore((s) => s.settledFamilies);
  const diskFamilySet = useFontStore((s) => s.diskFamilySet);
  const sessionSettledSet = useFontStore((s) => s.sessionSettledSet);
  const query = useFontStore((s) => s.query);
  const setQuery = useFontStore((s) => s.setQuery);
  const settledList = useMemo(
    () => visibleSettledFamilies(settledFamilies, diskFamilySet, sessionSettledSet),
    [settledFamilies, diskFamilySet, sessionSettledSet],
  );
  const settledCount = settledList.length;
  const settledSummary = settledList.length
    ? `Settled (${settledList.length}): ${settledList.slice(0, 8).join(", ")}${settledList.length > 8 ? ` +${settledList.length - 8} more` : ""} — click to filter`
    : "No settled (Add=0) families";
  const diskCount = useFontStore((s) => s.diskFamilies.length);
  const favorites = useFontStore((s) => s.favorites);
  const collections = useFontStore((s) => s.collections);
  const customTags = useFontStore((s) => s.customTags);
  const deferredQuery = useDeferredValue(query);
  const [styleOpen, setStyleOpen] = useState(true);
  const [licenseOpen, setLicenseOpen] = useState(false);
  const [tagsOpen, setTagsOpen] = useState(false);
  const rawLocalFonts = useFontStore((s) => s.localFonts);
  const metadataCorrections = useFontStore((s) => s.metadataCorrections);
  const useCorrectedMetadata = useFontStore((s) => s.useCorrectedMetadata);
  const onlyCorrectedMetadata = useFontStore((s) => s.onlyCorrectedMetadata);
  const setUseCorrectedMetadata = useFontStore((s) => s.setUseCorrectedMetadata);
  const setOnlyCorrectedMetadata = useFontStore((s) => s.setOnlyCorrectedMetadata);
  const googleFonts = useFontStore((s) => s.googleFonts);
  const systemFonts = useFontStore((s) => s.systemFonts);
  const systemCount = systemFonts.length;
  const correctedCount = useMemo(
    () => rawLocalFonts.filter((f) => hasFieldCorrection(metadataCorrections[f.id], f)).length,
    [rawLocalFonts, metadataCorrections],
  );
  const localFonts = useMemo(
    () => resolveFontsWithCorrections(rawLocalFonts, metadataCorrections, useCorrectedMetadata),
    [rawLocalFonts, metadataCorrections, useCorrectedMetadata],
  );
  // Activated scope/badge = live activated[] only (never pendingActivate, never freeze).
  const liveIds = scope === "activated" ? activated : EMPTY_IDS;
  const providerCounts = useMemo(() => {
    return { gfonts: googleFonts.length || GOOGLE_DIRECTORY.size };
  }, [googleFonts]);
  const facetCounts = useMemo(() => {
    const skipLocals = scope === "gfonts" || scope === "google" || scope === "system";
    const pool = poolForScope(scope, skipLocals ? [] : localFonts, googleFonts, systemFonts, liveIds);
    const rawById = new Map(rawLocalFonts.map((f) => [f.id, f] as const));
    let scoped = filterLibrary(pool, scope, deferredQuery, favorites, liveIds, collections, customTags, "", recentIds);
    let viewed = facet
      ? filterLibrary(pool, scope, deferredQuery, favorites, liveIds, collections, customTags, facet, recentIds)
      : scoped;
    if (onlyCorrectedMetadata) {
      scoped = scoped.filter((f) => hasFieldCorrection(metadataCorrections[f.id], rawById.get(f.id) ?? f));
      viewed = viewed.filter((f) => hasFieldCorrection(metadataCorrections[f.id], rawById.get(f.id) ?? f));
    }
    const current = tallyFonts(viewed, customTags);
    const licenses = facet.startsWith("license:")
      ? tallyFonts(scoped, customTags, { wantLicense: true, wantTags: false })
      : current;
    const styles = facet.startsWith("category:")
      ? tallyFonts(scoped, customTags, { wantLicense: false, wantTags: false })
      : current;
    const tagged = facet.startsWith("tag:")
      ? tallyFonts(scoped, customTags, { wantLicense: false, wantTags: true })
      : current;
    return {
      license: licenses.license,
      category: styles.category,
      tags: tagged.tags,
      variable: current.variable,
      italic: current.italic,
    };
  }, [
    rawLocalFonts,
    localFonts,
    googleFonts,
    systemFonts,
    scope,
    deferredQuery,
    facet,
    favorites,
    liveIds,
    collections,
    customTags,
    recentIds,
    onlyCorrectedMetadata,
    metadataCorrections,
  ]);
  const counts = {
    ...facetCounts,
    ...providerCounts,
    activated: activated.length,
  };

  function go(next: LibraryScope) {
    setScope(next);
  }

  function goFacet(next: LibraryFacet) {
    setFacet(next);
  }

  return (
    <aside className={cn("flex h-full min-w-0 flex-col overflow-hidden bg-card", className)}>
      <div className="sidebar-nav fm-sidebar-nav min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain pl-2 pr-2">
        <div className="min-w-0 space-y-4">
          <section>
            <p className="mb-0.5 px-2.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Library
            </p>
            <SidebarRow
              active={scope === "all"}
              onClick={() => go("all")}
              icon={<Library className="size-4 shrink-0" />}
              label="All typefaces"
              count={googleFonts.length + localFonts.length}
              mainProps={{ "aria-label": "All typefaces" }}
              menu={<LibraryActivateMenuItem />}
            />
            <SidebarRow
              active={scope === "activated"}
              onClick={() => go("activated")}
              icon={<Power className="size-4 shrink-0" />}
              label="Activated"
              count={counts.activated}
              mainProps={{
                "aria-label": "Activated",
                title: `Live ${counts.activated.toLocaleString()} · Settled ${settledCount.toLocaleString()} · Google ${counts.gfonts.toLocaleString()} · On disk ${diskCount.toLocaleString()}`,
              }}
              menu={<ActivatedDeactivateMenuItem />}
            />
            <p className="px-2.5 pb-1 text-[10px] tabular-nums text-muted-foreground">
              Live {counts.activated.toLocaleString()} ·{" "}
              {settledCount > 0 ? (
                <button
                  type="button"
                  data-testid="sidebar-settled-btn"
                  title={settledSummary}
                  className="underline decoration-dotted underline-offset-2 hover:text-foreground"
                  onClick={() => {
                    setScope("all");
                    setFacet("");
                    setQuery("status:settled");
                  }}
                >
                  Settled {settledCount.toLocaleString()}
                </button>
              ) : (
                <span>Settled 0</span>
              )}{" "}
              · Google {counts.gfonts.toLocaleString()} · Disk {diskCount.toLocaleString()}
            </p>
            <SidebarRow
              active={scope === "favorites"}
              onClick={() => go("favorites")}
              icon={<Heart className="size-4 shrink-0" />}
              label="Favorites"
              count={favoriteCount}
              mainProps={{ "aria-label": "Favorites" }}
            />
            <SidebarRow
              active={scope === "recent"}
              onClick={() => go("recent")}
              icon={<Clock className="size-4 shrink-0" />}
              label="Recent"
              count={recentCount}
              mainProps={{ "aria-label": "Recent" }}
            />
            <SidebarRow
              active={scope === "system"}
              onClick={() => go("system")}
              icon={<Monitor className="size-4 shrink-0" />}
              label="System"
              count={systemCount}
              menu={
                <DropdownMenuItem
                  onSelect={() => {
                    void openSystemFontsFolder();
                  }}
                >
                  <FolderOpen className="size-3.5" />
                  Open Fonts folder
                </DropdownMenuItem>
              }
              mainProps={{
                "aria-label": "System",
                title: "Fonts already installed on this computer. View only. ··· opens C:\\Windows\\Fonts.",
              }}
            />
          </section>

          <section>
            <p className="mb-0.5 flex items-center gap-1 px-2.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Provider
              <ProviderRefresh />
            </p>
            <SidebarRow
              active={scope === "gfonts"}
              onClick={() => go("gfonts")}
              icon={<Globe className="size-4 shrink-0" />}
              label="Google Fonts"
              count={counts.gfonts}
              mainProps={{ "aria-label": "Google Fonts" }}
              menu={<GfontsActivateMenuItem />}
            />
            <SidebarRow
              active={scope === "uploaded"}
              onClick={() => go("uploaded")}
              icon={<FolderOpen className="size-4 shrink-0" />}
              label="Local Files"
              count={localFonts.length}
              mainProps={{ "aria-label": "Local Files" }}
            />
            {localFonts.length > 0 ? (
              <div className="mt-2 space-y-1.5 rounded-md border border-border/60 bg-secondary/40 px-2.5 py-2">
                <div className="flex items-center justify-between gap-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  <span>Metadata</span>
                  <SidebarHint
                    label={METADATA_LOOKUP_GUIDE_TIP}
                    ariaLabel="About non-destructive metadata lookup and untrusted font sources"
                    icon={<CircleHelp className="size-3" />}
                  />
                </div>
                <button
                  type="button"
                  data-testid="sidebar-lookup-metadata-btn"
                  onClick={() => openMetadataLookupPreview({ title: "Lookup all local metadata" })}
                  className="flex h-7 w-full items-center justify-center gap-1.5 rounded bg-secondary px-2 text-xs font-medium text-foreground transition-colors hover:bg-accent"
                >
                  <Search className="size-3 shrink-0" />
                  <span>Lookup all local</span>
                </button>
                <label
                  className="flex h-7 cursor-pointer items-center justify-between gap-2 text-xs text-foreground"
                  title="Overlay non-destructive metadata corrections in library views (toggle OFF to show 100% original parsed metadata)"
                >
                  <span className="truncate">
                    Use corrected
                    {correctedCount > 0 ? (
                      <span className="ml-1 tabular-nums text-[10px] text-muted-foreground">
                        ({correctedCount.toLocaleString()})
                      </span>
                    ) : null}
                  </span>
                  <Switch
                    data-testid="sidebar-use-corrected-switch"
                    checked={useCorrectedMetadata}
                    onCheckedChange={setUseCorrectedMetadata}
                  />
                </label>
                {correctedCount > 0 ? (
                  <button
                    type="button"
                    data-testid="sidebar-only-corrected-btn"
                    aria-pressed={onlyCorrectedMetadata}
                    onClick={() => setOnlyCorrectedMetadata(!onlyCorrectedMetadata)}
                    className={cn(
                      "flex h-7 w-full items-center justify-between gap-2 rounded px-2 text-xs transition-colors",
                      onlyCorrectedMetadata
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:bg-accent hover:text-foreground",
                    )}
                  >
                    <span className="truncate">Only corrected</span>
                    <span className="tabular-nums text-[11px]">{correctedCount.toLocaleString()}</span>
                  </button>
                ) : null}
              </div>
            ) : null}
          </section>

          <LibraryGroups onNewCollection={onNewCollection} />

          {CATEGORY_ORDER.some((category) => counts.category[category] > 0) ? (
            <section>
              <div className="mb-0.5 flex items-center gap-1 px-2.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                <button
                  type="button"
                  className="inline-flex flex-1 items-center gap-1 text-left hover:text-foreground"
                  aria-expanded={styleOpen || facet.startsWith("category:")}
                  onClick={() => setStyleOpen((v) => !v)}
                >
                  {styleOpen || facet.startsWith("category:") ? (
                    <ChevronDown className="size-3 shrink-0" />
                  ) : (
                    <ChevronRight className="size-3 shrink-0" />
                  )}
                  Style
                </button>
                <SidebarHint label={STYLE_TIP} ariaLabel="About style classification" icon={<CircleHelp className="size-3" />} />
              </div>
              {styleOpen || facet.startsWith("category:")
                ? CATEGORY_ORDER.filter((category) => counts.category[category] > 0).map((category) => {
                    const CategoryIcon = CATEGORY_ICON[category] ?? Type;
                    return (
                      <SidebarRow
                        key={category}
                        active={facet === `category:${category}`}
                        onClick={() => goFacet(`category:${category}`)}
                        icon={<CategoryIcon className="size-4 shrink-0" />}
                        label={CATEGORY_LABEL[category]}
                        count={counts.category[category]}
                        mainProps={{ "aria-label": CATEGORY_LABEL[category] }}
                      />
                    );
                  })
                : null}
            </section>
          ) : null}

          {LICENSE_NAV.some((item) => counts.license[item.id] > 0) ? (
            <section>
              <div className="mb-0.5 flex items-center gap-1 px-2.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                <button
                  type="button"
                  className="inline-flex flex-1 items-center gap-1 text-left hover:text-foreground"
                  aria-expanded={licenseOpen || facet.startsWith("license:")}
                  onClick={() => setLicenseOpen((v) => !v)}
                >
                  {licenseOpen || facet.startsWith("license:") ? (
                    <ChevronDown className="size-3 shrink-0" />
                  ) : (
                    <ChevronRight className="size-3 shrink-0" />
                  )}
                  License
                </button>
                <SidebarHint label={LICENSE_TIP} ariaLabel="About inferred licenses" icon={<CircleHelp className="size-3" />} />
              </div>
              {licenseOpen || facet.startsWith("license:")
                ? LICENSE_NAV.filter((item) => counts.license[item.id] > 0).map((item) => (
                    <SidebarRow
                      key={item.id}
                      active={facet === `license:${item.id}`}
                      onClick={() => goFacet(`license:${item.id}`)}
                      icon={<item.icon className="size-4 shrink-0" />}
                      label={LICENSE_LABEL[item.id]}
                      count={counts.license[item.id]}
                      mainProps={{ "aria-label": LICENSE_LABEL[item.id] }}
                    />
                  ))
                : null}
            </section>
          ) : null}

          {counts.tags.size > 0 ? (
            <section>
              <div className="mb-0.5 flex items-center gap-1 px-2.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                <button
                  type="button"
                  className="inline-flex flex-1 items-center gap-1 text-left hover:text-foreground"
                  aria-expanded={tagsOpen || facet.startsWith("tag:")}
                  onClick={() => setTagsOpen((v) => !v)}
                >
                  {tagsOpen || facet.startsWith("tag:") ? (
                    <ChevronDown className="size-3 shrink-0" />
                  ) : (
                    <ChevronRight className="size-3 shrink-0" />
                  )}
                  Tags
                  <span className="ml-auto text-[10px] tabular-nums opacity-70">{counts.tags.size}</span>
                </button>
                <SidebarHint label={TAGS_TIP} ariaLabel="About inferred tags" icon={<CircleHelp className="size-3" />} />
              </div>
              {tagsOpen || facet.startsWith("tag:") ? (
                <div className="flex flex-wrap gap-1 px-1.5 pb-8">
                  {TAG_ORDER.filter((tag) => (counts.tags.get(tag) ?? 0) > 0).map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => goFacet(`tag:${tag}`)}
                      className={cn(
                        "inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-xs transition-colors duration-150",
                        facet === `tag:${tag}`
                          ? "bg-primary text-primary-foreground"
                          : "bg-secondary text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {renderTagIcon(tag)}
                      {tag}
                      <span className="tabular-nums opacity-70">{counts.tags.get(tag)}</span>
                    </button>
                  ))}
                  {Array.from(counts.tags.keys())
                    .filter((tag) => !(TAG_ORDER as readonly string[]).includes(tag))
                    .sort((a, b) => a.localeCompare(b))
                    .map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => goFacet(`tag:${tag}`)}
                        className={cn(
                          "inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-xs transition-colors duration-150",
                          facet === `tag:${tag}`
                            ? "bg-primary text-primary-foreground"
                            : "bg-secondary text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {renderTagIcon(tag)}
                        {tag}
                        <span className="tabular-nums opacity-70">{counts.tags.get(tag)}</span>
                      </button>
                    ))}
                </div>
              ) : null}
            </section>
          ) : null}
        </div>
      </div>
    </aside>
  );
}
