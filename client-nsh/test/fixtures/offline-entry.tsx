// Cold-start fixtures for the offline library: a saved session and every cache the
// real app writes (view.json, months.json, offline.json, facets.json and thumbnail
// bytes), collapsed into one in-memory disk per store. The NAS is stubbed away, so
// the only data on screen is what the disk cache holds.
import { effect, mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import compact from "./timeline-buckets-compact.json";
import { AuthGate } from "../../src/auth";
import { FacetStore } from "../../src/facets";
import { identityOf, MonthStore, structureFrom } from "../../src/months";
import { OfflineStore, type OfflineSnapshot } from "../../src/offline";
import { RememberStore, type RememberedView } from "../../src/remember";
import { SessionStore } from "../../src/session";
import type { PhotoItem } from "../../src/synology";
import { monthSections, type TimelineSection } from "../../src/timeline";
import { thumbKey, ThumbCache } from "../../src/thumbcache";
import { ThumbService, type ThumbLoad } from "../../src/thumbs";
import type { PasswordVault } from "../../src/vault";
import { fakeJpeg } from "./jpeg";
import { memoryCacheDisk } from "./memory-cache-disk";
import { memoryDisk } from "./memory-disk";
import { memoryTextDisk } from "./memory-text-disk";

const URL = "http://127.0.0.1:5099";
const ACCOUNT = "fixture";
const config = { url: URL, account: ACCOUNT, pageSize: 120, plaintextHosts: ["127.0.0.1:5099"] };
const identity = identityOf(URL, ACCOUNT);

const vault: PasswordVault = {
  state: () => "unavailable",
  reason: () => "",
  check: async () => "unavailable",
  save: async () => false,
  load: async () => null,
  forget: async () => true,
};

export type OfflinePreset = "plain" | "filtered" | "months" | "empty";

function bucketTimes(buckets: readonly { year: number; month: number; count: number }[], total: number): number[] {
  const times: number[] = [];
  for (const bucket of buckets) {
    for (let i = 0; i < bucket.count && times.length < total; i++) {
      times.push(Math.floor(Date.UTC(bucket.year, bucket.month - 1, 1 + (i % 27), 12) / 1000));
    }
  }
  while (times.length < total) times.push(times[times.length - 1] ?? 1_700_000_000);
  return times;
}

function photoItem(index: number, time: number): PhotoItem {
  const unit = 900000 + index;
  return {
    id: 800000 + index,
    filename: `IMG_${String(index + 1).padStart(5, "0")}.jpg`,
    type: "photo",
    takenAt: time,
    unitId: unit,
    cacheKey: `${unit}_${time}`,
    ready: { sm: true, m: true, xl: true },
    width: 4032,
    height: 3024,
    folderId: 101 + (index % 3),
  };
}

interface Seed {
  view?: RememberedView;
  months?: { version: 1; createdAt: number; identity: string; total: number; months: ReturnType<typeof structureFrom>["months"] };
  snapshot?: OfflineSnapshot;
  facets?: {
    version: 1;
    identity: string;
    createdAt: number;
    cameras: { id: number; name: string }[];
    lenses: { id: number; name: string }[];
    types: { id: number; name: string }[];
    counts: Record<string, number>;
  };
  thumbs?: PhotoItem[];
}

function plainSeed(): Seed {
  const total = compact.total;
  const buckets = compact.months;
  const sections = monthSections(buckets, 0);
  const times = bucketTimes(buckets, total);
  const items = Array.from({ length: total }, (_, index) => photoItem(index, times[index]));
  const view: RememberedView = {
    version: 2,
    view: "timeline",
    place: { kind: "timeline" },
    facetSort: "count",
    density: "medium",
    sort: "takentime:desc",
    albumSorts: {},
    filter: { tagIds: [], keyword: "" },
    year: 2024,
    month: 6,
    itemIndex: 0,
  };
  const snapshot: OfflineSnapshot = {
    version: 1,
    identity,
    createdAt: Date.now(),
    timeline: {
      queryKey: JSON.stringify({ ...view.filter, folderId: undefined }),
      sort: "takentime:desc",
      total,
      sections: sections as TimelineSection[],
      pages: { "0": items.slice(0, 120) },
    },
  };
  return {
    view,
    months: structureFrom(buckets, total, identity, Date.now()),
    snapshot,
    facets: {
      version: 1,
      identity,
      createdAt: Date.now(),
      cameras: [
        { id: 180, name: "Canon EOS R6" },
        { id: 181, name: "X-T5" },
      ],
      lenses: [
        { id: 89, name: "RF 24-70mm" },
        { id: 90, name: "XF 23mm" },
      ],
      types: [
        { id: 0, name: "photo" },
        { id: 1, name: "video" },
      ],
      counts: {},
    },
    thumbs: items.slice(0, 24),
  };
}

function filteredSeed(): Seed {
  const buckets = [
    { year: 2024, month: 5, count: 30 },
    { year: 2024, month: 4, count: 30 },
  ];
  const total = 60;
  const times = bucketTimes(buckets, total);
  const items = Array.from({ length: total }, (_, index) => photoItem(index, times[index]));
  const sections = monthSections(buckets, 0);
  const filter = { tagIds: [] as number[], keyword: "", cameraId: 180 };
  const view: RememberedView = {
    version: 2,
    view: "timeline",
    place: { kind: "timeline" },
    facetSort: "count",
    density: "large",
    sort: "takentime:desc",
    albumSorts: {},
    filter,
    year: 2024,
    month: 5,
    itemIndex: 12,
  };
  const snapshot: OfflineSnapshot = {
    version: 1,
    identity,
    createdAt: Date.now(),
    timeline: {
      queryKey: JSON.stringify({ ...filter, folderId: undefined }),
      sort: "takentime:desc",
      total,
      sections,
      pages: { "0": items },
    },
  };
  return {
    view,
    snapshot,
    facets: {
      version: 1,
      identity,
      createdAt: Date.now(),
      cameras: [
        { id: 180, name: "Canon EOS R6" },
        { id: 181, name: "X-T5" },
      ],
      lenses: [
        { id: 89, name: "RF 24-70mm" },
        { id: 90, name: "XF 23mm" },
      ],
      types: [
        { id: 0, name: "photo" },
        { id: 1, name: "video" },
      ],
      counts: { "camera:180": 60 },
    },
    thumbs: items.slice(0, 36),
  };
}

function monthsSeed(): Seed {
  return {
    months: structureFrom(compact.months, compact.total, identity, Date.now()),
  };
}

function presetSeed(preset: OfflinePreset): Seed {
  if (preset === "plain") return plainSeed();
  if (preset === "filtered") return filteredSeed();
  if (preset === "months") return monthsSeed();
  return {};
}

/** Mounts the real AuthGate over a seeded session and the chosen offline caches. */
export function mountOffline(preset: OfflinePreset) {
  const seed = presetSeed(preset);
  const session = new SessionStore("/fixture/session", "/fixture/session.key", memoryDisk());
  const text = memoryTextDisk();
  const remember = new RememberStore("/fixture/view.json", text);
  const months = new MonthStore("/fixture/months.json", text);
  const offline = new OfflineStore("/fixture/offline.json", text);
  const facets = new FacetStore("/fixture/facets.json", text);
  const cache = new ThumbCache(memoryCacheDisk(), 5 * 1024 * 1024, 400);
  // A miss never answers: uncached tiles keep their loading placeholder, not a
  // failed cross, when the NAS is unreachable.
  const load: ThumbLoad = () => new Promise<Uint8Array>(() => undefined);
  const thumbs = new ThumbService({ cache, load });

  function Boot() {
    const ready = signal(false);
    effect(() => {
      void (async () => {
        const now = Date.now();
        await session.save({
          url: URL,
          account: ACCOUNT,
          sid: "FIXTURE-SID",
          did: "FIXTURE-DID",
          lastAccess: now,
          didAt: now,
        });
        if (seed.view !== undefined) await remember.save(seed.view);
        if (seed.months !== undefined) await months.save(seed.months);
        if (seed.snapshot !== undefined) await offline.save(seed.snapshot);
        if (seed.facets !== undefined) await facets.save(seed.facets);
        if (seed.thumbs !== undefined) {
          for (const item of seed.thumbs) await cache.put(thumbKey(item, "m"), fakeJpeg(item.unitId));
        }
        ready.set(true);
      })();
    });
    return (
      <View class="flex-1 bg-background">
        <If when={ready()}>
          <AuthGate
            config={config}
            store={session}
            remember={remember}
            months={months}
            offline={offline}
            facets={facets}
            thumbs={thumbs}
            vault={vault}
            save={async () => undefined}
          />
        </If>
        <Text testID="offline-ready">{ready() ? "ready" : "wait"}</Text>
      </View>
    );
  }

  mount(() => (
    <Window id="main" title="SynPhoNeo offline fixture">{Boot}</Window>
  ));
}
