// The gateway's login flow, in the app window: password → (403) OTP → session, with the
// session and device token kept in the store so a restart does not ask again. The heartbeat is
// the one addition — the gateway has none — and it only observes DSM's idle sweep.

import { effect, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Button } from "@/components/ui/button";
import type { NasConfig } from "./config";
import { Library } from "./library";
import { MONTHS_PATH, MonthStore } from "./months";
import { RememberStore } from "./remember";
import { sharedThumbs, type ThumbService } from "./thumbs";
import { ThumbCache } from "./thumbcache";
import {
  appendHeartbeat,
  DID_MAX_AGE_MS,
  SESSION_MAX_AGE_MS,
  SessionStore,
  type StoredSession,
} from "./session";
import { messageOf, startedAt } from "./shared";
import { FONT_SANS, type } from "./typography";
import { AuthError, SessionExpiredError, SynologyPhotos } from "./synology";

/** How often the app pokes the NAS to watch DSM's idle timer. */
const HEARTBEAT_INTERVAL_MS = 5 * 60 * 1000;

type Phase = "checking" | "password" | "otp" | "ready" | "error";

export function AuthGate(props: {
  config: NasConfig;
  store?: SessionStore;
  remember?: RememberStore;
  /** The thumbnail cache; a fixture injects its own over an injected disk. */
  thumbs?: ThumbService;
  /** The month structure between runs; a fixture injects its own over an injected disk. */
  months?: MonthStore;
}) {
  const store = props.store ?? new SessionStore();
  const remember = props.remember ?? new RememberStore();
  // One cache per app run: it outlives sign-outs (the files are this machine's).
  // No data directory (the test runtime): no cache unless a fixture injects one,
  // so tiles keep the plain NAS URLs they had before the cache existed.
  const thumbs = props.thumbs ?? (ThumbCache.directory() === "" ? undefined : sharedThumbs(props.config, () => saved?.sid ?? ""));
  // Same rule for the months: no data directory (the test runtime), no file.
  const months = props.months ?? (MONTHS_PATH === "" ? undefined : new MonthStore());
  const client = signal<SynologyPhotos | null>(null);
  const phase = signal<Phase>("checking");
  const notice = signal("");
  const errorText = signal("");
  const passwordDraft = signal("");
  const codeDraft = signal("");
  const epoch = signal(0);

  let saved: StoredSession | null = null;
  /** Memory only, for this login; never written anywhere. */
  let password = "";
  let timer: ReturnType<typeof setInterval> | null = null;
  let minutes = 0;
  /** One login request at a time: Enter can reach both the field and the button. */
  let busy = false;

  function stopHeartbeat() {
    if (timer === null) return;
    clearInterval(timer);
    timer = null;
  }

  function startHeartbeat() {
    stopHeartbeat();
    minutes = 0;
    timer = setInterval(() => {
      minutes += 5;
      void (async () => {
        const current = client();
        if (current === null || saved === null) return;
        try {
          await current.heartbeat();
          saved = await store.touch(saved);
          await appendHeartbeat(`${new Date().toISOString()} +${minutes}m ok`);
          console.log(`[heartbeat] +${minutes}m ok`);
        } catch (error) {
          const kind = error instanceof SessionExpiredError ? "expired" : "error";
          await appendHeartbeat(`${new Date().toISOString()} +${minutes}m ${kind}`);
          console.log(`[heartbeat] +${minutes}m ${kind}`);
          if (error instanceof SessionExpiredError) {
            saved = await store.dropSession(saved);
            askForPassword("登录已过期，请重新输入密码");
          }
        }
      })();
    }, HEARTBEAT_INTERVAL_MS);
  }

  /**
   * Sign out: the NAS session goes, the saved sid and did go with it, and the app
   * is back at the password step — a restart must not walk in on its own.
   */
  async function signOut() {
    if (busy) return;
    const current = client();
    stopHeartbeat();
    phase.set("checking");
    if (current !== null) {
      try {
        await current.logout();
      } catch (error) {
        // The local session goes regardless: a NAS that is unreachable now must
        // not keep the app signed in.
        console.log(`[auth] DSM logout failed: ${messageOf(error)}`);
      }
    }
    saved = null;
    await store.clear();
    // The months were counted for this session's account: signing out drops them too.
    await months?.clear();
    client.set(null);
    password = "";
    console.log("[auth] signed out: session and did cleared, months cache dropped");
    askForPassword("");
  }

  function askForPassword(message: string) {
    stopHeartbeat();
    notice.set(message);
    errorText.set("");
    passwordDraft.set("");
    codeDraft.set("");
    phase.set("password");
  }

  async function signIn() {
    if (busy) return;
    if (phase() === "otp" && codeDraft().trim() === "") return;
    busy = true;
    errorText.set("");
    const current = new SynologyPhotos(props.config, { did: saved?.did });
    try {
      const result = await current.login({
        password,
        otp: phase() === "otp" ? codeDraft() : undefined,
        deviceId: saved?.did,
      });
      client.set(current);
      const now = Date.now();
      const freshDid = result.did !== undefined;
      saved = {
        url: props.config.url,
        account: props.config.account,
        sid: result.sid,
        did: result.did ?? saved?.did,
        lastAccess: now,
        didAt: freshDid ? now : saved?.didAt,
      };
      await store.save(saved);
      console.log(`[auth] signed in did=${saved.did !== undefined ? "yes" : "no"}`);
      notice.set("");
      phase.set("ready");
      epoch.update((n) => n + 1);
      startHeartbeat();
    } catch (error) {
      if (error instanceof AuthError) {
        errorText.set(error.message);
        if (error.code === 403 || error.code === 406) {
          codeDraft.set("");
          notice.set(error.message);
          phase.set("otp");
        } else if (error.code === 400) {
          password = "";
          passwordDraft.set("");
          phase.set("password");
        }
        return;
      }
      if (error instanceof SessionExpiredError) {
        askForPassword("登录已过期，请重新输入密码");
        return;
      }
      errorText.set(messageOf(error));
    } finally {
      busy = false;
    }
  }

  async function resume() {
    if (store.persistent) console.log(`[auth] session dir ${process.dataDir}`);
    saved = await store.load();
    if (saved === null) {
      askForPassword("");
      return;
    }
    const sameServer = saved.url === props.config.url && saved.account === props.config.account;
    const sessionAlive =
      sameServer && saved.sid !== "" && Date.now() - saved.lastAccess <= SESSION_MAX_AGE_MS;
    const didAlive =
      sameServer &&
      saved.did !== undefined &&
      saved.didAt !== undefined &&
      Date.now() - saved.didAt < DID_MAX_AGE_MS;

    if (!sessionAlive) {
      saved = { ...saved, sid: "", did: didAlive ? saved.did : undefined };
      askForPassword(
        didAlive ? "需要密码重新登录（这台设备已记住，不用验证码）" : "",
      );
      return;
    }

    const current = new SynologyPhotos(props.config, { sid: saved.sid, did: saved.did });
    try {
      await current.heartbeat();
      client.set(current);
      saved = await store.touch(saved);
      phase.set("ready");
      epoch.update((n) => n + 1);
      console.log(`[perf] auth ${Date.now() - startedAt}ms (resumed)`);
      console.log(`[auth] resumed a saved session`);
      startHeartbeat();
    } catch (error) {
      if (error instanceof SessionExpiredError) {
        saved = await store.dropSession(saved);
        askForPassword("登录已过期，请重新输入密码");
        return;
      }
      errorText.set(messageOf(error));
      phase.set("error");
    }
  }

  function submitPassword() {
    password = passwordDraft();
    passwordDraft.set("");
    void signIn();
  }

  effect(() => {
    void resume();
    return () => stopHeartbeat();
  });

  return (
    <View class="flex-1 bg-background">
      <If when={phase() === "checking"}>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <Text class="text-muted-foreground" style={type("body")}>
            连接 NAS…
          </Text>
        </View>
      </If>

      <If when={phase() === "password" || phase() === "otp"}>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 32, gap: 10 }}>
          <Text class="text-foreground" style={type("title")}>
            SynPhoNeo
          </Text>
          <Text class="text-muted-foreground" style={type("body")}>
            {props.config.account}
          </Text>

          <If when={notice() !== ""}>
            <Text class="text-muted-foreground" style={type("body")}>
              {notice()}
            </Text>
          </If>

          <If when={phase() === "password"}>
            <Input
              testID="password-input"
              masked
              autoFocus
              value={passwordDraft()}
              placeholder="DSM 密码"
              submitBehavior="submit"
              onChange={(event) => passwordDraft.set(event.value)}
              onSubmit={submitPassword}
              style={{ width: 240, fontFamily: FONT_SANS, fontSize: 13 }}
            />
            <Button testID="password-submit" onPress={submitPassword}>
              登录
            </Button>
          </If>

          <If when={phase() === "otp"}>
            <Text class="text-muted-foreground" style={type("body")}>
              输入认证器里的 6 位验证码
            </Text>
            <Input
              testID="otp-input"
              autoFocus
              value={codeDraft()}
              placeholder="123456"
              submitBehavior="submit"
              onChange={(event) => codeDraft.set(event.value)}
              onSubmit={() => void signIn()}
              style={{ width: 180, fontFamily: FONT_SANS, fontSize: 13 }}
            />
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Button testID="otp-submit" onPress={() => void signIn()}>
                验证
              </Button>
              <Button testID="otp-back" variant="secondary" onPress={() => askForPassword("")}>
                返回
              </Button>
            </View>
          </If>

          <If when={errorText() !== ""}>
            <Text class="text-destructive" style={type("body")}>
              {errorText()}
            </Text>
          </If>
        </View>
      </If>

      <If when={phase() === "error"}>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 32, gap: 12 }}>
          <Text class="text-foreground" style={type("title")}>
            没能连上 NAS
          </Text>
          <Text class="text-muted-foreground" style={type("body")}>
            {errorText()}
          </Text>
          <Button variant="secondary" onPress={() => askForPassword("")}>
            重新登录
          </Button>
        </View>
      </If>

      <If when={phase() === "ready" && client() !== null}>
        <Library
          client={() => client()!}
          epoch={epoch}
          onSessionExpired={() => askForPassword("登录已过期，请重新输入密码")}
          remember={remember}
          onLogout={() => void signOut()}
          thumbs={thumbs}
          months={months}
        />
      </If>
    </View>
  );
}
