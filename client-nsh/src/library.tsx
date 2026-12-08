import { computed, effect, Image, keymap, List, signal, Text, View } from "nsh";
import { Button } from "@/components/ui/button";
import { formatCount, messageOf, startedAt } from "./shared";
import { SessionExpiredError, SynologyPhotos, thumbUrl, type PhotoItem } from "./synology";

const PAD = 16;
const GAP = 8;
const MIN_TILE = 168;
const MAX_COLUMNS = 10;

/** One grid cell. The list recycles cells, so every read goes through the accessor props. */
function Tile(props: {
  item: () => PhotoItem;
  index: () => number;
  base: () => string;
  sid: () => string;
  onOpen: (index: number) => void;
  onFirstImage: () => void;
}) {
  return (
    <View
      role="button"
      accessibilityLabel={props.item().filename}
      onPress={() => props.onOpen(props.index())}
      class="bg-muted"
      style={{ aspectRatio: 1, borderRadius: 6, overflow: "hidden" }}
      hoverStyle={{ opacity: 0.82 }}
      activeStyle={{ opacity: 0.7 }}
    >
      <Image
        src={thumbUrl(props.base(), props.sid(), props.item(), "m")}
        fadeDuration={120}
        onLoad={props.onFirstImage}
        style={{ width: "100%", height: "100%", objectFit: "cover" }}
      />
    </View>
  );
}

/** The photo grid and the fullscreen viewer, over an already signed-in client. */
export function Library(props: {
  client: () => SynologyPhotos;
  /** Changes when a new session starts, so the grid loads again. */
  epoch: () => number;
  onSessionExpired: () => void;
}) {
  const photos = signal<PhotoItem[]>([]);
  const total = signal(0);
  const errorText = signal("");
  const loading = signal(false);
  const exhausted = signal(false);
  const viewer = signal<number | null>(null);
  const gridWidth = signal(1200);
  const firstThumbAt = signal(0);

  const base = computed(() => props.client().baseUrl);
  const sid = computed(() => props.client().sessionId);
  const columns = computed(() =>
    Math.max(2, Math.min(MAX_COLUMNS, Math.floor((gridWidth() - 2 * PAD + GAP) / (MIN_TILE + GAP)))),
  );
  const tileSize = computed(() => (gridWidth() - 2 * PAD - (columns() - 1) * GAP) / columns());
  const open = computed(() => viewer() !== null);
  const countLabel = computed(() => {
    if (total() === 0) return photos().length > 0 ? `${formatCount(photos().length)} 张` : "载入中…";
    return `${formatCount(photos().length)} / ${formatCount(total())} 张`;
  });
  const viewerLabel = computed(() => {
    const index = viewer();
    if (index === null) return "";
    const item = photos()[index];
    return item === undefined ? "" : `${index + 1} / ${formatCount(photos().length)} · ${item.filename}`;
  });
  const viewerSrc = computed(() => {
    const index = viewer();
    if (index === null) return "";
    const item = photos()[index];
    return item === undefined ? "" : thumbUrl(base(), sid(), item, item.ready.xl ? "xl" : "m");
  });

  /** Logs how long the first thumbnail took to arrive: the number the README quotes. */
  function markFirstImage() {
    if (firstThumbAt() !== 0) return;
    const elapsed = Date.now() - startedAt;
    firstThumbAt.set(elapsed);
    console.log(`[perf] first-thumb ${elapsed}ms`);
  }

  async function loadMore(first = false) {
    if (loading()) return;
    if (!first && exhausted()) return;

    loading.set(true);
    try {
      const client = props.client();
      const offset = first ? 0 : photos().length;
      const rows = await client.page(offset, client.pageSize);
      photos.set(first ? rows : [...photos(), ...rows]);
      if (rows.length < client.pageSize) exhausted.set(true);
      errorText.set("");
      if (first) {
        console.log(
          `[perf] first-page ${Date.now() - startedAt}ms rows=${rows.length} total=${total()}`,
        );
      }
    } catch (error) {
      if (error instanceof SessionExpiredError) {
        props.onSessionExpired();
        return;
      }
      errorText.set(messageOf(error));
      console.error(`[synphoneo] 加载失败: ${messageOf(error)}`);
    } finally {
      loading.set(false);
    }
  }

  function step(delta: number) {
    const index = viewer();
    if (index === null) return;
    const next = index + delta;
    if (next < 0 || next >= photos().length) return;
    viewer.set(next);

    for (const look of [next + 1, next - 1]) {
      const item = photos()[look];
      if (item !== undefined) {
        Image.prefetch(thumbUrl(base(), sid(), item, item.ready.xl ? "xl" : "m")).catch(() => {
          // A neighbour that will not prefetch loads when it is shown instead.
        });
      }
    }
  }

  effect(() => {
    if (!open()) return;
    return keymap.bind({
      left: () => step(-1),
      right: () => step(1),
      escape: () => viewer.set(null),
    });
  });

  effect(() => {
    props.epoch();
    photos.set([]);
    total.set(0);
    exhausted.set(false);
    viewer.set(null);
    firstThumbAt.set(0);
    void (async () => {
      try {
        total.set(await props.client().count());
        console.log(`[perf] login+count ${Date.now() - startedAt}ms total=${total()}`);
      } catch (error) {
        if (error instanceof SessionExpiredError) {
          props.onSessionExpired();
          return;
        }
        console.error(`[synphoneo] 数量读取失败: ${messageOf(error)}`);
      }
      await loadMore(true);
    })();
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
            photos.set([]);
            exhausted.set(false);
            void loadMore(true);
          }}
        >
          刷新
        </Button>
      </View>

      <View
        style={{ flex: 1 }}
        onLayout={(event) => {
          const width = event.bounds.size.width;
          if (width > 0 && width !== gridWidth()) gridWidth.set(width);
        }}
      >
        <List
          testID="photo-grid"
          each={photos()}
          keyExtractor={(item) => String(item.id)}
          numColumns={columns()}
          estimatedItemSize={tileSize() + GAP}
          onLoadMore={() => void loadMore()}
          loadMoreThreshold={0.8}
          style={{ flex: 1 }}
          contentStyle={{ padding: PAD, gap: GAP }}
        >
          {(item, index) => (
            <Tile
              item={item}
              index={index}
              base={base}
              sid={sid}
              onOpen={(at) => viewer.set(at)}
              onFirstImage={markFirstImage}
            />
          )}
        </List>

        <If when={photos().length === 0 && !loading() && errorText() === ""}>
          <View style={{ position: "absolute", top: 80, left: 0, right: 0, alignItems: "center" }}>
            <Text class="text-muted-foreground" style={{ fontSize: 13 }}>
              这个库里没有照片
            </Text>
          </View>
        </If>
      </View>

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
