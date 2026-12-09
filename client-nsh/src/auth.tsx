// The gateway's login flow, in the app window: password → (403) OTP → session, with the
// session and device token kept in the store so a restart does not ask again. The heartbeat is
// the one addition — the gateway has none — and it only observes DSM's idle sweep.

import { effect, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { Button } from "@/components/ui/button";
import type { NasConfig } from "./config";
import { Library } from "./library";
import {
  CONFIG_PATH,
  parseConfig,
  recentAccountsOf,
  saveConfig,
  withRecentAccount,
  type RecentAccount,
} from "./config";
import { Pressable } from "./pressable";
import { KeepAlive, type ProbeResult } from "./keepalive";
import { identityOf, MONTHS_PATH, MonthStore } from "./months";
import { showToast, ToastHost, TOAST_MS } from "./notice";
import { FACETS_PATH, FacetStore } from "./facets";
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
import { systemVault, type PasswordVault, type VaultState } from "./vault";

type Phase = "checking" | "password" | "otp" | "ready" | "error" | "switch";

/** `http://nas.local:5000` → `nas.local:5000`: how the account list names a NAS. */
function hostOf(url: string): string {
  const match = /^[a-z]+:\/\/([^/]+)/i.exec(url);
  return match === null ? url : match[1];
}

export function AuthGate(props: {
  config: NasConfig;
  store?: SessionStore;
  remember?: RememberStore;
  /** The thumbnail cache; a fixture injects its own over an injected disk. */
  thumbs?: ThumbService;
  /** The month structure between runs; a fixture injects its own over an injected disk. */
  months?: MonthStore;
  /** The camera / lens / type snapshot; the test harness hands in none. */
  facets?: FacetStore;
  /** Where a switched address and account are written; a fixture keeps it in memory. */
  save?: (config: NasConfig) => Promise<void>;
  /** The DSM password store; a fixture supplies an in-memory one. */
  vault?: PasswordVault;
  /** The keep-alive timer; a fixture compresses minutes into milliseconds. */
  timer?: (fn: () => void, ms: number) => () => void;
  /** The NAS request deadline; a fixture shortens it so a hung request fails fast. */
  requestTimeoutMs?: number;
}) {
  const save = props.save ?? saveConfig;
  // The password goes in the operating system's store, and only its hash-named entry
  // says which NAS and account it is for. No data directory (the test runtime): no
  // store unless a fixture injects one, so a test never touches the real keychain.
  const vault = props.vault ?? (CONFIG_PATH === "" ? undefined : systemVault());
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
  const facets = props.facets ?? (FACETS_PATH === "" ? undefined : new FacetStore());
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
  // The store's own state, for the one line under the login and switch forms.
  const vaultState = signal<VaultState>("ready");
  const vaultReason = signal("");
  /** "Remember this NAS's password" (on unless turned off): off deletes the entry. */
  const rememberOn = signal(true);
  /** The login form's account list is open. */
  const pickerOpen = signal(false);
  /** A login or switch request is running: the button says so and takes no second press. */
  const signingIn = signal(false);
  /** A silent re-login failed: the non-modal bar says so, once, on top of the grid. */
  const reloginFailed = signal(false);

  let saved: StoredSession | null = null;
  /** Memory only, for this session; never written by us (the store keeps it, if it can). */
  let password = "";
  let keepAlive: KeepAlive | null = null;
  /** One login request at a time: Enter can reach both the field and the button. */
  let busy = false;
  /** The NAS logout a sign-out schedules for the end of its undo window. */
  let leaveTimer: ReturnType<typeof setTimeout> | undefined;
  /** One silent re-login at a time, however many requests notice the session died. */
  let recovering: Promise<void> | null = null;

  function stopHeartbeat() {
    keepAlive?.stop();
    keepAlive = null;
  }

  /**
   * The keep-alive ladder: 5 → 10 → 20 → 40 minutes while the session holds, one step
   * back when it does not, and 1/2/5/15 minutes while the NAS cannot be reached. The
   * step that held is written to the config, so the next start begins there.
   */
  function startHeartbeat() {
    stopHeartbeat();
    keepAlive = new KeepAlive({
      probe: probeSession,
      ceiling: active().keepAliveMinutes,
      onCeiling: rememberCeiling,
      setTimer: props.timer,
    });
    keepAlive.start();
  }

  function rememberCeiling(minutes: number) {
    const next: NasConfig = { ...active(), keepAliveMinutes: minutes };
    active.set(next);
    void save(next).catch((error: unknown) => {
      console.error(`[keepalive] save ceiling failed: ${messageOf(error)}`);
    });
  }

  /** One probe: fine, gone (and one silent re-login tried), or the NAS could not be asked. */
  async function probeSession(): Promise<ProbeResult> {
    const current = client();
    if (current === null || saved === null) return "offline";
    try {
      await current.heartbeat();
      saved = await store.touch(saved);
      await appendHeartbeat(`${new Date().toISOString()} ok`);
      return "ok";
    } catch (error) {
      if (error instanceof SessionExpiredError) {
        saved = await store.dropSession(saved);
        await appendHeartbeat(`${new Date().toISOString()} expired`);
        await recoverSession();
        // The ladder steps down either way; when the re-login failed the bar is up and
        // the probes have stopped, so this is the last one for now.
        return "expired";
      }
      await appendHeartbeat(`${new Date().toISOString()} offline`);
      return "offline";
    }
  }

  /**
   * The session died under us: try the password from this session, else from the
   * system store, once. Success is invisible — the grid stays, requests use the new
   * sid. Failure puts up the non-modal bar and stops probing, so a wrong password
   * cannot turn into a login loop.
   */
  async function recoverSession(): Promise<void> {
    if (recovering !== null) return recovering;
    if (reloginFailed()) return;
    recovering = (async () => {
      const ok = await reloginSilently();
      if (!ok) {
        reloginFailed.set(true);
        stopHeartbeat();
      }
    })().finally(() => {
      recovering = null;
    });
    return recovering;
  }

  /** One login with the stored password and the saved did; no window, no prompt. */
  async function reloginSilently(): Promise<boolean> {
    const identity = identityOf(active().url, active().account);
    let candidate = password;
    if (candidate === "" && vault !== undefined) {
      candidate = (await vault.load(identity)) ?? "";
      vaultState.set(vault.state());
      if (vault.state() === "unavailable") vaultReason.set(vault.reason());
    }
    if (candidate === "") return false;
    const startedAtLogin = Date.now();
    const fresh = new SynologyPhotos(active(), { did: saved?.did, timeoutMs: props.requestTimeoutMs });
    try {
      const result = await fresh.login({ password: candidate, deviceId: saved?.did });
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
      client.set(fresh);
      password = candidate;
      console.log(`[perf] relogin ${Date.now() - startedAtLogin}ms`);
      await appendHeartbeat(`${new Date().toISOString()} relogin ok`);
      reloginFailed.set(false);
      return true;
    } catch (error) {
      await appendHeartbeat(`${new Date().toISOString()} relogin failed`);
      const code = error instanceof AuthError ? error.code : 0;
      console.error(`[relogin] failed (${code === 0 ? messageOf(error) : code})`);
      return false;
    }
  }

  /** Stores this login's password, or deletes the entry when the form said not to. */
  async function rememberPassword(): Promise<void> {
    if (vault === undefined) return;
    const identity = identityOf(active().url, active().account);
    if (!rememberOn()) {
      await vault.forget(identity);
    } else if (password !== "") {
      await vault.save(identity, password);
    }
    vaultState.set(vault.state());
    if (vault.state() === "unavailable") vaultReason.set(vault.reason());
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
    /** What this screen was, kept only long enough for 撤销 (rule 6). */
    const keep = message === "" ? saved : null;
    stopHeartbeat();
    phase.set("checking");
    if (current !== null) {
      if (keep === null) {
        try {
          await current.logout();
        } catch {
          // The local session goes regardless: a NAS that is unreachable now must
          // not keep the app signed in.
        }
      } else {
        // The NAS session stays alive for the undo window and is ended when the toast
        // goes: that is what makes 撤销 a real undo instead of a second login.
        leaveTimer = setTimeout(() => {
          leaveTimer = undefined;
          void current.logout().catch(() => undefined);
        }, TOAST_MS);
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
    reloginFailed.set(false);
    rememberOn.set(true);
    pickerOpen.set(false);
    // The old address and account stay in the fields, editable: a typo is one
    // character away, and another account is one edit away.
    urlDraft.set(active().url);
    accountDraft.set(active().account);
    notice.set(message);
    errorText.set("");
    switching.set(false);
    busy = false;
    phase.set("switch");
    if (keep !== null) {
      showToast("已退出登录 · 5 秒内可撤销", { undo: () => void undoSwitch(keep) });
    }
  }

  /** 撤销 on a sign-out: the session this screen had is put back, nothing else changes. */
  async function undoSwitch(keep: StoredSession) {
    if (leaveTimer !== undefined) {
      clearTimeout(leaveTimer);
      leaveTimer = undefined;
    }
    saved = keep;
    await store.save(keep);
    client.set(new SynologyPhotos(active(), { sid: keep.sid, did: keep.did, timeoutMs: props.requestTimeoutMs }));
    errorText.set("");
    notice.set("");
    phase.set("ready");
    epoch.update((n) => n + 1);
    startHeartbeat();
  }

  /**
   * The switch form's submit: the address and account are saved first (a bad one is
   * caught here), then the password logs in. A different account drops this
   * account's thumbnails, so no tile of it can show again; the same account keeps
   * them, since the cache is this machine's.
   */
  async function submitSwitch() {
    if (busy) return;
    // A switch that is still inside its undo window: do the part 撤销 would have
    // cancelled before this form adopts a new account.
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
      await save(withRecentAccount(parsed, parsed.url, parsed.account));
    } catch (error) {
      errorText.set(`存不了配置：${messageOf(error)}`);
      switching.set(false);
      busy = false;
      return;
    }
    // "Remember this NAS's password" off deletes the entry for the address and
    // account the form names — the one being switched away from included.
    if (!rememberOn() && vault !== undefined) {
      await vault.forget(identityOf(parsed.url, parsed.account));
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
    signingIn.set(true);
    errorText.set("");
    const current = new SynologyPhotos(active(), { did: saved?.did, timeoutMs: props.requestTimeoutMs });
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
      await rememberPassword();
      // The login page's list learns this pair; a refused write is not a login failure.
      void save(withRecentAccount(active(), active().url, active().account)).catch((error: unknown) => {
        console.error(`[config] save recent account failed: ${messageOf(error)}`);
      });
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
      signingIn.set(false);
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

    const current = new SynologyPhotos(active(), { sid: saved.sid, did: saved.did, timeoutMs: props.requestTimeoutMs });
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
        // The stored password gets one silent try here too: a start that lands on a
        // swept session should not ask for anything.
        if (await reloginSilently()) {
          phase.set("ready");
          epoch.update((n) => n + 1);
          startHeartbeat();
          return;
        }
        void switchAccount("登录已过期，请重新输入密码");
        return;
      }
      errorText.set(messageOf(error));
      phase.set("error");
    }
  }

  /**
   * The login form's submit: the address and account are checked here (a typo is
   * caught in the form, not after a login), saved for the next start, then the
   * password signs in. Another account drops this one's cached thumbnails and month
   * structure, since those are that account's.
   */
  async function submitLogin() {
    if (busy) return;
    errorText.set("");
    const before = active();
    let parsed: NasConfig;
    try {
      // The page size, the cache ceiling and the keep-alive step are not on this form:
      // they carry over, and only the address and the account are the form's.
      parsed = parseConfig(
        JSON.stringify({
          ...before,
          url: urlDraft().trim(),
          account: accountDraft().trim(),
        }),
      );
    } catch (error) {
      errorText.set(messageOf(error));
      return;
    }
    if (identityOf(parsed.url, parsed.account) !== identityOf(before.url, before.account)) {
      await thumbs()?.clear();
      if (props.thumbs === undefined) {
        thumbs.set(sharedThumbs(parsed, () => saved?.sid ?? ""));
      }
      await months?.clear();
    }
    active.set(parsed);
    try {
      await save(parsed);
    } catch (error) {
      // A read-only install still signs in; only the next start forgets the pair.
      console.error(`[config] 存不了配置：${messageOf(error)}`);
    }
    pickerOpen.set(false);
    password = passwordDraft();
    passwordDraft.set("");
    void signIn();
  }

  /** The inline notice's retry: the same password again, or the form again. */
  function retryLogin() {
    if (busy) return;
    if (password !== "") void signIn();
    else void submitLogin();
  }

  /** A row of the login list: both fields from the pair, the list closes. */
  function chooseAccount(entry: RecentAccount) {
    urlDraft.set(entry.url);
    accountDraft.set(entry.account);
    pickerOpen.set(false);
    errorText.set("");
  }

  /** The one line under the forms: what happens to the password, or why it is not kept. */
  function vaultNote(): string {
    if (vault === undefined) return "";
    if (vaultState() === "unavailable") {
      return `${vaultReason()}：这次不保存密码，下次启动要重新输入`;
    }
    return "登录凭据保存在系统密钥库，用于自动续期";
  }

  effect(() => {
    void resume();
    // One round trip tells the forms whether the store works before the first login.
    if (vault !== undefined) {
      void vault.check().then((state) => {
        vaultState.set(state);
        if (state === "unavailable") vaultReason.set(vault.reason());
      });
    }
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

          <If when={notice() !== ""}>
            <Text testID="login-notice" class="text-muted-foreground" style={type("body")}>
              {notice()}
            </Text>
          </If>

          <View style={{ width: 380, gap: 6 }}>
            <Text class="text-muted-foreground" style={type("body")}>
              NAS 地址（带 http:// 或 https:// 与端口）
            </Text>
            <Input
              testID="login-url"
              value={urlDraft()}
              placeholder="http://192.168.1.10:5000"
              onChange={(event) => urlDraft.set(event.value)}
              onSubmit={() => void submitLogin()}
              style={{ fontFamily: FONT_SANS, fontSize: 13 }}
            />

            <View style={{ flexDirection: "row", alignItems: "center", marginTop: 4 }}>
              <Text class="text-muted-foreground" style={type("body")}>
                登录账号
              </Text>
              <View style={{ flex: 1 }} />
              <Button
                testID="login-account-picker"
                size="sm"
                variant="outline"
                selected={pickerOpen()}
                onPress={() => pickerOpen.update((open) => !open)}
              >
                选择账号
              </Button>
            </View>
            <Input
              testID="login-account"
              value={accountDraft()}
              placeholder="账号"
              onChange={(event) => accountDraft.set(event.value)}
              onSubmit={() => void submitLogin()}
              style={{ fontFamily: FONT_SANS, fontSize: 13 }}
            />

            <If when={pickerOpen()}>
              <View
                testID="login-accounts"
                class="bg-card border border-border"
                style={{ borderRadius: 8, paddingVertical: 4, marginTop: 2, maxHeight: 240 }}
              >
                {recentAccountsOf(active()).map((entry, index) => (
                  <Pressable
                    testID={`login-recent-${index}`}
                    label={`${entry.account} @ ${hostOf(entry.url)}`}
                    onPress={() => chooseAccount(entry)}
                    style={{ paddingHorizontal: 10, paddingVertical: 6, marginHorizontal: 4, borderRadius: 6 }}
                  >
                    <Text class="text-foreground" style={type("body")}>
                      {`${entry.account} @ ${hostOf(entry.url)}`}
                    </Text>
                  </Pressable>
                ))}
                <Pressable
                  testID="login-other-account"
                  label="使用另一个账号"
                  onPress={() => {
                    urlDraft.set("");
                    accountDraft.set("");
                    pickerOpen.set(false);
                  }}
                  style={{ paddingHorizontal: 10, paddingVertical: 6, marginHorizontal: 4, borderRadius: 6 }}
                >
                  <Text class="text-muted-foreground" style={type("body")}>
                    使用另一个账号
                  </Text>
                </Pressable>
              </View>
            </If>

            <If when={phase() === "password"}>
              <Text class="text-muted-foreground" style={type("body", { marginTop: 4 })}>
                DSM 密码
              </Text>
              <Input
                testID="password-input"
                masked
                autoFocus
                value={passwordDraft()}
                placeholder="DSM 密码"
                submitBehavior="submit"
                onChange={(event) => passwordDraft.set(event.value)}
                onSubmit={() => void submitLogin()}
                style={{ fontFamily: FONT_SANS, fontSize: 13 }}
              />

              <If when={errorText() !== ""}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Text testID="login-error" class="text-destructive" style={type("body", { flex: 1 })}>
                    {errorText()}
                  </Text>
                  <Button testID="login-retry" size="sm" variant="secondary" busy={signingIn()} onPress={retryLogin}>
                    重试
                  </Button>
                </View>
              </If>

              <Button testID="password-submit" busy={signingIn()} onPress={() => void submitLogin()}>
                {signingIn() ? "登录中…" : "登录"}
              </Button>

              <Pressable
                testID="remember-password"
                role="checkbox"
                accessibilityState={{ checked: rememberOn() }}
                onPress={() => rememberOn.update((on) => !on)}
                style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 4, paddingHorizontal: 2 }}
              >
                <Text class="text-foreground" style={type("body")}>
                  {rememberOn() ? "☑" : "☐"}
                </Text>
                <Text class="text-foreground" style={type("body")}>
                  记住这台 NAS 的密码
                </Text>
              </Pressable>

              <If when={vaultNote() !== ""}>
                <Text testID="vault-note" class="text-muted-foreground" style={type("muted")}>
                  {vaultNote()}
                </Text>
              </If>
            </If>

            <If when={phase() === "otp"}>
              <Text testID="login-otp-hint" class="text-muted-foreground" style={type("body", { marginTop: 4 })}>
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
              <If when={errorText() !== ""}>
                <Text testID="login-error" class="text-destructive" style={type("body")}>
                  {errorText()}
                </Text>
              </If>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Button testID="otp-submit" busy={signingIn()} onPress={() => void signIn()}>
                  {signingIn() ? "验证中…" : "验证"}
                </Button>
                <Button testID="otp-back" variant="secondary" onPress={() => askForPassword("")}>
                  返回
                </Button>
              </View>
            </If>
          </View>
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
            换成这台 NAS 上的另一个账号，或者换一台 NAS。地址与账号存在本机，密码交给系统密钥库。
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
          <Pressable
            testID="remember-password"
            role="checkbox"
            accessibilityState={{ checked: rememberOn() }}
            onPress={() => rememberOn.update((on) => !on)}
            style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 4, paddingHorizontal: 2 }}
          >
            <Text class="text-foreground" style={type("body")}>
              {rememberOn() ? "☑" : "☐"}
            </Text>
            <Text class="text-foreground" style={type("body")}>
              记住这台 NAS 的密码
            </Text>
          </Pressable>
          <If when={vaultNote() !== ""}>
            <Text testID="switch-vault-note" class="text-muted-foreground" style={type("muted")}>
              {vaultNote()}
            </Text>
          </If>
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
        <View style={{ flex: 1 }}>
          <Library
            client={() => client()!}
            epoch={epoch}
            onSessionExpired={() => void recoverSession()}
            remember={remember}
            onSwitchAccount={() => void switchAccount("")}
            thumbs={thumbs()}
            months={months}
            facets={facets}
          />
          {/* A session that could not be renewed: a bar, not a page. The grid and its
              cached thumbnails stay browsable; the button opens the prefilled form. */}
          <If when={reloginFailed()}>
            <View
              testID="relogin-banner"
              class="bg-card border-t border-border"
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                bottom: 0,
                paddingHorizontal: 16,
                paddingVertical: 10,
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
              }}
            >
              <Text class="text-foreground" style={type("body")}>
                会话已过期，自动续期没成功。已缓存的缩略图仍可浏览。
              </Text>
              <View style={{ flex: 1 }} />
              <Button testID="relogin-open" size="sm" onPress={() => void switchAccount("会话已过期，请重新输入密码")}>
                重新登录
              </Button>
            </View>
          </If>
        </View>
      </If>
      {/* The form screens need the host too, so 撤销 outlives the switch; it is the
          last child so nothing of the form is drawn over it (the library draws its
          own while it is the one on screen). */}
      <If when={phase() !== "ready"}>
        <ToastHost />
      </If>
    </View>
  );
}
