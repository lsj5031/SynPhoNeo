// The gateway's login flow, in the app window: password → (403) OTP → session, with the
// session and device token kept in the store so a restart does not ask again. The heartbeat is
// the one addition — the gateway has none — and it only observes DSM's idle sweep.

import { effect, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Button } from "@/components/ui/button";
import type { NasConfig } from "./config";
import { Library } from "./library";
import { parseConfig, saveConfig } from "./config";
import { identityOf, MONTHS_PATH, MonthStore } from "./months";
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

type Phase = "checking" | "password" | "otp" | "ready" | "error" | "switch";

export function AuthGate(props: {
  config: NasConfig;
  store?: SessionStore;
  remember?: RememberStore;
  /** The thumbnail cache; a fixture injects its own over an injected disk. */
  thumbs?: ThumbService;
  /** The month structure between runs; a fixture injects its own over an injected disk. */
  months?: MonthStore;
  /** Where a switched address and account are written; a fixture keeps it in memory. */
  save?: (config: NasConfig) => Promise<void>;
}) {
  const save = props.save ?? saveConfig;
  const store = props.store ?? new SessionStore();
  const remember = props.remember ?? new RememberStore();
  // The address and account the screen is showing: the config the app started with,
  // then whatever the switch form wrote.
  const active = signal<NasConfig>(props.config);
  // One cache per app run: it outlives sign-outs (the files are this machine's).
  // No data directory (the test runtime): no cache unless a fixture injects one,
  // so tiles keep the plain NAS URLs they had before the cache existed. A switch to
  // another NAS replaces it; a switch of account on the same NAS keeps it.
  const thumbs = signal<ThumbService | undefined>(
    props.thumbs ?? (ThumbCache.directory() === "" ? undefined : sharedThumbs(props.config, () => saved?.sid ?? "")),
  );
  // Same rule for the months: no data directory (the test runtime), no file.
  const months = props.months ?? (MONTHS_PATH === "" ? undefined : new MonthStore());
  const client = signal<SynologyPhotos | null>(null);
  const phase = signal<Phase>("checking");
  const notice = signal("");
  const errorText = signal("");
  const passwordDraft = signal("");
  const codeDraft = signal("");
  const epoch = signal(0);
  // The switch form: the saved address and account, both editable, plus a password.
  const urlDraft = signal(props.config.url);
  const accountDraft = signal(props.config.account);
  const switching = signal(false);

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
        } catch (error) {
          const kind = error instanceof SessionExpiredError ? "expired" : "error";
          await appendHeartbeat(`${new Date().toISOString()} +${minutes}m ${kind}`);
          if (error instanceof SessionExpiredError) {
            saved = await store.dropSession(saved);
            // The same form the toolbar's switch opens: the address, the account
            // (filled in) and a password — never a dead end.
            void switchAccount("登录已过期，请重新输入密码");
          }
        }
      })();
    }, HEARTBEAT_INTERVAL_MS);
  }

  /**
   * Switch account: the NAS session goes, so do the saved sid and did, the month
   * structure (its identity is the address and the account) and the view row; the
   * app is back at an editable address + account + password form, the old values
   * filled in. A restart after this stays at the form, as a sign-out did.
   */
  async function switchAccount(message: string) {
    if (busy) return;
    busy = true;
    switching.set(true);
    const current = client();
    stopHeartbeat();
    phase.set("checking");
    if (current !== null) {
      try {
        await current.logout();
      } catch {
        // The local session goes regardless: a NAS that is unreachable now must
        // not keep the app signed in.
      }
    }
    saved = null;
    await store.clear();
    // Counted for the account that is leaving: a different one rebuilds it, and
    // the same one may count again.
    await months?.clear();
    await remember?.clear();
    client.set(null);
    password = "";
    passwordDraft.set("");
    codeDraft.set("");
    // The old address and account stay in the fields, editable: a typo is one
    // character away, and another account is one edit away.
    urlDraft.set(active().url);
    accountDraft.set(active().account);
    notice.set(message);
    errorText.set("");
    switching.set(false);
    busy = false;
    phase.set("switch");
  }

  /**
   * The switch form's submit: the address and account are saved first (a bad one is
   * caught here), then the password logs in. A different account drops this
   * account's thumbnails, so no tile of it can show again; the same account keeps
   * them, since the cache is this machine's.
   */
  async function submitSwitch() {
    if (busy) return;
    errorText.set("");
    let parsed: NasConfig;
    try {
      parsed = parseConfig(JSON.stringify({ url: urlDraft().trim(), account: accountDraft().trim() }));
    } catch (error) {
      errorText.set(messageOf(error));
      return;
    }
    const before = active();
    const changed = identityOf(parsed.url, parsed.account) !== identityOf(before.url, before.account);
    busy = true;
    switching.set(true);
    try {
      if (changed) {
        // Another account's photos must not stay in the cache or in the service.
        await thumbs()?.clear();
        if (props.thumbs === undefined) {
          thumbs.set(sharedThumbs(parsed, () => saved?.sid ?? ""));
        }
      }
      await save(parsed);
    } catch (error) {
      errorText.set(`存不了配置：${messageOf(error)}`);
      switching.set(false);
      busy = false;
      return;
    }
    active.set(parsed);
    switching.set(false);
    busy = false;
    password = passwordDraft();
    passwordDraft.set("");
    void signIn();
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
    const current = new SynologyPhotos(active(), { did: saved?.did });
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
        url: active().url,
        account: active().account,
        sid: result.sid,
        did: result.did ?? saved?.did,
        lastAccess: now,
        didAt: freshDid ? now : saved?.didAt,
      };
      await store.save(saved);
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
        void switchAccount("登录已过期，请重新输入密码");
        return;
      }
      errorText.set(messageOf(error));
    } finally {
      busy = false;
    }
  }

  async function resume() {
    saved = await store.load();
    if (saved === null) {
      askForPassword("");
      return;
    }
    const sameServer = saved.url === active().url && saved.account === active().account;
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

    const current = new SynologyPhotos(active(), { sid: saved.sid, did: saved.did });
    try {
      await current.heartbeat();
      client.set(current);
      saved = await store.touch(saved);
      phase.set("ready");
      epoch.update((n) => n + 1);
      console.log(`[perf] auth ${Date.now() - startedAt}ms (resumed)`);
      startHeartbeat();
    } catch (error) {
      if (error instanceof SessionExpiredError) {
        saved = await store.dropSession(saved);
        void switchAccount("登录已过期，请重新输入密码");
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
            {active().account}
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

      {/* Switching account: the address, the account and the password on one form,
          the saved values filled in and editable. Reached from the toolbar any time
          the grid is up, and from an expired session. */}
      <If when={phase() === "switch"}>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 32, gap: 10 }}>
          <Text class="text-foreground" style={type("title")}>
            切换账号
          </Text>
          <Text class="text-muted-foreground" style={type("body")}>
            换成这台 NAS 上的另一个账号，或者换一台 NAS。地址与账号存在本机，密码不存。
          </Text>

          <If when={notice() !== ""}>
            <Text testID="switch-notice" class="text-muted-foreground" style={type("body")}>
              {notice()}
            </Text>
          </If>

          <View style={{ width: 420, gap: 6 }}>
            <Text class="text-muted-foreground" style={type("body")}>
              NAS 地址（带 http:// 或 https:// 与端口）
            </Text>
            <Input
              testID="switch-url"
              value={urlDraft()}
              placeholder="http://192.168.1.10:5000"
              onChange={(event) => urlDraft.set(event.value)}
              onSubmit={() => void submitSwitch()}
              style={{ fontFamily: FONT_SANS, fontSize: 13 }}
            />
            <Text class="text-muted-foreground" style={type("body")}>
              登录账号
            </Text>
            <Input
              testID="switch-account-input"
              value={accountDraft()}
              placeholder="账号"
              onChange={(event) => accountDraft.set(event.value)}
              onSubmit={() => void submitSwitch()}
              style={{ fontFamily: FONT_SANS, fontSize: 13 }}
            />
            <Text class="text-muted-foreground" style={type("body")}>
              DSM 密码
            </Text>
            <Input
              testID="password-input"
              masked
              autoFocus
              value={passwordDraft()}
              placeholder="密码"
              submitBehavior="submit"
              onChange={(event) => passwordDraft.set(event.value)}
              onSubmit={() => void submitSwitch()}
              style={{ fontFamily: FONT_SANS, fontSize: 13 }}
            />
          </View>

          <If when={errorText() !== ""}>
            <Text testID="switch-error" class="text-destructive" style={type("body")}>
              {errorText()}
            </Text>
          </If>

          <Button testID="switch-submit" busy={switching()} onPress={() => void submitSwitch()}>
            {switching() ? "连接中…" : "切换并登录"}
          </Button>
          <Text class="text-muted-foreground" style={type("muted")}>
            登录后按这个账号重新取照片、月份与缩略图。
          </Text>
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
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button variant="secondary" onPress={() => askForPassword("")}>
              重新登录
            </Button>
            <Button testID="error-switch" variant="secondary" onPress={() => void switchAccount("")}>
              切换账号
            </Button>
          </View>
        </View>
      </If>

      <If when={phase() === "ready" && client() !== null}>
        <Library
          client={() => client()!}
          epoch={epoch}
          onSessionExpired={() => void switchAccount("登录已过期，请重新输入密码")}
          remember={remember}
          onSwitchAccount={() => void switchAccount("")}
          thumbs={thumbs()}
          months={months}
        />
      </If>
    </View>
  );
}
