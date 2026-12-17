// A cold start with a saved session and nothing cached; the NAS is offline.
import { mountOffline } from "./test/fixtures/offline-entry";

mountOffline("empty");
