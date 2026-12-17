// The timeline: month sections over the whole library, a sticky month header, the
// year axis on the left, and a virtualised list that only builds the rows near the
// viewport. Layout math lives in timeline.ts; this file is the view and paging.

import {
  computed,
  createMotion,
  effect,
  Image,
  keymap,
  lifecycle,
  openUrl,
  Scroll,
  signal,
  Text,
  Video,
  View,
  windowSize,
  type ScrollRef,
  type VideoRef,
} from "nsh";
import { Tooltip } from "nsh/base";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { alpha, colors, shape } from "@/lib/ui/theme";
import { exifLine } from "./exif";
import { Pressable } from "./pressable";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  AlertIcon,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  DensityLarge,
  DensityMedium,
  DensitySmall,
  FolderIcon,
  Glyph,
  HelpIcon,
  IconButton,
  MoreIcon,
  Pause,
  Play,
  Search,
  SettingsIcon,
  SortIcon,
  VolumeOff,
  VolumeOn,
  X,
} from "./icons";
import { CommandPalette, ShortcutsHelp, type Command } from "./commands";
import { floatingShadow, floatingSurface, focusLook } from "./feedback";
import { KeyCombo } from "./keycap";
import { jumpLabel, monthChoices, nearestMonth, type MonthChoice } from "./jump";
import {
  afterMotion,
  FRAME_MS,
  MOTION,
  SCRIM_FROM_OPACITY,
  VIEWER_EXIT_MS,
  scrimFrames,
  VIEWER_FROM_OPACITY,
  viewerFrames,
} from "./motion";
import { InlineError, Loading, Notice, showToast, ToastHost } from "./notice";
import { perf } from "./perf";
import { SettingsSheet } from "./settings";
import { FONT_SANS, type } from "./typography";
import {
  dayLabel,
  folderAncestors,
  folderLeaf,
  hasConditions,
  isKeywordMode,
  NO_FILTER,
  type FacetNode,
  type FolderNode,
  type PhotoFilter,
  type Place,
  type TagNode,
} from "./filter";
import {
  FOLDER_ROOT,
  folderCountText,
  folderDisplayName,
  folderDisplayPath,
  folderNamed,
  folderParentLabel,
  sortFolders,
  visibleTreeRows,
} from "./foldertree";
import {
  densityColumns,
  itemAtRow,
  restoreRow,
  type Density,
  type RememberedView,
  type RememberStore,
} from "./remember";
import { datedOf, identityOf, mergeFrom, structureFrom, type MonthStore, type MonthStructure } from "./months";
import {
  cameraKey,
  collapseGroups,
  FACET_COLLAPSE,
  filterFacets,
  groupedFacets,
  lensKey,
  sortFacets,
  typeKey,
  type FacetSort,
  type FacetStore,
} from "./facets";
import { formatCount, messageOf, startedAt } from "./shared";
import type { OfflineSnapshot, OfflineStore } from "./offline";
import { originalUrl, PassphraseError, SessionExpiredError, SynologyError, SynologyPhotos, thumbUrl, albumCoverUrl, type AlbumNode, type PhotoItem, type ThumbSize } from "./synology";
import { byDate, DEFAULT_SORT, sortLabel, SORT_OPTIONS, type SortKey } from "./sort";
import type { ThumbService, ThumbState } from "./thumbs";
import {
  bucketsOfItems,
  buildRows,
  type YearSpan,
  clamp01,
  contentHeight as contentHeightOf,
  firstPhotoRowOfSection,
  flatSection,
  GRID_GUTTER,
  headerRowOfSection,
  monthSections,
  rowAtOffset,
  rowStarts,
  sectionAtRatio,
  sectionTop,
  sectionsOfItems,
  yearSpans,
  wheelLineHeight,
  type TimelineRow,
  type TimelineSection,
} from "./timeline";
import { YearAxis } from "./yearaxis";
import type { MonthBucket } from "./synology";

const PAD = 16;
const GAP = 8;
/** The year axis's width: the album grid gives it up before it lays out its tiles. */
const AXIS_WIDTH = 56;
const HEADER_HEIGHT = 34;
/**
 * The pinned month bar is exactly one header tall: it covers the first month's
 * header whole, so that header's own label never shows as a sliver under it.
 */
const STICKY_HEIGHT = HEADER_HEIGHT;
/** Rows kept loaded beyond the viewport, above and below. */
const OVERSCAN_ROWS = 3;
/** How far the lightbox zooms in, in multiples of the photo shown whole. */
const MAX_ZOOM = 5;
/** One height and one surface for every lightbox control: pills, steppers and circles. */
const VIEWER_CONTROL = 32;
const VIEWER_SURFACE = "rgba(255, 255, 255, 0.14)";
const VIEWER_BORDER = "rgba(255, 255, 255, 0.22)";
/** The grid's own gutter left and right of the tiles; the right one holds the scrollbar.
    The year axis is a sibling on the left, so the tiles start at its edge with no extra inset. */
const GRID_LEFT = 0;
const SCROLLBAR_GUTTER = 16;
const GRID_RIGHT = SCROLLBAR_GUTTER;
/** One height, one text size and one corner for every control in the toolbar row. */
const TOOLBAR_CONTROL_HEIGHT = 32;
const TOOLBAR_CONTROL_STYLE = { minHeight: TOOLBAR_CONTROL_HEIGHT, height: TOOLBAR_CONTROL_HEIGHT, borderRadius: shape.control };

/** The first match of the path search in a label, so the list shows why a row matched. */
function highlightParts(text: string, query: string): Array<{ text: string; match: boolean }> {
  const needle = query.trim().toLowerCase();
  if (needle === "") return [{ text, match: false }];
  const at = text.toLowerCase().indexOf(needle);
  if (at < 0) return [{ text, match: false }];
  const parts: Array<{ text: string; match: boolean }> = [];
  if (at > 0) parts.push({ text: text.slice(0, at), match: false });
  parts.push({ text: text.slice(at, at + needle.length), match: true });
  if (at + needle.length < text.length) parts.push({ text: text.slice(at + needle.length), match: false });
  return parts;
}

/**
 * The parent note for rows whose leaf name is shared by another row: `/2026` at the
 * root and `/PhotoLibrary/2026` both read `2026`, so each names where it sits.
 */
function folderContexts(rows: ReadonlyArray<{ node: FolderNode }>): Map<number, string> {
  const seen = new Map<string, number>();
  for (const row of rows) {
    const leaf = folderDisplayName(folderLeaf(row.node.name));
    seen.set(leaf, (seen.get(leaf) ?? 0) + 1);
  }
  const notes = new Map<number, string>();
  for (const row of rows) {
    const leaf = folderDisplayName(folderLeaf(row.node.name));
    if ((seen.get(leaf) ?? 0) > 1) notes.set(row.node.id, folderParentLabel(row.node.name));
  }
  return notes;
}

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

/** A byte count as a person reads it. */
function bytesText(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.max(0, Math.round(bytes))} B`;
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
  /**
   * Where the thumbnail stands. `failed` is drawn as a fact, not as a wait: a tile
   * that will not load looks the same as one still loading otherwise, for a minute.
   */
  thumb?: ThumbState;
  /** The keyboard's photo: a ring, so the arrows' target is never a guess (rule 4). */
  selected?: boolean;
  /** The tile's side in points: one square for every view, density and width. */
  size: number;
  onOpen: (index: number) => void;
  onFirstImage: () => void;
}) {
  const item = props.item;
  if (item === undefined) {
    return (
      <View testID="tile-placeholder" class="bg-muted" style={{ width: props.size, height: props.size, flexShrink: 0, borderRadius: shape.control }} />
    );
  }
  return (
    <Pressable
      testID="tile"
      label={item.filename}
      base={colors.muted}
      onPress={() => props.onOpen(props.index)}
      style={{ width: props.size, height: props.size, flexShrink: 0, borderRadius: shape.control, overflow: "hidden" }}
    >
      <If when={props.src !== ""}>
        <Image
          testID="tile-image"
          src={props.src}
          fadeDuration={0}
          onLoad={props.onFirstImage}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      </If>
      <If when={props.src === "" && props.thumb !== "failed"}>
        <View testID="tile-loading" style={{ width: "100%", height: "100%" }} class="bg-muted" />
      </If>
      <If when={props.src === "" && props.thumb === "failed"}>
        <View
          testID="tile-broken"
          accessibilityLabel={`${item.filename} 的缩略图取不到`}
          style={{ flex: 1, height: "100%", alignItems: "center", justifyContent: "center" }}
          class="bg-muted"
        >
          <Glyph icon={X} tone="muted" />
        </View>
      </If>
      {/* The keyboard's photo wears the app's one focus ring, so the chosen tile and
          every other keyboard focus share one mark. */}
      <If when={props.selected === true}>
        <View
          testID="tile-focus-ring"
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: 0,
            bottom: 0,
            borderWidth: 2,
            borderColor: colors.ring,
            borderRadius: shape.control,
          }}
        />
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
            borderRadius: shape.small,
            backgroundColor: "rgba(0, 0, 0, 0.62)",
          }}
        >
          <Text class="text-on-media" style={type("muted")}>
            {item.durationMs === undefined ? "视频" : durationText(lengthOf(item))}
          </Text>
        </View>
      </If>
    </Pressable>
  );
}

/** The timeline and the fullscreen viewer, over an already signed-in client. */
/** Everything the timeline keeps on screen, captured before a query or place change. */
interface TimelineSnapshot {
  filter: PhotoFilter;
  place: Place;
  folderPath: string;
  sort: SortKey;
  sections: TimelineSection[];
  rows: TimelineRow[];
  starts: number[];
  total: number;
  pages: Record<number, PhotoItem[]>;
  loadedQuery: string;
  loadedSort: SortKey;
  sticky: string;
  selected: number;
  windowStart: number;
  layoutScroll: number;
  topPhotoCache: number;
  scrollY: number;
  provisionalPainted: boolean;
  firstLoadPending: boolean;
  monthsLoaded: boolean;
  countCached: boolean;
}

/** What an open album shows, captured before switching or reordering it. */
interface AlbumSnapshot {
  place: Place;
  albumPhotos: PhotoItem[];
  albumTotal: number;
  albumSticky: string;
  albumAxisPreview: string;
  albumPhotosError: string;
  albumPassphraseError: string;
  albumLocked: boolean;
  albumSorts: Record<string, SortKey>;
  albumScrollY: number;
  albumRestoreTo: number;
}

interface ReloadOptions {
  place?: Place;
  folderPath?: string;
  sort?: SortKey;
}

interface ReloadAttempt {
  seq: number;
  snapshot: TimelineSnapshot;
  retry: (() => void) | null;
  pageArrived: boolean;
  handled: boolean;
}

export function Library(props: {
  client: () => SynologyPhotos;
  /** Changes when a new session starts, so the timeline loads again. */
  epoch: () => number;
  onSessionExpired: () => void;
  /** Where density, filter and the top photo are kept between runs. */
  remember?: RememberStore;
  /** Switch account: clear the session and open the address + account + password form. */
  onSwitchAccount?: () => void;
  /** The signed-in account, shown on the settings sheet's account row. */
  account?: string;
  /** The thumbnail cache in front of the grid. */
  thumbs?: ThumbService;
  /** The month structure the last run wrote, so a cold start does not count again. */
  months?: MonthStore;
  /** The camera / lens / type options and counts the last run wrote. */
  facets?: FacetStore;
  /** The last view's photo pages, read when a live session starts without the NAS. */
  offline?: OfflineStore;
  /** Why a live session opened offline; empty when the NAS was reachable at start. */
  offlineReason?: () => string;
  /** Called once a refresh succeeds, so the shell can clear its offline note. */
  onReconnected?: () => void;
  /** A session that could not be renewed: the toolbar says so and the grid is inactive. */
  reloginFailed?: () => boolean;
  reloginText?: () => string;
  onRelogin?: () => void;
}) {
  const sections = signal<TimelineSection[]>([]);
  const rows = signal<TimelineRow[]>([]);
  const starts = signal<number[]>([]);
  const total = signal(0);
  const pages = signal<Record<number, PhotoItem[]>>({});
  const loading = signal(false);
  /** The toolbar's refresh is running: its button says so and takes no second press. */
  const refreshing = signal(false);
  const errorText = signal("");
  /** The offline strip's action: 重试 a failed query/album action, or 重连 for a plain failure. */
  const retryable = signal(false);
  /** True while the counts on screen are the disk cache, not the NAS's fresh answer. */
  const countCached = signal(false);
  /** True when the screen opened from disk because the NAS was unreachable at start. */
  const offlineCacheShown = signal(false);
  const sticky = signal("");
  const axisPreview = signal("");
  const viewer = signal<number | null>(null);
  const filter = signal<PhotoFilter>(NO_FILTER);
  const keywordDraft = signal("");
  /** The path's one list of places: closed until a press or Ctrl+L. */
  const pathOpen = signal(false);
  const pathQuery = signal("");
  const pathIndex = signal(0);
  /** A keyword request is on the wire (the NAS takes 2–5 s for one). */
  const searching = signal(false);
  const tags = signal<TagNode[]>([]);
  const panel = signal<"none" | "folder" | "tags" | "camera" | "lens" | "type">("none");
  /**
   * 地点: WHERE the photos come from. It is its own field, apart from `filter`
   * (what narrows them) — an album's list is only ever `albumPage()`, and no
   * filter can replace it with the timeline's pages.
   */
  const place = signal<Place>({ kind: "timeline" });
  const albums = signal<AlbumNode[]>([]);
  const albumsLoading = signal(false);
  const albumsLoaded = signal(false);
  const albumError = signal("");
  /** The album grid's sticky month, and the month under an axis drag there. */
  const albumSticky = signal("");
  const albumAxisPreview = signal("");
  /** The album grid's own viewport height; the timeline keeps its own. */
  const albumViewHeight = signal(0);
  /** The album whose photos are on screen; the album chooser has none. */
  const albumOpen = computed(() => {
    const current = place();
    return current.kind === "albums" ? (current.albumId ?? null) : null;
  });
  /** The open album's photos, in the order the NAS lists them (newest first). */
  const albumPhotos = signal<PhotoItem[]>([]);
  /** What the album holds: its row's `item_count`, the NAS's own number. */
  const albumTotal = signal(0);
  const albumPhotosBusy = signal(false);
  const albumPhotosError = signal("");
  /**
   * The passphrases typed this session, by album id. Memory only: not in `view.json`,
   * not in the session snapshot, not in a log — the NAS's 610 asks for one, and the
   * answer lives as long as this window does (docs/api-probe.md §17).
   */
  const albumPassphrases = new Map<number, string>();
  /** True while the NAS says the open album needs its passphrase (error 610). */
  const albumLocked = signal(false);
  /** What has been typed into the passphrase field; kept as typed when it is wrong. */
  const albumPassphrase = signal("");
  const albumPassphraseError = signal("");
  /**
   * The list the lightbox steps through: the album grid that opened it, or the
   * timeline. The opener says which, and only the opener changes it.
   */
  const viewerScope = signal<"timeline" | "album">("timeline");
  /** Numbers each album request, so a page for an album no longer open is dropped. */
  let albumRequest = 0;
  /** The album page on the wire, so a jump waits for it instead of reading past it. */
  let albumPageDone: Promise<void> | null = null;
  let releaseAlbumPage: (() => void) | null = null;
  /** The lightbox's zoom: 1 shows the photo whole, up to MAX_ZOOM. */
  const viewerZoom = signal(1);
  /** Why the `<Image>` itself refused the source (no cache, a dead URL). */
  const viewerImageError = signal("");
  /** How the facet panel orders and searches; the counts still decide the groups. */
  const facetSort = signal<FacetSort>("count");
  const facetQuery = signal("");
  const facetExpanded = signal(false);
  /** When the facet snapshot on screen was written, 0 when there is none. */
  const facetCachedAt = signal(0);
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
  /** Full folders stay in the tree; zero-count folders fold behind one disclosure. */
  const emptyFoldersOpen = signal(false);
  const treeCounts = signal<Record<number, number | null>>({});
  const treeErrors = signal<Record<number, string>>({});
  const treeBusy = signal<number[]>([]);
  const treeRootError = signal("");
  /** The selected folder's path; kept so the chip can name it before the tree is open. */
  const folderPath = signal("");
  const density = signal<Density>("medium");
  /**
   * The order each grid asks for: the library has its own, and every album has its
   * own by album id (`takentime desc` until someone changes it). A date sort is the
   * only one with months in it.
   */
  const librarySort = signal<SortKey>(DEFAULT_SORT);
  const albumSorts = signal<Record<string, SortKey>>({});
  /** The sort menu in the toolbar: one press opens it, one press picks. */
  const sortMenuOpen = signal(false);
  const openAlbumSort = computed(() => {
    const id = albumOpen();
    return id === null ? DEFAULT_SORT : (albumSorts()[String(id)] ?? DEFAULT_SORT);
  });
  /** The order of the grid in front: an album's own while one is open. */
  const currentSort = computed(() =>
    place().kind === "albums" && albumOpen() !== null ? openAlbumSort() : librarySort(),
  );
  const exifFields = signal<Record<string, string>>({});
  const originalError = signal("");
  // The lightbox's video: playback is a `paused` prop on the platform's Video
  // (no play() command), so the app owns the state and the platform follows it.
  const videoPlaying = signal(false);
  const videoPosition = signal(0);
  const videoLength = signal(0);
  const videoVolume = signal(0.8);
  const videoError = signal("");
  /** Bumped by the cache when a tile's bytes arrive, so the grid redraws. */
  const thumbTick = signal(0);
  /** The cache line in the settings sheet (rule 2), kept fresh by the tile ticks. */
  const cacheText = computed(() => {
    const source = props.thumbs;
    if (source === undefined) return "这个版本没有缩略图缓存";
    thumbTick();
    const stats = source.stats();
    return `${bytesText(stats.bytes)} · ${formatCount(stats.entries)} 张`;
  });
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
  // (offlineMode is declared beside the other reload state above.)
  /** Folders whose count is on the wire. */
  const counting = new Set<number>();
  /** Facet options whose count is on the wire. */
  const countingFacets = new Set<string>();
  /** The tree seeds itself once per session, not once per open. */
  let treeSeeded = false;
  /** The facet snapshot is read once per session, not once per panel open. */
  let facetSeeded = false;
  /** The photo the zoom belongs to, so stepping resets it once. */
  let zoomFor: number | null = null;
  /** Whether the lightbox was open on the last pass: the entrance runs once per open. */
  let wasOpen = false;
  /** The lightbox was opened from the keyboard (Enter): it appears where it lands. */
  let viewerInstant = false;
  /** When this photo opened, and the one whose `xl` arrival was already logged. */
  let viewerOpenedAt = 0;
  let viewerCounted: number | null = null;
  const gridWidth = signal(1200);
  const firstThumbAt = signal(0);
  // The grid is its own virtual list: these three say which rows exist right now.
  const viewHeight = signal(0);
  const windowStart = signal(0);
  /** The keyboard's photo in the grid (rule 4); -1 until the first rows exist. */
  const selected = signal(-1);
  /** The grid's scroll offset, so the lightbox can open out of the tile that was pressed. */
  const scrollY = signal(0);
  /** The three overlays, each closed by Esc in this order (rule 4). */
  const paletteOpen = signal(false);
  const settingsOpen = signal(false);
  const helpOpen = signal(false);
  /** The lightbox's 信息 panel: the EXIF and the path are collapsed by default (rule 2). */
  const infoOpen = signal(false);
  /** The month box's text: the month in view, or what a person is writing now. */
  const monthDraft = signal("");
  /** True while a person's keys own the box; false: it names the month on screen. */
  const monthTyping = signal(false);
  /** The month the box is showing as a name, before a person types over it. */
  const monthShown = signal("");
  /** The row of the month list Enter takes; -1 is "nothing highlighted". */
  const monthChoice = signal(-1);
  /** The box is empty after a jump: it stays empty until the focus leaves it. */
  const monthCleared = signal(false);
  /** The keyboard is in the month box: it wears a ring, so the focus is never in doubt. */
  const monthFocused = signal(false);
  /** The list of months under the box: open while there is something to match. */
  const monthOpen = signal(false);
  /** The box's text was not a month: the hint sits under the field, like its list. */
  const monthHint = signal(false);
  /** The search box has the keyboard: `/` goes there, and the field says so. */
  const searchFocused = signal(false);
  /** The search box is open: a magnifier until a press or Ctrl+F opens it. */
  const searchOpen = signal(false);
  /** Bumped to put the keyboard in the search box when it opens. */
  const searchWanted = signal(0);
  /** The 筛选 menu: the choices the old filter row held, behind one entry. */
  const filterMenuOpen = signal(false);
  /** The year axis is expanded while the grid scrolls; it folds back afterwards. */
  const axisActive = signal(false);
  /** The pointer is in an album's grid area: its year axis opens for the whole area, not only over the rail. */
  const axisPointer = signal(false);
  /** The same for the library's timeline: pointer anywhere in the grid opens its rail (one rule, two grids). */
  const timelinePointer = signal(false);
  /** The toolbar's own width: the row folds what does not fit, it never clips it. */
  const toolbarWidth = signal(0);
  /** The toolbar's own height, so the `···` menu knows the room under it. */
  const toolbarHeight = signal(0);
  /** Below this the row keeps only its primary actions (jump, sort, refresh) and 更多. */
  const compact = computed(() => toolbarWidth() > 0 && toolbarWidth() < 1200);
  /** The narrowest row the app allows: the path and the count give way before a control. */
  const tight = computed(() => toolbarWidth() > 0 && toolbarWidth() < 1040);
  /**
   * A window too short for the `···` menu under the button puts it above instead. The
   * bar is the top of the window, so this never happens at the 480 pt minimum height;
   * the check is here so the menu cannot run off the bottom of a shorter one.
   */
  const moreOpensAbove = () =>
    windowSize().height - toolbarHeight() + 10 < (compact() ? 9 : 2) * 34 + 8 + 5;
  /** The 更多 menu: the actions the row folded away, still one press or Ctrl+K from use. */
  const moreOpen = signal(false);
  /** Tiles on screen when the cache was cleared, for the "再取一次" after it. */
  let cacheClearedAt = 0;
  /** The search input, for `/`. */
  let keywordInput: { focus(): void; blur(): void } | null = null;
  /** The month box, for `M`. */
  let monthInput: { focus(): void; blur(): void } | null = null;
  /** The path popover's search box, focused by Ctrl+L when the list is long. */
  let pathSearchRef: { focus(): void } | null = null;
  /** True while the lightbox is on its way back into its tile (rule 3). */
  const viewerClosing = signal(false);
  /** The photo's place and the black behind it, moved natively (see `viewerFrames`). */
  const viewerMove = createMotion({});
  const scrimMove = createMotion({});
  /** The album grid's scroll offset, so its lightbox can open out of its own tile. */
  const albumScrollY = signal(0);

  let scrollRef: ScrollRef | null = null;
  /** The album grid's scroll, so a new album starts at its first row. */
  let albumScrollRef: ScrollRef | null = null;
  /** Pages on the wire, so one page is asked for once and can be cancelled. */
  const pendingPages = new Map<number, AbortController>();
  /** How many of those pages are still asked for: a pending jump waits on this. */
  const pagesOnWire = signal(0);
  let dragSection: TimelineSection | undefined;
  /** The album's own month under an axis drag there. */
  let albumDragSection: TimelineSection | undefined;

  const base = computed(() => props.client().baseUrl);
  const sid = computed(() => props.client().sessionId);
  const pageSize = computed(() => props.client().pageSize);
  const gridInner = computed(() => Math.max(1, gridWidth() - GRID_LEFT - GRID_RIGHT));
  const columns = computed(() => densityColumns(gridInner(), density()));
  const tileSize = computed(() => Math.max(1, Math.floor((gridInner() - (columns() - 1) * GRID_GUTTER) / columns())));
  /** Zero photos or a load in flight: the tools that act on the list have nothing to act on. */
  const toolbarIdle = computed(() => loading() || total() === 0);
  const spans = computed(() => yearSpans(sections(), rows()));
  /** The year the grid is looking at: the one the sticky bar names. */
  const currentYear = computed(() => {
    const list = sections();
    const label = sticky();
    const named = label === "" ? undefined : list.find((section) => section.label === label);
    // Before the grid has scrolled there is no sticky label yet: the top section is
    // what the user is looking at, so its year is the mark at rest.
    return (named ?? list[0])?.year ?? 0;
  });
  /**
   * The open album's months. Its photos arrive a page at a time in `takentime desc`
   * order (docs/api-probe.md §14), so a section starts where the month changes and
   * its offset is the album's own item position — what the grid scrolls to.
   */
  const albumSections = computed(() =>
    byDate(openAlbumSort()) ? sectionsOfItems(albumPhotos()) : [flatSection(albumPhotos().length)],
  );
  /**
   * The album grid's own width and tiles. `gridWidth` is the middle alone — the axis
   * beside it is a sibling, so its AXIS_WIDTH is already out of this number.
   */
  const albumWidth = computed(() => Math.max(240, gridWidth()));
  const albumColumns = computed(() => densityColumns(Math.max(1, albumWidth() - GRID_LEFT - GRID_RIGHT), density()));
  const albumTile = computed(() => Math.max(1, Math.floor((Math.max(1, albumWidth() - GRID_LEFT - GRID_RIGHT) - (albumColumns() - 1) * GRID_GUTTER) / albumColumns())));
  /**
   * The album's rows are built in one effect, like the timeline's: a new column count
   * or a new page gives a fresh array, and every row is drawn from that same array.
   */
  const albumRows = signal<TimelineRow[]>([]);
  const albumStarts = signal<number[]>([]);
  const albumContent = computed(() => contentHeightOf(albumRows(), albumTile()));
  /** The axis's years, set with the rows: an empty grid is a set of empty spans. */
  const albumSpans = signal<YearSpan[]>([]);
  /** The axes are drawn only while they hold years: an empty rail is not shown. */
  const albumAxis = computed(() => place().kind === "albums" && albumOpen() !== null && byDate(openAlbumSort()));
  const timelineAxis = computed(() => !keywordMode() && place().kind !== "albums" && byDate(librarySort()));
  const albumAxisShown = computed(() => albumAxis() && albumSpans().length > 0);
  const timelineAxisShown = computed(() => timelineAxis() && spans().length > 0);
  const albumCurrentYear = computed(() => {
    const list = albumSections();
    const label = albumSticky();
    const named = label === "" ? undefined : list.find((section) => section.label === label);
    return (named ?? list[0])?.year ?? 0;
  });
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
    const bottom = top + viewport + OVERSCAN_ROWS * (tileSize() + GRID_GUTTER);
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
  /** An album's own grid is open (not the chooser): its count is the NAS's, not "loaded". */
  const albumView = computed(() => place().kind === "albums" && albumOpen() !== null);
  const countLabel = computed(() => {
    if (searching()) return "搜索中…";
    // An album says the NAS's own count for it, next to its name in the path. A failed
    // read clears the count instead of showing a stale number beside the error.
    if (albumView()) {
      if (albumPhotosError() !== "") return "";
      return `${countCached() ? "缓存 " : ""}${formatCount(albumTotal())} 张`;
    }
    // A folder (or a filter) with nothing in it is not still loading.
    if (total() === 0) return loading() ? "" : "0 张";
    const loaded = loadedCount();
    if (loaded === 0) return `${formatCount(total())} 张`;
    return `${formatCount(loaded)} / ${formatCount(total())} 张`;
  });
  /** The count slot's hover text: an album's count is its own, never "loaded". */
  const countTitle = computed(() => {
    if (albumView()) {
      if (albumPhotosError() !== "") return "相册里的照片读不到";
      return countCached()
        ? `缓存里相册共 ${formatCount(albumTotal())} 张，连上 NAS 后刷新`
        : `相册里共 ${formatCount(albumTotal())} 张`;
    }
    return countCached()
      ? `缓存里 ${formatCount(loadedCount())} 张，共 ${formatCount(total())} 张；连上 NAS 后刷新`
      : `已载入 ${formatCount(loadedCount())} 张，共 ${formatCount(total())} 张`;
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
    const current = place();
    if (current.kind !== "folder") return "文件夹";
    return `文件夹：${current.path === "" ? current.id : current.path}`;
  });
  const treeRowsNow = computed(() => visibleTreeRows(treeChildren(), treeExpanded()));
  /** The tree split into folders with photos and the empty folders folded away. */
  const treeRowsSplit = computed(() => {
    const rows = treeRowsNow();
    const empty = rows.filter((row) => treeCounts()[row.node.id] === 0);
    const main = rows.filter((row) => treeCounts()[row.node.id] !== 0);
    return { main, empty };
  });
  const treeShownRows = computed(() => {
    const split = treeRowsSplit();
    return emptyFoldersOpen() ? treeRowsNow() : split.main;
  });
  const treeContexts = computed(() => folderContexts(treeShownRows()));

  /** A month's first second and its last day's last second: what a header press asks for. */
  function monthStartOf(year: number, month: number): number {
    return Math.floor(Date.UTC(year, month - 1, 1) / 1000);
  }
  function monthEndOf(year: number, month: number): number {
    return Math.floor(Date.UTC(year, month, 0) / 1000);
  }

  /** The date range in the path's words: `2024年6月`, `2024`, or two days. */
  const datePathLabel = computed(() => {
    const { from, to } = filter();
    if (from === undefined && to === undefined) return "";
    if (from === undefined || to === undefined) {
      return `${from === undefined ? "最早" : dayLabel(from)} … ${to === undefined ? "最新" : dayLabel(to)}`;
    }
    const first = dayLabel(from);
    const year = Number(first.slice(0, 4));
    const month = Number(first.slice(5, 7));
    if (from === monthStartOf(year, month) && to === monthEndOf(year, month)) return `${year}年${month}月`;
    if (from === monthStartOf(year, 1) && to === monthEndOf(year, 12)) return `${year}`;
    return `${first} … ${dayLabel(to)}`;
  });

  interface Crumb {
    key: string;
    label: string;
    /** Up one level; the last crumb has none: it is the place itself. */
    up?: () => void;
  }

  /** The path: where the photos come from, one item per level, the place last. */
  const placeCrumbs = computed<Crumb[]>(() => {
    const where = place();
    const list: Crumb[] = [];
    if (where.kind === "albums") {
      if (where.albumId === undefined) {
        list.push({ key: "all", label: "全部照片", up: () => showTimeline() });
        list.push({ key: "albums", label: "相册" });
      } else {
        list.push({ key: "albums", label: "相册", up: () => place.set({ kind: "albums" }) });
        list.push({ key: "album", label: where.name === undefined || where.name === "" ? "相册" : where.name });
      }
      return list;
    }
    if (where.kind === "timeline") {
      list.push({ key: "all", label: "全部照片" });
      return list;
    }
    const rows = treeRowsNow();
    list.push({ key: "folders", label: "文件夹", up: () => showTimeline() });
    const parts = where.path.split("/").filter((part) => part !== "");
    let walked = "";
    parts.forEach((part, index) => {
      walked += `/${part}`;
      const node = rows.find((row) => row.node.name === walked)?.node;
      const last = index === parts.length - 1;
      list.push({
        key: `folder-${walked}`,
        label: folderDisplayName(part),
        up: last || node === undefined ? undefined : () => selectFolder(node),
      });
    });
    return list;
  });

  /** The album list: it has no months to jump to, and the back arrow names its parent. */
  const albumChooser = computed(() => place().kind === "albums" && albumOpen() === null);

  /** Where the user is, in one line: the crumbs, the date range, joined by `›`. */
  const pathText = computed(() => {
    const parts = placeCrumbs().map((crumb) => crumb.label);
    if (datePathLabel() !== "") parts.push(datePathLabel());
    return parts.join(" › ");
  });

  /** The nearest level above the place, when there is one (`undefined` at the top). */
  const canGoUp = computed(() => placeCrumbs().some((crumb) => crumb.up !== undefined));
  function goUp() {
    const crumbs = placeCrumbs();
    for (let index = crumbs.length - 1; index >= 0; index--) {
      const up = crumbs[index]?.up;
      if (up !== undefined) {
        up();
        return;
      }
    }
  }

  interface PathEntry {
    key: string;
    label: string;
    /** The parent's name when another row reads the same; empty otherwise. */
    note?: string;
    /** The heading it sits under: the library, 相册, or 文件夹. */
    group: string;
    depth: number;
    /** A disclosure row that opens or folds the empty folders. */
    toggle?: boolean;
    /** Keep the list open after this row runs (a disclosure, not a place). */
    keepOpen?: boolean;
    /** This row is where the user is now. */
    current?: boolean;
    run: () => void;
  }

  /** The popover's one list: the library, the albums, then the folder tree. */
  const pathEntries = computed<PathEntry[]>(() => {
    const needle = pathQuery().trim().toLowerCase();
    const hit = (text: string) => needle === "" || text.toLowerCase().includes(needle);
    const list: PathEntry[] = [];
    if (hit("全部照片")) {
      list.push({
        key: "all",
        label: "全部照片",
        group: "",
        depth: 0,
        current: place().kind === "timeline",
        run: () => showTimeline(),
      });
    }
    if (hit("相册")) {
      list.push({
        key: "albums",
        label: "全部相册",
        group: "",
        depth: 0,
        current: albumChooser(),
        run: () => showAlbums(),
      });
    }
    for (const album of albums()) {
      if (!hit(album.name)) continue;
      list.push({
        key: `album-${album.id}`,
        label: album.name,
        group: "相册",
        depth: 1,
        current: place().kind === "albums" && albumOpen() === album.id,
        run: () => void openAlbumAt(album.id),
      });
    }
    const allRows = treeRowsNow();
    const emptyRows = allRows.filter((row) => treeCounts()[row.node.id] === 0);
    const folderRows =
      needle !== ""
        ? allRows.filter(
            (row) =>
              hit(folderDisplayPath(row.node.name)) ||
              hit(row.node.name) ||
              hit(folderDisplayName(folderLeaf(row.node.name))),
          )
        : emptyFoldersOpen()
          ? allRows
          : allRows.filter((row) => treeCounts()[row.node.id] !== 0);
    const notes = folderContexts(folderRows);
    for (const row of folderRows) {
      list.push({
        key: `folder-${row.node.id}`,
        label: folderDisplayName(folderLeaf(row.node.name)),
        note: notes.get(row.node.id),
        group: "文件夹",
        depth: row.depth + 1,
        current: (() => {
          const now = place();
          return now.kind === "folder" && now.id === row.node.id;
        })(),
        run: () => selectFolder(row.node),
      });
    }
    if (needle === "" && emptyRows.length > 0) {
      list.push({
        key: "empty-folders",
        label: `空文件夹（${emptyRows.length}）`,
        group: "文件夹",
        depth: 1,
        toggle: true,
        keepOpen: true,
        run: () => emptyFoldersOpen.update((open) => !open),
      });
    }
    return list;
  });
  /**
   * Enough height for every row and heading, with room under the last one so it is
   * never cut mid-line by the scroll's edge, capped to the window.
   */
  const pathListHeight = computed(() => {
    let height = 2;
    let previous = "";
    for (const entry of pathEntries()) {
      // A heading is 16 pt line height + 8 top + 4 bottom padding = 28.
      if (entry.group !== "" && entry.group !== previous) height += 28;
      previous = entry.group;
      height += 33; // a 32 pt row and its 1 pt gap
    }
    height += 10; // bottom padding
    const room = Math.max(140, windowSize().height - 180);
    return Math.min(height, room);
  });
  const pathNeedsSearch = computed(() => 2 + albums().length + treeRowsNow().length > 8);

  function closePath() {
    pathOpen.set(false);
    pathQuery.set("");
    pathIndex.set(0);
  }

  /** The search box: a magnifier until a press or Ctrl+F opens it. */
  function openSearch() {
    searchOpen.set(true);
    searchWanted.update((count) => count + 1);
  }

  function togglePath() {
    if (pathOpen()) return closePath();
    pathOpen.set(true);
    pathQuery.set("");
    pathIndex.set(0);
    if (!albumsLoaded()) void loadAlbums();
    if (!treeSeeded) void seedTree();
  }

  function movePath(delta: number) {
    const length = pathEntries().length;
    if (length === 0) return;
    pathIndex.set((pathIndex() + delta + length) % length);
  }

  /**
   * Chooses a row. The list is a picker, so a row ends it: it goes away by itself,
   * pressed by the mouse or taken with Enter. Every row runs through here — the
   * library, the albums and the folders — so a chosen place never sits under the list
   * it was chosen from.
   */
  function runPath(index: number) {
    const entry = pathEntries()[index];
    if (entry === undefined) return;
    entry.run();
    if (entry.keepOpen !== true) closePath();
  }

  /** A month header: the month's own range, and the same header again lets it go. */
  function setMonthRange(section: TimelineSection) {
    if (section.unknown) return;
    const from = monthStartOf(section.year, section.month);
    const to = monthEndOf(section.year, section.month);
    const same = filter().from === from && filter().to === to;
    resetGridScroll();
    applyFilter({ ...filter(), from: same ? undefined : from, to: same ? undefined : to }, `date=${section.year}-${section.month}`);
  }

  /** A year on the axis: January to December, the same year again clears it. */
  function setYearRange(year: number) {
    const from = monthStartOf(year, 1);
    const to = monthEndOf(year, 12);
    const same = filter().from === from && filter().to === to;
    resetGridScroll();
    applyFilter({ ...filter(), from: same ? undefined : from, to: same ? undefined : to }, `date=${year}`);
  }

  function setRangeForLabel(label: string) {
    const section = sections().find((entry) => entry.label === label);
    if (section !== undefined) setMonthRange(section);
  }

  /** The date path's ×: back to the whole place. */
  function clearDate() {
    if (filter().from === undefined && filter().to === undefined) return;
    const previous = filter();
    const drafts = { keyword: keywordDraft(), folder: folderPath() };
    resetGridScroll();
    applyFilter({ ...filter(), from: undefined, to: undefined }, "date=-");
    showClearedToast(previous, drafts);
  }

  /** The NAS names the type facet `photo` / `video`; the bar says what people say. */
  function typeName(node: FacetNode): string {
    if (node.id === 0) return "照片";
    if (node.id === 1) return "视频";
    return node.name;
  }
  function facetCountText(key: string): string {
    const value = facetCounts()[key];
    return value === undefined ? "…" : formatCount(value);
  }

  /**
   * The open facet panel's options: the chosen one kept out (it is drawn pinned above),
   * the rest searched, sorted, grouped by brand and collapsed to eight.
   */
  const facetPanel = computed(() => {
    const kind = panel();
    const chosen =
      kind === "camera" ? filter().cameraId : kind === "lens" ? filter().lensId : filter().itemType;
    const nodes = kind === "camera" ? cameras() : kind === "lens" ? lenses() : kind === "type" ? types() : [];
    const counts = facetCounts();
    const keyOf =
      kind === "lens"
        ? (node: FacetNode) => lensKey(node.id, filter().cameraId)
        : kind === "camera"
          ? (node: FacetNode) => cameraKey(node.id)
          : (node: FacetNode) => typeKey(node.id);
    const searched = filterFacets(nodes, facetQuery());
    const rest = searched.filter((node) => node.id !== chosen);
    // A list that reorders itself under the pointer makes a press land on another
    // option (or on nothing): while any count is still on its way, the order stays
    // the names'. Once every count is here, options with nothing in them fold away
    // instead of filling the panel with zeros.
    const settled = rest.every((node) => counts[keyOf(node)] !== undefined);
    const visible = settled ? rest.filter((node) => (counts[keyOf(node)] ?? 0) > 0) : rest;
    const order = settled ? facetSort() : "name";
    const groups =
      kind === "type" || kind === "none"
        ? [{ title: "", items: sortFacets(visible, counts, keyOf, order) }]
        : groupedFacets(visible, counts, keyOf, order);
    const limited = collapseGroups(groups, FACET_COLLAPSE, facetExpanded());
    const pinned = searched.find((node) => node.id === chosen);
    return {
      kind,
      keyOf,
      groups: limited.groups,
      hidden: limited.hidden,
      chosen: pinned,
      empty: limited.groups.length === 0 && pinned === undefined,
    };
  });

  /** The album whose detail is open, when it still exists. */
  const openAlbum = computed(() => {
    const id = albumOpen();
    return id === null ? undefined : albums().find((album) => album.id === id);
  });

  /** The open album's grid, as wide as the timeline's: rows of loaded photos. */
  /** One chip per active condition; each clears only its own. */
  const chips = computed(() => {
    const current = filter();
    const list: { key: string; label: string; clear: () => void }[] = [];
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
        clear: () => applyClearing({ ...filter(), tagIds: [] }, "tags=-"),
      });
    }
    return list;
  });

  /**
   * 清空 sits in the bar only when it is not a second × for the one thing chosen:
   * two or more conditions, or a keyword in its box (which has no × of its own).
   * A single chip or date range is cleared by that chip's or the path's ×.
   */
  const showClear = computed(() => {
    const current = filter();
    if (!hasConditions(current)) return false;
    if (total() === 0 && !loading() && errorText() === "") return false;
    if (isKeywordMode(current)) return true;
    return chips().length + (current.from !== undefined || current.to !== undefined ? 1 : 0) >= 2;
  });

  /** The one notice an edge state says (rule 7): what, why, and the next step. */
  const emptyNotice = computed(() => {
    const current = filter();
    if (errorText() !== "" && total() === 0) {
      return {
        title: "离线时没有可显示的照片",
        detail: "这台电脑上还没有缓存这个视图的照片。连上 NAS 后再试。",
        tone: "empty" as const,
      };
    }
    if (isKeywordMode(current)) {
      return {
        title: `没有找到「${current.keyword.trim()}」`,
        tone: "empty" as const,
      };
    }
    if (place().kind === "folder" && !hasNonFolderCondition()) {
      return {
        title: "这个文件夹是空的",
        tone: "empty" as const,
      };
    }
    if (hasConditions(current)) {
      return {
        title: "没有符合条件的照片",
        tone: "empty" as const,
      };
    }
    return {
      title: "这个库里还没有照片",
      detail: "用 NAS 的网页版或手机上的 Synology Photos 传一些照片，再按刷新。",
      tone: "empty" as const,
    };
  });

  /**
   * Where the lightbox grows from and closes back into: the pressed tile's middle, in
   * window coordinates, so the photo visibly comes out of the cell that was pressed
   * (rule 3). The timeline and an album are two layouts, so each is measured with its
   * own rows, tile size and scroll — one origin, both grids.
   */
  const viewerOrigin = computed(() => {
    const index = viewer();
    if (index === null) return null;
    const inAlbum = viewerScope() === "album";
    const all = inAlbum ? albumRows() : rows();
    const begins = inAlbum ? albumStarts() : starts();
    const tile = inAlbum ? albumTile() : tileSize();
    const scroll = inAlbum ? albumScrollY() : scrollY();
    const rowIndex = all.findIndex((row) => row.kind === "photos" && index >= row.from && index < row.from + row.count);
    if (rowIndex < 0) return null;
    const row = all[rowIndex];
    if (row.kind !== "photos") return null;
    const column = index - row.from;
    const x = PAD + column * (tile + GAP) + tile / 2;
    const y = (begins[rowIndex] ?? 0) - scroll + tile / 2;
    const width = inAlbum ? albumWidth() : gridWidth();
    const height = inAlbum ? (albumViewHeight() > 0 ? albumViewHeight() : 700) : viewHeight() > 0 ? viewHeight() : 700;
    return {
      dx: x - width / 2,
      dy: y - height / 2,
      scale: Math.max(0.04, Math.min(0.6, tile / Math.max(width, height))),
    };
  });

  /** Everything Ctrl+K can run, built from the same state the buttons read. */
  const commands = computed<Command[]>(() => {
    const list: Command[] = [];
    for (const section of sections().slice(0, 24)) {
      const month = String(section.month).padStart(2, "0");
      list.push({
        id: `jump-${section.key}`,
        title: section.label,
        hint: `${formatCount(section.count)} 张`,
        keywords: `${section.year}-${month} ${section.year}/${section.month} ${section.year}.${section.month} ${month}/${section.year}`,
        run: () => jumpToSection(section.key),
      });
    }
    list.push({ id: "view-timeline", title: "地点：时间线", run: () => showTimeline() });
    list.push({ id: "view-albums", title: "地点：相册", run: () => showAlbums() });
    list.push({ id: "density-small", title: "缩略图：小", run: () => setDensity("small") });
    list.push({ id: "density-medium", title: "缩略图：中", run: () => setDensity("medium") });
    list.push({ id: "density-large", title: "缩略图：大", run: () => setDensity("large") });
    for (const option of SORT_OPTIONS) {
      list.push({ id: `sort-${option.key}`, title: `排序：${option.label}`, run: () => chooseSort(option.key) });
    }
    list.push({ id: "filter-camera", title: "按相机筛选", run: () => panel.set("camera") });
    list.push({ id: "filter-lens", title: "按镜头筛选", run: () => panel.set("lens") });
    list.push({ id: "filter-clear", title: "清空所有筛选", run: () => clearFilter() });
    list.push({ id: "open-selected", title: "打开选中的照片", hint: "Enter", run: () => openSelected() });
    list.push({ id: "reconnect", title: "重连 NAS", run: () => void refreshNow() });
    list.push({ id: "folder", title: "文件夹", hint: "F", run: () => toggleFolderPanel() });
    if (props.onSwitchAccount !== undefined) {
      list.push({ id: "switch-account", title: "切换账号", run: () => props.onSwitchAccount?.() });
    }
    list.push({ id: "settings", title: "设置（缓存、账号）", run: () => settingsOpen.set(true) });
    list.push({ id: "help", title: "快捷键清单", run: () => helpOpen.set(true) });
    return list;
  });

  function rowHeight(row: TimelineRow): number {
    return row.kind === "header" ? HEADER_HEIGHT : tileSize() + GRID_GUTTER;
  }

  function pageOf(index: number): number {
    return Math.floor(index / pageSize());
  }

  function itemAt(index: number): PhotoItem | undefined {
    if (index < 0 || index >= total()) return undefined;
    return pages()[pageOf(index)]?.[index % pageSize()];
  }

  /** Loads the pages covering items `from`…`to`, one request in flight per page. */
  function ensureItems(from: number, to: number, attempt?: ReloadAttempt) {
    // Offline from disk: no page requests until 重连 asks the NAS again. The tiles
    // without cached bytes keep their placeholders.
    if (offlineMode) return;
    const keyword = keywordMode() ? filter().keyword.trim() : "";
    const first = pageOf(Math.max(0, from));
    const last = pageOf(Math.min(Math.max(0, total() - 1), Math.max(from, to)));
    // A page three or more pages away from what the window wants is cancelled; a page
    // already here stays in the cache, so scrolling back is instant.
    for (const [page, controller] of pendingPages) {
      if (page < first - 6 || page > last + 6) {
        controller.abort();
        pendingPages.delete(page);
        pagesOnWire.update((count) => Math.max(0, count - 1));
      }
    }
    for (let page = first; page <= last; page++) {
      if (pages()[page] !== undefined || pendingPages.has(page)) continue;
      const controller = new AbortController();
      pendingPages.set(page, controller);
      pagesOnWire.update((count) => count + 1);
      void (async () => {
        const offset = page * pageSize();
        const askedAt = Date.now();
        perf(`page-start page=${page} offset=${offset}`);
        try {
          const items =
            keyword === ""
              ? await props.client().page(offset, pageSize(), queryOf(filter()), librarySort(), controller.signal)
              : await props.client().searchPage(offset, pageSize(), keyword);
          pages.update((current) => ({ ...current, [page]: items }));
          if (attempt !== undefined && reloadAttempt === attempt && attempt.seq === filterSeq) {
            attempt.pageArrived = true;
            reloadAttempt = null;
            lastGoodTimeline = captureTimeline();
          }
          perf(`page-done page=${page} offset=${offset} ms=${Date.now() - askedAt} items=${items.length}`);
          if (page === 0) {
            perf(`first-page ${Date.now() - startedAt}ms rows=${items.length} total=${total()}`);
          }
        } catch (error) {
          // The window left this page: the cancellation is not a failure to show.
          if (controller.signal.aborted) return;
          if (error instanceof SessionExpiredError) {
            props.onSessionExpired();
            return;
          }
          // The new query's first page failed: put the previous grid back on screen
          // and leave 重试 to run the intended query again.
          if (attempt !== undefined && reloadAttempt === attempt && attempt.seq === filterSeq && !attempt.handled) {
            attempt.handled = true;
            reloadAttempt = null;
            restoreTimeline(attempt.snapshot);
            loading.set(false);
            searching.set(false);
            failAction(error, attempt.retry);
            console.error(`[synphoneo] 加载失败: ${messageOf(error)}`);
            return;
          }
          errorText.set(messageOf(error));
          console.error(`[synphoneo] 加载失败: ${messageOf(error)}`);
        } finally {
          if (pendingPages.get(page) === controller) {
            pendingPages.delete(page);
            pagesOnWire.update((count) => Math.max(0, count - 1));
          }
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

  /** The year axis expands while the grid moves, then folds back to its line. */
  let axisTimer: ReturnType<typeof setTimeout> | undefined;
  function touchAxis() {
    axisActive.set(true);
    if (axisTimer !== undefined) clearTimeout(axisTimer);
    axisTimer = setTimeout(() => axisActive.set(false), 800);
  }

  /** Until then a scroll message may describe the grid as it was before the jump. */
  let stickySettledAt = 0;

  function onScroll(event: { offset: { y: number }; size: { height: number } }) {
    // The first measurement is not a scroll: it would flash the whole axis open at
    // launch. Only a moved grid expands it.
    if (event.offset.y !== scrollY()) touchAxis();
    const all = rows();
    if (all.length === 0) return;
    if (event.size.height > 0 && event.size.height !== viewHeight()) viewHeight.set(event.size.height);
    scrollY.set(event.offset.y);
    layoutScroll = event.offset.y;
    const row = rowAtOffset(starts(), event.offset.y);
    topPhotoCache = firstPhotoOfRow(all, all[rowAtOffset(starts(), event.offset.y + STICKY_HEIGHT)]);
    if (row !== windowStart()) {
      windowStart.set(row);
      scheduleSave();
    }
    touchRow(row, false);
    // The bar names the month of the first row under it. A header that has just
    // gone behind the bar belongs to the photos above it, not to what is on screen.
    // A jump has already named its own month: the message that follows it can still
    // carry the offset the grid had before, and must not put that month back.
    if (Date.now() >= stickySettledAt) {
      const underSticky = all[rowAtOffset(starts(), event.offset.y + STICKY_HEIGHT)];
      const namedUnder = sections()[underSticky?.section ?? 0];
      if (namedUnder !== undefined) sticky.set(namedUnder.label);
    }

    // Two screenfuls ahead, too: a fast fling should not show placeholders for long.
    const perRow = tileSize() + GRID_GUTTER;
    const ahead = Math.ceil(event.size.height / perRow) * 2;
    touchRow(Math.min(all.length - 1, row + ahead), false);
  }

  /** The row whose photos include `index`, or -1. */
  function rowOfIndex(index: number): number {
    return rows().findIndex((row) => row.kind === "photos" && index >= row.from && index < row.from + row.count);
  }

  /** Moves the keyboard's photo, and scrolls only when it left the window (rule 4). */
  function selectIndex(index: number) {
    if (total() === 0) return;
    const clamped = Math.max(0, Math.min(total() - 1, index));
    selected.set(clamped);
    ensureItems(clamped - 1, clamped + 1);
    const rowIndex = rowOfIndex(clamped);
    if (rowIndex < 0) return;
    const top = starts()[rowIndex] ?? 0;
    const viewport = viewHeight() > 0 ? viewHeight() : tileSize() * 5;
    if (top < scrollY() || top + tileSize() > scrollY() + viewport) {
      scrollRef?.scrollTo({ y: Math.max(0, top - 4), animated: false });
      layoutScroll = Math.max(0, top - 4);
      windowStart.set(rowIndex);
      touchRow(rowIndex);
    }
  }

  /** Arrows move by one photo; Page keys by a screen, keeping the column. */
  function moveSelection(delta: number, rowDelta: number) {
    if (total() === 0) return;
    const from = selected() < 0 ? 0 : selected();
    if (rowDelta === 0) {
      selectIndex(from + delta);
      return;
    }
    const all = rows();
    if (all.length === 0) return;
    const rowIndex = Math.max(0, rowOfIndex(from));
    const row = all[rowIndex];
    const column = row.kind === "photos" ? from - row.from : 0;
    let target = Math.max(0, Math.min(all.length - 1, rowIndex + rowDelta));
    while (target > 0 && target < all.length - 1 && all[target].kind !== "photos") target += rowDelta > 0 ? 1 : -1;
    const next = all[target];
    if (next.kind !== "photos") return;
    selectIndex(next.from + Math.min(column, next.count - 1));
  }

  function openSelected() {
    const index = selected();
    if (index < 0 || index >= total()) return;
    viewerScope.set("timeline");
    // A keyboard action has no animation: the photo is there, at its size.
    viewerInstant = true;
    viewer.set(index);
  }

  /** How many rows a PageUp/PageDown crosses. */
  function rowsPerScreen(): number {
    return Math.max(1, Math.floor((viewHeight() > 0 ? viewHeight() : 700) / (tileSize() + GRID_GUTTER)));
  }

  /** A jump that was issued before the load it needs had finished. */
  const pendingTimelineJump = signal<{ key: string; sort: string; query: string } | null>(null);

  /**
   * Asks for a month's own header. A page that is still on the wire is waited for,
   * and a jump whose order or place changed after it was issued is dropped.
   */
  function jumpToSection(key: string) {
    pendingTimelineJump.set({ key, sort: librarySort(), query: loadedQuery });
  }

  /**
   * Takes the grid to a month's own header, one frame, no animation. The header sits
   * right under the sticky bar, so the bar names it and its first photo row is the
   * first one on screen. The first section clamps to 0, the last to the grid's end.
   */
  function landOnSection(key: string) {
    const all = rows();
    const sectionIndex = sections().findIndex((section) => section.key === key);
    if (sectionIndex < 0 || all.length === 0) return;
    const section = sections()[sectionIndex];
    const header = headerRowOfSection(all, sectionIndex);
    perf(`jump key=${section.key} offset=${section.offset} row=${header}`);
    stickySettledAt = Date.now() + 350;
    sticky.set(section.label);
    topPhotoCache = section.offset;
    windowStart.set(header);
    touchRow(header, false);
    // The month's own page and the next one, in parallel: the jump does not wait for a
    // page to arrive before it asks for the photos that follow it.
    ensureItems(section.offset, section.offset + pageSize() * 2 - 1);
    const sectionY = sectionTop(all, starts(), sectionIndex, STICKY_HEIGHT);
    layoutScroll = sectionY;
    scrollRef?.scrollTo({ y: sectionY, animated: false });
    selected.set(Math.max(0, section.offset));
    scheduleSave();
  }

  // The load the jump met, then the jump: the page it names is here before the scroll
  // is sent, so the rows do not move under it afterwards. A new album, order or
  // filter after the press means the jump is not what the view is any more: drop it.
  effect(() => {
    const jump = pendingTimelineJump();
    if (jump === null) return;
    if (albumOpen() !== null || librarySort() !== jump.sort || loadedQuery !== jump.query) {
      pendingTimelineJump.set(null);
      return;
    }
    if (loading() || pagesOnWire() > 0) return;
    const chapters = sections();
    const index = chapters.findIndex((section) => section.key === jump.key);
    const all = rows();
    if (index < 0 || all.length === 0) return;
    const section = chapters[index];
    // A page this month needs that has not arrived: ask for it and wait, unless the
    // NAS already said it will not come (then the jump lands on what is here).
    if (pages()[pageOf(section.offset)] === undefined && errorText() === "") {
      ensureItems(section.offset, section.offset + pageSize() * 2 - 1);
      return;
    }
    pendingTimelineJump.set(null);
    landOnSection(jump.key);
  });

  /** The month the grid is on now: what "上方/下方" counts from. */
  const monthHere = computed(() => {
    if (albumOpen() !== null) return albumSections().find((section) => section.label === albumSticky())?.key ?? "";
    return sections().find((section) => section.label === sticky())?.key ?? "";
  });

  /** The month in view in the box's own writing (`2026-10`), or "" when it has none. */
  const monthHereText = computed(() => {
    const chapters = albumOpen() !== null ? albumSections() : sections();
    const section = chapters.find((entry) => entry.key === monthHere());
    if (section === undefined || section.year === 0 || section.month === 0) return "";
    return `${section.year}-${String(section.month).padStart(2, "0")}`;
  });

  // The box names the month the view is on whenever nobody is writing in it: a jump
  // that lands, a scroll that settles and a jump that is dropped all leave the text
  // saying the month the grid is really on, never one it is not on yet.
  effect(() => {
    if (monthTyping() || monthOpen() || monthCleared()) return;
    const here = monthHereText();
    monthShown.set(here);
    if (monthDraft() !== here) monthDraft.set(here);
  });

  /**
   * The list under the month box. An album reads forward only when the jump is taken,
   * so a month it has not read yet is offered as the month asked for: the golden
   * answer is read then, never a neighbour of the pages that happen to be loaded.
   */
  const monthList = computed(() => {
    const chapters = albumOpen() !== null ? albumSections() : sections();
    const list = monthChoices(monthDraft(), chapters, monthHere());
    if (albumOpen() === null) return list;
    // A month the album has already read is the month it lists (or the nearest one
    // with photos, for a gap): no page still on its way can change that answer.
    const query = list.query;
    const read =
      query.kind === "month"
        ? chapters.some((entry) => entry.year === query.year && entry.month === query.month)
        : list.rows.length > 0;
    if (read) return list;
    if (query.kind !== "month" && query.kind !== "year") return list;
    if (albumPhotos().length >= albumTotal()) return list;
    // The album runs newest first: a month above what is read cannot be further down,
    // but an older one may still sit on a page nobody has asked for yet.
    if (query.kind === "month" && chapters.length > 0) {
      const oldest = chapters[chapters.length - 1];
      const target = query.year * 12 + query.month;
      if (target >= oldest.year * 12 + oldest.month) return list;
    }
    const year = query.year;
    const month = query.kind === "month" ? query.month : 0;
    const here = chapters.find((section) => section.key === monthHere());
    const distance = here === undefined ? 0 : year * 12 + (month === 0 ? 1 : month) - (here.year * 12 + here.month);
    // The grid runs newest first: a later month is above the one in view.
    const away = distance === 0 ? "就是这里" : distance > 0 ? `上方 ${distance} 个月` : `下方 ${-distance} 个月`;
    return {
      query: list.query,
      rows: [
        {
          key: month === 0 ? `${year}-year` : `${year}-${month}`,
          year,
          month,
          label: jumpLabel({ year, month }),
          count: -1,
          distance,
          detail: `读取相册后显示张数 · ${away}`,
        },
      ],
    };
  });

  /** The list is drawn only while it has a month to name. */
  const monthListShown = computed(() => monthOpen() && monthList().rows.length > 0);
  /**
   * The row Enter takes before an arrow moves the choice: the typed month itself
   * when it is listed, else the month of the list nearest the one in view.
   */
  const monthDefaultIndex = computed(() => {
    const rows = monthList().rows;
    if (rows.length === 0) return 0;
    const query = monthList().query;
    if (query.kind === "month") {
      const exact = rows.findIndex((row) => row.year === query.year && row.month === query.month);
      if (exact >= 0) return exact;
    }
    if (query.kind === "year" || query.kind === "monthNumber") {
      let best = 0;
      for (let index = 1; index < rows.length; index++) {
        if (Math.abs(rows[index]!.distance) < Math.abs(rows[best]!.distance)) best = index;
      }
      return best;
    }
    return 0;
  });
  const pickedMonthIndex = () => (monthChoice() < 0 ? monthDefaultIndex() : monthChoice());

  // Typing a month asks for that month's page while the keys are still going: Enter
  // lands on photos that are already here (or already on their way), not on a request
  // that starts at the moment of the press. The next page comes with it.
  let prefetchedMonth = "";
  effect(() => {
    if (!monthOpen() || albumOpen() !== null) return;
    // A letter or two is not a month yet; asking for the top month on every keystroke
    // would be a request nobody asked for.
    if (monthDraft().trim().length < 4) return;
    const row = monthList().rows[0];
    if (row === undefined) return;
    const section = sections().find((entry) => entry.key === row.key);
    if (section === undefined) return;
    const key = `${section.key}:${section.offset}:${pageSize()}`;
    if (key === prefetchedMonth) return;
    prefetchedMonth = key;
    ensureItems(section.offset, section.offset + pageSize() * 2 - 1);
  });

  /** The row Enter takes: the highlighted one, else the list's default row. */
  function pickedMonth(): MonthChoice | undefined {
    const rows = monthList().rows;
    if (rows.length === 0) return undefined;
    return rows[Math.min(Math.max(pickedMonthIndex(), 0), rows.length - 1)];
  }

  /** Puts the list away; the box goes back to naming the month the view is on. */
  function closeMonth() {
    monthOpen.set(false);
    monthHint.set(false);
    monthChoice.set(-1);
    monthTyping.set(false);
    monthDraft.set("");
  }

  /**
   * A jump that landed: the box goes back to its placeholder, ready for the next month,
   * with the keyboard still in it. It stays empty until the focus leaves, and then names
   * the month in view again. A jump that did not land — text that is no month, a jump
   * another album or order dropped, pages that never arrived — calls none of this, so
   * what was typed is kept, to be corrected rather than retyped.
   */
  function monthJumped() {
    // The guard goes first: emptying the box is what the month-in-view effect would
    // otherwise answer by putting the month back in.
    monthCleared.set(true);
    monthDraft.set("");
    monthShown.set("");
    monthInput?.focus();
  }

  /**
   * Up/Down walk the list from the row Enter would take now (the default row, while
   * nothing is highlighted), wrapping at both ends. So the first press of Down
   * visibly moves.
   */
  function moveMonthChoice(delta: number) {
    const rows = monthList().rows;
    if (rows.length === 0) return;
    const at = pickedMonthIndex();
    monthChoice.set(delta > 0 ? (at + 1) % rows.length : (at - 1 + rows.length) % rows.length);
  }

  /** Goes to the month a row names: the grid's section, or the album's pages. */
  function jumpToMonth(choice: MonthChoice) {
    if (albumOpen() !== null) {
      const section = choice.count < 0 ? undefined : albumSections().find((entry) => entry.key === choice.key);
      if (section !== undefined) {
        scrollAlbumToSection(section);
        showToast(`已跳到 ${section.label}`);
        monthJumped();
        return;
      }
      void jumpAlbumToMonth({ year: choice.year, month: choice.month }, choice.label, monthJumped);
      return;
    }
    const section = sections().find((entry) => entry.key === choice.key);
    if (section !== undefined) {
      jumpToSection(section.key);
      showToast(`已跳到 ${section.label}`);
      monthJumped();
    }
  }

  /** Enter: the highlighted row, else the first; text that is no month says how to write one. */
  function submitMonth() {
    const choice = pickedMonth();
    if (choice === undefined) {
      if (monthDraft().trim() === "") return;
      monthHint.set(true);
      return;
    }
    jumpToMonth(choice);
    closeMonth();
  }

  /**
   * The lightbox goes back into the tile it came from before it goes away (rule 3),
   * so the grid is found exactly where it was left. A close already under way
   * finishes at once; with the system's animations off it never starts.
   */
  function closeViewer(instant = false) {
    if (viewer() === null) return;
    // The video stops with the close, not when the exit move lands.
    stopVideo();
    if (instant) {
      // Esc, Enter and the arrow keys are keyboard actions: they do not animate.
      viewerClosing.set(false);
      viewer.set(null);
      return;
    }
    if (viewerClosing()) {
      viewerClosing.set(false);
      viewer.set(null);
      return;
    }
    if (viewerOrigin() === null) {
      viewer.set(null);
      return;
    }
    // Played, like the open, so the frame after the press is already the move: a
    // transition here showed two frames of black before the grid came back.
    viewerClosing.set(true);
    viewerMove.stop();
    scrimMove.stop();
    void viewerMove.play(viewerFrames(viewerOrigin(), true));
    void scrimMove.play(scrimFrames(true));
    // One frame after the move has landed, not on the frame it lands: the photo is
    // already out of sight by then, and the window is gone before it can flicker.
    afterMotion(
      "viewer",
      () => {
        // A newer photo, or a close that was finished by hand, is not this one's.
        if (!viewerClosing()) return;
        viewerClosing.set(false);
        viewer.set(null);
      },
      // The exit's own time, plus the frame that lets it land: a close waits no longer
      // than the move it plays.
      FRAME_MS - (MOTION.viewer.ms - VIEWER_EXIT_MS),
    );
  }

  /** A close that is not an arrival anywhere: a new album, a new place, a new session. */
  function shutViewer() {
    stopVideo();
    viewerClosing.set(false);
    viewer.set(null);
  }

  function step(delta: number) {
    const index = viewer();
    if (index === null || viewerClosing()) return;
    const next = index + delta;
    if (next < 0 || next >= viewerTotal()) return;
    stopVideo();
    viewer.set(next);
    ensureViewerItems(next);

    // The neighbours go through the cache too: a revisit asks the NAS for nothing.
    const neighbours: PhotoItem[] = [];
    for (const look of [next + 1, next - 1]) {
      const item = viewerItemAt(look);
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
    layoutScroll = y;
    scrollRef?.scrollTo({ y, animated: false });
  }

  /**
   * The lightbox's photo: the album's own list when it was opened from an album
   * grid, the timeline's pages otherwise. One index, two sources — so stepping,
   * zoom, EXIF and the original all stay the code that was already proven.
   */
  function viewerItemAt(index: number): PhotoItem | undefined {
    if (viewerScope() === "album") return albumPhotos()[index];
    return itemAt(index);
  }
  /** How many photos the lightbox can step through. */
  const viewerTotal = computed(() =>
    viewerScope() === "album" ? Math.max(albumTotal(), albumPhotos().length) : total(),
  );
  /** How many of those are on hand (an album arrives a page at a time). */
  const viewerLoaded = computed(() => (viewerScope() === "album" ? albumPhotos().length : loadedCount()));

  /** Keeps the photos beside the lightbox's own on hand: a page either way. */
  function ensureViewerItems(index: number) {
    if (viewerScope() === "album") {
      if (index >= albumPhotos().length) void loadAlbumPhotos(index);
      return;
    }
    ensureItems(index - 2, index + 2);
  }

  const viewerLabel = computed(() => {
    const index = viewer();
    if (index === null) return "";
    const count = formatCount(viewerLoaded());
    return `${index + 1} / ${count}`;
  });
  /**
   * What the lightbox says to a reader: the place and the file's name. The top-left
   * line shows the place only; a reader still hears which photo it is (specs §9.7).
   */
  const viewerSpoken = computed(() => {
    const index = viewer();
    if (index === null) return "";
    const item = viewerItemAt(index);
    const count = formatCount(viewerLoaded());
    return item === undefined ? `${index + 1} / ${count}` : `${index + 1} / ${count} · ${item.filename}`;
  });
  const viewerItem = computed(() => {
    const index = viewer();
    return index === null ? undefined : viewerItemAt(index);
  });
  /** Only a video row plays here; a live photo still opens as its still. */
  const viewerIsVideo = computed(() => viewerItem()?.type === "video");

  /**
   * The big thumbnail, from the cache. This is the picture the lightbox draws — and
   * the reason it used to draw nothing: `ThumbService.url()` answers "" for a size
   * nobody asked for, and no code ever asked for `xl`. The viewer now does (below).
   */
  const viewerXl = computed(() => {
    const item = viewerItem();
    const source = props.thumbs;
    if (item === undefined || source === undefined) return "";
    thumbTick();
    return source.url(item, "xl");
  });
  /** The grid's own tile, shown scaled up until the big one is here: never a black gap. */
  const viewerThumb = computed(() => {
    const item = viewerItem();
    const source = props.thumbs;
    if (item === undefined || source === undefined) return "";
    thumbTick();
    return source.url(item, "m");
  });
  const viewerSrc = computed(() => {
    const item = viewerItem();
    if (item === undefined) return "";
    // No cache at all (a fixture, or the cache off): the NAS's own URL, as before.
    if (props.thumbs === undefined) return thumbUrl(base(), sid(), item, item.ready.xl ? "xl" : "m");
    const big = viewerXl();
    return big !== "" ? big : viewerThumb();
  });
  /** The photo is on screen at its real size (false while the small one stands in). */
  const viewerSharp = computed(() => viewerXl() !== "" || props.thumbs === undefined);
  /** What went wrong, in the NAS's or the platform's own words. */
  const viewerNotice = computed(() => {
    const item = viewerItem();
    if (item === undefined || viewerIsVideo()) return "";
    if (viewerSrc() !== "") return "";
    const source = props.thumbs;
    if (viewerImageError() !== "") return `取不到这张图：${viewerImageError()}`;
    if (source === undefined) return "";
    thumbTick();
    if (source.state(item, "xl") !== "failed") return "";
    const why = source.failure(item, "xl");
    return why === "" ? "取不到这张图，NAS 没有返回内容" : `取不到这张图：${why}`;
  });
  /** Nothing to draw yet, and nothing to report: a placeholder, not a black area. */
  const viewerSpinner = computed(() => !viewerIsVideo() && viewerSrc() === "" && viewerNotice() === "");
  /** The photo is not on screen yet, or failed: zoom and information have nothing to act on. */
  const viewerControlsOff = computed(() => viewerSpinner() || viewerNotice() !== "" || viewerSrc() === "");
  /** 打开原图 waits until the sharp picture is here; the quick thumbnail standing in is not the image yet. */
  const openOriginalOff = computed(() => viewerControlsOff() || (!viewerIsVideo() && viewerSharp() === false));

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

  /**
   * How a tile's thumbnail stands, for the tile to draw the same fact the viewer
   * will: a photo that will not load says so at once, instead of waiting for a
   * placeholder to turn into one in a minute.
   */
  function thumbState(item: PhotoItem, size: ThumbSize): ThumbState {
    const source = props.thumbs;
    if (source === undefined) return "ready";
    thumbTick();
    return source.state(item, size);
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
    // The cache steps aside for five seconds first, so the words on screen can be
    // "撤销" rather than "再取一次": the bytes did not go anywhere yet.
    const parking = await source.park();
    thumbTick.update((n) => n + 1);
    cacheClearedAt = Date.now();
    if (parking !== null) {
      // The tiles already on screen keep their pictures (their URLs did not move).
      showToast("已清空缓存", {
        undoLabel: "撤销",
        undo: () => {
          void parking.restore().then(() => {
            thumbTick.update((n) => n + 1);
            source.want(collectVisible(), "m");
          });
        },
        onGone: () => void parking.discard(),
      });
      return;
    }
    // No directory of its own, or the move was refused: delete, and say so.
    const removed = await source.clear();
    thumbTick.update((n) => n + 1);
    console.log(`[thumbs] 缓存已直接清空：${removed} 条（无法挪开则不提供撤销）`);
    source.want(collectVisible(), "m");
    showToast("已清空缓存", {
      undoLabel: "再取一次",
      undo: () => source.want(collectVisible(), "m"),
    });
  }
  /** The pixel size the row reported, for the EXIF line's last field. */
  const viewerSize = computed(() => {
    const index = viewer();
    const item = index === null ? undefined : viewerItemAt(index);
    if (item?.width === undefined || item.height === undefined) return undefined;
    return { width: item.width, height: item.height };
  });

  /** Clears the failed action's retry; a new action or a successful load owns the strip. */
  function clearRetry() {
    retryAction = null;
    retryable.set(false);
  }

  /** One failed action: name the reason and, when it can be run again, offer 重试. */
  function failAction(error: unknown, retry: (() => void) | null) {
    errorText.set(messageOf(error));
    retryAction = retry;
    retryable.set(retry !== null);
  }

  /** The offline strip's 重试: run the intended query or album action again. */
  function retryFailed() {
    const run = retryAction;
    if (run === null) return;
    void run();
  }

  /** What the timeline shows right now, for putting back after a failed change. */
  function captureTimeline(): TimelineSnapshot {
    const snapshot: TimelineSnapshot = {
      filter: filter(),
      place: place(),
      folderPath: folderPath(),
      sort: librarySort(),
      sections: sections(),
      rows: rows(),
      starts: starts(),
      total: total(),
      pages: pages(),
      loadedQuery,
      loadedSort,
      sticky: sticky(),
      selected: selected(),
      windowStart: windowStart(),
      layoutScroll,
      topPhotoCache,
      scrollY: scrollY(),
      provisionalPainted,
      firstLoadPending,
      monthsLoaded,
      countCached: countCached(),
    };
    if (snapshot.sections.length > 0 && snapshot.rows.length === 0) {
      const built = buildRows(snapshot.sections, columns());
      snapshot.rows = built;
      snapshot.starts = rowStarts(built, tileSize());
    }
    return snapshot;
  }

  /** Puts the previous results, place, filter and scroll back after a failed change. */
  function restoreTimeline(snapshot: TimelineSnapshot) {
    for (const controller of pendingPages.values()) controller.abort();
    pendingPages.clear();
    pagesOnWire.set(0);
    filter.set(snapshot.filter);
    place.set(snapshot.place);
    folderPath.set(snapshot.folderPath);
    librarySort.set(snapshot.sort);
    loadedQuery = snapshot.loadedQuery;
    loadedSort = snapshot.loadedSort;
    monthsLoaded = snapshot.monthsLoaded;
    provisionalPainted = snapshot.provisionalPainted;
    firstLoadPending = snapshot.firstLoadPending;
    pendingAnchor = null;
    sections.set(snapshot.sections);
    rows.set(snapshot.rows);
    starts.set(snapshot.starts);
    total.set(snapshot.total);
    pages.set(snapshot.pages);
    countCached.set(snapshot.countCached);
    sticky.set(snapshot.sticky);
    selected.set(snapshot.selected);
    windowStart.set(snapshot.windowStart);
    layoutScroll = snapshot.layoutScroll;
    topPhotoCache = snapshot.topPhotoCache;
    scrollY.set(snapshot.scrollY);
    axisPreview.set("");
    dragSection = undefined;
    scrollRef?.scrollTo({ y: snapshot.scrollY, animated: false });
  }

  /** What an open album shows right now, for putting back after a failed change. */
  function captureAlbum(): AlbumSnapshot {
    return {
      place: place(),
      albumPhotos: albumPhotos(),
      albumTotal: albumTotal(),
      albumSticky: albumSticky(),
      albumAxisPreview: albumAxisPreview(),
      albumPhotosError: albumPhotosError(),
      albumPassphraseError: albumPassphraseError(),
      albumLocked: albumLocked(),
      albumSorts: albumSorts(),
      albumScrollY: albumScrollY(),
      albumRestoreTo: albumRestoreTo(),
    };
  }

  /** Puts the previous album grid and order back after a failed switch or sort. */
  function restoreAlbum(snapshot: AlbumSnapshot) {
    albumFallback = null;
    invalidateAlbumPage();
    place.set(snapshot.place);
    albumSorts.set(snapshot.albumSorts);
    albumPhotos.set(snapshot.albumPhotos);
    albumTotal.set(snapshot.albumTotal);
    albumSticky.set(snapshot.albumSticky);
    albumAxisPreview.set(snapshot.albumAxisPreview);
    albumPhotosError.set(snapshot.albumPhotosError);
    albumPassphraseError.set(snapshot.albumPassphraseError);
    albumLocked.set(snapshot.albumLocked);
    albumScrollY.set(snapshot.albumScrollY);
    albumRestoreTo.set(0);
    albumScrollRef?.scrollTo({ y: snapshot.albumScrollY, animated: false });
  }

  /** The offline snapshot built from what the screen is showing now. */
  function buildOfflineSnapshot(): OfflineSnapshot | null {
    if (props.offline === undefined) return null;
    // A save scheduled before the session ended can land after the library is
    // already hidden behind the re-login form: there is no client to name then.
    const client: SynologyPhotos | null = props.client();
    if (client === null) return null;
    const identity = identityOf(client.baseUrl, client.account);
    const previous = offlineSnapshot !== null && offlineSnapshot.identity === identity ? offlineSnapshot : null;
    let timeline = previous?.timeline;
    let albumCache = previous?.albums;
    const where = place();
    if (where.kind !== "albums") {
      const list = sections();
      if (list.length > 0 && total() > 0 && loadedQuery !== "") {
        const all = rows();
        const anchor = all.length === 0 ? { itemIndex: 0 } : itemAtRow(all, list, windowStart());
        const center = pageOf(anchor.itemIndex);
        const keep: Record<string, PhotoItem[]> = {};
        const loaded = pages();
        // The pages around the place the user left: enough to draw the grid at once.
        for (let page = Math.max(0, center - 2); page <= center + 3; page++) {
          const items = loaded[page];
          if (items !== undefined) keep[String(page)] = items;
        }
        if (Object.keys(keep).length > 0) {
          timeline = {
            queryKey: loadedQuery,
            sort: loadedSort,
            total: total(),
            sections: list.slice(),
            pages: keep,
          };
        }
      }
    } else {
      const list = albums();
      if (albumsLoaded() || list.length > 0) {
        const openId = albumOpen();
        const open =
          openId !== null && (albumPhotos().length > 0 || albumTotal() === 0)
            ? {
                id: openId,
                sort: openAlbumSort(),
                total: albumTotal(),
                photos: albumPhotos().slice(0, Math.max(pageSize() * 2, 240)),
              }
            : previous?.albums?.open;
        albumCache = { albums: list.slice(), ...(open === undefined ? {} : { open }) };
      }
    }
    if (timeline === undefined && albumCache === undefined) return null;
    return {
      version: 1,
      identity,
      createdAt: Date.now(),
      ...(timeline === undefined ? {} : { timeline }),
      ...(albumCache === undefined ? {} : { albums: albumCache }),
    };
  }

  /** Writes the current view for the next cold start; a disk that refuses is silent. */
  function saveOfflineNow() {
    if (props.offline === undefined) return;
    const snapshot = buildOfflineSnapshot();
    if (snapshot === null) return;
    offlineSnapshot = snapshot;
    void props.offline.save(snapshot).catch((error: unknown) => {
      console.error(`[offline] save failed: ${messageOf(error)}`);
    });
  }

  function scheduleOfflineSave() {
    if (props.offline === undefined) return;
    if (offlineSaveTimer !== undefined) clearTimeout(offlineSaveTimer);
    offlineSaveTimer = setTimeout(() => {
      offlineSaveTimer = undefined;
      saveOfflineNow();
    }, 350);
  }

  /** The toolbar's refresh: one at a time, and it brings every visible panel back. */
  async function refreshNow() {
    if (refreshing()) return;
    refreshing.set(true);
    clearRetry();
    offlineMode = false;
    let ok = true;
    try {
      if (place().kind === "albums") {
        albumsLoaded.set(false);
        const albumsOk = await loadAlbums();
        if (!albumsOk) ok = false;
        if (albumOpen() !== null) {
          const albumOk = await refreshOpenAlbum();
          if (!albumOk) ok = false;
        }
      } else {
        const started = filterSeq;
        await reload(filter(), { sort: librarySort() });
        if (filterSeq === started + 1 && errorText() !== "") ok = false;
      }
      const openPanel = panel();
      if (openPanel === "folder") {
        const treeOk = await refreshTree();
        if (!treeOk) ok = false;
      } else if (openPanel === "camera" || openPanel === "lens" || openPanel === "type") {
        const facetOk = await loadFacets(filter().cameraId, true);
        if (!facetOk) ok = false;
      }
      if (ok) {
        errorText.set("");
        clearRetry();
        countCached.set(false);
        props.onReconnected?.();
        scheduleSave();
      }
    } finally {
      refreshing.set(false);
    }
  }

  /**
   * The request filter: the place's folder rides along as a parameter, and is never
   * a chip of its own — a folder is somewhere to be, not something to narrow.
   */
  function queryOf(next: PhotoFilter, where: Place = place()): PhotoFilter {
    return { ...next, folderId: where.kind === "folder" ? where.id : undefined };
  }

  /** The last scroll offset the grid reported; a resize maps it to the new rows. */
  let layoutScroll = 0;
  /** The first photo at the top of the grid; a resize keeps it there. */
  let topPhotoCache = 0;

  /** A new place starts at its top, with the same filter it had before. */
  function resetGridScroll() {
    layoutScroll = 0;
    topPhotoCache = 0;
    windowStart.set(0);
    selected.set(-1);
    scrollY.set(0);
    sticky.set("");
    // A drag preview belongs to the axis the pointer was on: a new place starts
    // without one, so an old month never hangs over the grid beside the new one.
    axisPreview.set("");
    dragSection = undefined;
    scrollRef?.scrollTo({ y: 0, animated: false });
  }

  /** Numbers each filter reload, so only the newest one writes what is on screen. */
  let filterSeq = 0;
  /** The query `pages` belong to, so coming back to the timeline needs no recount. */
  let loadedQuery = "";
  /** The sort those rows came from: a new order counts as a new query. */
  let loadedSort: SortKey = DEFAULT_SORT;
  /** The last coherent result, used when a failed action follows an unfinished one. */
  let lastGoodTimeline: TimelineSnapshot | null = null;
  /** The failed action's way back: 重试 runs it again. */
  let retryAction: (() => void | Promise<void>) | null = null;
  /** The last view on disk, read at start and updated as pages arrive. */
  let offlineSnapshot: OfflineSnapshot | null = null;
  let offlineSaveTimer: ReturnType<typeof setTimeout> | undefined;
  /** The initial page request of the current reload, so its failure can restore the old grid. */
  let reloadAttempt: ReloadAttempt | null = null;
  /** A failed album change that puts the previous album's content back. */
  let albumFallback: ((error: unknown) => void) | null = null;
  /** True while the screen is showing only the disk cache; pages wait for 重连. */
  let offlineMode = false;

  /** The whole list for one filter; a keyword is its own (slow) path. */
  async function reload(next: PhotoFilter, options: ReloadOptions = {}) {
    const before = captureTimeline();
    const fallback =
      before.rows.length > 0 || before.total > 0 || before.sections.length > 0
        ? before
        : (lastGoodTimeline ?? before);
    const intendedFilter: PhotoFilter = { ...next };
    const nextPlace = options.place ?? place();
    const nextPath =
      options.folderPath !== undefined
        ? options.folderPath
        : nextPlace.kind === "folder"
          ? nextPlace.path
          : "";
    const nextSort = options.sort ?? librarySort();
    // Name the intended place and order at once (optimistic rule 5); a failure puts
    // the previous place/order/grid back from the snapshot below.
    place.set(nextPlace);
    folderPath.set(nextPath);
    librarySort.set(nextSort);
    const query = queryOf(next);
    const queryKey = JSON.stringify(query);
    // Compare with the query the rows on screen came from, not with the place after
    // the press: switching to an empty folder used to keep the old grid's rows.
    const changed = queryKey !== loadedQuery || nextSort !== loadedSort;
    // A refresh of the same view keeps the pages on screen until the NAS answers:
    // an offline or expired answer then leaves the loaded grid where it was.
    const refresh = !changed && loadedQuery === queryKey && rows().length > 0;
    const seq = ++filterSeq;
    loadedQuery = queryKey;
    loadedSort = nextSort;
    offlineMode = false;
    clearRetry();
    const attempt: ReloadAttempt = {
      seq,
      snapshot: fallback,
      retry: refresh
        ? null
        : () => {
            void reload(intendedFilter, { place: nextPlace, folderPath: nextPath, sort: nextSort });
          },
      pageArrived: false,
      handled: false,
    };
    reloadAttempt = attempt;
    const beganAt = Date.now();
    loading.set(true);
    errorText.set("");
    // The filter is the narrowing only; the folder lives in the place.
    filter.set({ ...next, folderId: undefined });
    // Optimistic (rule 5): a new filter lands as a chip and a title at once; the old
    // grid goes, and the first page draws as soon as the NAS sends it — the count and
    // the month buckets fill in behind it instead of holding the screen hostage.
    if (changed) {
      sections.set([]);
      rows.set([]);
      starts.set([]);
      total.set(0);
      countCached.set(false);
      selected.set(-1);
      provisionalPainted = false;
    }
    if (!refresh) {
      pages.set({});
      topPhotoCache = 0;
    }
    if (!refresh) {
      sticky.set("");
      axisPreview.set("");
      dragSection = undefined;
      layoutScroll = 0;
      windowStart.set(0);
      scrollRef?.scrollTo({ y: 0, animated: false });
    }
    if (!refresh && !isKeywordMode(next)) {
      firstLoadPending = true;
      ensureItems(0, pageSize() - 1, attempt);
    }
    try {
      const client = props.client();
      if (isKeywordMode(next)) {
        // Search.Search has no month buckets and takes seconds: say so first.
        searching.set(true);
        console.log(`[filter] req keyword=${JSON.stringify(next.keyword)}`);
        const count = await client.searchCount(next.keyword);
        if (seq !== filterSeq || attempt.handled) return;
        total.set(count);
        countCached.set(false);
        if (count === 0) {
          sections.set([]);
          rows.set([]);
          starts.set([]);
          sticky.set("");
        } else {
          sections.set([
            { key: "search", year: 0, month: 0, count, label: "搜索结果", offset: 0, unknown: false },
          ]);
          sticky.set("搜索结果");
        }
      } else if (!byDate(nextSort)) {
        // A file-name order has no months to report and no buckets to ask for: the
        // count stands alone and the grid is one run.
        const count = await client.count(query);
        if (seq !== filterSeq || attempt.handled) return;
        total.set(count);
        countCached.set(false);
        applyFlat(count);
        firstLoadPending = false;
        console.log(`[filter] done count=${count} order=${nextSort} ms=${Date.now() - beganAt}`);
      } else {
        // The months are what a cold NAS is slow at (7.5 s on 2026-12-08): the first
        // page is already on its way (above), and the grid draws it while this waits.
        const anchor = rows().length > 0 ? topPhotoIndex() : null;
        const identity = identityOf(client.baseUrl, client.account);
        // The whole library's months, read from the disk the last run wrote: the bar is
        // there at once and the NAS is asked only about what may have changed since.
        const plain = !hasConditions(query) && !isKeywordMode(next);
        const cached = plain && !monthsLoaded ? await loadMonths(identity) : null;
        if (seq !== filterSeq || attempt.handled) return;
        if (plain) monthsLoaded = true;
        if (cached !== null && cached.months.length > 0) {
          total.set(cached.total);
          applySections(cached.months, Math.max(0, cached.total - datedOf(cached)));
          console.log(
            `[perf] months-cache ${Date.now() - startedAt}ms total=${cached.total} months=${cached.months.length} age=${Math.round((Date.now() - cached.createdAt) / 60000)}m`,
          );
          firstLoadPending = false;
          void verifyMonths(client, cached, next, seq, attempt);
        } else {
          console.log(`[filter] req count folder=${queryOf(filter()).folderId ?? "-"}`);
          const [count, buckets] = await Promise.all([
            client.count(query).then((value) => {
              console.log(`[perf] count ${Date.now() - startedAt}ms=${value}`);
              return value;
            }),
            client.buckets(query).then((value) => {
              console.log(`[perf] months ${Date.now() - startedAt}ms=${value.length}`);
              return value;
            }),
          ]);
          if (seq !== filterSeq || attempt.handled) return;
          console.log(`[filter] done count=${count} ms=${Date.now() - beganAt}`);
          total.set(count);
          countCached.set(false);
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
              console.error(`[months] save failed: ${messageOf(error)}`);
            });
          }
        }
        // What was painted from the provisional months keeps its photo at the top.
        if (anchor !== null) pendingAnchor = anchor;
      }
      if (attempt.handled) return;
      if (refresh) {
        firstLoadPending = false;
        pages.set({});
        topPhotoCache = 0;
      }
      ensureItems(0, pageSize() - 1, attempt);
    } catch (error) {
      if (error instanceof SessionExpiredError) {
        props.onSessionExpired();
        return;
      }
      // An older request that fails says nothing about the filter on screen now.
      if (seq !== filterSeq) return;
      if (attempt.handled) return;
      attempt.handled = true;
      reloadAttempt = null;
      // A failed new query, order or place keeps the previous grid and its counts;
      // 重试 runs the intended one again. A plain refresh keeps its grid and says 重连.
      restoreTimeline(attempt.snapshot);
      failAction(error, attempt.retry);
      console.log(`[filter] fail ${messageOf(error)} ms=${Date.now() - beganAt}`);
      console.error(`[synphoneo] 时间线加载失败: ${messageOf(error)}`);
    } finally {
      if (seq === filterSeq) {
        searching.set(false);
        loading.set(false);
        if (!attempt.handled) lastGoodTimeline = captureTimeline();
      }
    }
    if (seq === filterSeq && !attempt.handled) {
      props.onReconnected?.();
      scheduleSave();
    }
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
      applyFilter({ ...filter(), keyword: keywordDraft() }, `keyword=${JSON.stringify(keywordDraft())}`);
    }, 300);
  }

  /** The first photo of one row: its index, or the section's first for a header. */
  function firstPhotoOfRow(all: TimelineRow[], row: TimelineRow | undefined): number {
    if (row === undefined) return 0;
    return row.kind === "photos" ? row.from : (sections()[row.section]?.offset ?? 0);
  }

  /** The photo at the top of the grid right now (for the density anchor). */
  function topPhotoIndex(): number {
    const all = rows();
    if (all.length === 0) return 0;
    const topRow = rowAtOffset(starts(), scrollY() + STICKY_HEIGHT);
    return firstPhotoOfRow(all, all[topRow]);
  }

  function saveViewNow() {
    const store = props.remember;
    const all = rows();
    // With no rows yet (a filter still on the wire, or one that matched nothing) the
    // anchor is the top — but the filter itself is exactly what must survive a restart,
    // so this is not a reason to write nothing.
    const anchor = all.length === 0 ? { year: 0, month: 0, itemIndex: 0 } : itemAtRow(all, sections(), windowStart());
    const where = place();
    const openAlbumId = albumOpen();
    if (store !== undefined) {
      void store.save({
        version: 2,
        view: where.kind === "albums" ? "albums" : "timeline",
        place: where,
        facetSort: facetSort(),
        density: density(),
        sort: librarySort(),
        albumSorts: albumSorts(),
        // Which album's grid was open, and where: a start (or a re-login) comes back
        // to that album at that place, not to the chooser at the top.
        ...(where.kind === "albums" && openAlbumId !== null
          ? { albumId: openAlbumId, albumScroll: albumScrollY() }
          : {}),
        filter: {
          ...filter(),
          // Kept in the old spelling too, so a file written here still reads in a build
          // that only knows the folder as a filter.
          folderId: where.kind === "folder" ? where.id : undefined,
          folderName: where.kind === "folder" ? where.path : undefined,
        },
        year: anchor.year,
        month: anchor.month,
        itemIndex: anchor.itemIndex,
      });
    }
    // The photo pages follow the saved anchor, for a cold start with no NAS.
    saveOfflineNow();
  }

  /** Writes are batched: a fling is one save, not one per frame. */
  function scheduleSave() {
    if (props.remember === undefined && props.offline === undefined) return;
    if (saveTimer !== undefined) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = undefined;
      saveViewNow();
    }, 400);
    scheduleOfflineSave();
  }

  /**
   * A new order for the grid in front. An album keeps its own (saved with the view),
   * the library keeps another, and each starts again from its first page.
   */
  function chooseSort(next: SortKey) {
    sortMenuOpen.set(false);
    const album = albumOpen();
    if (place().kind === "albums" && album !== null) {
      if (openAlbumSort() === next) return;
      void restartAlbum(next);
      return;
    }
    if (librarySort() === next) return;
    void reload(filter(), { sort: next });
  }

  /** An album whose order changed starts again from its first page; failure puts it back. */
  async function restartAlbum(next: SortKey) {
    const album = albumOpen();
    if (album === null) return;
    const before = captureAlbum();
    const hadPrevious = before.albumPhotos.length > 0 || before.albumPhotosError === "";
    albumSorts.update((current) => ({ ...current, [String(album)]: next }));
    albumPhotos.set([]);
    albumPhotosError.set("");
    albumSticky.set("");
    albumAxisPreview.set("");
    pendingAlbumJump.set(null);
    invalidateAlbumPage();
    albumScrollRef?.scrollTo({ y: 0, animated: false });
    if (hadPrevious) {
      albumFallback = (error) => {
        restoreAlbum(before);
        failAction(error, () => {
          void restartAlbum(next);
        });
      };
    }
    const loaded = await loadAlbumPhotos(0);
    if (albumFallback !== null) {
      albumFallback = null;
      scheduleSave();
    }
    if (loaded) {
      // A successful retry answers the failure: the strip goes, nothing is left to retry.
      errorText.set("");
      clearRetry();
    }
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

  // The app leaving the front (another window or app has the focus, the window is
  // hidden, the app goes to the background) stops the video at once: no sound without
  // eyes. The effect's cleanup stops it too when the window goes away.
  effect(() => {
    if (lifecycle() !== "active") stopVideo();
    return stopVideo;
  });

  // The picture the viewer opens: the big thumbnail asked for first, the two beside it
  // at the back of the queue, so a step either way is already here when it is needed.
  effect(() => {
    const index = viewer();
    if (index === null) return;
    const item = viewerItemAt(index);
    if (item === undefined) return;
    ensureViewerItems(index);
    const source = props.thumbs;
    if (source === undefined) return;
    source.want([item], "xl", 0);
    const near: PhotoItem[] = [];
    for (const at of [index + 1, index - 1]) {
      const other = viewerItemAt(at);
      if (other !== undefined) near.push(other);
    }
    if (near.length > 0) source.want(near, "xl", 1);
  });

  // A newly opened photo starts at 1:1 and without the last one's error.
  effect(() => {
    const index = viewer();
    if (index === zoomFor) return;
    zoomFor = index;
    viewerOpenedAt = Date.now();
    viewerZoom.set(1);
    viewerImageError.set("");
    infoOpen.set(false);
    const nowOpen = index !== null;
    // A photo that opens cancels a close under way: the newest action wins.
    if (nowOpen) viewerClosing.set(false);
    if (nowOpen && !wasOpen && viewerInstant) {
      // Enter opens the photo where it lands, at its own size: a keyboard action
      // that animates would put the picture behind the keys that asked for it.
      viewerInstant = false;
      viewerMove.stop();
      scrimMove.stop();
      viewerMove.opacity.set(1);
      viewerMove.translateX.set(0);
      viewerMove.translateY.set(0);
      viewerMove.scale.set(1);
      scrimMove.opacity.set(1);
    } else if (nowOpen && !wasOpen) {
      // Played, not transitioned: the frame the layer mounts is already the move
      // (the values are put at the tile first, so that frame is the tile's).
      const origin = viewerOrigin();
      viewerMove.stop();
      scrimMove.stop();
      viewerMove.opacity.set(VIEWER_FROM_OPACITY);
      viewerMove.translateX.set(origin?.dx ?? 0);
      viewerMove.translateY.set(origin?.dy ?? 0);
      viewerMove.scale.set(origin?.scale ?? 1);
      scrimMove.opacity.set(SCRIM_FROM_OPACITY);
      void viewerMove.play(viewerFrames(origin, false));
      void scrimMove.play(scrimFrames(false));
    }
    wasOpen = nowOpen;
  });

  // How long the big thumbnail took: `cached` when the cache already had it (a step
  // back to a photo already seen), the milliseconds otherwise. docs/perf.md quotes it.
  effect(() => {
    const index = viewer();
    if (index === null || viewerXl() === "") return;
    if (viewerCounted === index) return;
    viewerCounted = index;
    const elapsed = Date.now() - viewerOpenedAt;
    console.log(`[perf] viewer-xl ${elapsed}ms cached=${elapsed < 30} index=${index}`);
  });

  // A panel opens on its default order and an empty search.
  effect(() => {
    panel();
    facetQuery.set("");
    facetExpanded.set(false);
  });

  /**
   * Stops the lightbox's video the moment it stops being what is on screen: a close
   * that starts (not when its exit move lands), a step to another photo, the app
   * leaving the front, the window going away. The platform's `paused` follows in the
   * same update, so the sound stops with the picture.
   */
  function stopVideo() {
    videoPlaying.set(false);
  }

  function togglePlay() {
    const item = viewerItem();
    if (item === undefined || item.type !== "video") return;
    // Sent as the `paused` prop: the platform starts or stops there.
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
    const item = index === null ? undefined : viewerItemAt(index);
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

  /** The zoom the lightbox wants: 1 shows the whole photo, MAX_ZOOM the most it goes.
   *  A video has nothing to zoom: the keys, the wheel and a double click do nothing. */
  function setZoom(value: number) {
    if (viewerIsVideo()) return;
    const clamped = Math.min(MAX_ZOOM, Math.max(1, value));
    viewerZoom.set(Math.round(clamped * 100) / 100);
  }

  /**
   * A wheel over the photo zooms it — a notch (or a touchpad's own delta) is one step;
   * the pointer's position is not needed because the scroll view keeps it centered.
   */
  function zoomByWheel(event: { delta: { y: number }; deltaMode: "points" | "lines" }) {
    const step = event.deltaMode === "lines" ? event.delta.y * 0.12 : event.delta.y * 0.002;
    setZoom(viewerZoom() * (1 - step));
  }

  /** Double click: back to 1:1 when zoomed, to 2× when not. */
  function toggleZoom() {
    setZoom(viewerZoom() > 1.05 ? 1 : 2);
  }

  /**
   * Clears everything, and says so with a way back (rule 6): no dialog, five seconds
   * of undo, the same filter back on one press.
   */
  /** A toast that says the filter was cleared, and puts the old filter back on 撤销. */
  function showClearedToast(previous: PhotoFilter, drafts: { keyword: string; folder: string }) {
    showToast("已清空筛选", {
      undo: () => {
        keywordDraft.set(drafts.keyword);
        folderPath.set(drafts.folder);
        void reload(previous);
      },
    });
  }

  /** Clears one condition (a chip ×, the path's date ×) with the same undo as 清空. */
  function applyClearing(next: PhotoFilter, why: string) {
    const previous = filter();
    const drafts = { keyword: keywordDraft(), folder: folderPath() };
    applyFilter(next, why);
    showClearedToast(previous, drafts);
  }

  function clearFilter() {
    const previous = filter();
    if (!hasConditions(previous)) return;
    const drafts = { keyword: keywordDraft(), folder: folderPath() };
    keywordDraft.set("");
    folderPath.set("");
    // Clearing every condition also folds an empty search box back into the
    // magnifier; an order of blur vs press can leave it open otherwise.
    searchOpen.set(false);
    panel.set("none");
    applyFilter(NO_FILTER, "clear");
    showClearedToast(previous, drafts);
  }

  /** A folder's number: what selecting it would show (`Browse.Item count`). */
  async function loadTreeCounts(nodes: readonly FolderNode[], force = false): Promise<boolean> {
    const queue = [...nodes];
    let ok = true;
    const worker = async () => {
      for (;;) {
        const node = queue.shift();
        if (node === undefined) return;
        if ((!force && treeCounts()[node.id] !== undefined) || counting.has(node.id)) continue;
        counting.add(node.id);
        try {
          const count = await props.client().folderCount(node.id);
          treeCounts.update((current) => ({ ...current, [node.id]: count }));
        } catch (error) {
          if (error instanceof SessionExpiredError) {
            props.onSessionExpired();
            ok = false;
            return;
          }
          ok = false;
          treeErrors.update((current) => ({ ...current, [node.id]: messageOf(error) }));
        } finally {
          counting.delete(node.id);
        }
      }
    };
    // Three at a time: a count is cheap on the NAS, but it is still a request.
    await Promise.all([worker(), worker(), worker()]);
    return ok;
  }

  /** One level of the tree, asked for the first time it is opened; force = again on 重连. */
  async function loadTreeLevel(parentId: number, force = false): Promise<boolean> {
    if (treeBusy().includes(parentId)) return false;
    if (!force && treeChildren()[parentId] !== undefined) return true;
    treeBusy.update((list) => [...list, parentId]);
    try {
      const list = sortFolders(await props.client().folders(parentId));
      treeChildren.update((current) => ({ ...current, [parentId]: list }));
      treeRootError.set("");
      return await loadTreeCounts(list, force);
    } catch (error) {
      if (error instanceof SessionExpiredError) {
        props.onSessionExpired();
        return false;
      }
      const text = messageOf(error);
      console.error(`[folders] ${parentId}: ${text}`);
      if (parentId === FOLDER_ROOT) treeRootError.set(text);
      else treeErrors.update((current) => ({ ...current, [parentId]: text }));
      return false;
    } finally {
      treeBusy.update((list) => list.filter((id) => id !== parentId));
    }
  }

  /** 重连 for the folder panel: reload every level the tree is showing and its counts. */
  async function refreshTree(): Promise<boolean> {
    treeRootError.set("");
    treeErrors.set({});
    treeSeeded = true;
    let ok = await loadTreeLevel(FOLDER_ROOT, true);
    const expanded = [...treeExpanded()];
    for (const id of expanded) {
      const levelOk = await loadTreeLevel(id, true);
      if (!levelOk) ok = false;
    }
    return ok && treeRootError() === "" && Object.keys(treeErrors()).length === 0;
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

  /** The timeline: the whole library, still narrowed by whatever filter is on. */
  function showTimeline() {
    if (place().kind === "timeline") return;
    const nextPlace: Place = { kind: "timeline" };
    // The timeline's own pages are still here: no recount of the whole library.
    if (loadedQuery !== "" && loadedQuery === JSON.stringify(queryOf(filter(), nextPlace))) {
      place.set(nextPlace);
      folderPath.set("");
      resetGridScroll();
      ensureItems(0, pageSize() - 1);
      return;
    }
    if (offlineMode) {
      // Offline: show the cached timeline if it answers this query, else the plain
      // offline empty state; no request is sent until 重连.
      const queryKey = JSON.stringify(queryOf(filter(), nextPlace));
      const snap = offlineSnapshot?.timeline;
      place.set(nextPlace);
      folderPath.set("");
      resetGridScroll();
      if (snap !== undefined && snap.queryKey === queryKey && snap.sort === librarySort()) {
        sections.set(snap.sections);
        sticky.set(snap.sections[0]?.label ?? "");
        total.set(snap.total);
        const cachedPages: Record<number, PhotoItem[]> = {};
        for (const [key, items] of Object.entries(snap.pages)) cachedPages[Number(key)] = items;
        pages.set(cachedPages);
        loadedQuery = queryKey;
        loadedSort = librarySort();
        countCached.set(snap.total > 0 || snap.sections.length > 0);
      } else {
        sections.set([]);
        rows.set([]);
        starts.set([]);
        pages.set({});
        total.set(0);
        sticky.set("");
        loadedQuery = queryKey;
        loadedSort = librarySort();
        countCached.set(false);
      }
      loading.set(false);
      firstLoadPending = false;
      return;
    }
    void reload(filter(), { place: nextPlace, folderPath: "" });
  }

  /** The 相册 place: the chooser first, its albums on their own grids after. */
  function showAlbums() {
    if (place().kind === "albums") return;
    place.set({ kind: "albums" });
    folderPath.set("");
    resetGridScroll();
    if (offlineMode) {
      const cached = offlineSnapshot?.albums;
      if (cached !== undefined) {
        albums.set(cached.albums);
        albumsLoaded.set(true);
        countCached.set(cached.albums.length > 0 || cached.open !== undefined);
      }
      return;
    }
    void loadAlbums();
  }

  /** Choosing a folder moves the place; dates, tags, camera and the keyword stay on. */
  function selectFolder(node: FolderNode) {
    const nextPlace: Place = { kind: "folder", id: node.id, path: node.name };
    void openTreeFolder(node.id);
    void reload(filter(), { place: nextPlace, folderPath: node.name });
    // The tree did its job: it gets out of the way of the photos it just chose.
    panel.set("none");
  }

  /** The folder overlay, opened the same way by the button and the key. */
  function toggleFolderPanel() {
    const open = panel() !== "folder";
    panel.set(open ? "folder" : "none");
    if (open) {
      if (place().kind === "albums") showTimeline();
      void seedTree();
    }
  }

  /** Leaving the folder place: the timeline with the same filter, folder dropped. */
  function clearFolder() {
    showTimeline();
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
    if (next.length < current.length) applyClearing({ ...filter(), tagIds: next }, `tags=${next.join(",") || "-"}`);
    else applyFilter({ ...filter(), tagIds: next }, `tags=${next.join(",") || "-"}`);
  }

  /** The month structure the last run wrote, when it names this NAS and this account. */
  async function loadMonths(identity: string): Promise<MonthStructure | null> {
    const store = props.months;
    if (store === undefined) return null;
    try {
      return await store.load(identity);
    } catch (error) {
      // A cache that cannot be read is only a slower start, never an error.
      console.log(`[perf] months-cache unusable: ${messageOf(error)}`);
      return null;
    }
  }

  /**
   * What the NAS holds from the newest cached month on, asked again in the background:
   * its own count and its day buckets for that range, then merged into the cache. That
   * is a month's worth of work instead of the whole library's, and it catches a photo
   * added today and one removed from this month.
   */
  async function verifyMonths(
    client: SynologyPhotos,
    base: MonthStructure,
    next: PhotoFilter,
    seq: number = filterSeq,
    attempt?: ReloadAttempt,
  ) {
    const newest = base.months[0];
    if (newest === undefined || newest.firstAt <= 0) return;
    const started = Date.now();
    try {
      const range = { ...next, from: newest.firstAt };
      const [rangeTotal, rangeBuckets] = await Promise.all([client.count(range), client.buckets(range)]);
      if (seq !== filterSeq || attempt?.handled === true) return;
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
      }
      await props.months?.save(merged);
      // The NAS answered: the count is fresh now, not the disk cache's number.
      countCached.set(false);
      scheduleOfflineSave();
      console.log(
        `[perf] months-check ${Date.now() - started}ms total=${merged.total} was=${base.total} months=${merged.months.length} changed=${changed}`,
      );
    } catch (error) {
      if (error instanceof SessionExpiredError) {
        props.onSessionExpired();
        return;
      }
      // Offline or refused: the cached months stay on screen and the next start tries again.
      console.error(`[months] check failed: ${messageOf(error)}`);
    }
  }

  /** Sections only; the rows are built in the one effect that knows the columns. */
  function applySections(buckets: readonly MonthBucket[], unknown: number) {
    const nextSections = monthSections(buckets, unknown);
    sections.set(nextSections);
    const first = nextSections[0];
    if (first !== undefined) sticky.set(first.label);
  }

  /**
   * A sort that is not by date has no months: one run of photos, no header row, no
   * sticky bar and no axis (`flatSection` names no year).
   */
  function applyFlat(count: number) {
    sections.set([flatSection(count)]);
    sticky.set("");
  }

  effect(() => {
    props.epoch();
    sections.set([]);
    rows.set([]);
    starts.set([]);
    pages.set({});
    total.set(0);
    sticky.set("");
    shutViewer();
    firstThumbAt.set(0);
    topPhotoCache = 0;
    windowStart.set(0);
    filter.set(NO_FILTER);
    keywordDraft.set("");
    firstLoadPending = true;
    monthsLoaded = false;
    provisionalPainted = false;
    errorText.set("");
    countCached.set(false);
    retryable.set(false);
    retryAction = null;
    offlineCacheShown.set(false);
    offlineMode = false;
    offlineSnapshot = null;
    if (offlineSaveTimer !== undefined) {
      clearTimeout(offlineSaveTimer);
      offlineSaveTimer = undefined;
    }
    for (const controller of pendingPages.values()) controller.abort();
    pendingPages.clear();
    pagesOnWire.set(0);
    loadedQuery = "";
    loadedSort = DEFAULT_SORT;
    lastGoodTimeline = null;
    reloadAttempt = null;
    albumFallback = null;
    pendingRestore = null;
    treeChildren.set({});
    treeExpanded.set([]);
    emptyFoldersOpen.set(false);
    treeCounts.set({});
    treeErrors.set({});
    treeRootError.set("");
    counting.clear();
    treeSeeded = false;
    facetSeeded = false;
    place.set({ kind: "timeline" });
    albums.set([]);
    albumsLoaded.set(false);
    albumError.set("");
    albumPhotos.set([]);
    albumTotal.set(0);
    albumPhotosError.set("");
    albumSticky.set("");
    albumAxisPreview.set("");
    invalidateAlbumPage();
    albumRestoreTo.set(0);
    viewerScope.set("timeline");
    facetCachedAt.set(0);
    facetSort.set("count");
    facetQuery.set("");
    facetExpanded.set(false);
    viewerZoom.set(1);
    viewerImageError.set("");
    folderPath.set("");
    cameras.set([]);
    lenses.set([]);
    types.set([]);
    facetCounts.set({});
    facetError.set("");
    countingFacets.clear();
    // After this effect, not inside it: this reads the state the lines above write,
    // and a read of one's own write would run this whole reset again. The facets go
    // with the view (`bootstrap`), because the remembered camera narrows them.
    setTimeout(() => void loadPickerOptions(), 0);
    void bootstrap();
  });

  // A cold NAS takes seconds to report the months; the first page is enough to
  // draw. Group its photos by month, paint them, and swap the real sections in
  // when they land — never a blank grid while the NAS thinks.
  effect(() => {
    const first = pages()[0];
    if (!firstLoadPending || provisionalPainted || first === undefined || first.length === 0) return;
    if (keywordMode() || sections().length > 0) return;
    // Only a date order has months to group: a file-name page is not a month range.
    if (!byDate(librarySort())) return;
    const buckets = bucketsOfItems(first);
    if (buckets.length === 0) return;
    provisionalPainted = true;
    applySections(buckets, 0);
    total.set(Math.max(total(), first.length));
    console.log(`[perf] provisional ${Date.now() - startedAt}ms items=${first.length} months=${buckets.length}`);
  });

  /**
   * First load: come back to the last view when there is one, else to the top. One
   * run per start: the reset above can repeat itself, and a second bootstrap would
   * ask for the album and the first page again, cancelling what is already on its way.
   */
  let bootedAt = -1;
  async function bootstrap() {
    const at = props.epoch();
    if (bootedAt === at) return;
    bootedAt = at;
    const remembered = await props.remember?.load();
    // Read the offline file for this identity before either path: an offline start
    // paints from it, and an online start keeps it current as pages arrive.
    if (props.offline !== undefined) {
      try {
        offlineSnapshot = await props.offline.load(identityOf(base(), props.client().account));
      } catch (error) {
        offlineSnapshot = null;
        console.error(`[offline] load failed: ${messageOf(error)}`);
      }
    } else {
      offlineSnapshot = null;
    }
    if ((props.offlineReason?.() ?? "") !== "") {
      await bootOffline(remembered);
      return;
    }
    offlineMode = false;
    if (remembered === null || remembered === undefined) {
      await reload(NO_FILTER);
      void loadFacets();
      return;
    }
    density.set(remembered.density);
    // The place comes back: a folder from the old spelling when the file has none.
    const saved: Place =
      remembered.place !== undefined
        ? remembered.place
        : remembered.filter.folderId !== undefined
          ? { kind: "folder", id: remembered.filter.folderId, path: remembered.filter.folderName ?? "" }
          : remembered.view === "albums"
            ? { kind: "albums" }
            : { kind: "timeline" };
    // The album's own grid is not a place to land on before its rows exist, so the
    // chooser is what shows; `openAlbumAt` below moves to the album.
    const landing: Place = saved.kind === "albums" ? { kind: "albums" } : saved;
    place.set(landing);
    facetSort.set(remembered.facetSort);
    librarySort.set(remembered.sort ?? DEFAULT_SORT);
    albumSorts.set(remembered.albumSorts ?? {});
    folderPath.set(landing.kind === "folder" ? landing.path : "");
    // A restart inside a folder opens the tree down to it, so the panel is ready.
    if (landing.kind === "folder" && landing.path !== "") void seedTree();
    keywordDraft.set(remembered.filter.keyword);
    pendingRestore = remembered;
    // The names come first (a chip names its camera and its type), then a remembered
    // camera narrows the lenses — one after the other, so neither overwrites the other.
    void (async () => {
      await loadFacets();
      if (remembered.filter.cameraId !== undefined) await loadFacets(remembered.filter.cameraId);
    })();
    await reload(remembered.filter);
    if (saved.kind === "albums") {
      // The chooser first, then the album that was open, at the scroll it had.
      const albumId = saved.albumId;
      const albumScroll = remembered.albumScroll ?? 0;
      void (async () => {
        await loadAlbums();
        if (albumId !== undefined) await openAlbumAt(albumId, albumScroll);
      })();
    }
  }

  /**
   * A start with a live session and no NAS: paint the saved view from the caches on
   * disk (months.json + offline.json + the thumbnail cache), name the reason in the
   * offline strip, and wait for 重连. No request is sent while offline; uncached tiles
   * keep their placeholders.
   */
  async function bootOffline(remembered: RememberedView | null | undefined) {
    const identity = identityOf(base(), props.client().account);
    const reason = props.offlineReason?.() ?? "";
    offlineMode = true;
    offlineCacheShown.set(true);
    countCached.set(false);
    clearRetry();
    errorText.set(reason);
    const saved: Place =
      remembered === null || remembered === undefined
        ? { kind: "timeline" }
        : remembered.place !== undefined
          ? remembered.place
          : remembered.filter.folderId !== undefined
            ? { kind: "folder", id: remembered.filter.folderId, path: remembered.filter.folderName ?? "" }
            : remembered.view === "albums"
              ? { kind: "albums" }
              : { kind: "timeline" };
    density.set(remembered?.density ?? "medium");
    facetSort.set(remembered?.facetSort ?? "count");
    albumSorts.set(remembered?.albumSorts ?? {});
    const sort = remembered?.sort ?? DEFAULT_SORT;
    librarySort.set(sort);
    const currentFilter = remembered?.filter ?? NO_FILTER;
    filter.set({ ...currentFilter, folderId: undefined });
    keywordDraft.set(currentFilter.keyword);
    const snap = offlineSnapshot?.timeline;
    if (snap !== undefined) {
      sections.set(snap.sections);
      sticky.set(snap.sections[0]?.label ?? "");
      total.set(snap.total);
      const cachedPages: Record<number, PhotoItem[]> = {};
      for (const [key, items] of Object.entries(snap.pages)) cachedPages[Number(key)] = items;
      pages.set(cachedPages);
      loadedQuery = snap.queryKey;
      loadedSort = snap.sort;
    }
    const plain = !hasConditions({ ...currentFilter, folderId: undefined }) && !isKeywordMode(currentFilter);
    const cachedMonths = snap === undefined && plain ? await loadMonths(identity) : null;
    monthsLoaded = true;
    let landing: Place = saved.kind === "albums" ? { kind: "albums" } : saved;
    place.set(landing);
    folderPath.set(landing.kind === "folder" ? landing.path : "");
    if (landing.kind === "albums") {
      const cachedAlbums = offlineSnapshot?.albums;
      if (cachedAlbums !== undefined) {
        albums.set(cachedAlbums.albums);
        albumsLoaded.set(true);
        const open = cachedAlbums.open;
        const wantedSort = open === undefined ? DEFAULT_SORT : (albumSorts()[String(open.id)] ?? DEFAULT_SORT);
        if (open !== undefined && remembered?.albumId === open.id && wantedSort === open.sort) {
          landing = {
            kind: "albums",
            albumId: open.id,
            name: cachedAlbums.albums.find((album) => album.id === open.id)?.name ?? "",
          };
          place.set(landing);
          albumPhotos.set(open.photos);
          albumTotal.set(open.total);
          albumPhotosError.set("");
          albumSticky.set("");
          albumAxisPreview.set("");
          albumRestoreTo.set(remembered?.albumScroll ?? 0);
        }
        countCached.set(cachedAlbums.albums.length > 0 || open !== undefined);
      }
      loading.set(false);
      firstLoadPending = false;
      searching.set(false);
      pendingRestore = null;
      void loadFacets();
      return;
    }
    const query = { ...currentFilter, folderId: landing.kind === "folder" ? landing.id : undefined };
    const queryKey = JSON.stringify(query);
    const matches = snap !== undefined && snap.queryKey === queryKey && snap.sort === sort;
    let painted = false;
    if (matches && snap !== undefined) {
      total.set(snap.total);
      sections.set(snap.sections);
      sticky.set(snap.sections[0]?.label ?? "");
      const cachedPages: Record<number, PhotoItem[]> = {};
      for (const [key, items] of Object.entries(snap.pages)) cachedPages[Number(key)] = items;
      pages.set(cachedPages);
      loadedQuery = queryKey;
      loadedSort = sort;
      countCached.set(snap.total > 0 || snap.sections.length > 0 || Object.keys(snap.pages).length > 0);
      painted = true;
    } else if (plain) {
      const monthsFromDisk = cachedMonths ?? (await loadMonths(identity));
      if (monthsFromDisk !== null && monthsFromDisk.months.length > 0) {
        total.set(monthsFromDisk.total);
        applySections(monthsFromDisk.months, Math.max(0, monthsFromDisk.total - datedOf(monthsFromDisk)));
        pages.set({});
        loadedQuery = queryKey;
        loadedSort = sort;
        countCached.set(true);
        painted = true;
      }
    }
    if (!painted) {
      sections.set([]);
      rows.set([]);
      starts.set([]);
      pages.set({});
      total.set(0);
      sticky.set("");
      loadedQuery = queryKey;
      loadedSort = sort;
      countCached.set(false);
    }
    loading.set(false);
    firstLoadPending = false;
    searching.set(false);
    pendingRestore = remembered ?? null;
    void loadFacets();
  }

  /** Folder and tag names for the bar; both are cheap and only needed once. */
  async function loadPickerOptions() {
    // Offline from disk: no request until 重连; the tree loads when the panel opens again.
    if (offlineMode) return;
    try {
      tags.set(await props.client().tags());
    } catch {
      // A library without tags is fine; the bar simply shows none. Folders are the
      // tree's business, and its own failure is shown in the tree.
    }
  }

  /**
   * The camera / lens / type options, painted from the last run's snapshot first and
   * then asked of the NAS. With a camera, the NAS narrows the lenses itself.
   */
  async function loadFacets(cameraId?: number, forceCounts = false): Promise<boolean> {
    if (cameraId === undefined) await seedFacets();
    // Offline from disk: the cached options are already here; no request until 重连.
    if (offlineMode) return true;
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
      void loadFacetCounts(cameraId, forceCounts);
      return true;
    } catch (error) {
      if (error instanceof SessionExpiredError) {
        props.onSessionExpired();
        return false;
      }
      facetError.set(messageOf(error));
      console.error(`[facets] ${messageOf(error)}`);
      return false;
    }
  }

  /** One count per option, three at a time; a count is the option used on its own. */
  async function loadFacetCounts(cameraId?: number, force = false) {
    const jobs: { key: string; filter: PhotoFilter }[] = [];
    for (const camera of cameras()) jobs.push({ key: cameraKey(camera.id), filter: { ...NO_FILTER, cameraId: camera.id } });
    for (const type of types()) jobs.push({ key: typeKey(type.id), filter: { ...NO_FILTER, itemType: type.id } });
    for (const lens of lenses()) {
      jobs.push({ key: lensKey(lens.id, cameraId), filter: { ...NO_FILTER, cameraId, lensId: lens.id } });
    }

    const queue = jobs.filter(
      (job) => (force || facetCounts()[job.key] === undefined) && !countingFacets.has(job.key),
    );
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
    void saveFacets();
  }

  /**
   * The snapshot the last run wrote: the panel is complete before the first request.
   * A cache from another NAS, an older schema or a damaged file reads as none, and
   * the panel simply waits for the NAS instead.
   */
  async function seedFacets() {
    const store = props.facets;
    if (store === undefined || facetSeeded) return;
    facetSeeded = true;
    try {
      const snapshot = await store.load(identityOf(base(), props.client().account));
      if (snapshot === null) return;
      cameras.set(snapshot.cameras);
      lenses.set(snapshot.lenses);
      types.set(snapshot.types);
      facetCounts.set({ ...snapshot.counts });
      facetCachedAt.set(snapshot.createdAt);
      console.log(
        `[perf] facets-cache ${Date.now() - startedAt}ms cameras=${snapshot.cameras.length} lenses=${snapshot.lenses.length} counts=${Object.keys(snapshot.counts).length} age=${Math.round((Date.now() - snapshot.createdAt) / 60000)}m`,
      );
    } catch (error) {
      console.log(`[perf] facets-cache unusable: ${messageOf(error)}`);
    }
  }

  /** Writes the options and the counts for the next start; a disk that refuses is not an error. */
  async function saveFacets() {
    const store = props.facets;
    if (store === undefined) return;
    try {
      const createdAt = Date.now();
      await store.save({
        version: 1,
        identity: identityOf(base(), props.client().account),
        createdAt,
        cameras: cameras(),
        lenses: lenses(),
        types: types(),
        counts: { ...facetCounts() },
      });
      facetCachedAt.set(createdAt);
    } catch (error) {
      console.error(`[facets] save failed: ${messageOf(error)}`);
    }
  }

  /**
   * The album list: asked once per session, and only when the 相册 view is opened. A
   * list that stopped before its last page is still the list: it stays on screen, and
   * the line above the grid says how far it got, with the retry beside it.
   */
  async function loadAlbums(): Promise<boolean> {
    if (albumsLoaded()) return true;
    if (albumsLoading()) return false;
    albumsLoading.set(true);
    albumError.set("");
    try {
      const read = await props.client().albums();
      albums.set(read.albums);
      if (read.stoppedBy === undefined) {
        albumsLoaded.set(true);
        scheduleOfflineSave();
        return true;
      }
      albumError.set(`相册只读到 ${read.albums.length} 个：${messageOf(read.stoppedBy)}`);
      return false;
    } catch (error) {
      if (error instanceof SessionExpiredError) {
        props.onSessionExpired();
        return false;
      }
      albumError.set(messageOf(error));
      console.error(`[albums] ${messageOf(error)}`);
      return false;
    } finally {
      albumsLoading.set(false);
    }
  }

  /**
   * Opens an album on its own grid. The count comes from the album's row (the NAS
   * counted it), the photos from `Browse.Item list` with a scalar `album_id` — the
   * request docs/api-probe.md §14 records, and the only spelling this DSM honours.
   */
  async function openAlbumAt(id: number, restoreScroll = 0) {
    const album = albums().find((entry) => entry.id === id);
    const before = captureAlbum();
    const hadPrevious = albumOpen() !== null && (before.albumPhotos.length > 0 || before.albumPhotosError === "");
    clearRetry();
    // The album place says whose list this is; the filter stays on screen untouched.
    place.set({ kind: "albums", albumId: id, name: album?.name ?? "" });
    albumPhotos.set([]);
    albumPhotosError.set("");
    // A passphrase already typed this session is not asked for again; a fresh album
    // starts with an empty field and no error (docs/api-probe.md §17).
    albumLocked.set(false);
    albumPassphrase.set("");
    albumPassphraseError.set("");
    albumSticky.set("");
    albumAxisPreview.set("");
    pendingAlbumJump.set(null);
    albumTotal.set(album?.itemCount ?? 0);
    // A page still on the wire belongs to the album that was open before.
    invalidateAlbumPage();
    viewerScope.set("timeline");
    shutViewer();
    albumScrollY.set(0);
    albumScrollRef?.scrollTo({ y: 0, animated: false });
    // A remembered place waits for its rows (the effect below); a pressed album starts
    // at the top.
    albumRestoreTo.set(restoreScroll);
    if (hadPrevious) {
      albumFallback = (error) => {
        restoreAlbum(before);
        failAction(error, () => {
          void openAlbumAt(id, restoreScroll);
        });
      };
    }
    await loadAlbumPhotos(0);
    if (albumFallback !== null) {
      albumFallback = null;
      scheduleSave();
    }
  }

  /** 重连 for the open album: reload its first page through the album retry path. */
  async function refreshOpenAlbum(): Promise<boolean> {
    const album = albumOpen();
    if (album === null) return true;
    const before = captureAlbum();
    const hadPrevious = before.albumPhotos.length > 0 || before.albumPhotosError === "";
    albumPhotosError.set("");
    albumPhotos.set([]);
    albumTotal.set(openAlbum()?.itemCount ?? albumTotal());
    albumSticky.set("");
    albumAxisPreview.set("");
    pendingAlbumJump.set(null);
    invalidateAlbumPage();
    if (hadPrevious) {
      albumFallback = (error) => {
        restoreAlbum(before);
        failAction(error, () => {
          void refreshOpenAlbum();
        });
      };
    }
    const loaded = await loadAlbumPhotos(0);
    if (albumFallback !== null) {
      albumFallback = null;
    }
    if (loaded) {
      errorText.set("");
      clearRetry();
      scheduleSave();
      return true;
    }
    return false;
  }

  /**
   * A remembered album scroll: it waits until the rows reach it, asks for the next page
   * while they do not, then goes there without animation — the grid is arriving, not
   * moving. Nothing happens for an album opened by a press (its scroll starts at 0).
   */
  effect(() => {
    // The tick re-runs this while the grid's scroll view is one frame behind.
    albumRestoreTick();
    const want = albumRestoreTo();
    if (want <= 0) return;
    if (albumOpen() === null) {
      albumRestoreTo.set(0);
      albumRestoreTries = 0;
      return;
    }
    if (albumRows().length === 0) return;
    const viewport = albumViewHeight() > 0 ? albumViewHeight() : 600;
    if (albumContent() < want + viewport && albumPhotos().length < albumTotal()) {
      void loadAlbumPhotos(albumPhotos().length);
      return;
    }
    const node = albumScrollRef;
    if (node === null) {
      // The place is kept, not dropped: the grid is drawn a frame later, and this
      // effect runs once more when it is.
      if (albumRestoreTries >= 10) {
        albumRestoreTo.set(0);
        albumRestoreTries = 0;
        return;
      }
      albumRestoreTries += 1;
      setTimeout(() => albumRestoreTick.update((n) => n + 1), FRAME_MS);
      return;
    }
    albumRestoreTo.set(0);
    albumRestoreTries = 0;
    albumScrollY.set(want);
    node.scrollTo({ y: want, animated: false });
  });

  /**
   * Opens the lightbox on the album photo with this `unit_id`, wherever it sits in
   * the album's list: a tile's place in a row is not what names a photo, and it is
   * the one thing that stays right when a page lands while the user is pressing.
   */
  function openAlbumViewer(unitId: number) {
    const at = albumPhotos().findIndex((photo) => photo.unitId === unitId);
    if (at < 0) return;
    // The keyboard belongs to the lightbox now: a field that kept it from a month
    // jump would swallow its arrows, + and 0.
    monthInput?.blur();
    keywordInput?.blur();
    viewerScope.set("album");
    viewer.set(at);
  }

  /**
   * One page of the open album, appended in order. A page already on the wire holds
   * the next one back, so a fast scroll asks the NAS once per page, never twice.
   */
  async function loadAlbumPhotos(offset: number): Promise<boolean> {
    if (offlineMode) return false;
    const album = albumOpen();
    if (album === null || albumPhotosBusy()) return false;
    if (offset < albumPhotos().length) return false;
    if (albumPhotos().length >= albumTotal() && offset > 0) return false;
    albumPhotosBusy.set(true);
    albumPhotosError.set("");
    const request = ++albumRequest;
    let release: () => void = () => undefined;
    const pageDone = new Promise<void>((resolve) => {
      release = resolve;
    });
    albumPageDone = pageDone;
    releaseAlbumPage = release;
    let more = false;
    try {
      const page = await props.client().albumPage(
        album,
        offset,
        pageSize(),
        openAlbumSort(),
        albumPassphrases.get(album),
      );
      if (request !== albumRequest) return false;
      albumPhotos.update((list) => [...list, ...page]);
      if (page.length > 0) props.thumbs?.want(page, "m", 0);
      // A short page is the album's end, whatever the row's count said.
      if (page.length < pageSize()) albumTotal.set(albumPhotos().length);
      // A window taller than one page would otherwise sit on empty space.
      const rowsNow = Math.ceil(albumPhotos().length / Math.max(1, albumColumns()));
      more =
        page.length > 0 &&
        albumPhotos().length < albumTotal() &&
        rowsNow * (albumTile() + GRID_GUTTER) + HEADER_HEIGHT < (albumViewHeight() > 0 ? albumViewHeight() : 600);
      return true;
    } catch (error) {
      if (error instanceof SessionExpiredError) {
        props.onSessionExpired();
        return false;
      }
      if (request !== albumRequest) return false;
      if (error instanceof PassphraseError) {
        // The NAS asked, and only here does the app ask back. A passphrase already
        // typed is dropped, so a second press asks again instead of retrying it.
        albumPassphrases.delete(album);
        albumPhotos.set([]);
        albumTotal.set(openAlbum()?.itemCount ?? albumTotal());
        albumPassphraseError.set(albumPassphrase() === "" ? "" : "口令不对，再试一次");
        albumLocked.set(true);
        return false;
      }
      // Switching or reordering an open album: a failure keeps the old grid and
      // its order, and 重试 runs the intended album action again.
      const fallback = albumFallback;
      if (fallback !== null) {
        albumFallback = null;
        fallback(error);
        return false;
      }
      if (error instanceof SynologyError && error.code !== undefined) {
        // The NAS answered and this grid cannot draw the answer (a conditional
        // album it will not list, a count it refuses): the empty state is the
        // honest screen, not an error the user has no move for.
        console.error(`[albums] ${messageOf(error)}`);
        albumPhotos.set([]);
        albumTotal.set(0);
        return false;
      }
      albumPhotosError.set(messageOf(error));
      console.error(`[albums] ${messageOf(error)}`);
      return false;
    } finally {
      release();
      if (albumPageDone === pageDone) {
        albumPageDone = null;
        releaseAlbumPage = null;
      }
      if (request === albumRequest) {
        albumPhotosBusy.set(false);
        if (more) void loadAlbumPhotos(albumPhotos().length);
      }
    }
  }

  /**
   * A page on the wire belongs to the album, the order and the passphrase it was
   * asked under. A new album, order or passphrase lets the next load start at once,
   * and a jump waiting on that page wakes instead of reading past it.
   */
  function invalidateAlbumPage() {
    albumRequest += 1;
    albumPhotosBusy.set(false);
    releaseAlbumPage?.();
    albumPageDone = null;
    releaseAlbumPage = null;
  }

  /**
   * The passphrase the user typed. It is kept in memory for this session and sent
   * INSTEAD of the album id, which is the only spelling the NAS accepts for a shared
   * album (docs/api-probe.md §17). A wrong one leaves the panel up, with the text
   * still in the field, and the NAS's 610 lands next to it as its own sentence.
   */
  function submitAlbumPassphrase() {
    const album = albumOpen();
    if (album === null) return;
    const typed = albumPassphrase();
    if (typed === "") return;
    albumPassphrases.set(album, typed);
    albumLocked.set(false);
    albumPassphraseError.set("");
    albumPhotos.set([]);
    albumTotal.set(openAlbum()?.itemCount ?? albumTotal());
    invalidateAlbumPage();
    void loadAlbumPhotos(0);
  }

  /** 取消 on a locked album: back to the chooser, with the question dropped. */
  function cancelAlbumPassphrase() {
    albumLocked.set(false);
    albumPassphrase.set("");
    albumPassphraseError.set("");
    invalidateAlbumPage();
    place.set({ kind: "albums" });
  }

  // An album's rows: rebuilt when its months or its column count change, and the top
  // month named when the shape moves under it.
  let albumBuiltColumns = -1;
  effect(() => {
    const list = albumSections();
    const cols = albumColumns();
    const nextRows = buildRows(list, cols);
    albumRows.set(nextRows);
    albumStarts.set(rowStarts(nextRows, albumTile()));
    albumSpans.set(yearSpans(list, nextRows));
    if (list.length === 0) return;
    const reshaped = albumBuiltColumns !== -1 && albumBuiltColumns !== cols;
    albumBuiltColumns = cols;
    if (reshaped) {
      albumScrollRef?.scrollTo({ y: 0, animated: false });
      albumSticky.set(list[0].label);
      return;
    }
    if (albumSticky() === "") albumSticky.set(list[0].label);
  });

  /**
   * The album grid's scroll: the month on top, and the next page before its last
   * row is reached. Its rows carry header rows too, so the model's own starts decide
   * both — the same maths the timeline uses.
   */
  function onAlbumScroll(event: { offset: { y: number }; size: { height: number } }) {
    if (event.offset.y !== albumScrollY()) touchAxis();
    if (event.size.height > 0 && event.size.height !== albumViewHeight()) albumViewHeight.set(event.size.height);
    albumScrollY.set(event.offset.y);
    const all = albumRows();
    if (all.length === 0) return;
    // The same rule as the timeline: the name is the month of the first row under
    // the bar, so a header never names photos that belong to another month.
    const under = rowAtOffset(albumStarts(), event.offset.y + STICKY_HEIGHT);
    const section = albumSections()[all[under]?.section ?? 0];
    if (section !== undefined && section.label !== albumSticky()) albumSticky.set(section.label);
    // A couple of rows before the end: the next page is already on its way when the
    // last row comes into view.
    const viewport = albumViewHeight() > 0 ? albumViewHeight() : 600;
    const nearEnd = event.offset.y + viewport >= albumContent() - (albumTile() + GRID_GUTTER) * 2;
    if (albumPhotos().length < albumTotal() && nearEnd) {
      void loadAlbumPhotos(albumPhotos().length);
    }
  }

  /**
   * The open album's grid, as soon as it has something to show: its first page, its
   * failure, or nothing at all because the album is empty. Until then the list stays.
   * The grid used to fade in while its page was still on the wire, so the arrival
   * landed on an empty surface and the photos came after it: `progress` in the take
   * read 0.027 then 0.011 — an entrance going backwards (docs/motion/README.md).
   */
  const albumDetailReady = computed(() => {
    if (albumOpen() === null) return false;
    if (albumPhotos().length > 0 || albumPhotosError() !== "") return true;
    return !albumPhotosBusy();
  });
  // Coming back to the list is a placement, not an arrival: the list has been mounted
  // all along (so its scroll and its cards are where they were) and a page, list or
  // grid that is drawn over a page of the same colour cannot fade in — the take showed
  // a dim, half-drawn grid for 50 ms and then a fade with no surface in it. Both ways
  // across are now the same: whatever is shown is placed whole, with its content.
  /**
   * A month to land on. A page that just arrived is drawn on the next pass, and a
   * scroll sent before that pass is clamped to the old, shorter grid — so the jump
   * waits for the rows it names, the same way a remembered view does.
   */
  const pendingAlbumJump = signal<string | null>(null);
  /** Where a remembered album grid has to go, once its rows are there (0: nowhere). */
  const albumRestoreTo = signal(0);
  /** How many frames the restore has waited for the grid's scroll view. */
  let albumRestoreTries = 0;
  /** Bumped while a restored album scroll waits for the grid to be drawn. */
  const albumRestoreTick = signal(0);

  /** The album's header for a month, right under the sticky bar. */
  function scrollAlbumToSection(section: TimelineSection) {
    albumSticky.set(section.label);
    pendingAlbumJump.set(section.key);
  }

  // A month jump lands once its rows are drawn, and in one frame: the offset is the
  // header's own top less the bar, the same sum the drawn rows are laid out with.
  effect(() => {
    const key = pendingAlbumJump();
    if (key === null) return;
    const index = albumSections().findIndex((entry) => entry.key === key);
    if (index < 0) return;
    pendingAlbumJump.set(null);
    const y = sectionTop(albumRows(), albumStarts(), index, STICKY_HEIGHT);
    albumScrollRef?.scrollTo({ y, animated: false });
    albumSticky.set(albumSections()[index].label);
  });

  /** The month under an axis drag in an album, from the pointer's place down it. */
  function previewAlbumRatio(ratio: number) {
    const section = sectionAtRatio(albumSections(), albumSpans(), ratio);
    if (section === undefined) return;
    albumDragSection = section;
    albumAxisPreview.set(section.label);
  }

  function commitAlbumAxis() {
    const section = albumDragSection;
    if (section === undefined) return;
    scrollAlbumToSection(section);
  }

  /** A year on an album's axis: go to its first photo. An album cannot narrow itself. */
  function jumpAlbumToYear(year: number) {
    const section = albumSections().find((entry) => entry.year === year);
    if (section !== undefined) scrollAlbumToSection(section);
  }

  /**
   * Reads the album forward until `done` says yes, a page at a time.
   *
   * An album is `takentime desc` and takes no filter the NAS honours (api-probe.md
   * §15), so a month has no offset to ask for: the pages in front of it are read and
   * the grid keeps drawing while they come in. A page already on the wire is waited
   * for, so the jump lands on the month it named; a page that does not arrive ends
   * the walk instead of holding the window.
   */
  async function readAlbumUntil(done: () => boolean, stop: () => boolean = () => false): Promise<boolean> {
    const limit = Math.ceil(Math.max(albumTotal(), 1) / Math.max(1, pageSize())) + 2;
    for (let step = 0; step < limit; step++) {
      if (stop()) return false;
      if (done()) return true;
      if (albumPhotos().length >= albumTotal()) return done();
      // A page already on the wire is waited for, not stepped over: stepping over it
      // finds the month the album is not on yet and lands the jump there instead.
      if (albumPhotosBusy()) {
        if (albumPageDone !== null) await albumPageDone;
        continue;
      }
      const before = albumPhotos().length;
      await loadAlbumPhotos(before);
      if (stop()) return false;
      if (albumPhotos().length === before && !albumPhotosBusy()) return done();
    }
    return done();
  }

  /** A typed month inside an album: read forward to it, then go there. */
  async function jumpAlbumToMonth(
    jump: { year: number; month: number },
    asked = jumpLabel(jump),
    onLanded?: () => void,
  ): Promise<void> {
    const album = albumOpen();
    if (album === null) return;
    const sort = openAlbumSort();
    // Another album or another order opened after the press: this jump is not that view.
    const dropped = () => albumOpen() !== album || openAlbumSort() !== sort;
    const wanted = (section: TimelineSection) =>
      jump.month === 0
        ? section.year === jump.year
        : section.year === jump.year && section.month === jump.month;
    const found = await readAlbumUntil(() => albumSections().some(wanted), dropped);
    if (dropped()) return;
    const section = found ? albumSections().find(wanted) : undefined;
    if (section !== undefined) {
      scrollAlbumToSection(section);
      showToast(`已跳到 ${section.label}`);
      onLanded?.();
      return;
    }
    // The album has no photo that month: the same rule as the list (rule 9), the
    // nearest month that does, and nothing is said about the one that does not.
    const nearest = nearestMonth(albumSections(), jump.year, jump.month);
    if (nearest === undefined) return;
    scrollAlbumToSection(nearest);
    showToast(`已跳到 ${nearest.label}`);
    onLanded?.();
  }

  /**
   * Every narrowing action goes through here: it says what it was (the log a bug
   * report can be read from) and calls the one reload — at once, never debounced.
   */
  function applyFilter(next: PhotoFilter, why: string) {
    console.log(`[filter] click ${why}`);
    void reload(next);
  }

  /** Camera / lens / type: one choice each, a second press clears it. */
  function selectCamera(id: number) {
    const cameraId = filter().cameraId === id ? undefined : id;
    panel.set("none");
    const next = { ...filter(), cameraId, lensId: cameraId === undefined ? filter().lensId : undefined };
    if (cameraId === undefined) applyClearing(next, "camera=-");
    else applyFilter(next, `camera=${cameraId}`);
    void loadFacets(cameraId);
  }

  function selectLens(id: number) {
    const lensId = filter().lensId === id ? undefined : id;
    panel.set("none");
    const next = { ...filter(), lensId };
    if (lensId === undefined) applyClearing(next, "lens=-");
    else applyFilter(next, `lens=${lensId}`);
  }

  function selectType(id: number) {
    const itemType = filter().itemType === id ? undefined : id;
    panel.set("none");
    const next = { ...filter(), itemType };
    if (itemType === undefined) applyClearing(next, "type=-");
    else applyFilter(next, `type=${itemType}`);
  }

  // The rows are built here and nowhere else: a new row array after mount makes the
  // list keep the index it was showing, which lands on a different row when the
  // column count changed the shape of the list. On a real width change it goes back
  // to the top instead of guessing.
  let builtColumns = -1;
  effect(() => {
    const columnsNow = columns();
    const current = sections();
    if (current.length === 0) {
      // An empty grid has no rows: clear the last place's rows and heights, or an
      // empty folder would draw stale month headers and placeholder columns.
      if (builtColumns !== -1) {
        builtColumns = -1;
        rows.set([]);
        starts.set([]);
      }
      return;
    }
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
    if (selected() < 0 && nextRows.length > 0) selected.set(0);
    if (anchor !== null) {
      const target = restoreRow(nextRows, current, { year: 0, month: 0, itemIndex: anchor }, total()).row;
      const y = begins[target] ?? 0;
      topPhotoCache = firstPhotoOfRow(nextRows, nextRows[target]);
      windowStart.set(target);
      layoutScroll = y;
      scrollRef?.scrollTo({ y, animated: false });
    } else if (changedColumns) {
      // A resize changes the columns: keep the photo that was at the top, now in
      // the row that holds it, and load that row.
      const target = restoreRow(nextRows, current, { year: 0, month: 0, itemIndex: topPhotoCache }, total()).row;
      const y = begins[target] ?? 0;
      topPhotoCache = firstPhotoOfRow(nextRows, nextRows[target]);
      windowStart.set(target);
      layoutScroll = y;
      scrollRef?.scrollTo({ y, animated: false });
      touchRow(target, false);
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
    const y = begins[target.row] ?? 0;
    topPhotoCache = firstPhotoOfRow(all, all[target.row]);
    windowStart.set(target.row);
    layoutScroll = y;
    scrollRef?.scrollTo({ y, animated: false });
    touchRow(target.row);
    scheduleSave();
  });

  // The cache redraws the grid as bytes arrive.
  effect(() => {
    const source = props.thumbs;
    if (source === undefined) return;
    source.notify = () => thumbTick.update((n) => n + 1);
    void source.cache.ready();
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
    const item = viewerItemAt(index);
    if (item === undefined) return;
    void (async () => {
      try {
        exifFields.set(await props.client().exif(item.id));
      } catch {
        // A photo without EXIF still opens; the line just stays empty.
        exifFields.set({});
      }
    })();
  });

  // The lightbox's keys: step, zoom, reset, and the information panel. Esc belongs to
  // the one handler below, so it always closes exactly one layer (rule 4).
  effect(() => {
    if (!open()) return;
    return keymap.bind({
      left: () => step(-1),
      right: () => step(1),
      plus: () => setZoom(viewerZoom() + 0.5),
      minus: () => setZoom(viewerZoom() - 0.5),
      "0": () => setZoom(1),
      i: () => infoOpen.set(!infoOpen()),
    });
  });

  // The grid's keys: arrows select a photo, Enter opens it, Page keys cross a screen,
  // `/` goes to the search box. Not while a text input has the keyboard.
  effect(() => {
    if (open() || paletteOpen() || settingsOpen() || helpOpen()) return;
    return keymap.bind(
      {
        left: () => moveSelection(-1, 0),
        right: () => moveSelection(1, 0),
        up: () => moveSelection(0, -1),
        down: () => moveSelection(0, 1),
        enter: () => openSelected(),
        home: () => selectIndex(0),
        end: () => selectIndex(total() - 1),
        pageup: () => moveSelection(0, -rowsPerScreen()),
        pagedown: () => moveSelection(0, rowsPerScreen()),
        "/": () => openSearch(),
        // The month box and the refresh sit on a key of their own: every step of the
        // way in — jump, open, retry — is one key from the grid (rule 4).
        m: () => monthInput?.focus(),
        r: () => void refreshNow(),
        f: () => toggleFolderPanel(),
      },
      { when: "notEditing" },
    );
  });

  // Esc closes one layer, top down: palette, settings, help, lightbox, album detail,
  // then the open panel. It never closes the window or the session.
  effect(() =>
    keymap.bind(
      {
        escape: () => {
          // The toolbar's menus hang over the grid: Esc takes them first of all.
          if (moreOpen()) return moreOpen.set(false);
          if (filterMenuOpen()) return filterMenuOpen.set(false);
          // An open month list is the nearest thing: Esc puts it away, box emptied.
          if (monthOpen()) return closeMonth();
          // The path's list hangs over the grid: Esc takes it first of all.
          if (sortMenuOpen()) return sortMenuOpen.set(false);
          if (pathOpen()) return closePath();
          // The folder overlay sits over the grid, so Esc takes it away first.
          if (panel() === "folder") return panel.set("none");
          if (paletteOpen()) return paletteOpen.set(false);
          if (settingsOpen()) return settingsOpen.set(false);
          if (helpOpen()) return helpOpen.set(false);
          if (open()) return closeViewer(true);
          if (albumOpen() !== null) return place.set({ kind: "albums" });
          if (panel() !== "none") return panel.set("none");
        },
        "mod+k": () => paletteOpen.set(!paletteOpen()),
        "mod+f": () => openSearch(),
        "mod+l": () => togglePath(),
        "shift+/": () => helpOpen.set(!helpOpen()),
      },
      { when: "always" },
    ),
  );

  // The month list takes the arrows and Enter while it is open, and Enter goes to the
  // row it highlights or to the first one. The box itself keeps the focus, so a
  // second jump is typed straight away; Esc puts the list (and the text) away.
  effect(() => {
    if (!monthOpen()) return;
    return keymap.bind(
      {
        down: () => moveMonthChoice(1),
        up: () => moveMonthChoice(-1),
        enter: () => submitMonth(),
        escape: () => closeMonth(),
      },
      { when: "always", overFocused: true },
    );
  });

  // The path's list takes the arrows, Enter and Esc while it is open. Its search box
  // takes the keyboard as soon as the list opens, so the binding has to go over a
  // focused field (`overFocused`): without that the field keeps the key and the list
  // cannot be put away.
  effect(() => {
    if (!pathOpen()) return;
    return keymap.bind(
      {
        down: () => movePath(1),
        up: () => movePath(-1),
        enter: () => runPath(pathIndex()),
        escape: () => closePath(),
      },
      { when: "always", overFocused: true },
    );
  });

  // Ctrl+L puts the keyboard in the list's search box, when there is one.
  effect(() => {
    if (!pathOpen() || !pathNeedsSearch()) return;
    pathSearchRef?.focus();
  });

  // Ctrl+F (or the magnifier) opens the search box and puts the keyboard in it.
  effect(() => {
    searchWanted();
    if (searchOpen()) keywordInput?.focus();
  });

  return (
    <View class="flex-1 bg-background">
      <View
        testID="main-toolbar"
        class="flex-row items-center"
        onLayout={(event) => {
          const width = event.bounds.size.width;
          if (width > 0 && width !== toolbarWidth()) toolbarWidth.set(width);
          const height = event.bounds.size.height;
          if (height > 0 && height !== toolbarHeight()) toolbarHeight.set(height);
        }}
        style={{ paddingHorizontal: PAD, paddingVertical: 10, gap: 10, position: "relative", zIndex: 42 }}
      >
        {/* The place, as one line of text in the toolbar: it costs no row of its own. */}
        {/* The path takes the width its words need; only a window too narrow for it
            makes it give width up, and then it ellipsizes from the middle. */}
        <View style={{ position: "relative", flexShrink: 1, minWidth: 0 }}>
          <View testID="place-path" style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <If when={canGoUp()}>
              <IconButton testID="path-up" label="上一级" icon={ChevronLeft} tone="muted" onPress={() => goUp()} />
            </If>
            {/* In the album list the breadcrumb is the back arrow: the list itself is
                the place, and its chevron opened the same list it came from. */}
            <If when={albumChooser()}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4, height: TOOLBAR_CONTROL_HEIGHT }}>
                <Text class="text-foreground" style={type("body", { fontWeight: 600, paddingHorizontal: 4 })}>
                  相册
                </Text>
                <Text testID="albums-count" class="text-muted-foreground" style={type("muted")}>
                  {`${formatCount(albums().length)} 个`}
                </Text>
              </View>
            </If>
            <If when={!albumChooser()}>
            {/* A name too long for the room is cut in the middle, and the whole path
                is on the tooltip, so no album name is ever out of reach. */}
            <View
              style={{ flexShrink: 1, minWidth: 0 }}
              tooltip={
                <Tooltip
              class="bg-foreground"
              style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: shape.control, ...floatingShadow() }}
            >
                  <Text style={{ color: colors.background, fontSize: 12 }}>{pathText()}</Text>
                </Tooltip>
              }
            >
              <Pressable
                testID="path-current"
                label={pathText()}
                onPress={() => togglePath()}
                style={{ flexShrink: 1, minWidth: 0, minHeight: TOOLBAR_CONTROL_HEIGHT, justifyContent: "center", paddingHorizontal: 4 }}
              >
                <Text
                  class="text-foreground"
                  style={type("body", { fontWeight: 600, numberOfLines: 1, textOverflow: "ellipsis-middle" })}
                >
                  {pathText()}
                </Text>
              </Pressable>
            </View>
            <If when={datePathLabel() !== ""}>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  marginLeft: 4,
                  paddingLeft: 4,
                  borderLeftWidth: 1,
                  borderColor: colors.border,
                }}
              >
                <IconButton testID="path-date-clear" label="取消日期范围" icon={X} tone="muted" onPress={() => clearDate()} />
                <IconButton testID="path-open" label="地点 (Ctrl+L)" icon={ChevronDown} tone="muted" onPress={() => togglePath()} />
              </View>
            </If>
            <If when={datePathLabel() === ""}>
              <IconButton testID="path-open" label="地点 (Ctrl+L)" icon={ChevronDown} tone="muted" onPress={() => togglePath()} />
            </If>
            </If>
          </View>

          {/* One list, under the path: the library, the albums, the folder tree. */}
          <If when={pathOpen()}>
            <View
              testID="path-popover"
              class="bg-background border border-border"
              style={{
                position: "absolute",
                top: "100%",
                left: 0,
                marginTop: 4,
                width: 340,
                ...floatingSurface(shape.container),
                padding: 8,
                gap: 6,
                zIndex: 45,
              }}
            >
              <If when={pathNeedsSearch()}>
                <Input
                  testID="path-search"
                  value={pathQuery()}
                  placeholder="搜索相册与文件夹"
                  onChange={(event) => {
                    pathQuery.set(event.value);
                    pathIndex.set(0);
                  }}
                  ref={(node) => {
                    pathSearchRef = node;
                  }}
                  style={{ width: "100%", fontFamily: FONT_SANS, fontSize: 13 }}
                />
              </If>
              <Scroll style={{ height: pathListHeight() }}>
                <View style={{ gap: 1, paddingBottom: 10 }}>
                  {pathEntries().map((entry, index) => {
                    const previousGroup = pathEntries()[index - 1]?.group ?? "";
                    const heading = entry.group !== "" && entry.group !== previousGroup ? entry.group : "";
                    const here = entry.current === true;
                    const picked = index === pathIndex();
                    return (
                    <View>
                      {heading === "" ? undefined : (
                        <Text
                          testID={`path-group-${heading}`}
                          class="text-muted-foreground"
                          style={type("muted", { fontSize: 11, fontWeight: 700, letterSpacing: 1, paddingHorizontal: 8, paddingTop: 8, paddingBottom: 4 })}
                        >
                          {heading}
                        </Text>
                      )}
                      <View style={{ flexDirection: "row", alignItems: "center" }}>
                        <If when={entry.group === "文件夹" && entry.toggle !== true}>
                          <IconButton
                            testID={`path-${entry.key}-toggle`}
                            label={treeExpanded().includes(Number(entry.key.slice("folder-".length))) ? "收起" : "展开"}
                            icon={treeExpanded().includes(Number(entry.key.slice("folder-".length))) ? ChevronDown : ChevronRight}
                            tone="muted"
                            onPress={() => toggleTreeFolder(Number(entry.key.slice("folder-".length)))}
                          />
                        </If>
                        <If when={entry.toggle === true}>
                          <View style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center" }}>
                            <Glyph icon={emptyFoldersOpen() ? ChevronDown : ChevronRight} tone="muted" />
                          </View>
                        </If>
                        <Pressable
                          testID={`path-${entry.key}`}
                          label={entry.label}
                          selected={here || picked}
                          base={here ? alpha(colors.primary, 0.12) : picked ? colors.muted : undefined}
                          onPress={() => runPath(index)}
                          style={{
                            flex: 1,
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 6,
                            height: 32,
                            paddingLeft: 6 + entry.depth * 12,
                            paddingRight: 8,
                            borderRadius: shape.control,
                          }}
                        >
                          <View style={{ flexDirection: "row", alignItems: "center", flexShrink: 1, overflow: "hidden" }}>
                            {highlightParts(entry.label, pathQuery()).map((part) => (
                              <Text
                                class="text-foreground"
                                style={type("body", here ? { fontWeight: 600 } : part.match ? { fontWeight: 700, backgroundColor: colors.muted } : undefined)}
                              >
                                {part.text}
                              </Text>
                            ))}
                          </View>
                          <If when={(entry.note ?? "") !== ""}>
                            <Text testID={`path-${entry.key}-note`} class="text-muted-foreground" style={type("muted")}>
                              {entry.note}
                            </Text>
                          </If>
                          <View style={{ flex: 1 }} />
                          <If when={here}>
                            <Text testID={`path-${entry.key}-current`} style={type("muted", { color: colors.primary, fontWeight: 700 })}>
                              ✓
                            </Text>
                          </If>
                        </Pressable>
                      </View>
                    </View>
                    );
                  })}
                  <If when={pathEntries().length === 0}>
                    <Text
                      testID="path-empty"
                      class="text-muted-foreground"
                      style={type("body", { paddingHorizontal: 8, paddingVertical: 10 })}
                    >
                      没有匹配的地点
                    </Text>
                  </If>
                </View>
              </Scroll>
            </View>
          </If>
        </View>
        <If when={!tight() && !albumChooser()}>
          <View
            tooltip={
              <Tooltip
                class="bg-foreground"
                style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: shape.control, ...floatingShadow() }}
              >
                <Text style={{ color: colors.background, fontSize: 12 }}>
                  {countTitle()}
                </Text>
              </Tooltip>
            }
          >
            <View style={{ width: 152, flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 4 }}>
              <If when={!albumView() && total() > 0 && (loadedCount() > 0 || countCached())}>
                <Text testID="count-prefix" class="text-muted-foreground" style={type("muted")}>
                  {countCached() ? "缓存" : "已载入"}
                </Text>
              </If>
              <If when={countLabel() !== ""}>
                <Text testID="count-label" class="text-muted-foreground" style={type("muted", { numberOfLines: 1 })}>
                  {countLabel()}
                </Text>
              </If>
            </View>
          </View>
        </If>
        {/* A magnifier until a press or Ctrl+F opens the search; an album has none. */}
        <If when={place().kind !== "albums"}>
        <If when={searchOpen() || searchFocused() || keywordDraft() !== ""}>
        <View
          testID={searchFocused() ? "search-focused" : "search-field"}
                    style={{
            flex: 1,
            // The path gives up its width first: a search box too narrow to read is no
            // search box at all.
            minWidth: tight() ? 100 : 132,
            height: TOOLBAR_CONTROL_HEIGHT,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: 6,
            borderRadius: shape.control,
            borderWidth: 1,
            borderColor: searchFocused() ? "transparent" : colors.edge,
            backgroundColor: colors.card,
            ...(searchFocused() ? focusLook(colors.ring) : {}),
          }}
          >
            <Glyph icon={Search} tone="muted" />
            <Input
              testID="keyword-input"
              onFocus={() => searchFocused.set(true)}
              onBlur={() => {
                searchFocused.set(false);
                // An empty box folds back into the magnifier; a word stays in view.
                if (keywordDraft() === "") searchOpen.set(false);
              }}
              ref={(node) => {
                keywordInput = node;
              }}
              value={keywordDraft()}
              placeholder="搜索文件名"
              submitBehavior="submit"
              onChange={(event) => onKeywordChange(event.value)}
              onSubmit={() =>
                applyFilter({ ...filter(), keyword: keywordDraft() }, `keyword=${JSON.stringify(keywordDraft())}`)
              }
              plain
              style={{ flex: 1, width: "100%", fontFamily: FONT_SANS, fontSize: 13 }}
            />
          </View>
        </If>
        <If when={!(searchOpen() || searchFocused() || keywordDraft() !== "")}>
          <IconButton testID="search-open" label="搜索 (Ctrl+F)" icon={Search} tone="muted" onPress={openSearch} />
        </If>
        </If>
        {/* One entry for the narrowing choices the filter row used to hold. An album's
            list takes no filter on this DSM (docs/api-probe.md §15). */}
        <If when={place().kind !== "albums"}>
        <View style={{ position: "relative", flexShrink: 0 }}>
          <Button
            testID="filter-open"
            variant="secondary"
            disabled={toolbarIdle()}
            selected={chips().length > 0}
            style={TOOLBAR_CONTROL_STYLE}
            onPress={() => filterMenuOpen.update((open) => !open)}
          >
            {chips().length > 0 ? `筛选 ${chips().length}` : "筛选"}
          </Button>
          <If when={filterMenuOpen()}>
            <View
              testID="filter-menu"
              class="bg-background border border-border"
              style={{
                position: "absolute",
                top: "100%",
                right: 0,
                marginTop: 4,
                width: 160,
                ...floatingSurface(),
                zIndex: 46,
                padding: 4,
                gap: 1,
              }}
            >
              {              [
                { id: "filter-menu-camera", label: "相机", active: filter().cameraId !== undefined, open: () => panel.set("camera") },
                { id: "filter-menu-lens", label: "镜头", active: filter().lensId !== undefined, open: () => panel.set("lens") },
                { id: "filter-menu-type", label: "类型", active: filter().itemType !== undefined, open: () => panel.set("type") },
                ...(tags().length > 0
                  ? [{ id: "filter-menu-tags", label: "标签", active: filter().tagIds.length > 0, open: () => panel.set("tags") }]
                  : []),
              ].map((row) => (
                <Pressable
                  testID={row.id}
                  label={row.label}
                  selected={row.active}
                  base={row.active ? alpha(colors.primary, 0.12) : undefined}
                  onPress={() => {
                    filterMenuOpen.set(false);
                    row.open();
                  }}
                  style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingVertical: 7, borderRadius: shape.control }}
                >
                  <Text class="text-foreground" style={type("body", { flex: 1, fontWeight: row.active ? 600 : 400 })}>
                    {row.label}
                  </Text>
                  <If when={row.active}>
                    <Text style={type("muted", { color: colors.primary, fontWeight: 700 })}>
                      ✓
                    </Text>
                  </If>
                  <Glyph icon={ChevronRight} tone="muted" />
                </Pressable>
              ))}
            </View>
          </If>
        </View>
        <If when={chips().length > 0 || showClear()}>
          <View
            testID="filter-chips"
            style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1, overflow: "hidden" }}
          >
            {chips().map((chip) => (
              <Button
                testID={chip.key === "folder" ? "folder-chip" : `chip-${chip.key}`}
                variant="secondary"
                style={TOOLBAR_CONTROL_STYLE}
                onPress={chip.clear}
              >
                {chip.label} ×
              </Button>
            ))}
            <If when={showClear()}>
              <Button testID="filter-clear" variant="secondary" style={TOOLBAR_CONTROL_STYLE} onPress={clearFilter}>
                清空所有条件
              </Button>
            </If>
          </View>
        </If>
        </If>
        {/* A month jump reads pages forward in date order: under any other order it
            cannot work, so it is not offered (rule 2). The album list has no months,
            so it has no box either. */}
        <If when={byDate(currentSort()) && !albumChooser()}>
        {/* Its key is on the control, as the path's and the close button's are. */}
        <View
          style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
          tooltip={
            <Tooltip
              class="bg-foreground"
              style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: shape.control, ...floatingShadow() }}
            >
              <Text style={{ color: colors.background, fontSize: 12 }}>跳到月份 (M)</Text>
            </Tooltip>
          }
        >
          {/* The box takes the month in any shape a person writes it, and the list
              under it says which months that is and where Enter will land, before
              it lands: 2024-3, 2024/3, 2024年3月, 2403, 3/2024, 3, or a year. */}
          <View testID={monthFocused() ? "month-focus-ring" : undefined} style={{ position: "relative" }}>
            <Input
              testID="month-jump"
              ref={(node) => {
                monthInput = node;
              }}
              accessibilityLabel="跳到月份 (M)"
              value={monthDraft()}
              placeholder="跳到月份"
              submitBehavior="submit"
              autoCapitalize="none"
              autoCorrect={false}
              readonly={toolbarIdle()}
              invalid={monthHint()}
              onChange={(event) => {
                // A box naming the month in view is a new month on the first key: the
                // month there is replaced, not appended to. The prefix goes on every
                // key until the box draws the typed text instead.
                let text = event.value;
                const shown = monthShown();
                if (shown !== "" && text.startsWith(shown)) text = text.slice(shown.length);
                else monthShown.set("");
                monthCleared.set(false);
                monthTyping.set(true);
                monthDraft.set(text);
                monthChoice.set(-1);
                monthHint.set(false);
                monthOpen.set(text.trim() !== "");
              }}
              onBlur={() => {
                monthFocused.set(false);
                monthTyping.set(false);
                monthHint.set(false);
                // With the focus gone the box goes back to naming the month in view.
                monthCleared.set(false);
              }}
              // The box names the month in view, so it takes the whole value when the
              // focus arrives: the first key replaces it, with no delete first.
              selectTextOnFocus
              onFocus={() => monthFocused.set(true)}
              onSubmit={() => submitMonth()}
              // The hint is secondary text, so it takes the same colour as every other
              // secondary label (`faint` was 3.5:1 on the dark bar: too dim to read).
              style={{
                width: 116,
                height: TOOLBAR_CONTROL_HEIGHT,
                fontFamily: FONT_SANS,
                fontSize: 13,
                color: colors.mutedForeground,
                placeholderColor: colors.mutedForeground,
                opacity: toolbarIdle() ? 0.45 : 1,
              }}
            />
            <If when={monthListShown()}>
              <View
                testID="month-list"
                class="bg-background border-border"
                style={{
                  position: "absolute",
                  top: "100%",
                  left: 0,
                  marginTop: 4,
                  minWidth: 240,
                  maxWidth: 360,
                  flexDirection: "column",
                  alignItems: "flex-start",
                  ...floatingSurface(),
                  zIndex: 46,
                  padding: 4,
                  gap: 1,
                }}
              >
                {monthList().rows.map((row, index) => {
                  // The default row is what Enter takes until an arrow moves the choice.
                  const active = index === pickedMonthIndex();
                  return (
                    <Pressable
                      testID={`month-choice-${index}`}
                      onPress={() => {
                        jumpToMonth(row);
                        closeMonth();
                      }}
                      style={{
                        flexDirection: "row",
                        alignItems: "baseline",
                        gap: 6,
                        paddingHorizontal: 8,
                        paddingVertical: 5,
                        borderRadius: shape.control,
                        backgroundColor: active ? colors.muted : "transparent",
                      }}
                    >
                      <Text
                        class="text-foreground"
                        style={type("body", { fontWeight: 600, numberOfLines: 1 })}
                      >
                        {row.label}
                      </Text>
                      <Text
                        class="text-muted-foreground"
                        style={type("muted", { numberOfLines: 1 })}
                      >
                        {row.count < 0 ? row.detail : `· ${row.detail}`}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </If>
          </View>
        </View>
        </If>
        <If when={!compact() && !albumChooser()}>
        <View
          testID="density-control"
          style={{
            height: TOOLBAR_CONTROL_HEIGHT,
            flexDirection: "row",
            alignItems: "center",
            gap: 2,
            padding: 2,
            borderRadius: shape.control,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.muted,
          }}
        >
          {([
            { key: "small", label: "缩略图小", icon: DensitySmall },
            { key: "medium", label: "缩略图中", icon: DensityMedium },
            { key: "large", label: "缩略图大", icon: DensityLarge },
          ] as const).map((entry) => (
            <Pressable
              testID={`density-${entry.key}`}
              label={entry.label}
              role="tab"
              disabled={toolbarIdle()}
              selected={density() === entry.key}
              base={density() === entry.key ? colors.primary : "transparent"}
              ink={density() === entry.key ? colors.primaryForeground : colors.foreground}
              accessibilityState={{ selected: density() === entry.key }}
              style={{
                width: 40,
                height: 26,
                alignItems: "center",
                justifyContent: "center",
                borderRadius: shape.control,
              }}
              onPress={() => setDensity(entry.key)}
            >
              <Glyph icon={entry.icon} tone={density() === entry.key ? "onMedia" : "muted"} />
            </Pressable>
          ))}
        </View>
        </If>
        <If when={!compact() && !albumChooser()}>
        <IconButton
          testID="folder-toggle"
          label="文件夹 (F)"
          icon={FolderIcon}
          tone={panel() === "folder" ? "foreground" : "muted"}
          active={panel() === "folder"}
          disabled={toolbarIdle()}
          onPress={() => toggleFolderPanel()}
        />
        </If>
        {/* The account and tool buttons sit at the right edge at every width, so
            every menu they open anchors to the same right edge. */}
        <View style={{ flex: 1 }} />
        <If when={albumChooser()}>
          <Button
            testID="albums-refresh"
            busy={albumsLoading()}
            style={TOOLBAR_CONTROL_STYLE}
            onPress={() => {
              albumsLoaded.set(false);
              void loadAlbums();
            }}
          >
            刷新
          </Button>
        </If>
        <If when={props.onSwitchAccount !== undefined && !tight()}>
          <Button testID="switch-account" variant="outline" style={TOOLBAR_CONTROL_STYLE} onPress={() => props.onSwitchAccount?.()}>
            {compact() ? "账号" : "切换账号"}
          </Button>
        </If>
        <If when={!compact()}>
        <IconButton
          testID="help-open"
          label="快捷键 ( ? )"
          icon={HelpIcon}
          tone="muted"
          onPress={() => helpOpen.set(true)}
        />
        {/* The advanced things live behind this (rule 2), not in the bar. */}
        <IconButton
          testID="settings-open"
          label="设置"
          icon={SettingsIcon}
          tone="muted"
          onPress={() => settingsOpen.set(true)}
        />
        </If>
        {/* One ··· for the row's secondary actions: sort and refresh live here at every
            width, and what does not fit folds in beside them. The menu hangs from the
            button, not from the row: the row's 10 points of padding used to sit between
            the press and the panel, so the panel read as detached. */}
        <View style={{ position: "relative", flexShrink: 0 }}>
        <IconButton
          testID="toolbar-more"
          label="更多工具"
          icon={MoreIcon}
          pressed={moreOpen()}
          active={moreOpen()}
          tone="muted"
          onPress={() => moreOpen.update((open) => !open)}
        />
          <If when={moreOpen()}>
            <View
              testID="toolbar-more-menu"
              class="bg-background border border-border"
              style={{
                position: "absolute",
                // Its top sits 5 points under the button's bottom and its right edge on
                // the button's trailing edge. The bar is the top of the window, so below
                // is the only place with room; a window too short for it (never, at the
                // 480 pt minimum) would put it above the button instead of off screen.
                ...(moreOpensAbove()
                  ? { bottom: "100%", marginBottom: 4 }
                  : { top: "100%", marginTop: 4 }),
                right: 0,
                width: 230, ...floatingSurface(),
                zIndex: 47,
                borderWidth: 1,
                borderRadius: shape.control,
                padding: 4,
                gap: 1,
                backgroundColor: colors.background,
                borderColor: colors.border,
              }}
            >
              {[
                ...(albumChooser()
                  ? []
                  : [{ id: "more-sort", label: "排序", key: undefined as string | undefined, run: () => sortMenuOpen.set(true) }]),
                { id: "more-refresh", label: "刷新", key: "R", run: () => void refreshNow() },
                { id: "more-palette", label: "命令面板", key: "Ctrl+K", run: () => paletteOpen.set(true) },
                ...(compact()
                  ? [
                      ...(albumChooser()
                        ? []
                        : [
                            { id: "more-density-small", label: "缩略图：小", key: undefined, run: () => setDensity("small") },
                            { id: "more-density-medium", label: "缩略图：中", key: undefined, run: () => setDensity("medium") },
                            { id: "more-density-large", label: "缩略图：大", key: undefined, run: () => setDensity("large") },
                            { id: "more-folder", label: "文件夹", key: "F", run: () => toggleFolderPanel() },
                          ]),
                      ...(props.onSwitchAccount !== undefined && tight()
                        ? [{ id: "more-switch", label: "切换账号", key: undefined, run: () => props.onSwitchAccount?.() }]
                        : []),
                      { id: "more-help", label: "快捷键", key: "?", run: () => helpOpen.set(true) },
                      { id: "more-settings", label: "设置", key: undefined, run: () => settingsOpen.set(true) },
                    ]
                  : []),
              ].map((row) => (
                <Pressable
                  testID={row.id}
                  label={row.label}
                  onPress={() => {
                    moreOpen.set(false);
                    row.run();
                  }}
                  style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, paddingVertical: 7, borderRadius: shape.control }}
                >
                  <Text class="text-foreground" style={type("body", { flex: 1 })}>
                    {row.label}
                  </Text>
                  {row.key === undefined ? undefined : <KeyCombo keys={row.key} />}
                </Pressable>
              ))}
            </View>
          </If>
        </View>
      </View>


      <If when={monthHint()}>
        <InlineError testID="month-hint" text="请写成 2025-11 或 2026，再按 Enter。" />
      </If>

      {/* A session that could not be renewed: one tinted bar under the toolbar,
          with an icon, and a blocker that makes the grid behave as a dead session. */}
      <If when={props.reloginFailed?.() === true}>
        <View
          testID="relogin-banner"
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            height: 44,
            paddingHorizontal: PAD,
            backgroundColor: colors.card,
            borderBottomWidth: 2,
            borderColor: colors.warning,
            zIndex: 41,
          }}
        >
          <Glyph icon={AlertIcon} tone="foreground" />
          <Text testID="relogin-reason" class="text-foreground" style={type("body", { flex: 1 })}>
            {props.reloginText?.() ?? ""}
          </Text>
          <Button testID="relogin-open" size="sm" onPress={() => props.onRelogin?.()}>
            重新登录
          </Button>
        </View>
      </If>

      {/* Offline: a fixed-height strip under the bar, so showing it never moves the
          grid; one tint and one icon carry the state. */}
      <If when={errorText() !== ""}>
        <InlineError
          testID="offline-banner"
          textTestID="offline-reason"
          text={`离线 · ${errorText()}`}
          action={
            retryable()
              ? { label: "重试", testID: "retry", onPress: () => retryFailed() }
              : { label: "重连", testID: "reconnect", onPress: () => void refreshNow() }
          }
          secondaryAction={
            props.onSwitchAccount === undefined
              ? undefined
              : { label: "切换账号", testID: "offline-switch", onPress: props.onSwitchAccount }
          }
        />
      </If>

      {/* The panels take their own height above the grid: opening one pushes the grid
          down whole, so no tile row is sliced by the panel's bottom edge. */}
      <View style={{ position: "relative", zIndex: 30 }}>
      <View class="bg-background">
      <If when={panel() === "camera" || panel() === "lens" || panel() === "type"}>
        <View
          testID={`${panel()}-panel`}
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            gap: 8,
            paddingHorizontal: PAD,
            paddingVertical: 8,
            borderBottomWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.background,
            ...floatingShadow(),
          }}
        >
          <View
            testID={`${panel()}-panel-header`}
            style={{ width: "100%", flexDirection: "row", alignItems: "center", gap: 8 }}
          >
            <Text class="text-foreground" style={type("body", { fontWeight: 600 })}>
              {panel() === "camera" ? "相机" : panel() === "lens" ? "镜头" : "类型"}
            </Text>
            <Button testID="facet-close" size="sm" variant="outline" onPress={() => panel.set("none")}>
              收起
            </Button>
          </View>
          <If when={facetError() !== ""}>
            <InlineError
              testID="facet-error"
              text={`${panel() === "camera" || panel() === "lens" ? "相机/镜头读不到：" : "类型读不到："}${facetError()}`}
              action={{ label: "重试", testID: "facet-retry", onPress: () => void loadFacets(filter().cameraId) }}
            />
          </If>
          {/* Search and order first: the row that makes a long list usable. It has
              nothing to search or order while the list itself is missing. */}
          <If when={facetError() === "" && !facetPanel().empty}>
          <View style={{ width: "100%", flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Input
              testID="facet-search"
              value={facetQuery()}
              placeholder={panel() === "camera" ? "搜索相机" : panel() === "lens" ? "搜索镜头" : "搜索类型"}
              onChange={(event) => facetQuery.set(event.value)}
              style={{ width: 200, fontFamily: FONT_SANS, fontSize: 13 }}
            />
            <View
              testID="facet-sort"
              role="tablist"
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 2,
                padding: 2,
                borderRadius: shape.control,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.muted,
              }}
            >
              <Button
                testID="facet-sort-count"
                size="sm"
                variant={facetSort() === "count" ? "default" : "ghost"}
                role="tab"
                selected={facetSort() === "count"}
                style={{ minWidth: 76, height: 24 }}
                onPress={() => facetSort.set("count")}
              >
                按张数
              </Button>
              <Button
                testID="facet-sort-name"
                size="sm"
                variant={facetSort() === "name" ? "default" : "ghost"}
                role="tab"
                selected={facetSort() === "name"}
                style={{ minWidth: 76, height: 24 }}
                onPress={() => facetSort.set("name")}
              >
                按名称
              </Button>
            </View>
            <View style={{ flex: 1 }} />
          </View>
          </If>

          {/* The chosen one never falls behind 更多: it stays on top. */}
          <If when={facetPanel().chosen !== undefined}>
            <View testID="facet-picked" style={{ width: "100%", flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Button
                testID={`${panel()}-option-${facetPanel().chosen!.id}`}
                size="sm"
                variant="secondary"
                selected
                onPress={() =>
                  panel() === "camera"
                    ? selectCamera(facetPanel().chosen!.id)
                    : panel() === "lens"
                      ? selectLens(facetPanel().chosen!.id)
                      : selectType(facetPanel().chosen!.id)
                }
              >
                <Text testID={`${panel()}-option-text-${facetPanel().chosen!.id}`} style={type("body")}>
                  {`${facetPanel().chosen!.name} · ${facetCountText(facetPanel().keyOf(facetPanel().chosen!))}`}
                </Text>
              </Button>
            </View>
          </If>

          {facetPanel().groups.map((group) => (
            <View style={{ width: "100%", gap: 6 }}>
              <If when={group.title !== ""}>
                <Text
                  class="text-muted-foreground"
                  style={type("muted", { fontSize: 11, fontWeight: 700, letterSpacing: 0.5 })}
                >
                  {group.title.toUpperCase()}
                </Text>
              </If>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {group.items.map((option) => (
                  <Button
                    testID={`${panel()}-option-${option.id}`}
                    size="sm"
                    variant="secondary"
                    onPress={() =>
                      panel() === "camera" ? selectCamera(option.id) : panel() === "lens" ? selectLens(option.id) : selectType(option.id)
                    }
                  >
                    <Text testID={`${panel()}-option-text-${option.id}`} style={type("body")}>
                      {`${panel() === "type" ? typeName(option) : option.name} · ${facetCountText(facetPanel().keyOf(option))}`}
                    </Text>
                  </Button>
                ))}
              </View>
            </View>
          ))}

          <If when={facetPanel().hidden > 0}>
            <Button testID="facet-more" size="sm" variant="outline" onPress={() => facetExpanded.set(true)}>
              {`更多（+${facetPanel().hidden}）`}
            </Button>
          </If>
          <If when={facetExpanded()}>
            <Button testID="facet-less" size="sm" variant="outline" onPress={() => facetExpanded.set(false)}>
              收起
            </Button>
          </If>

          <If when={facetPanel().empty && facetError() === ""}>
            <Text class="text-muted-foreground" style={type("body", { paddingVertical: 4 })}>
              {facetQuery().trim() !== ""
                ? "没有匹配的选项"
                : panel() === "camera"
                  ? "没有相机信息"
                  : panel() === "lens"
                    ? filter().cameraId === undefined
                      ? "没有镜头信息"
                      : "这台相机没有镜头信息"
                    : "没有类型信息"}
            </Text>
          </If>
        </View>
      </If>

      <If when={panel() === "tags"}>
        <View
          testID="tag-panel"
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            gap: 8,
            paddingHorizontal: PAD,
            paddingVertical: 8,
            borderBottomWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.background,
            ...floatingShadow(),
          }}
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
      </View>
      </View>

      {/* A press anywhere else puts the path's list away. */}
      <If when={pathOpen()}>
        <View
          testID="path-backdrop"
          style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, zIndex: 26 }}
          onPress={() => closePath()}
        />
      </If>

      <View style={{ flex: 1, flexDirection: "row", position: "relative" }}>
        {/* The tree pushes the grid instead of covering its first column; its own
            edge keeps the two panes apart. */}
        <View
          testID="folder-panel"
          class="bg-background border-border"
          style={{
            width: 224,
            flexShrink: 0,
            flexDirection: "column",
            display: panel() === "folder" ? "flex" : "none",
            borderRightWidth: 1,
            borderColor: colors.border,
          }}
        >
            <View
              testID="folder-overlay-heading"
              style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 10, paddingVertical: 8 }}
            >
              <Text class="text-foreground" style={type("body", { fontSize: 12, fontWeight: 600 })}>
                文件夹
              </Text>
            </View>

            {/* The tree is still on the wire: its own panel says so, in its middle. */}
            <If when={treeBusy().length > 0 && treeRowsNow().length === 0}>
              <Loading testID="folder-loading" text="载入中…" />
            </If>

            <If when={treeRootError() !== ""}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, paddingVertical: 4 }}>
                <Text testID="folder-error" class="text-destructive" style={type("muted", { flex: 1 })}>
                  文件夹读不到：{treeRootError()}
                </Text>
                <Button
                  testID="folder-retry"
                  size="sm"
                  variant="secondary"
                  onPress={() => {
                    treeRootError.set("");
                    void loadTreeLevel(FOLDER_ROOT);
                  }}
                >
                  重试
                </Button>
              </View>
            </If>

            <Scroll testID="folder-tree" style={{ flex: 1 }}>
              {treeShownRows().map(({ node, depth }) => {
                const count = treeCounts()[node.id];
                const error = treeErrors()[node.id] ?? "";
                const open = treeExpanded().includes(node.id);
                const where = place();
                const selected = where.kind === "folder" && where.id === node.id;
                const note = treeContexts().get(node.id);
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
                      <Pressable
                        testID={`folder-node-${node.id}`}
                        label={node.name}
                        selected={selected}
                        base={selected ? colors.muted : undefined}
                        onPress={() => selectFolder(node)}
                        style={{
                          flex: 1,
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 6,
                          paddingVertical: 5,
                          paddingHorizontal: 6,
                          borderRadius: shape.small,
                        }}
                      >
                        <Text
                          testID={`folder-name-${node.id}`}
                          class={count === 0 ? "text-muted-foreground" : "text-foreground"}
                          style={type("body", { fontWeight: selected ? 600 : 400 })}
                        >
                          {folderDisplayName(folderLeaf(node.name))}
                        </Text>
                        <If when={note !== undefined}>
                          <Text testID={`folder-context-${node.id}`} class="text-muted-foreground" style={type("muted")}>
                            {note}
                          </Text>
                        </If>
                        <View style={{ flex: 1 }} />
                        <Text
                          testID={`folder-count-${node.id}`}
                          class="text-muted-foreground"
                          style={type("muted")}
                        >
                          {folderCountText(count ?? null, error)}
                        </Text>
                      </Pressable>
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
              <If when={treeRowsSplit().empty.length > 0}>
                <Pressable
                  testID="folder-empty-folders"
                  label={`空文件夹（${treeRowsSplit().empty.length}）`}
                  onPress={() => emptyFoldersOpen.update((open) => !open)}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    paddingLeft: 10,
                    paddingRight: 8,
                    paddingVertical: 7,
                    borderRadius: shape.small,
                  }}
                >
                  <Glyph icon={emptyFoldersOpen() ? ChevronDown : ChevronRight} tone="muted" />
                  <Text class="text-muted-foreground" style={type("body")}>
                    {`空文件夹（${treeRowsSplit().empty.length}）`}
                  </Text>
                </Pressable>
              </If>
            </Scroll>
          </View>

        {/* One rail on the left for every grid: the years when the order has them,
            otherwise the same 56 pt place so the grid starts at the same edge. */}
        <If when={albumAxisShown()}>
          <YearAxis
            testID="album-axis"
            yearTestID={(year) => `album-axis-${year}`}
            spans={albumSpans()}
            current={albumCurrentYear()}
            preview={albumAxisPreview()}
            active={axisActive()}
            revealed={axisPointer()}
            onPreview={(ratio) => previewAlbumRatio(ratio)}
            onRelease={(moved) => {
              albumAxisPreview.set("");
              if (moved) commitAlbumAxis();
            }}
            onPick={(year) => jumpAlbumToYear(year)}
          />
        </If>

        <If when={timelineAxisShown()}>
          <YearAxis
            testID="timeline-axis"
            yearTestID={(year) => `axis-${year}`}
            spans={spans()}
            current={currentYear()}
            preview={axisPreview()}
            active={axisActive()}
            revealed={timelinePointer()}
            onPreview={(ratio) => previewRatio(ratio)}
            onRelease={(moved) => {
              // A drag jumps down the axis; a press that did not move is the year's own.
              axisPreview.set("");
              if (moved) commitAxis();
            }}
            onPick={(year) => setYearRange(year)}
          />
        </If>

        <If when={!albumAxisShown() && !timelineAxisShown()}>
          <View style={{ width: AXIS_WIDTH, flexShrink: 0 }} />
        </If>

        <View
          style={{ flex: 1 }}
          onLayout={(event) => {
            const width = event.bounds.size.width;
            if (width > 0 && width !== gridWidth()) gridWidth.set(width);
          }}
        >
          {/* Both middles stay mounted, so a switch keeps each one's scroll (rule 3). */}
          <View style={{ flex: 1, flexDirection: "column", position: "relative", display: place().kind === "albums" ? "flex" : "none" }}>
          <If when={place().kind === "albums"}>
            {/* One header: the toolbar already names the album list with its count
                and 刷新, so the list starts directly under the bar. */}
            <If when={albumError() !== ""}>
              <Notice
                testID="album-error"
                tone="error"
                title={albums().length === 0 ? "相册读不到" : "相册没有读完"}
                detail={albumError()}
                action={{
                  label: "重试",
                  testID: "album-retry",
                  onPress: () => {
                    albumsLoaded.set(false);
                    void loadAlbums();
                  },
                }}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
                  zIndex: 5,
                  padding: PAD,
                  backgroundColor: colors.background,
                }}
              />
            </If>

            {/* The album list stays mounted while a grid is open: coming back to it
                finds the same scroll, not the top (rule 3), and it fades in as it
                arrives instead of appearing in one frame. */}
            <View
              testID="album-list"
              style={{
                flex: 1,
                width: "100%",
                // The loading line lays over this pane, not over the window.
                position: "relative",
                display: albumOpen() === null || !albumDetailReady() ? "flex" : "none",
              }}
            >
              <Scroll testID="album-grid" style={{ flex: 1 }}>
                <View
                  style={{
                    flexDirection: "row",
                    flexWrap: "wrap",
                    gap: 12,
                    width: "100%",
                    paddingLeft: GRID_LEFT,
                    paddingRight: GRID_RIGHT,
                    paddingVertical: 12,
                  }}
                >
                  {albums().map((album) => (
                    <Pressable
                      testID={`album-${album.id}`}
                      label={album.name}
                      onPress={() => void openAlbumAt(album.id)}
                      style={{ width: 196, gap: 6, padding: 6, borderRadius: shape.control }}
                    >
                      <View style={{ width: 184, height: 184 }}>
                        <Image
                          testID={`album-cover-${album.id}`}
                          src={albumCoverUrl(base(), sid(), album, "m")}
                          fadeDuration={120}
                          style={{ width: 184, height: 184, borderRadius: shape.control, objectFit: "cover" }}
                        />
                        {/* A shared album says so where it is chosen, not after it is
                            opened (the NAS's own `shared` field). */}
                        <If when={album.shared === true}>
                          <View
                            testID={`album-shared-${album.id}`}
                            style={{
                              position: "absolute",
                              top: 6,
                              left: 6,
                              paddingHorizontal: 5,
                              paddingVertical: 1,
                              borderRadius: shape.small,
                              backgroundColor: "rgba(0, 0, 0, 0.62)",
                            }}
                          >
                            <Text class="text-on-media" style={type("muted")}>
                              共享
                            </Text>
                          </View>
                        </If>
                      </View>
                      <View
                        tooltip={
                          <Tooltip
              class="bg-foreground"
              style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: shape.control, ...floatingShadow() }}
            >
                            <Text style={{ color: colors.background, fontSize: 12 }}>{album.name}</Text>
                          </Tooltip>
                        }
                      >
                        <Text
                          testID={`album-name-${album.id}`}
                          class="text-foreground"
                          style={type("body", { fontWeight: 600, numberOfLines: 1, textOverflow: "ellipsis-middle" })}
                        >
                          {album.name}
                        </Text>
                      </View>
                      {/* The press answers here while the page is on the wire: the card
                          says it is being read instead of nothing happening at all. */}
                      <Text testID={`album-count-${album.id}`} class="text-muted-foreground" style={type("muted")}>
                        {albumOpen() === album.id && !albumDetailReady()
                          ? "正在读…"
                          : `${formatCount(album.itemCount)} 张`}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </Scroll>
              <If when={albumsLoading() && albums().length === 0}>
                <Loading testID="album-loading" text="正在读相册…" />
              </If>
              <If when={!albumsLoading() && albums().length === 0 && albumError() === ""}>
                <Notice
                  testID="album-empty"
                  title="这个 NAS 上没有相册"
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    right: 0,
                    bottom: 0,
                    zIndex: 5,
                    padding: PAD,
                    backgroundColor: colors.background,
                  }}
                />
              </If>
            </View>

            <If when={albumDetailReady()}>
              {/* Placed, not arrived: it is drawn on the frame its page lands, with the
                  photos in it. There is no fade, because there is nothing to show until
                  they are there (see albumDetailReady). */}
              <View
                testID="album-detail"
                style={{ flex: 1, position: "relative" }}
                // The axis belongs to the whole grid, not to its own rail: the pointer
                // anywhere here opens it, as the years are what the grid is ordered by.
                onMouseEnter={() => axisPointer.set(true)}
                onMouseLeave={() => axisPointer.set(false)}
              >
                {/* A shared album the NAS will not open: the field is here, in the
                    album's own surface, not in a second dialog. Its grid is behind it
                    and empty until the passphrase is right (docs/api-probe.md §17). */}
                <If when={albumLocked()}>
                  <View
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      right: 0,
                      bottom: 0,
                      alignItems: "center",
                      justifyContent: "center",
                      padding: PAD,
                      zIndex: 21,
                    }}
                  >
                    <View
                      testID="album-passphrase"
                      class="bg-card border border-border"
                      style={{
                        width: 420,
                        padding: 20,
                        gap: 10,
                        borderRadius: shape.modal,
                        borderWidth: 1,
                        borderColor: colors.border,
                        backgroundColor: colors.card,
                        ...floatingShadow(),
                      }}
                    >
                      <Text class="text-foreground" style={type("title")}>
                        这个共享相册需要口令
                      </Text>
                      <Text class="text-muted-foreground" style={type("body")}>
                        向分享者要口令后在这里输入。
                      </Text>
                      <Input
                        testID="album-passphrase-input"
                        autoFocus
                        accessibilityLabel="共享相册的口令"
                        invalid={albumPassphraseError() !== ""}
                        value={albumPassphrase()}
                        placeholder="口令"
                        masked
                        submitBehavior="submit"
                        autoCapitalize="none"
                        autoCorrect={false}
                        onChange={(event) => albumPassphrase.set(event.value)}
                        onSubmit={() => submitAlbumPassphrase()}
                        style={{ width: "100%", fontFamily: FONT_SANS, fontSize: 13 }}
                      />
                      <If when={albumPassphraseError() !== ""}>
                        <Text testID="album-passphrase-error" class="text-destructive" style={type("body")}>
                          {albumPassphraseError()}
                        </Text>
                      </If>
                      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
                        <Button testID="album-passphrase-cancel" variant="secondary" onPress={() => cancelAlbumPassphrase()}>
                          取消
                        </Button>
                        <Button testID="album-passphrase-open" onPress={() => submitAlbumPassphrase()}>
                          打开
                        </Button>
                      </View>
                    </View>
                  </View>
                </If>
                {/* One notice, one place, one next step (rule 7). It hangs over the
                    grid instead of pushing it down: a failed page must not move the
                    photos the user is reading. */}
                <If when={albumPhotosError() !== ""}>
                  <Notice
                    testID="album-photos-error"
                    tone="error"
                    title="相册里的照片读不到"
                    detail={albumPhotosError()}
                    action={{
                      label: "重试",
                      testID: "album-photos-retry",
                      onPress: () => {
                        albumPhotos.set([]);
                        albumTotal.set(openAlbum()?.itemCount ?? albumTotal());
                        void loadAlbumPhotos(0);
                      },
                    }}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      right: 0,
                      bottom: 0,
                      zIndex: 20,
                      padding: PAD,
                      backgroundColor: colors.background,
                    }}
                  />
                </If>
                <If when={albumPhotosBusy() && albumPhotos().length === 0 && albumPhotosError() === ""}>
                  <Loading testID="album-photos-loading" text="正在读相册里的照片…" />
                </If>
                <If when={!albumPhotosBusy() && albumTotal() === 0 && albumPhotosError() === ""}>
                  <Notice
                    testID="album-photos-empty"
                    title="这个相册是空的"
                    action={{ label: "刷新", testID: "album-photos-refresh", onPress: () => void loadAlbumPhotos(0) }}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      right: 0,
                      bottom: 0,
                      zIndex: 20,
                      padding: PAD,
                    }}
                  />
                </If>

                {/* The album's own grid: the same month sections, tiles, sticky header
                    and lightbox as the timeline. Its year axis sits beside the panel,
                    where the timeline's axis sits (below), so one structure serves both. */}
                <View style={{ flex: 1, display: albumLocked() ? "none" : "flex" }}>
                  <Scroll
                    testID="album-photos"
                    style={{ flex: 1 }}
                    ref={(node) => {
                      albumScrollRef = node;
                    }}
                    wheelLineHeight={wheelLineHeight(albumTile(), albumViewHeight())}
                    onScroll={onAlbumScroll}
                  >
                    <View style={{ height: albumContent(), width: "100%" }}>
                      {albumRows().map((row) => {
                        if (row.kind === "header") {
                          // Each month's name sits at its own boundary, so a new month
                          // never starts as a gap with no header above its photos. The
                          // pinned bar covers the first one and names the month the
                          // viewport is in (it is exactly one header tall).
                          const month = albumSections()[row.section];
                          return (
                            <View
                              testID={`album-header-${row.section}`}
                              style={{ height: HEADER_HEIGHT, justifyContent: "center", paddingLeft: GRID_LEFT, paddingRight: GRID_RIGHT }}
                            >
                              <Text
                                testID={`album-header-label-${row.section}`}
                                class="text-muted-foreground"
                                style={type("body", { fontSize: 12, fontWeight: 600, opacity: albumSticky() === (month?.label ?? "") ? 0 : 1 })}
                              >
                                {month?.label ?? ""}
                              </Text>
                            </View>
                          );
                        }
                        const cells = [];
                        for (let at = row.from; at < row.from + row.count; at++) {
                          const item = albumPhotos()[at];
                          if (item === undefined) continue;
                          cells.push(
                            <Tile
                              item={item}
                              index={at}
                              size={albumTile()}
                              src={thumbSrc(item, "m")}
                              thumb={thumbState(item, "m")}
                              onOpen={() => openAlbumViewer(item.unitId)}
                              onFirstImage={() => undefined}
                            />,
                          );
                        }
                        for (let fill = row.count; fill < albumColumns(); fill++) {
                          cells.push(<View style={{ width: albumTile(), height: albumTile(), flexShrink: 0 }} />);
                        }
                        return (
                          <View
                            style={{
                              flexDirection: "row",
                              alignItems: "flex-start",
                              gap: GRID_GUTTER,
                              width: "100%",
                              paddingLeft: GRID_LEFT,
                              paddingRight: GRID_RIGHT,
                              height: albumTile() + GRID_GUTTER,
                            }}
                          >
                            {cells}
                          </View>
                        );
                      })}
                      <View style={{ height: PAD }} />
                    </View>
                  </Scroll>

                  <If when={albumSticky() !== ""}>
                    <View
                      testID="album-sticky-month"
                      style={{
                        position: "absolute",
                        top: 0,
                        left: 0,
                        right: 0,
                        height: STICKY_HEIGHT,
                        justifyContent: "center",
                        paddingLeft: GRID_LEFT,
                        paddingRight: GRID_RIGHT,
                        backgroundColor: colors.background,
                        borderBottomWidth: 1,
                        borderColor: colors.border,
                      }}
                    >
                      <Text class="text-foreground" style={type("body", { fontWeight: 600 })}>
                        {albumSticky()}
                      </Text>
                    </View>
                  </If>
                </View>
              </View>
            </If>
          </If>
          </View>

          <View
            style={{
              flex: 1,
              // The timeline's loading line lays over this pane, not over the window.
              position: "relative",
              display: place().kind !== "albums" ? "flex" : "none",
            }}
            // One rule for both grids: the pointer anywhere in the grid opens the year
            // rail, as it already does in an album. The rail is what the grid is ordered
            // by, so it belongs to the whole area, not to its own 56 points.
            onMouseEnter={() => timelinePointer.set(true)}
            onMouseLeave={() => timelinePointer.set(false)}
          >
          {/* Nothing on the grid yet: one square skeleton per cell to the bottom of the
              window, with the loading line in the header strip so it never sits on a tile. */}
          <If when={loading() && loadedCount() === 0 && errorText() === ""}>
            <View
              testID="timeline-skeleton"
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                zIndex: 1,
                backgroundColor: colors.background,
              }}
            >
              <View
                testID="timeline-loading"
                style={{
                  height: HEADER_HEIGHT,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingLeft: GRID_LEFT,
                  paddingRight: GRID_RIGHT,
                }}
              >
                <Spinner size="sm" tint={colors.mutedForeground} />
                <Text class="text-muted-foreground" style={type("body")}>
                  载入中…
                </Text>
              </View>
              <View style={{ paddingLeft: GRID_LEFT, paddingRight: GRID_RIGHT }}>
                {Array.from({ length: Math.max(3, Math.ceil((windowSize().height - toolbarHeight()) / (tileSize() + GRID_GUTTER)) + 1) }).map(() => (
                  <View style={{ flexDirection: "row", alignItems: "flex-start", gap: GRID_GUTTER, height: tileSize() + GRID_GUTTER }}>
                    {Array.from({ length: columns() }).map(() => (
                      <Skeleton style={{ width: tileSize(), height: tileSize(), flexShrink: 0 }} />
                    ))}
                  </View>
                ))}
              </View>
            </View>
          </If>
          <Scroll
            testID="photo-grid"
            style={{ flex: 1 }}
            wheelLineHeight={wheelLineHeight(tileSize(), viewHeight())}
            onScroll={onScroll}
            ref={(node) => {
              scrollRef = node;
            }}
          >
            <View style={{ height: contentHeight(), width: "100%" }}>
              <View style={{ height: windowTop() }} />
              {windowRows().map(({ row, index }) => {
                if (row.kind === "header") {
                  // A month's name sits at its boundary; the pinned bar covers the first
                  // one and names the month the viewport is in.
                  const month = sections()[row.section];
                  return (
                    <View
                      testID={`month-header-${row.section}`}
                      style={{ height: HEADER_HEIGHT, justifyContent: "center", paddingLeft: GRID_LEFT, paddingRight: GRID_RIGHT }}
                    >
                      <Text class="text-muted-foreground" style={type("body", { fontSize: 12, fontWeight: 600 })}>
                        {month?.label ?? ""}
                      </Text>
                    </View>
                  );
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
                      size={tileSize()}
                      src={item === undefined ? "" : thumbSrc(item, "m")}
                      thumb={item === undefined ? undefined : thumbState(item, "m")}
                      selected={selected() === at}
                      onOpen={(openAt) => {
                        selected.set(openAt);
                        // See openAlbumViewer: the lightbox takes the keyboard.
                        monthInput?.blur();
                        keywordInput?.blur();
                        viewerScope.set("timeline");
                        viewer.set(openAt);
                      }}
                      onFirstImage={markFirstImage}
                    />,
                  );
                }
                for (let i = row.count; i < columns(); i++) {
                  cells.push(<View style={{ width: tileSize(), height: tileSize(), flexShrink: 0 }} />);
                }
                return (
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "flex-start",
                      gap: GRID_GUTTER,
                      width: "100%",
                      paddingLeft: GRID_LEFT,
                      paddingRight: GRID_RIGHT,
                      height: tileSize() + GRID_GUTTER,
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
            <Pressable
              testID="sticky-month"
              onPress={() => setRangeForLabel(sticky())}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                height: STICKY_HEIGHT,
                justifyContent: "center",
                paddingLeft: GRID_LEFT,
                paddingRight: GRID_RIGHT,
                backgroundColor: colors.background,
                borderBottomWidth: 1,
                borderColor: colors.border,
              }}
            >
              <Text class="text-foreground" style={type("body", { fontWeight: 600 })}>
                {sticky()}
              </Text>
            </Pressable>
          </If>

          {/* One notice, one place, one next step (rule 7). */}
          <If when={total() === 0 && !loading()}>
            <Notice
              testID="empty-hint"
              title={emptyNotice().title}
              detail={emptyNotice().detail}
              action={
                errorText() !== ""
                  ? { label: "重连", testID: "empty-reconnect", onPress: () => void refreshNow() }
                  : {
                      label: hasConditions(filter()) ? "清空所有条件" : "刷新",
                      testID: "empty-clear",
                      onPress: () => (hasConditions(filter()) ? clearFilter() : void refreshNow()),
                    }
              }
              style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
            />
          </If>
          </View>
        </View>

      </View>

      <If when={props.reloginFailed?.() === true}>
        <View
          testID="relogin-blocker"
          style={{
            position: "absolute",
            top: toolbarHeight() + 44,
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: 30,
            backgroundColor: "transparent",
          }}
        />
      </If>

      <If when={open()}>
        <View
          class="bg-media"
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            // Above the toast layer: a grid toast from before must not sit over
            // the lightbox and its prev/next controls.
            zIndex: 85,
            // Opening: the grid dims as the photo grows out of its tile, instead of
            // the window going black on the press and then waiting. Closing: the
            // black goes with the photo, not before it; and a close never holds the
            // grid hostage — the tiles under it take presses now.
            pointerEvents: viewerClosing() ? "none" : "auto",
            ...scrimMove.style,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              paddingHorizontal: 20,
              paddingVertical: 10,
              gap: 12,
              backgroundColor: "rgba(0, 0, 0, 0.68)",
              zIndex: 2,
            }}
          >
            {/* The place in the album, not the file's name: the 信息 line names the photo. */}
            <Text
              testID="viewer-label"
              accessibilityLabel={viewerSpoken()}
              class="text-on-media"
              style={type("body", { fontWeight: 600 })}
            >
              {viewerLabel()}
            </Text>
            <View style={{ flex: 1 }} />
            <IconButton
              testID="viewer-close"
              label="关闭 (Esc)"
              icon={X}
              tone="onMedia"
              onPress={() => closeViewer()}
              style={{
                width: VIEWER_CONTROL,
                height: VIEWER_CONTROL,
                borderRadius: 999,
                backgroundColor: VIEWER_SURFACE,
                borderWidth: 1,
                borderColor: VIEWER_BORDER,
              }}
            />
          </View>

          {/* It grows out of the tile that was pressed: the one frame at the tile's
              place and size, then the transition to the whole window (rule 3). */}
          <View
            style={{
              flex: 1,
              alignItems: "center",
              justifyContent: "center",
              marginHorizontal: 16,
              marginVertical: 12,
              borderRadius: shape.container,
              overflow: "hidden",
              ...viewerMove.style,
            }}
          >
            <If when={!viewerIsVideo()}>
              {/* Zoom and pan are the scroll view's own: the wheel or a pinch changes
                  the scale, a drag moves the photo once it is bigger than the window,
                  a double click goes back to 1:1. */}
              <Scroll
                testID="viewer-zoom"
                style={{ flex: 1, width: "100%" }}
                zoomable
                minimumZoomScale={1}
                maximumZoomScale={MAX_ZOOM}
                zoomScale={viewerZoom()}
                centerContent
                scrollbar={false}
              >
                <View
                  testID="viewer-surface"
                  style={{
                    width: "100%",
                    height: "100%",
                    position: "relative",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                  onWheel={(event) => zoomByWheel(event)}
                  onPress={(event) => {
                    if (event.clickCount === 2) toggleZoom();
                  }}
                >
                  <If when={viewerSrc() !== ""}>
                    <Image
                      testID="viewer-image"
                      src={viewerSrc()}
                      fadeDuration={140}
                      onError={(event) => viewerImageError.set(event.message)}
                      style={{ width: "100%", height: "100%", objectFit: "contain" }}
                    />
                  </If>
                  {/* Never a black rectangle: say it is loading, or why it cannot. */}
                  <If when={viewerSpinner()}>
                    <Loading testID="viewer-loading" text="载入中…" onMedia />
                  </If>
                  <If when={viewerNotice() !== ""}>
                    <View
                      testID="viewer-error"
                      style={{ position: "absolute", alignItems: "center", gap: 8, padding: 16 }}
                    >
                      <Text class="text-on-media" style={type("body")}>
                        {viewerNotice()}
                      </Text>
                      <Button
                        testID="viewer-open-original"
                        variant="ghost"
                        style={{
                          height: VIEWER_CONTROL,
                          borderRadius: 999,
                          backgroundColor: VIEWER_SURFACE,
                          borderWidth: 1,
                          borderColor: VIEWER_BORDER,
                        }}
                        foreground={colors.onMedia}
                        onPress={() => void openOriginal()}
                      >
                        打开原图
                      </Button>
                    </View>
                  </If>
                  <If when={viewerSharp() === false && viewerSrc() !== "" && viewerNotice() === ""}>
                    <View
                      testID="viewer-sharpening"
                      style={{
                        position: "absolute",
                        alignItems: "center",
                        justifyContent: "center",
                        width: 48,
                        height: 48,
                        borderRadius: shape.full,
                        backgroundColor: "rgba(0, 0, 0, 0.55)",
                      }}
                    >
                      <Spinner diameter={24} tint={colors.onMedia} />
                    </View>
                  </If>
                </View>
              </Scroll>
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
                  borderRadius: shape.small,
                  backgroundColor: alpha(colors.onMedia, 0.28),
                  overflow: "hidden",
                }}
              >
                <View
                  testID="video-progress-fill"
                  style={{
                    height: 4,
                    width: `${Math.round(clamp01(videoLength() > 0 ? videoPosition() / videoLength() : 0) * 100)}%`,
                    backgroundColor: colors.onMedia,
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

          {/* One bottom bar: arrows, the zoom group and the photo actions share one row. */}
          <View style={{ backgroundColor: "rgba(0, 0, 0, 0.68)", zIndex: 2 }}>
            <View
              testID="viewer-bar"
              style={{
                flexDirection: "row",
                alignItems: "center",
                minHeight: 52,
                paddingHorizontal: 20,
                paddingVertical: 10,
                gap: 12,
              }}
            >
              <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0 }}>
                <IconButton
                  testID="viewer-prev"
                  label="上一张"
                  icon={ChevronLeft}
                  tone="onMedia"
                  onPress={() => step(-1)}
                  style={{
                    width: VIEWER_CONTROL,
                    height: VIEWER_CONTROL,
                    borderRadius: 999,
                    backgroundColor: VIEWER_SURFACE,
                    borderWidth: 1,
                    borderColor: VIEWER_BORDER,
                  }}
                />
                <If when={viewerNotice() === ""}>
                  <Button
                    testID="info-toggle"
                    variant="ghost"
                    disabled={viewerControlsOff()}
                    foreground={colors.onMedia}
                    style={{
                      height: VIEWER_CONTROL,
                      borderRadius: 999,
                      backgroundColor: infoOpen() ? "rgba(255, 255, 255, 0.24)" : VIEWER_SURFACE,
                      borderWidth: 1,
                      borderColor: VIEWER_BORDER,
                    }}
                    onPress={() => infoOpen.update((open) => !open)}
                  >
                    信息
                  </Button>
                  <If when={infoOpen()}>
                    <Text
                      testID="exif-line"
                      class="text-on-media"
                      style={type("body", { flexShrink: 1, numberOfLines: 1, textOverflow: "ellipsis" })}
                    >
                      {exifLine(exifFields(), viewerSize())}
                    </Text>
                  </If>
                  <Button
                    testID="open-original"
                    variant="ghost"
                    disabled={openOriginalOff()}
                    foreground={colors.onMedia}
                    style={{
                      height: VIEWER_CONTROL,
                      borderRadius: 999,
                      backgroundColor: VIEWER_SURFACE,
                      borderWidth: 1,
                      borderColor: VIEWER_BORDER,
                    }}
                    onPress={() => void openOriginal()}
                  >
                    打开原图
                  </Button>
                </If>
              </View>
              {/* Zoom is one segmented pill for photos; a video has nothing to zoom,
                  so the group is left out for it. */}
              <If when={!viewerIsVideo()}>
                <View
                  testID="zoom-stepper"
                  style={{
                    height: VIEWER_CONTROL,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 2,
                    padding: 2,
                    borderRadius: 999,
                    backgroundColor: VIEWER_SURFACE,
                    borderWidth: 1,
                    borderColor: VIEWER_BORDER,
                  }}
                >
                  <Button
                    testID="zoom-out"
                    variant="ghost"
                    size="sm"
                    disabled={viewerControlsOff()}
                    foreground={colors.onMedia}
                    style={{ height: 26, borderRadius: 999, paddingHorizontal: 8 }}
                    onPress={() => setZoom(viewerZoom() - 0.25)}
                  >
                    −
                  </Button>
                  <View style={{ width: 46, alignItems: "center", justifyContent: "center" }}>
                    <If when={viewerZoom() > 1.05}>
                      <Text testID="zoom-level" class="text-on-media" style={type("num", { textAlign: "center" })}>
                        {`${Math.round(viewerZoom() * 100)}%`}
                      </Text>
                    </If>
                  </View>
                  <Button
                    testID="zoom-in"
                    variant="ghost"
                    size="sm"
                    disabled={viewerControlsOff()}
                    foreground={colors.onMedia}
                    style={{ height: 26, borderRadius: 999, paddingHorizontal: 8 }}
                    onPress={() => setZoom(viewerZoom() + 0.25)}
                  >
                    +
                  </Button>
                  <Button
                    testID="zoom-actual"
                    variant="ghost"
                    size="sm"
                    disabled={viewerControlsOff()}
                    foreground={colors.onMedia}
                    style={{ height: 26, borderRadius: 999, paddingHorizontal: 8 }}
                    onPress={() => setZoom(1)}
                  >
                    1:1
                  </Button>
                  <Button
                    testID="zoom-fit"
                    variant="ghost"
                    size="sm"
                    disabled={viewerControlsOff()}
                    foreground={colors.onMedia}
                    style={{ height: 26, borderRadius: 999, paddingHorizontal: 8 }}
                    onPress={() => setZoom(1)}
                  >
                    适应
                  </Button>
                </View>
              </If>
              <View style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", justifyContent: "flex-end" }}>
                <IconButton
                  testID="viewer-next"
                  label="下一张"
                  icon={ChevronRight}
                  tone="onMedia"
                  onPress={() => step(1)}
                  style={{
                    width: VIEWER_CONTROL,
                    height: VIEWER_CONTROL,
                    borderRadius: 999,
                    backgroundColor: VIEWER_SURFACE,
                    borderWidth: 1,
                    borderColor: VIEWER_BORDER,
                  }}
                />
              </View>
            </View>
            <If when={originalError() !== ""}>
              <Text
                testID="original-error"
                class="text-destructive"
                style={type("body", { paddingHorizontal: 20, paddingBottom: 8 })}
              >
                {originalError()}
              </Text>
            </If>
          </View>
        </View>
      </If>

      {/* The overlays, one at a time, and the undo line under everything (rules 4, 6). */}
      <If when={paletteOpen()}>
        <CommandPalette commands={commands()} onClose={() => paletteOpen.set(false)} />
      </If>
      <If when={helpOpen()}>
        <ShortcutsHelp onClose={() => helpOpen.set(false)} />
      </If>
      <If when={settingsOpen()}>
        <SettingsSheet
          onClose={() => settingsOpen.set(false)}
          cache={props.thumbs === undefined ? undefined : { text: cacheText(), onClear: () => void clearCache() }}
          account={props.account}
          onSwitchAccount={props.onSwitchAccount}
        />
      </If>
      {/* The month list's backdrop: a press anywhere else puts it away with the box
          emptied. It sits under the toolbar (zIndex 42), so the list stays on top. */}
      <If when={monthListShown()}>
        <Pressable
          testID="month-backdrop"
          label="关闭"
          onPress={() => closeMonth()}
          style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 41 }}
        />
      </If>
      {/* The sort menu: under the toolbar's right end, over the grid. A press
          anywhere else puts it away, and so does Esc. */}
      <If when={sortMenuOpen()}>
        <Pressable
          testID="sort-backdrop"
          label="关闭"
          onPress={() => sortMenuOpen.set(false)}
          style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 79 }}
        />
        <View
          testID="sort-menu"
          class="bg-background border-border"
          style={{
            position: "absolute",
            top: toolbarHeight() - 6,
            right: PAD,
            minWidth: 150,
            alignItems: "flex-start",
            ...floatingSurface(),
            zIndex: 80,
            padding: 4,
            gap: 2,
          }}
        >
          {SORT_OPTIONS.map((option) => (
            <Pressable
              testID={`sort-option-${option.key.replace(":", "-")}`}
              label={option.label}
              base={colors.background}
              onPress={() => chooseSort(option.key)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingHorizontal: 8,
                paddingVertical: 7,
                borderRadius: shape.control,
              }}
            >
              <Text class={currentSort() === option.key ? "text-foreground" : "text-muted-foreground"} style={type("muted", { width: 12 })}>
                {currentSort() === option.key ? "✓" : ""}
              </Text>
              <Text class="text-foreground" style={type("body")}>
                {option.label}
              </Text>
            </Pressable>
          ))}
        </View>
      </If>

      <ToastHost />
    </View>
  );
}
