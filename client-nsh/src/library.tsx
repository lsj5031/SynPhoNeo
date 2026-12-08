// The timeline: month sections over the whole library, a sticky month header, the
// year axis on the right, and a virtualised list that only builds the rows near the
// viewport. Layout math lives in timeline.ts; this file is the view and paging.

import { computed, effect, Image, keymap, Scroll, signal, Text, View, type ScrollRef } from "nsh";
import { Button } from "@/components/ui/button";
import { formatCount, messageOf, startedAt } from "./shared";
import { SessionExpiredError, SynologyPhotos, thumbUrl, type PhotoItem } from "./synology";
import {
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
const MIN_TILE = 168;
const MAX_COLUMNS = 10;
const STICKY_HEIGHT = 30;
const HEADER_HEIGHT = 34;
/** Rows kept loaded beyond the viewport, above and below. */
const OVERSCAN_ROWS = 3;

/** One cell: the photo, or a placeholder while its page is on the way. */
function Tile(props: {
  item: PhotoItem | undefined;
  index: number;
  base: () => string;
  sid: () => string;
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
      <Image
        src={thumbUrl(props.base(), props.sid(), item, "m")}
        fadeDuration={120}
        onLoad={props.onFirstImage}
        style={{ width: "100%", height: "100%", objectFit: "cover" }}
      />
    </View>
  );
}

/** The timeline and the fullscreen viewer, over an already signed-in client. */
export function Library(props: {
  client: () => SynologyPhotos;
  /** Changes when a new session starts, so the timeline loads again. */
  epoch: () => number;
  onSessionExpired: () => void;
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
    Math.max(2, Math.min(MAX_COLUMNS, Math.floor((gridWidth() - 2 * PAD + GAP) / (MIN_TILE + GAP)))),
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
    if (total() === 0) return "载入中…";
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
    const first = pageOf(Math.max(0, from));
    const last = pageOf(Math.min(Math.max(0, total() - 1), Math.max(from, to)));
    for (let page = first; page <= last; page++) {
      if (pages()[page] !== undefined || pendingPages.has(page)) continue;
      pendingPages.add(page);
      void (async () => {
        try {
          const items = await props.client().page(page * pageSize(), pageSize());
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
    if (row !== windowStart()) windowStart.set(row);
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

    for (const look of [next + 1, next - 1]) {
      const item = itemAt(look);
      if (item !== undefined) {
        Image.prefetch(thumbUrl(base(), sid(), item, item.ready.xl ? "xl" : "m")).catch(() => {
          // A neighbour that will not prefetch loads when it is shown instead.
        });
      }
    }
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
    return item === undefined ? "" : thumbUrl(base(), sid(), item, item.ready.xl ? "xl" : "m");
  });

  async function load() {
    loading.set(true);
    errorText.set("");
    try {
      const client = props.client();
      const [count, buckets] = await Promise.all([client.count(), client.buckets()]);
      total.set(count);
      const dated = buckets.reduce((sum, bucket) => sum + bucket.count, 0);
      const unknown = Math.max(0, count - dated);
      console.log(
        `[perf] timeline ${Date.now() - startedAt}ms total=${count} months=${buckets.length} undated=${unknown}`,
      );
      applySections(buckets, unknown);
      ensureItems(0, pageSize() - 1);
    } catch (error) {
      if (error instanceof SessionExpiredError) {
        props.onSessionExpired();
        return;
      }
      errorText.set(messageOf(error));
      console.error(`[synphoneo] 时间线加载失败: ${messageOf(error)}`);
    } finally {
      loading.set(false);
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
    void load();
  });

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
    const changedColumns = builtColumns !== -1 && builtColumns !== columnsNow;
    builtColumns = columnsNow;
    rows.set(nextRows);
    starts.set(rowStarts(nextRows, tileSize()));
    if (changedColumns) {
      windowStart.set(0);
      scrollRef?.scrollTo({ y: 0, animated: false });
    }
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
        <Text class="text-foreground" style={{ fontSize: 15, fontWeight: "600" }}>
          SynPhoNeo
        </Text>
        <Text class="text-muted-foreground" style={{ fontSize: 12 }}>
          {countLabel()}
        </Text>
        <View style={{ flex: 1 }} />
        <If when={errorText() !== ""}>
          <Text class="text-destructive" style={{ fontSize: 12 }}>
            {errorText()}
          </Text>
        </If>
        <Button
          size="sm"
          variant="secondary"
          onPress={() => {
            pages.set({});
            sticky.set("");
            void load();
          }}
        >
          刷新
        </Button>
      </View>

      <View style={{ flex: 1, flexDirection: "row" }}>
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
                  cells.push(
                    <Tile
                      item={loaded[Math.floor(at / size)]?.[at % size]}
                      index={at}
                      base={base}
                      sid={sid}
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
              <Text class="text-foreground" style={{ fontSize: 12, fontWeight: "600" }}>
                {sticky()}
              </Text>
            </View>
          </If>

          <If when={total() === 0 && !loading() && errorText() === ""}>
            <View style={{ position: "absolute", top: 80, left: 0, right: 0, alignItems: "center" }}>
              <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
                这个库里没有照片
              </Text>
            </View>
          </If>
        </View>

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
              <Text class="text-muted-foreground" style={{ fontSize: 11 }}>
                {span.year}
              </Text>
            </View>
          ))}
        </View>
      </View>

      <If when={axisPreview() !== ""}>
        <View
          testID="axis-preview"
          class="bg-muted"
          style={{ position: "absolute", right: 64, top: 60, padding: 6, borderRadius: 6 }}
        >
          <Text class="text-foreground" style={{ fontSize: 12 }}>
            {axisPreview()}
          </Text>
        </View>
      </If>

      <If when={open()}>
        <View class="bg-media" style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "center", padding: 12, gap: 12 }}>
            <Text class="text-on-media" style={{ fontSize: 12 }}>
              {viewerLabel()}
            </Text>
            <View style={{ flex: 1 }} />
            <Button size="sm" variant="secondary" onPress={() => viewer.set(null)}>
              关闭 (Esc)
            </Button>
          </View>

          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 8 }}>
            <Image
              src={viewerSrc()}
              fadeDuration={140}
              style={{ width: "100%", height: "100%", objectFit: "contain" }}
            />
          </View>

          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              padding: 12,
              gap: 12,
            }}
          >
            <Button size="sm" variant="secondary" onPress={() => step(-1)}>
              ← 上一张
            </Button>
            <Text class="text-on-media" style={{ fontSize: 12 }}>
              左右键切换 · Esc 退出
            </Text>
            <Button size="sm" variant="secondary" onPress={() => step(1)}>
              下一张 →
            </Button>
          </View>
        </View>
      </If>
    </View>
  );
}
