// The timeline: month sections over the whole library, a sticky month header, the
// year axis on the right, and a virtualised list that only builds the rows near the
// viewport. Layout math lives in timeline.ts; this file is the view and paging.

import {
  computed,
  effect,
  Image,
  keymap,
  openUrl,
  Scroll,
  signal,
  Text,
  Video,
  View,
  type ScrollRef,
  type VideoRef,
} from "nsh";
import { Input } from "nsh/base";
import { Button } from "@/components/ui/button";
import { exifLine } from "./exif";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClearCacheIcon,
  DensityLarge,
  DensityMedium,
  DensitySmall,
  Glyph,
  IconButton,
  Pause,
  Play,
  Search,
  VolumeOff,
  VolumeOn,
  X,
} from "./icons";
import { FONT_SANS, type } from "./typography";
import {
  dayLabel,
  dayStart,
  folderAncestors,
  folderLeaf,
  hasConditions,
  isKeywordMode,
  NO_FILTER,
  type FacetNode,
  type FolderNode,
  type PhotoFilter,
  type TagNode,
} from "./filter";
import {
  FOLDER_ROOT,
  folderCountText,
  folderNamed,
  sortFolders,
  visibleTreeRows,
} from "./foldertree";
import {
  DENSITY_TILE,
  itemAtRow,
  restoreRow,
  type Density,
  type RememberedView,
  type RememberStore,
} from "./remember";
import { datedOf, identityOf, mergeFrom, structureFrom, type MonthStore, type MonthStructure } from "./months";
import { formatCount, messageOf, startedAt } from "./shared";
import { originalUrl, SessionExpiredError, SynologyPhotos, thumbUrl, type PhotoItem, type ThumbSize } from "./synology";
import type { ThumbService } from "./thumbs";
import {
  bucketsOfItems,
  buildRows,
  clamp01,
  firstPhotoRowOfSection,
  monthSections,
  rowAtOffset,
  rowStarts,
  sectionAtRatio,
  yearSpans,
  type TimelineRow,
  type TimelineSection,
} from "./timeline";
import type { MonthBucket } from "./synology";

const PAD = 16;
const GAP = 8;
const MAX_COLUMNS = 10;
const STICKY_HEIGHT = 30;
const HEADER_HEIGHT = 34;
/** Rows kept loaded beyond the viewport, above and below. */
const OVERSCAN_ROWS = 3;

/** A length as the grid badge and the player show it: `7:03`, `1:02:03`. */
function durationText(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}`
    : `${minutes}:${rest}`;
}

/** A video's length in seconds, from the row's `video_meta.duration` (ms). */
function lengthOf(item: PhotoItem): number {
  return item.durationMs === undefined ? 0 : item.durationMs / 1000;
}

/** One cell: the photo, or a placeholder while its page is on the way. */
function Tile(props: {
  item: PhotoItem | undefined;
  index: number;
  /** The tile's image source: an object URL from the cache, or "" while loading. */
  src: string;
  onOpen: (index: number) => void;
  onFirstImage: () => void;
}) {
  const item = props.item;
  if (item === undefined) {
    return (
      <View testID="tile-placeholder" class="bg-muted" style={{ flex: 1, height: "100%", borderRadius: 6, opacity: 0.6 }} />
    );
  }
  return (
    <View
      testID="tile"
      role="button"
      accessibilityLabel={item.filename}
      onPress={() => props.onOpen(props.index)}
      class="bg-muted"
      style={{ flex: 1, height: "100%", borderRadius: 6, overflow: "hidden" }}
      hoverStyle={{ opacity: 0.82 }}
      activeStyle={{ opacity: 0.7 }}
    >
      <If when={props.src !== ""}>
        <Image
          testID="tile-image"
          src={props.src}
          fadeDuration={120}
          onLoad={props.onFirstImage}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      </If>
      <If when={props.src === ""}>
        <View testID="tile-loading" style={{ flex: 1, height: "100%", opacity: 0.35 }} class="bg-muted" />
      </If>
      {/* Photos have no badge: only a video row carries a length. */}
      <If when={item.type === "video"}>
        <View
          testID="tile-duration"
          style={{
            position: "absolute",
            top: 6,
            right: 6,
            paddingHorizontal: 5,
            paddingVertical: 1,
            borderRadius: 4,
            backgroundColor: "rgba(0, 0, 0, 0.62)",
          }}
        >
          <Text class="text-on-media" style={type("muted")}>
            {item.durationMs === undefined ? "视频" : durationText(lengthOf(item))}
          </Text>
        </View>
      </If>
    </View>
  );
}

/** The timeline and the fullscreen viewer, over an already signed-in client. */
export function Library(props: {
  client: () => SynologyPhotos;
  /** Changes when a new session starts, so the timeline loads again. */
  epoch: () => number;
  onSessionExpired: () => void;
  /** Where density, filter and the top photo are kept between runs. */
  remember?: RememberStore;
  /** Sign out: clear the session and go back to the password step. */
  onLogout?: () => void;
  /** The thumbnail cache in front of the grid. */
  thumbs?: ThumbService;
  /** The month structure the last run wrote, so a cold start does not count again. */
  months?: MonthStore;
}) {
  const sections = signal<TimelineSection[]>([]);
  const rows = signal<TimelineRow[]>([]);
  const starts = signal<number[]>([]);
  const total = signal(0);
  const pages = signal<Record<number, PhotoItem[]>>({});
  const loading = signal(false);
  const errorText = signal("");
  const sticky = signal("");
  const axisPreview = signal("");
  const viewer = signal<number | null>(null);
  const filter = signal<PhotoFilter>(NO_FILTER);
  const keywordDraft = signal("");
  const fromDraft = signal("");
  const toDraft = signal("");
  /** A keyword request is on the wire (the NAS takes 2–5 s for one). */
  const searching = signal(false);
  const tags = signal<TagNode[]>([]);
  const panel = signal<"none" | "folder" | "tags" | "camera" | "lens" | "type">("none");
  // The camera / lens / type facets; options carry no counts, so each one is
  // counted once per session (`facetCounts`) with its own count_with_filter.
  const cameras = signal<FacetNode[]>([]);
  const lenses = signal<FacetNode[]>([]);
  const types = signal<FacetNode[]>([]);
  const facetCounts = signal<Record<string, number>>({});
  const facetError = signal("");
  // The folder tree: one level per request, the counts counted per node, because
  // the NAS sends neither children in bulk nor an item_count (api-probe.md §9).
  const treeChildren = signal<Record<number, FolderNode[]>>({});
  const treeExpanded = signal<number[]>([]);
  const treeCounts = signal<Record<number, number | null>>({});
  const treeErrors = signal<Record<number, string>>({});
  const treeBusy = signal<number[]>([]);
  const treeRootError = signal("");
  /** The selected folder's path; kept so the chip can name it before the tree is open. */
  const folderPath = signal("");
  const density = signal<Density>("medium");
  const exifFields = signal<Record<string, string>>({});
  const originalError = signal("");
  // The lightbox's video: playback is a `paused` prop on the platform's Video
  // (no play() command), so the app owns the state and the platform follows it.
  const videoPlaying = signal(false);
  const videoPosition = signal(0);
  const videoLength = signal(0);
  const videoVolume = signal(0.8);
  const videoError = signal("");
  const cacheNotice = signal("");
  /** Bumped by the cache when a tile's bytes arrive, so the grid redraws. */
  const thumbTick = signal(0);
  const keywordMode = computed(() => isKeywordMode(filter()));
  let keywordTimer: ReturnType<typeof setTimeout> | undefined;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  /** The photo the grid must keep at the top across a density change. */
  let pendingAnchor: number | null = null;
  /** The lightbox's player, for `seek` (its only command). */
  let videoRef: VideoRef | null = null;
  /** The index the video state belongs to, so paging resets it once. */
  let videoFor: number | null = null;
  /** The first load runs before the NAS's months are known: it may paint early. */
  let firstLoadPending = false;
  /** The month structure is read on the first whole-library load; later reloads ask the NAS. */
  let monthsLoaded = false;
  let provisionalPainted = false;
  /** The view a restart asked for, applied once its rows exist. */
  let pendingRestore: RememberedView | null = null;
  /** Folders whose count is on the wire. */
  const counting = new Set<number>();
  /** Facet options whose count is on the wire. */
  const countingFacets = new Set<string>();
  /** The tree seeds itself once per session, not once per open. */
  let treeSeeded = false;
  const gridWidth = signal(1200);
  const firstThumbAt = signal(0);
  // The grid is its own virtual list: these three say which rows exist right now.
  const viewHeight = signal(0);
  const windowStart = signal(0);

  let scrollRef: ScrollRef | null = null;
  const pendingPages = new Set<number>();
  const segmentHeights = new Map<number, number>();
  let dragSection: TimelineSection | undefined;

  const base = computed(() => props.client().baseUrl);
  const sid = computed(() => props.client().sessionId);
  const pageSize = computed(() => props.client().pageSize);
  const columns = computed(() =>
    Math.max(2, Math.min(MAX_COLUMNS, Math.floor((gridWidth() - 2 * PAD + GAP) / (DENSITY_TILE[density()] + GAP)))),
  );
  const tileSize = computed(() => (gridWidth() - 2 * PAD - (columns() - 1) * GAP) / columns());
  const spans = computed(() => yearSpans(sections(), rows()));
  const contentHeight = computed(() => {
    const all = rows();
    const begins = starts();
    if (all.length === 0) return 0;
    const last = all.length - 1;
    return (begins[last] ?? 0) + rowHeight(all[last]);
  });
  /** The rows drawn now: the viewport plus a few rows over each end. */
  const windowRows = computed(() => {
    const all = rows();
    const begins = starts();
    if (all.length === 0) return [];
    const first = Math.max(0, Math.min(windowStart(), all.length - 1));
    const top = begins[first] ?? 0;
    const viewport = viewHeight() > 0 ? viewHeight() : tileSize() * 5;
    const bottom = top + viewport + OVERSCAN_ROWS * (tileSize() + GAP);
    const last = Math.min(all.length - 1, rowAtOffset(begins, bottom));
    const out: Array<{ row: TimelineRow; index: number }> = [];
    for (let index = first; index <= last; index++) {
      const row = all[index];
      if (row !== undefined) out.push({ row, index });
    }
    return out;
  });
  const loadedCount = computed(() => {
    const loaded = pages();
    let count = 0;
    for (const key of Object.keys(loaded)) count += loaded[Number(key)]?.length ?? 0;
    return count;
  });
  const open = computed(() => viewer() !== null);
  const countLabel = computed(() => {
    if (searching()) return "搜索中…";
    // A folder (or a filter) with nothing in it is not still loading.
    if (total() === 0) return loading() ? "载入中…" : "0 张";
    const loaded = loadedCount();
    if (loaded === 0) return `${formatCount(total())} 张`;
    return `${formatCount(loaded)} / ${formatCount(total())} 张`;
  });

  /** Where the drawn window starts and how much content is left under it. */
  const windowTop = computed(() => {
    const first = windowRows()[0];
    return first === undefined ? 0 : (starts()[first.index] ?? 0);
  });
  const windowTail = computed(() => {
    const drawn = windowRows();
    const last = drawn[drawn.length - 1];
    if (last === undefined) return 0;
    const row = rows()[last.index];
    const height = row === undefined ? 0 : rowHeight(row);
    return Math.max(0, contentHeight() - ((starts()[last.index] ?? 0) + height));
  });

  const folderLabel = computed(() => {
    const id = filter().folderId;
    if (id === undefined) return "文件夹";
    if (folderPath() !== "") return `文件夹：${folderPath()}`;
    return `文件夹：${id}`;
  });
  const treeRowsNow = computed(() => visibleTreeRows(treeChildren(), treeExpanded()));

  /** Count cache keys: a lens is counted inside the camera that was chosen. */
  function cameraKey(id: number): string {
    return `camera:${id}`;
  }
  function lensKey(id: number, cameraId?: number): string {
    return `lens:${id}@${cameraId ?? 0}`;
  }
  function typeKey(id: number): string {
    return `type:${id}`;
  }
  function facetCountText(key: string): string {
    const value = facetCounts()[key];
    return value === undefined ? "…" : formatCount(value);
  }
  /** The NAS names the type facet `photo` / `video`; the bar says what people say. */
  function typeName(node: FacetNode): string {
    if (node.id === 0) return "照片";
    if (node.id === 1) return "视频";
    return node.name;
  }

  /** One chip per active condition; each clears only its own. */
  const chips = computed(() => {
    const current = filter();
    const list: { key: string; label: string; clear: () => void }[] = [];
    if (current.from !== undefined || current.to !== undefined) {
      const from = current.from === undefined ? "最早" : dayLabel(current.from);
      const to = current.to === undefined ? "最新" : dayLabel(current.to);
      list.push({
        key: "date",
        label: `${from} … ${to}`,
        clear: () => {
          fromDraft.set("");
          toDraft.set("");
          void reload({ ...filter(), from: undefined, to: undefined });
        },
      });
    }
    if (current.folderId !== undefined) list.push({ key: "folder", label: folderLabel(), clear: clearFolder });
    if (current.cameraId !== undefined) {
      const camera = cameras().find((entry) => entry.id === current.cameraId);
      list.push({
        key: "camera",
        label: `相机：${camera === undefined ? current.cameraId : camera.name}`,
        clear: () => {
          if (current.cameraId !== undefined) selectCamera(current.cameraId);
        },
      });
    }
    if (current.lensId !== undefined) {
      const lens = lenses().find((entry) => entry.id === current.lensId);
      list.push({
        key: "lens",
        label: `镜头：${lens === undefined ? current.lensId : lens.name}`,
        clear: () => {
          if (current.lensId !== undefined) selectLens(current.lensId);
        },
      });
    }
    if (current.itemType !== undefined) {
      const type = types().find((entry) => entry.id === current.itemType);
      list.push({
        key: "type",
        label: `类型：${type === undefined ? current.itemType : typeName(type)}`,
        clear: () => {
          if (current.itemType !== undefined) selectType(current.itemType);
        },
      });
    }
    if (current.tagIds.length > 0) {
      list.push({
        key: "tags",
        label: `标签 ${current.tagIds.length} 个`,
        clear: () => void reload({ ...filter(), tagIds: [] }),
      });
    }
    return list;
  });

  function rowHeight(row: TimelineRow): number {
    return row.kind === "header" ? HEADER_HEIGHT : tileSize();
  }

  function pageOf(index: number): number {
    return Math.floor(index / pageSize());
  }

  function itemAt(index: number): PhotoItem | undefined {
    if (index < 0 || index >= total()) return undefined;
    return pages()[pageOf(index)]?.[index % pageSize()];
  }

  /** Loads the pages covering items `from`…`to`, one request in flight per page. */
  function ensureItems(from: number, to: number) {
    const keyword = keywordMode() ? filter().keyword.trim() : "";
    const first = pageOf(Math.max(0, from));
    const last = pageOf(Math.min(Math.max(0, total() - 1), Math.max(from, to)));
    for (let page = first; page <= last; page++) {
      if (pages()[page] !== undefined || pendingPages.has(page)) continue;
      pendingPages.add(page);
      void (async () => {
        try {
          const items =
            keyword === ""
              ? await props.client().page(page * pageSize(), pageSize(), filter())
              : await props.client().searchPage(page * pageSize(), pageSize(), keyword);
          pages.update((current) => ({ ...current, [page]: items }));
          if (page === 0) {
            console.log(`[perf] first-page ${Date.now() - startedAt}ms rows=${items.length} total=${total()}`);
          }
        } catch (error) {
          if (error instanceof SessionExpiredError) {
            props.onSessionExpired();
            return;
          }
          errorText.set(messageOf(error));
          console.error(`[synphoneo] 加载失败: ${messageOf(error)}`);
        } finally {
          pendingPages.delete(page);
        }
      })();
    }
  }

  /** Keeps the rows around `row` loaded; the top row also names the sticky header. */
  function touchRow(row: number, setSticky = true) {
    const all = rows();
    if (all.length === 0) return;
    const from = Math.max(0, row - OVERSCAN_ROWS);
    const to = Math.min(all.length - 1, row + OVERSCAN_ROWS);
    let firstItem = Number.MAX_SAFE_INTEGER;
    let lastItem = -1;
    for (let i = from; i <= to; i++) {
      const current = all[i];
      if (current === undefined || current.kind !== "photos" || current.count === 0) continue;
      firstItem = Math.min(firstItem, current.from);
      lastItem = Math.max(lastItem, current.from + current.count - 1);
    }
    if (lastItem >= 0) ensureItems(firstItem, lastItem);

    if (!setSticky) return;
    const section = sections()[all[row]?.section ?? 0];
    if (section !== undefined) sticky.set(section.label);
  }

  function onScroll(event: { offset: { y: number }; size: { height: number } }) {
    const all = rows();
    if (all.length === 0) return;
    if (event.size.height > 0 && event.size.height !== viewHeight()) viewHeight.set(event.size.height);
    const row = rowAtOffset(starts(), event.offset.y);
    if (row !== windowStart()) {
      windowStart.set(row);
      scheduleSave();
    }
    touchRow(row);

    // The next screenful, too: a fast fling should not show placeholders for long.
    const perRow = tileSize() + 8;
    const ahead = Math.ceil(event.size.height / perRow);
    touchRow(Math.min(all.length - 1, row + ahead), false);
  }

  function step(delta: number) {
    const index = viewer();
    if (index === null) return;
    const next = index + delta;
    if (next < 0 || next >= total()) return;
    viewer.set(next);
    ensureItems(next - 2, next + 2);

    // The neighbours go through the cache too: a revisit asks the NAS for nothing.
    const neighbours: PhotoItem[] = [];
    for (const look of [next + 1, next - 1]) {
      const item = itemAt(look);
      if (item !== undefined) neighbours.push(item);
    }
    props.thumbs?.want(neighbours, "m");
  }

  function markFirstImage() {
    if (firstThumbAt() !== 0) return;
    const elapsed = Date.now() - startedAt;
    firstThumbAt.set(elapsed);
    console.log(`[perf] first-thumb ${elapsed}ms`);
  }

  /** Axis: `ratio` (0…1 down the bar) → the month it lands on, and the row to show. */
  function axisAt(ratio: number): TimelineSection | undefined {
    return sectionAtRatio(sections(), spans(), ratio);
  }

  function previewRatio(ratio: number) {
    const section = axisAt(ratio);
    if (section === undefined) return;
    dragSection = section;
    axisPreview.set(section.label);
  }

  function commitAxis() {
    const section = dragSection;
    axisPreview.set("");
    if (section === undefined) return;
    const all = rows();
    if (all.length === 0) return;
    const target = firstPhotoRowOfSection(all, sections().indexOf(section));
    const y = starts()[target] ?? 0;
    sticky.set(section.label);
    windowStart.set(target);
    touchRow(target);
    scrollRef?.scrollTo({ y, animated: false });
    console.log(`[timeline] axis → ${section.label}`);
  }

  const viewerLabel = computed(() => {
    const index = viewer();
    if (index === null) return "";
    const item = itemAt(index);
    const count = formatCount(loadedCount());
    return item === undefined ? `${index + 1} / ${count}` : `${index + 1} / ${count} · ${item.filename}`;
  });
  const viewerSrc = computed(() => {
    const index = viewer();
    if (index === null) return "";
    const item = itemAt(index);
    return item === undefined ? "" : thumbSrc(item, item.ready.xl ? "xl" : "m");
  });
  const viewerItem = computed(() => {
    const index = viewer();
    return index === null ? undefined : itemAt(index);
  });
  /** Only a video row plays here; a live photo still opens as its still. */
  const viewerIsVideo = computed(() => viewerItem()?.type === "video");

  /**
   * A tile's source: from the cache when the service has it, else the NAS URL
   * (only when there is no cache at all). Reading `thumbTick` redraws the grid
   * as cached bytes arrive.
   */
  function thumbSrc(item: PhotoItem, size: ThumbSize): string {
    const source = props.thumbs;
    if (source === undefined) return thumbUrl(base(), sid(), item, size);
    thumbTick();
    return source.url(item, size);
  }

  /** Every loaded photo in these rows, in grid order. */
  function itemsOfRows(entries: Array<{ row: TimelineRow }>): PhotoItem[] {
    const items: PhotoItem[] = [];
    for (const entry of entries) {
      if (entry.row.kind !== "photos") continue;
      for (let at = entry.row.from; at < entry.row.from + entry.row.count; at++) {
        const item = itemAt(at);
        if (item !== undefined) items.push(item);
      }
    }
    return items;
  }

  /** The rows fully inside the viewport: these are asked for first. */
  function visibleRows(): Array<{ row: TimelineRow; index: number }> {
    const all = rows();
    const begins = starts();
    if (all.length === 0) return [];
    const first = Math.max(0, Math.min(windowStart(), all.length - 1));
    const viewport = viewHeight() > 0 ? viewHeight() : tileSize() * 5;
    const last = Math.min(all.length - 1, rowAtOffset(begins, (begins[first] ?? 0) + viewport));
    return all.slice(first, last + 1).map((row, offset) => ({ row, index: first + offset }));
  }

  /** Everything the window keeps: the viewport plus its overscan. */
  function collectVisible(): PhotoItem[] {
    return itemsOfRows(windowRows());
  }

  async function clearCache() {
    const source = props.thumbs;
    if (source === undefined) return;
    const removed = await source.clear();
    cacheNotice.set(`缓存已清（${removed} 张）`);
    thumbTick.update((n) => n + 1);
    // The screen's tiles went with the cache: fetch them again rather than
    // leaving empty boxes until the user scrolls.
    source.want(collectVisible(), "m");
    setTimeout(() => cacheNotice.set(""), 4000);
    console.log(`[cache] cleared ${removed} entries`);
  }
  /** The pixel size the row reported, for the EXIF line's last field. */
  const viewerSize = computed(() => {
    const index = viewer();
    const item = index === null ? undefined : itemAt(index);
    if (item?.width === undefined || item.height === undefined) return undefined;
    return { width: item.width, height: item.height };
  });

  /** The whole timeline for one filter; a keyword is its own (slow) path. */
  async function reload(next: PhotoFilter) {
    loading.set(true);
    errorText.set("");
    filter.set(next);
    pages.set({});
    sticky.set("");
    windowStart.set(0);
    scrollRef?.scrollTo({ y: 0, animated: false });
    try {
      const client = props.client();
      if (isKeywordMode(next)) {
        // Search.Search has no month buckets and takes seconds: say so first.
        searching.set(true);
        const count = await client.searchCount(next.keyword);
        total.set(count);
        sections.set([
          { key: "search", year: 0, month: 0, count, label: "搜索结果", offset: 0, unknown: false },
        ]);
        sticky.set("搜索结果");
        console.log(`[filter] keyword → ${count} 条 · ${Date.now() - startedAt}ms`);
      } else {
        // The months are what a cold NAS is slow at (7.5 s on 2026-12-08): ask for
        // them and for the first page at the same time, and let the grid draw the
        // photos it has while it waits.
        if (firstLoadPending) ensureItems(0, pageSize() - 1);
        const anchor = rows().length > 0 ? topPhotoIndex() : null;
        const identity = identityOf(client.baseUrl, client.account);
        // The whole library's months, read from the disk the last run wrote: the bar is
        // there at once and the NAS is asked only about what may have changed since.
        const plain = !hasConditions(next) && !isKeywordMode(next);
        const cached = plain && !monthsLoaded ? await loadMonths(identity) : null;
        if (plain) monthsLoaded = true;
        if (cached !== null && cached.months.length > 0) {
          total.set(cached.total);
          applySections(cached.months, Math.max(0, cached.total - datedOf(cached)));
          console.log(
            `[perf] months-cache ${Date.now() - startedAt}ms total=${cached.total} months=${cached.months.length} age=${Math.round((Date.now() - cached.createdAt) / 60000)}m`,
          );
          firstLoadPending = false;
          void verifyMonths(client, cached, next);
        } else {
          const [count, buckets] = await Promise.all([
            client.count(next).then((value) => {
              console.log(`[perf] count ${Date.now() - startedAt}ms=${value}`);
              return value;
            }),
            client.buckets(next).then((value) => {
              console.log(`[perf] months ${Date.now() - startedAt}ms=${value.length}`);
              return value;
            }),
          ]);
          total.set(count);
          const dated = buckets.reduce((sum, bucket) => sum + bucket.count, 0);
          const unknown = Math.max(0, count - dated);
          console.log(
            `[perf] timeline ${Date.now() - startedAt}ms total=${count} months=${buckets.length} undated=${unknown}`,
          );
          applySections(buckets, unknown);
          firstLoadPending = false;
          // Written for the next start; a disk that refuses is not a reason to fail.
          if (plain) {
            void props.months?.save(structureFrom(buckets, count, identity, Date.now())).catch((error: unknown) => {
              console.log(`[months] save failed: ${messageOf(error)}`);
            });
          }
        }
        // What was painted from the provisional months keeps its photo at the top.
        if (anchor !== null) pendingAnchor = anchor;
      }
      ensureItems(0, pageSize() - 1);
    } catch (error) {
      if (error instanceof SessionExpiredError) {
        props.onSessionExpired();
        return;
      }
      errorText.set(messageOf(error));
      console.error(`[synphoneo] 时间线加载失败: ${messageOf(error)}`);
    } finally {
      searching.set(false);
      loading.set(false);
    }
    scheduleSave();
  }

  /** Applies the two date boxes; anything that is not `YYYY-MM-DD` is ignored. */
  function applyDates() {
    const from = dayStart(fromDraft());
    const to = dayStart(toDraft());
    void reload({
      ...filter(),
      from: from === null ? undefined : from,
      to: to === null ? undefined : to,
    });
  }

  /** Typing waits 300 ms, then the search goes out (the input stays responsive). */
  function onKeywordChange(text: string) {
    keywordDraft.set(text);
    // Say "searching" as soon as a word is typed: the request itself waits out the
    // debounce and the NAS takes seconds to answer one.
    searching.set(text.trim() !== "");
    if (keywordTimer !== undefined) clearTimeout(keywordTimer);
    keywordTimer = setTimeout(() => {
      keywordTimer = undefined;
      void reload({ ...filter(), keyword: keywordDraft() });
    }, 300);
  }

  /** The photo at the top of the grid right now (for the density anchor). */
  function topPhotoIndex(): number {
    const all = rows();
    const row = all[windowStart()];
    if (row === undefined) return 0;
    return row.kind === "photos" ? row.from : (sections()[row.section]?.offset ?? 0);
  }

  function saveViewNow() {
    const store = props.remember;
    if (store === undefined) return;
    const all = rows();
    if (all.length === 0) return;
    const anchor = itemAtRow(all, sections(), windowStart());
    void store.save({
      version: 1,
      density: density(),
      filter: {
        ...filter(),
        folderName: filter().folderId !== undefined && folderPath() !== "" ? folderPath() : undefined,
      },
      year: anchor.year,
      month: anchor.month,
      itemIndex: anchor.itemIndex,
    });
  }

  /** Writes are batched: a fling is one save, not one per frame. */
  function scheduleSave() {
    if (props.remember === undefined) return;
    if (saveTimer !== undefined) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = undefined;
      saveViewNow();
    }, 400);
  }

  /** Density keeps the first visible photo at the top, within a row. */
  function setDensity(next: Density) {
    if (density() === next) return;
    pendingAnchor = topPhotoIndex();
    density.set(next);
    scheduleSave();
  }

  /** Keeps the photo at the top anchored across a rebuild. */

  // Opening another item (or closing) starts the player over: paused, at 0.
  effect(() => {
    const index = viewer();
    if (index === videoFor) return;
    videoFor = index;
    const item = viewerItem();
    videoPlaying.set(false);
    videoPosition.set(0);
    videoError.set("");
    videoLength.set(item === undefined || item.type !== "video" ? 0 : lengthOf(item));
  });

  function togglePlay() {
    const item = viewerItem();
    if (item === undefined || item.type !== "video") return;
    // Sent as the `paused` prop: the platform starts or stops there.
    console.log(`[video] ${videoPlaying() ? "pause" : "play"} ${item.filename}`);
    videoPlaying.update((playing) => !playing);
  }

  function seekTo(seconds: number) {
    const length = videoLength();
    const target = Math.max(0, length > 0 ? Math.min(seconds, length) : seconds);
    videoPosition.set(target);
    videoRef?.seek(target);
  }

  async function openOriginal() {
    const index = viewer();
    const item = index === null ? undefined : itemAt(index);
    if (item === undefined) return;
    originalError.set("");
    try {
      const result = await openUrl(originalUrl(base(), sid(), item));
      if (!result.opened) {
        // Never silent: with no app for the URL the user must hear about it.
        originalError.set("打不开原图：系统里没有能打开它的应用");
      }
    } catch (error) {
      originalError.set(`打不开原图：${messageOf(error)}`);
    }
  }

  function clearFilter() {
    keywordDraft.set("");
    fromDraft.set("");
    toDraft.set("");
    folderPath.set("");
    panel.set("none");
    void reload(NO_FILTER);
  }

  /** A folder's number: what selecting it would show (`Browse.Item count`). */
  async function loadTreeCounts(nodes: readonly FolderNode[]) {
    const queue = [...nodes];
    const worker = async () => {
      for (;;) {
        const node = queue.shift();
        if (node === undefined) return;
        if (treeCounts()[node.id] !== undefined || counting.has(node.id)) continue;
        counting.add(node.id);
        try {
          const count = await props.client().folderCount(node.id);
          console.log(`[folders] ${node.name} = ${count}`);
          treeCounts.update((current) => ({ ...current, [node.id]: count }));
        } catch (error) {
          if (error instanceof SessionExpiredError) {
            props.onSessionExpired();
            return;
          }
          treeErrors.update((current) => ({ ...current, [node.id]: messageOf(error) }));
        } finally {
          counting.delete(node.id);
        }
      }
    };
    // Three at a time: a count is cheap on the NAS, but it is still a request.
    await Promise.all([worker(), worker(), worker()]);
  }

  /** One level of the tree, asked for the first time it is opened. */
  async function loadTreeLevel(parentId: number) {
    if (treeChildren()[parentId] !== undefined || treeBusy().includes(parentId)) return;
    treeBusy.update((list) => [...list, parentId]);
    try {
      const list = sortFolders(await props.client().folders(parentId));
      console.log(`[folders] level ${parentId}: ${list.length} folders`);
      treeChildren.update((current) => ({ ...current, [parentId]: list }));
      await loadTreeCounts(list);
    } catch (error) {
      if (error instanceof SessionExpiredError) {
        props.onSessionExpired();
        return;
      }
      const text = messageOf(error);
      console.error(`[folders] ${parentId}: ${text}`);
      if (parentId === FOLDER_ROOT) treeRootError.set(text);
      else treeErrors.update((current) => ({ ...current, [parentId]: text }));
    } finally {
      treeBusy.update((list) => list.filter((id) => id !== parentId));
    }
  }

  /** Opens a node and brings its children in. */
  async function openTreeFolder(id: number) {
    treeExpanded.update((list) => (list.includes(id) ? list : [...list, id]));
    await loadTreeLevel(id);
  }

  function toggleTreeFolder(id: number) {
    if (treeExpanded().includes(id)) treeExpanded.update((list) => list.filter((entry) => entry !== id));
    else void openTreeFolder(id);
  }

  /**
   * First open: the top level, then only the first folder that holds photos — not
   * the whole tree. A remembered folder is opened down to instead.
   */
  async function seedTree() {
    if (treeSeeded) return;
    treeSeeded = true;
    await loadTreeLevel(FOLDER_ROOT);
    const roots = treeChildren()[FOLDER_ROOT] ?? [];
    const remembered = folderPath();
    if (remembered !== "") {
      await revealTreeFolder(remembered);
      return;
    }
    await loadTreeCounts(roots);
    const first = roots.find((node) => (treeCounts()[node.id] ?? 0) > 0);
    if (first !== undefined) void openTreeFolder(first.id);
  }

  /** Expands down a folder path, one level at a time (a restart comes back to it). */
  async function revealTreeFolder(path: string) {
    let parentId = FOLDER_ROOT;
    for (const step of [...folderAncestors(path), path]) {
      await loadTreeLevel(parentId);
      const node = folderNamed(treeChildren()[parentId] ?? [], step);
      if (node === undefined) return;
      treeExpanded.update((list) => (list.includes(node.id) ? list : [...list, node.id]));
      parentId = node.id;
    }
    // The remembered folder itself is open too: its content is what the grid shows.
    await loadTreeLevel(parentId);
  }

  /** Choosing a folder only sets `folderId`: dates, tags and the keyword stay on. */
  function selectFolder(node: FolderNode) {
    folderPath.set(node.name);
    void openTreeFolder(node.id);
    void reload({ ...filter(), folderId: node.id });
  }

  function clearFolder() {
    folderPath.set("");
    void reload({ ...filter(), folderId: undefined });
  }

  /** Anything narrowing besides the folder: an empty grid is then not an empty folder. */
  function hasNonFolderCondition(): boolean {
    const current = filter();
    return (
      current.from !== undefined ||
      current.to !== undefined ||
      current.tagIds.length > 0 ||
      current.cameraId !== undefined ||
      current.lensId !== undefined ||
      current.itemType !== undefined ||
      isKeywordMode(current)
    );
  }

  function toggleTag(id: number) {
    const current = filter().tagIds;
    const next = current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id];
    void reload({ ...filter(), tagIds: next });
  }

  /** The month structure the last run wrote, when it names this NAS and this account. */
  async function loadMonths(identity: string): Promise<MonthStructure | null> {
    const store = props.months;
    if (store === undefined) return null;
    try {
      const cached = await store.load(identity);
      if (cached !== null) {
        console.log(`[months] cache hit: ${cached.months.length} months, ${cached.total} items`);
      }
      return cached;
    } catch (error) {
      // A cache that cannot be read is only a slower start, never an error.
      console.log(`[months] cache unreadable: ${messageOf(error)}`);
      return null;
    }
  }

  /**
   * What the NAS holds from the newest cached month on, asked again in the background:
   * its own count and its day buckets for that range, then merged into the cache. That
   * is a month's worth of work instead of the whole library's, and it catches a photo
   * added today and one removed from this month.
   */
  async function verifyMonths(client: SynologyPhotos, base: MonthStructure, next: PhotoFilter) {
    const newest = base.months[0];
    if (newest === undefined || newest.firstAt <= 0) return;
    const started = Date.now();
    try {
      const range = { ...next, from: newest.firstAt };
      const [rangeTotal, rangeBuckets] = await Promise.all([client.count(range), client.buckets(range)]);
      const merged = mergeFrom(base, rangeBuckets, rangeTotal, newest.firstAt, Date.now());
      const changed =
        merged.total !== base.total ||
        merged.months.length !== base.months.length ||
        merged.months.some(
          (month, index) => month.key !== base.months[index]?.key || month.count !== base.months[index]?.count,
        );
      if (changed) {
        total.set(merged.total);
        applySections(merged.months, Math.max(0, merged.total - datedOf(merged)));
        console.log(
          `[months] merged: ${base.total} → ${merged.total} items, ${base.months.length} → ${merged.months.length} months`,
        );
      }
      await props.months?.save(merged);
      console.log(`[perf] months-check ${Date.now() - started}ms total=${merged.total} changed=${changed}`);
    } catch (error) {
      if (error instanceof SessionExpiredError) {
        props.onSessionExpired();
        return;
      }
      // Offline or refused: the cached months stay on screen and the next start tries again.
      console.log(`[months] check failed: ${messageOf(error)}`);
    }
  }

  /** Sections only; the rows are built in the one effect that knows the columns. */
  function applySections(buckets: readonly MonthBucket[], unknown: number) {
    const nextSections = monthSections(buckets, unknown);
    sections.set(nextSections);
    const first = nextSections[0];
    if (first !== undefined) sticky.set(first.label);
  }

  effect(() => {
    props.epoch();
    sections.set([]);
    rows.set([]);
    starts.set([]);
    pages.set({});
    total.set(0);
    sticky.set("");
    viewer.set(null);
    firstThumbAt.set(0);
    windowStart.set(0);
    filter.set(NO_FILTER);
    keywordDraft.set("");
    fromDraft.set("");
    toDraft.set("");
    firstLoadPending = true;
    monthsLoaded = false;
    provisionalPainted = false;
    treeChildren.set({});
    treeExpanded.set([]);
    treeCounts.set({});
    treeErrors.set({});
    treeRootError.set("");
    counting.clear();
    treeSeeded = false;
    folderPath.set("");
    cameras.set([]);
    lenses.set([]);
    types.set([]);
    facetCounts.set({});
    facetError.set("");
    countingFacets.clear();
    void loadFacets();
    void loadPickerOptions();
    void bootstrap();
  });

  // A cold NAS takes seconds to report the months; the first page is enough to
  // draw. Group its photos by month, paint them, and swap the real sections in
  // when they land — never a blank grid while the NAS thinks.
  effect(() => {
    const first = pages()[0];
    if (!firstLoadPending || provisionalPainted || first === undefined || first.length === 0) return;
    if (keywordMode() || sections().length > 0) return;
    const buckets = bucketsOfItems(first);
    if (buckets.length === 0) return;
    provisionalPainted = true;
    applySections(buckets, 0);
    total.set(Math.max(total(), first.length));
    console.log(`[perf] provisional ${Date.now() - startedAt}ms items=${first.length} months=${buckets.length}`);
  });

  /** First load: come back to the last view when there is one, else to the top. */
  async function bootstrap() {
    const remembered = await props.remember?.load();
    if (remembered === null || remembered === undefined) {
      await reload(NO_FILTER);
      return;
    }
    density.set(remembered.density);
    folderPath.set(remembered.filter.folderName ?? "");
    // A restart inside a folder opens the tree down to it, so the panel is ready.
    if (remembered.filter.folderId !== undefined && remembered.filter.folderName !== undefined) void seedTree();
    keywordDraft.set(remembered.filter.keyword);
    fromDraft.set(remembered.filter.from === undefined ? "" : dayLabel(remembered.filter.from));
    toDraft.set(remembered.filter.to === undefined ? "" : dayLabel(remembered.filter.to));
    pendingRestore = remembered;
    // A remembered camera narrows the lens options again.
    if (remembered.filter.cameraId !== undefined) void loadFacets(remembered.filter.cameraId);
    await reload(remembered.filter);
  }

  /** Folder and tag names for the bar; both are cheap and only needed once. */
  async function loadPickerOptions() {
    try {
      tags.set(await props.client().tags());
    } catch (error) {
      // A library without tags is fine; the bar simply shows none. Folders are the
      // tree's business, and its own failure is shown in the tree.
      console.log(`[filter] tags unavailable: ${messageOf(error)}`);
    }
  }

  /** The camera / lens / type options; with a camera, the NAS narrows the lenses. */
  async function loadFacets(cameraId?: number) {
    try {
      const result = await props.client().facets(cameraId);
      if (cameraId === undefined) {
        cameras.set(result.cameras);
        types.set(result.types);
      }
      lenses.set(result.lenses);
      facetError.set("");
      if (cameraId !== undefined) {
        // A lens the chosen camera never used cannot be ANDed with it.
        const lens = filter().lensId;
        if (lens !== undefined && !result.lenses.some((entry) => entry.id === lens)) {
          void reload({ ...filter(), lensId: undefined });
        }
      }
      console.log(
        `[facets] ${cameraId === undefined ? "all" : `camera ${cameraId}`}: cameras=${result.cameras.length} lenses=${result.lenses.length} types=${result.types.length}`,
      );
      void loadFacetCounts(cameraId);
    } catch (error) {
      if (error instanceof SessionExpiredError) {
        props.onSessionExpired();
        return;
      }
      facetError.set(messageOf(error));
      console.error(`[facets] ${messageOf(error)}`);
    }
  }

  /** One count per option, three at a time; a count is the option used on its own. */
  async function loadFacetCounts(cameraId?: number) {
    const jobs: { key: string; filter: PhotoFilter }[] = [];
    for (const camera of cameras()) jobs.push({ key: cameraKey(camera.id), filter: { ...NO_FILTER, cameraId: camera.id } });
    for (const type of types()) jobs.push({ key: typeKey(type.id), filter: { ...NO_FILTER, itemType: type.id } });
    for (const lens of lenses()) {
      jobs.push({ key: lensKey(lens.id, cameraId), filter: { ...NO_FILTER, cameraId, lensId: lens.id } });
    }

    const queue = jobs.filter((job) => facetCounts()[job.key] === undefined && !countingFacets.has(job.key));
    const worker = async () => {
      for (;;) {
        const job = queue.shift();
        if (job === undefined) return;
        countingFacets.add(job.key);
        try {
          const value = await props.client().count(job.filter);
          facetCounts.update((current) => ({ ...current, [job.key]: value }));
        } catch (error) {
          console.error(`[facets] count ${job.key}: ${messageOf(error)}`);
        } finally {
          countingFacets.delete(job.key);
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  }

  /** Camera / lens / type: one choice each, a second press clears it. */
  function selectCamera(id: number) {
    const cameraId = filter().cameraId === id ? undefined : id;
    panel.set("none");
    void reload({ ...filter(), cameraId, lensId: cameraId === undefined ? filter().lensId : undefined });
    void loadFacets(cameraId);
  }

  function selectLens(id: number) {
    panel.set("none");
    void reload({ ...filter(), lensId: filter().lensId === id ? undefined : id });
  }

  function selectType(id: number) {
    panel.set("none");
    void reload({ ...filter(), itemType: filter().itemType === id ? undefined : id });
  }

  // The rows are built here and nowhere else: a new row array after mount makes the
  // list keep the index it was showing, which lands on a different row when the
  // column count changed the shape of the list. On a real width change it goes back
  // to the top instead of guessing.
  let builtColumns = -1;
  effect(() => {
    const columnsNow = columns();
    const current = sections();
    if (current.length === 0) return;
    const nextRows = buildRows(current, columnsNow);
    const begins = rowStarts(nextRows, tileSize());
    const changedColumns = builtColumns !== -1 && builtColumns !== columnsNow;
    // A density change or the provisional → real section swap: the photo that was
    // at the top stays at the top (within a row).
    const anchor = pendingAnchor;
    builtColumns = columnsNow;
    pendingAnchor = null;
    rows.set(nextRows);
    starts.set(begins);
    if (anchor !== null) {
      const target = restoreRow(nextRows, current, { year: 0, month: 0, itemIndex: anchor }, total()).row;
      windowStart.set(target);
      scrollRef?.scrollTo({ y: begins[target] ?? 0, animated: false });
      console.log(`[grid] anchor=${anchor} row=${target}${changedColumns ? " (density)" : ""}`);
    }
  });

  // A remembered view waits for the rows it names to exist, then goes there.
  effect(() => {
    const all = rows();
    const begins = starts();
    if (pendingRestore === null || all.length === 0 || begins.length === 0) return;
    const view = pendingRestore;
    pendingRestore = null;
    const target = restoreRow(all, sections(), view, total());
    windowStart.set(target.row);
    scrollRef?.scrollTo({ y: begins[target.row] ?? 0, animated: false });
    touchRow(target.row);
    scheduleSave();
    console.log(`[remember] restored ${target.exact ? "the photo" : "its month"} at row ${target.row}`);
  });

  // The cache redraws the grid as bytes arrive, and says what it already holds.
  effect(() => {
    const source = props.thumbs;
    if (source === undefined) return;
    source.notify = () => thumbTick.update((n) => n + 1);
    void (async () => {
      await source.cache.ready();
      const stats = source.stats();
      console.log(`[cache] entries=${stats.entries} bytes=${stats.bytes} memory=${stats.memoryEntries}`);
    })();
  });

  // The viewport goes first, the overscan after it, and the LRU may not evict
  // either; a prefetch the screen scrolled away from is dropped from the queue.
  effect(() => {
    const source = props.thumbs;
    if (source === undefined) return;
    const visible = itemsOfRows(visibleRows());
    const ahead = collectVisible();
    source.protect(visible, "m");
    source.retain(ahead, "m");
    source.want(visible, "m", 0);
    source.want(ahead, "m", 1);
  });

  // EXIF for the lightbox: fetched when a photo opens, dropped when it closes.
  effect(() => {
    const index = viewer();
    if (index === null) {
      exifFields.set({});
      originalError.set("");
      return;
    }
    const item = itemAt(index);
    if (item === undefined) return;
    void (async () => {
      try {
        exifFields.set(await props.client().exif(item.id));
      } catch (error) {
        // A photo without EXIF still opens; the line just stays empty.
        exifFields.set({});
        console.log(`[exif] unavailable: ${messageOf(error)}`);
      }
    })();
  });

  effect(() => {
    if (!open()) return;
    return keymap.bind({
      left: () => step(-1),
      right: () => step(1),
      escape: () => viewer.set(null),
    });
  });

  return (
    <View class="flex-1 bg-background">
      <View
        class="flex-row items-center border-b border-border"
        style={{ paddingHorizontal: PAD, paddingVertical: 10, gap: 12 }}
      >
        <Text class="text-foreground" style={type("title")}>
          SynPhoNeo
        </Text>
        <Text class="text-muted-foreground" style={type("body")}>
          {countLabel()}
        </Text>
        <View style={{ flex: 1 }} />
        <If when={errorText() !== ""}>
          <Text class="text-destructive" style={type("body")}>
            {errorText()}
          </Text>
        </If>
        <If when={cacheNotice() !== ""}>
          <Text testID="cache-notice" class="text-muted-foreground" style={type("body")}>
            {cacheNotice()}
          </Text>
        </If>
        <If when={props.thumbs !== undefined}>
          <IconButton
            testID="cache-clear"
            label="清缓存"
            icon={ClearCacheIcon}
            tone="muted"
            onPress={() => void clearCache()}
          />
        </If>
        <View style={{ flexDirection: "row", gap: 2 }}>
          <IconButton
            testID="density-small"
            label="小"
            icon={DensitySmall}
            pressed={density() === "small"}
            active={density() === "small"}
            onPress={() => setDensity("small")}
          />
          <IconButton
            testID="density-medium"
            label="中"
            icon={DensityMedium}
            pressed={density() === "medium"}
            active={density() === "medium"}
            onPress={() => setDensity("medium")}
          />
          <IconButton
            testID="density-large"
            label="大"
            icon={DensityLarge}
            pressed={density() === "large"}
            active={density() === "large"}
            onPress={() => setDensity("large")}
          />
        </View>
        <If when={props.onLogout !== undefined}>
          <Button testID="logout" size="sm" variant="secondary" onPress={() => props.onLogout?.()}>
            退出
          </Button>
        </If>
        <Button
          size="sm"
          variant="secondary"
          onPress={() => {
            void reload(filter());
          }}
        >
          刷新
        </Button>
      </View>

      <View
        testID="filter-bar"
        class="border-b border-border"
        style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: PAD, paddingVertical: 8 }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Glyph icon={Search} tone="muted" />
          <Input
            testID="keyword-input"
            value={keywordDraft()}
            placeholder="搜索文件名"
            submitBehavior="submit"
            onChange={(event) => onKeywordChange(event.value)}
            onSubmit={() => void reload({ ...filter(), keyword: keywordDraft() })}
            style={{ width: 180, fontFamily: FONT_SANS, fontSize: 13 }}
          />
        </View>
        <Input
          testID="date-from"
          value={fromDraft()}
          placeholder="起始 2023-01-01"
          submitBehavior="submit"
          onChange={(event) => fromDraft.set(event.value)}
          onSubmit={applyDates}
          style={{ width: 150, fontFamily: FONT_SANS, fontSize: 13 }}
        />
        <Input
          testID="date-to"
          value={toDraft()}
          placeholder="结束 2023-12-31"
          submitBehavior="submit"
          onChange={(event) => toDraft.set(event.value)}
          onSubmit={applyDates}
          style={{ width: 150, fontFamily: FONT_SANS, fontSize: 13 }}
        />
        <Button
          testID="folder-toggle"
          size="sm"
          variant={panel() === "folder" ? "default" : "secondary"}
          onPress={() => {
            const open = panel() !== "folder";
            panel.set(open ? "folder" : "none");
            if (open) void seedTree();
          }}
        >
          文件夹
        </Button>
        <Button
          testID="camera-toggle"
          size="sm"
          variant={filter().cameraId !== undefined ? "default" : "secondary"}
          onPress={() => panel.set(panel() === "camera" ? "none" : "camera")}
        >
          相机
        </Button>
        <Button
          testID="lens-toggle"
          size="sm"
          variant={filter().lensId !== undefined ? "default" : "secondary"}
          onPress={() => panel.set(panel() === "lens" ? "none" : "lens")}
        >
          镜头
        </Button>
        <Button
          testID="type-toggle"
          size="sm"
          variant={filter().itemType !== undefined ? "default" : "secondary"}
          onPress={() => panel.set(panel() === "type" ? "none" : "type")}
        >
          类型
        </Button>
        <If when={tags().length > 0}>
          <Button
            testID="tag-toggle"
            size="sm"
            variant="secondary"
            onPress={() => panel.set(panel() === "tags" ? "none" : "tags")}
          >
            {filter().tagIds.length > 0 ? `标签 (${filter().tagIds.length})` : "标签"}
          </Button>
        </If>
        <View style={{ flex: 1 }} />
        <If when={hasConditions(filter())}>
          <Button testID="filter-clear" size="sm" variant="secondary" onPress={clearFilter}>
            清空
          </Button>
        </If>
      </View>

      <If when={chips().length > 0}>
        <View
          testID="filter-chips"
          style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, paddingHorizontal: PAD, paddingBottom: 6 }}
        >
          {chips().map((chip) => (
            <Button
              testID={chip.key === "folder" ? "folder-chip" : `chip-${chip.key}`}
              size="sm"
              variant="secondary"
              onPress={chip.clear}
            >
              {chip.label} ×
            </Button>
          ))}
        </View>
      </If>

      <If when={panel() === "camera" || panel() === "lens" || panel() === "type"}>
        <View
          testID={`${panel()}-panel`}
          class="border-b border-border"
          style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: PAD, paddingVertical: 6 }}
        >
          <If when={facetError() !== ""}>
            <Text testID="facet-error" class="text-destructive" style={type("muted")}>
              {panel() === "camera" || panel() === "lens" ? "相机/镜头读不到：" : "类型读不到："}
              {facetError()}
            </Text>
          </If>
          <If when={panel() === "camera"}>
            {cameras().map((camera) => (
              <Button
                testID={`camera-option-${camera.id}`}
                size="sm"
                variant={filter().cameraId === camera.id ? "default" : "secondary"}
                onPress={() => selectCamera(camera.id)}
              >
                <Text testID={`camera-option-text-${camera.id}`} style={type("body")}>
                  {`${camera.name} · ${facetCountText(cameraKey(camera.id))}`}
                </Text>
              </Button>
            ))}
            <If when={cameras().length === 0 && facetError() === ""}>
              <Text class="text-muted-foreground" style={type("muted")}>
                没有相机信息
              </Text>
            </If>
          </If>
          <If when={panel() === "lens"}>
            {lenses().map((lens) => (
              <Button
                testID={`lens-option-${lens.id}`}
                size="sm"
                variant={filter().lensId === lens.id ? "default" : "secondary"}
                onPress={() => selectLens(lens.id)}
              >
                <Text testID={`lens-option-text-${lens.id}`} style={type("body")}>
                  {`${lens.name} · ${facetCountText(lensKey(lens.id, filter().cameraId))}`}
                </Text>
              </Button>
            ))}
            <If when={lenses().length === 0 && facetError() === ""}>
              <Text class="text-muted-foreground" style={type("muted")}>
                {filter().cameraId === undefined ? "没有镜头信息" : "这台相机没有镜头信息"}
              </Text>
            </If>
          </If>
          <If when={panel() === "type"}>
            {types().map((kind) => (
              <Button
                testID={`type-option-${kind.id}`}
                size="sm"
                variant={filter().itemType === kind.id ? "default" : "secondary"}
                onPress={() => selectType(kind.id)}
              >
                <Text testID={`type-option-text-${kind.id}`} style={type("body")}>
                  {`${typeName(kind)} · ${facetCountText(typeKey(kind.id))}`}
                </Text>
              </Button>
            ))}
            <If when={types().length === 0 && facetError() === ""}>
              <Text class="text-muted-foreground" style={type("muted")}>
                没有类型信息
              </Text>
            </If>
          </If>
        </View>
      </If>

      <If when={panel() === "tags"}>
        <View
          testID="tag-panel"
          class="border-b border-border"
          style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: PAD, paddingVertical: 6 }}
        >
          {tags().map((tag) => (
            <Button
              testID={`tag-chip-${tag.id}`}
              size="sm"
              variant={filter().tagIds.includes(tag.id) ? "default" : "secondary"}
              onPress={() => toggleTag(tag.id)}
            >
              {tag.name}
            </Button>
          ))}
        </View>
      </If>

      <View style={{ flex: 1, flexDirection: "row" }}>
        <If when={panel() === "folder"}>
          <View testID="folder-panel" class="border-r border-border" style={{ width: 224 }}>
            <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 10, paddingVertical: 8 }}>
              <Text class="text-muted-foreground" style={type("muted", { fontWeight: 600 })}>
                文件夹
              </Text>
              <View style={{ flex: 1 }} />
              <If when={treeBusy().length > 0 && treeRowsNow().length === 0}>
                <Text class="text-muted-foreground" style={type("muted")}>
                  载入中…
                </Text>
              </If>
            </View>

            <If when={treeRootError() !== ""}>
              <Text testID="folder-error" class="text-destructive" style={type("muted", { paddingHorizontal: 10 })}>
                文件夹读不到：{treeRootError()}
              </Text>
            </If>

            <Scroll testID="folder-tree" style={{ flex: 1 }}>
              {treeRowsNow().map(({ node, depth }) => {
                const count = treeCounts()[node.id];
                const error = treeErrors()[node.id] ?? "";
                const open = treeExpanded().includes(node.id);
                const selected = filter().folderId === node.id;
                return (
                  <View>
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        paddingLeft: 4 + depth * 14,
                        paddingRight: 8,
                      }}
                    >
                      <IconButton
                        testID={`folder-toggle-${node.id}`}
                        label={open ? "收起" : "展开"}
                        icon={open ? ChevronDown : ChevronRight}
                        tone="muted"
                        onPress={() => toggleTreeFolder(node.id)}
                      />
                      <View
                        testID={`folder-node-${node.id}`}
                        role="button"
                        accessibilityLabel={node.name}
                        onPress={() => selectFolder(node)}
                        style={{
                          flex: 1,
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 6,
                          paddingVertical: 5,
                          paddingHorizontal: 6,
                          borderRadius: 4,
                        }}
                        class={selected ? "bg-muted" : undefined}
                        hoverStyle={{ opacity: 0.8 }}
                      >
                        <Text
                          testID={`folder-name-${node.id}`}
                          class={count === 0 ? "text-muted-foreground" : "text-foreground"}
                          style={type("body", { fontWeight: selected ? 600 : 400 })}
                        >
                          {folderLeaf(node.name)}
                        </Text>
                        <View style={{ flex: 1 }} />
                        <Text
                          testID={`folder-count-${node.id}`}
                          class="text-muted-foreground"
                          style={type("muted")}
                        >
                          {folderCountText(count ?? null, error)}
                        </Text>
                      </View>
                    </View>
                    <If when={error !== ""}>
                      <Text
                        testID={`folder-node-error-${node.id}`}
                        class="text-destructive"
                        style={type("muted", { paddingLeft: 30 + depth * 14, paddingBottom: 4 })}
                      >
                        {error}
                      </Text>
                    </If>
                  </View>
                );
              })}
            </Scroll>
          </View>
        </If>

        <View
          style={{ flex: 1 }}
          onLayout={(event) => {
            const width = event.bounds.size.width;
            if (width > 0 && width !== gridWidth()) gridWidth.set(width);
          }}
        >
          <Scroll
            testID="photo-grid"
            style={{ flex: 1 }}
            onScroll={onScroll}
            ref={(node) => {
              scrollRef = node;
            }}
          >
            <View style={{ height: contentHeight() }}>
              <View style={{ height: windowTop() }} />
              {windowRows().map(({ row, index }) => {
                if (row.kind === "header") {
                  // The month's name is drawn by the sticky bar; the row is its space.
                  return <View style={{ height: HEADER_HEIGHT }} />;
                }
                const loaded = pages();
                const size = pageSize();
                const cells = [];
                for (let i = 0; i < row.count; i++) {
                  const at = row.from + i;
                  const item = loaded[Math.floor(at / size)]?.[at % size];
                  cells.push(
                    <Tile
                      item={item}
                      index={at}
                      src={item === undefined ? "" : thumbSrc(item, "m")}
                      onOpen={(openAt) => viewer.set(openAt)}
                      onFirstImage={markFirstImage}
                    />,
                  );
                }
                for (let i = row.count; i < columns(); i++) {
                  cells.push(<View style={{ flex: 1 }} />);
                }
                return (
                  <View
                    style={{
                      flexDirection: "row",
                      gap: GAP,
                      paddingHorizontal: PAD,
                      height: tileSize(),
                    }}
                  >
                    {cells}
                  </View>
                );
              })}
              <View style={{ height: windowTail() }} />
            </View>
          </Scroll>

          <If when={sticky() !== ""}>
            <View
              testID="sticky-month"
              class="bg-background border-b border-border"
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                height: STICKY_HEIGHT,
                justifyContent: "center",
                paddingHorizontal: PAD,
              }}
            >
              <Text class="text-foreground" style={type("body", { fontWeight: 600 })}>
                {sticky()}
              </Text>
            </View>
          </If>

          <If when={total() === 0 && !loading() && errorText() === ""}>
            <View
              style={{ position: "absolute", top: 80, left: 0, right: 0, alignItems: "center", gap: 8 }}
            >
              <Text testID="empty-hint" class="text-muted-foreground" style={type("body")}>
                {filter().folderId !== undefined && !hasNonFolderCondition()
                  ? "空文件夹"
                  : hasConditions(filter())
                    ? "没有符合条件的照片"
                    : "这个库里没有照片"}
              </Text>
              <If when={hasConditions(filter())}>
                <Button testID="empty-clear" size="sm" variant="secondary" onPress={clearFilter}>
                  清空所有条件
                </Button>
              </If>
            </View>
          </If>
        </View>

        <If when={!keywordMode()}>
        <View
          testID="timeline-axis"
          style={{ width: 56, borderLeftWidth: 1, paddingVertical: 4 }}
          class="border-border"
        >
          {spans().map((span, index) => (
            <View
              testID={`axis-${span.year}`}
              role="button"
              accessibilityLabel={`${span.year} 年`}
              onLayout={(event) => segmentHeights.set(index, event.bounds.size.height)}
              onStartShouldSetResponder={() => true}
              onResponderGrant={(event) => {
                previewRatio(span.start);
                event.stopPropagation();
              }}
              onResponderMove={(event) => {
                const height = segmentHeights.get(index) ?? 0;
                const within = height <= 0 ? 0 : clamp01(event.locationY / height);
                previewRatio(span.start + within * (span.end - span.start));
              }}
              onResponderRelease={() => commitAxis()}
              style={{
                flexGrow: Math.max(span.count, 1),
                flexBasis: 0,
                justifyContent: "center",
                alignItems: "center",
              }}
              hoverStyle={{ opacity: 0.7 }}
              activeStyle={{ opacity: 0.5 }}
            >
              <Text class="text-muted-foreground" style={type("muted")}>
                {span.year}
              </Text>
            </View>
          ))}
        </View>
        </If>
      </View>

      <If when={axisPreview() !== ""}>
        <View
          testID="axis-preview"
          class="bg-muted"
          style={{ position: "absolute", right: 64, top: 60, padding: 6, borderRadius: 6 }}
        >
          <Text class="text-foreground" style={type("body")}>
            {axisPreview()}
          </Text>
        </View>
      </If>

      <If when={open()}>
        <View class="bg-media" style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "center", padding: 12, gap: 12 }}>
            <Text class="text-on-media" style={type("body")}>
              {viewerLabel()}
            </Text>
            <View style={{ flex: 1 }} />
            <IconButton label="关闭 (Esc)" icon={X} tone="onMedia" onPress={() => viewer.set(null)} />
          </View>

          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 8 }}>
            <If when={!viewerIsVideo()}>
              <Image
                src={viewerSrc()}
                fadeDuration={140}
                style={{ width: "100%", height: "100%", objectFit: "contain" }}
              />
            </If>
            {/* The platform's own player (AVPlayer / MediaPlayer) on the NAS's
                original with its `_sid`: it streams with range requests (§11). */}
            <If when={viewerIsVideo() && videoError() === ""}>
              <Video
                testID="video-player"
                src={viewerItem() === undefined ? "" : originalUrl(base(), sid(), viewerItem()!)}
                poster={viewerSrc()}
                paused={!videoPlaying()}
                volume={videoVolume()}
                progressUpdateInterval={250}
                ref={(node) => {
                  videoRef = node;
                }}
                onLoad={(event) => {
                  if (event.duration > 0) videoLength.set(event.duration);
                }}
                onProgress={(event) => {
                  videoPosition.set(event.currentTime);
                  if (event.duration > 0) videoLength.set(event.duration);
                }}
                onEnd={() => videoPlaying.set(false)}
                onError={(event) => {
                  console.log(`[video] error ${event.code ?? ""} ${event.message}`);
                  videoError.set(event.message);
                  videoPlaying.set(false);
                }}
                style={{ width: "100%", height: "100%" }}
              />
            </If>
            {/* Nothing here could decode it: the frame the NAS made, and the way out. */}
            <If when={viewerIsVideo() && videoError() !== ""}>
              <Image
                testID="video-cover"
                src={viewerSrc()}
                fadeDuration={140}
                style={{ width: "100%", height: "100%", objectFit: "contain" }}
              />
              <View style={{ position: "absolute", bottom: 16, alignItems: "center", gap: 8 }}>
                <Text testID="video-fallback" class="text-on-media" style={type("body")}>
                  用系统播放器打开
                </Text>
                <Button
                  testID="video-system"
                  size="sm"
                  variant="secondary"
                  onPress={() => void openOriginal()}
                >
                  用系统播放器打开
                </Button>
              </View>
            </If>
          </View>

          <If when={viewerIsVideo() && videoError() === ""}>
            <View
              testID="video-controls"
              style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 16, gap: 12 }}
            >
              <IconButton
                testID="video-play"
                label={videoPlaying() ? "暂停" : "播放"}
                icon={videoPlaying() ? Pause : Play}
                fill={!videoPlaying()}
                tone="onMedia"
                pressed={videoPlaying()}
                onPress={() => togglePlay()}
              />
              <Text testID="video-time" class="text-on-media" style={type("num")}>
                {durationText(videoPosition())} / {durationText(videoLength())}
              </Text>
              {/* A drawn bar, not a Slider: the app owns the position, so what it
                  shows and what it asks the player for are the same number. */}
              <View
                testID="video-progress"
                style={{
                  flex: 1,
                  height: 4,
                  borderRadius: 2,
                  backgroundColor: "rgba(255, 255, 255, 0.28)",
                  overflow: "hidden",
                }}
              >
                <View
                  testID="video-progress-fill"
                  style={{
                    height: 4,
                    width: `${Math.round(clamp01(videoLength() > 0 ? videoPosition() / videoLength() : 0) * 100)}%`,
                    backgroundColor: "#f5f5f5",
                  }}
                />
              </View>
              <Button testID="video-back" size="sm" variant="secondary" onPress={() => seekTo(videoPosition() - 10)}>
                −10 秒
              </Button>
              <Button testID="video-forward" size="sm" variant="secondary" onPress={() => seekTo(videoPosition() + 10)}>
                +10 秒
              </Button>
              <IconButton
                testID="video-mute"
                label={videoVolume() > 0 ? "静音" : "取消静音"}
                icon={videoVolume() > 0 ? VolumeOn : VolumeOff}
                tone="onMedia"
                onPress={() => videoVolume.set(videoVolume() > 0 ? 0 : 0.8)}
              />
            </View>
          </If>

          <View
            testID="exif-bar"
            style={{
              flexDirection: "row",
              alignItems: "center",
              paddingHorizontal: 16,
              gap: 12,
            }}
          >
            <Text testID="exif-line" class="text-on-media" style={type("body", { flex: 1 })}>
              {exifLine(exifFields(), viewerSize())}
            </Text>
            <Button testID="open-original" size="sm" variant="secondary" onPress={() => void openOriginal()}>
              打开原图
            </Button>
          </View>

          <If when={originalError() !== ""}>
            <Text
              testID="original-error"
              class="text-destructive"
              style={type("body", { paddingHorizontal: 16 })}
            >
              {originalError()}
            </Text>
          </If>

          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              padding: 12,
              gap: 12,
            }}
          >
            <IconButton label="上一张" icon={ChevronLeft} tone="onMedia" onPress={() => step(-1)} />
            <Text class="text-on-media" style={type("body")}>
              左右键切换 · Esc 退出
            </Text>
            <IconButton label="下一张" icon={ChevronRight} tone="onMedia" onPress={() => step(1)} />
          </View>
        </View>
      </If>
    </View>
  );
}
