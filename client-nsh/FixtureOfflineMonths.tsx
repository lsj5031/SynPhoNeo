// A cold start with only months.json on disk; the NAS is offline.
import { mountOffline } from "./test/fixtures/offline-entry";

mountOffline("months");
