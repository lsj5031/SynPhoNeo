// The gateway's login flow, in the app window: password → (403) OTP → session, with the
// session and device token kept in the store so a restart does not ask again. The heartbeat is
// the one addition — the gateway has none — and it only observes DSM's idle sweep.

import { effect, keymap, signal, Text, View, type ViewRef } from "nsh";
import { Tooltip } from "nsh/base";
import { Input } from "@/components/ui/input";
import { colors, shape } from "@/lib/ui/theme";
import { Button } from "@/components/ui/button";
import type { NasConfig } from "./config";
import { Library } from "./library";
import {
  CONFIG_PATH,
  parseConfig,
  plaintextHostsOf,
  recentAccountsOf,
  saveConfig,
  withRecentAccount,
  type RecentAccount,
} from "./config";
import {
  addressLabel,
  CERTIFICATE_CONSEQUENCE,
  connectionOf,
  maySendCredentials,
  PLAINTEXT_WARNING,
  PlaintextRefusedError,
  rememberHost,
  resolveAddress,
  secureAddress,
  type CredentialPolicy,
} from "./security";
import { floatingShadow } from "./feedback";
import { Pressable } from "./pressable";
import { KeepAlive, type ProbeResult } from "./keepalive";
import { identityOf, MONTHS_PATH, MonthStore } from "./months";
import { Loading, showToast, ToastHost, TOAST_MS } from "./notice";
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
import {
  AuthError,
  CertificateError,
  SessionExpiredError,
  SynologyPhotos,
  UnreachableError,
} from "./synology";
import { systemVault, type PasswordVault, type VaultState } from "./vault";

type Phase = "checking" | "password" | "otp" | "ready" | "error" | "switch";

/** `http://nas.local:5000` → `nas.local:5000`: how the account list names a NAS. */
function hostOf(url: string): string {
  const match = /^[a-z]+:\/\/([^/]+)/i.exec(url);
  return match === null ? url : match[1];
}

/** The app's one checkbox mark: a themed square with a tick, never a system glyph. */
function CheckBox(props: { on: boolean }) {
  return (
    <View
      style={{
        width: 16,
        height: 16,
        borderRadius: shape.small,
        borderWidth: 1,
        borderColor: props.on ? colors.primary : colors.edge,
        backgroundColor: props.on ? colors.primary : "transparent",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {props.on ? (
        <Text style={type("muted", { color: colors.primaryForeground, fontWeight: 700, lineHeight: 12 })}>✓</Text>
      ) : undefined}
      {/* The box's state as text for readers that ask for it (and the tests). */}
      <View style={{ position: "absolute", left: 0, bottom: 0, opacity: 0, pointerEvents: "none" }}>
        <Text>{props.on ? "☑" : "☐"}</Text>
      </View>
    </View>
  );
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
  /** Why the silent re-login failed, in the bar's second line; empty when it says nothing. */
  const silentReason = signal("");
  /**
   * Which field a failure belongs to: the address (host, port, certificate), the
   * password (a refused login, a refused code), or the config file it could not write.
   */
  const errorOn = signal<"address" | "password" | "config">("password");
  /** The form was reached because the session ended, not because the user left. */
  const reLogin = signal(false);
  /** 忘记密码 waits for a second press, in the same place. */
  const forgetArmed = signal(false);
  /** What the store said after 忘记密码; empty before it was pressed. */
  const forgotten = signal("");
  /** The saved-account list is arriving this frame: it fades in rather than appear. */
  /** Counts the returns to the first screen: the picker takes the keyboard after each. */
  const focusPicker = signal(0);
  /** Hosts whose plaintext http:// login the user confirmed; one yes per host. */
  const plaintextHosts = signal<string[]>(plaintextHostsOf(props.config));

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
  /** The 选择账号 button, so a return to the first screen lands the keyboard on it. */
  let pickerButton: ViewRef | null = null;
  /**
   * The login attempt in flight. A return to the first screen moves it on, so the
   * answer to an abandoned attempt cannot put the code step back on screen.
   */
  let loginRun = 0;

  /**
   * The one credential gate. Every SynologyPhotos this screen makes asks it before a
   * password goes out, so no screen, retry or quiet re-login can skip the rule.
   */
  const credentials: CredentialPolicy = {
    allows: (url: string) => maySendCredentials(url, plaintextHosts()),
  };

  /** The address the forms would use now: what is typed, else what is saved. */
  function shownUrl(): string {
    const typed = resolveAddress(urlDraft());
    return typed === "" ? active().url : typed;
  }

  /** The scheme and port in use, written out: an http:// address is never hidden. */
  function connectionText(): string {
    const connection = connectionOf(shownUrl());
    return `${addressLabel(connection.url)} · ${connection.plaintext ? "明文连接，密码不加密" : "加密连接"}`;
  }

  /** One sentence for the re-login bar: why the silent renewal stopped, and the way on. */
  function reloginText(): string {
    const why = silentReason().trim().replace(/[。.!！]+$/, "");
    return why === "" ? "会话已过期，请重新登录。" : `会话已过期，${why}，请重新登录。`;
  }

  /** http:// and not yet confirmed for this host: nothing is sent until the user says yes. */
  function plaintextAsk(): boolean {
    const url = shownUrl();
    return /^http:\/\//i.test(url) && !maySendCredentials(url, plaintextHosts());
  }

  /**
   * 「仍然用明文发送密码」: the user's yes for this host, and only this host. It is
   * written with the config, and the password that was waiting goes out now — the
   * stored one, or the one typed.
   */
  async function approvePlaintext() {
    const hosts = rememberHost(plaintextHosts(), shownUrl());
    plaintextHosts.set(hosts);
    // The config on screen carries the yes too, so every later write of it keeps it.
    active.set({ ...active(), plaintextHosts: hosts });
    errorText.set("");
    try {
      await save(active());
    } catch (error) {
      console.error(`[config] save plaintext host failed: ${messageOf(error)}`);
    }
    if (password === "" && vault !== undefined) {
      const stored = await vault.load(identityOf(active().url, active().account));
      if (stored !== null) password = stored;
    }
    if (password !== "" && resolveAddress(urlDraft()) === active().url) void signIn();
    else notice.set("已确认这台 NAS 的明文连接。输入密码后按登录。");
  }

  /** 「改用 https://」: the same machine over DSM's secure port; nothing is sent. */
  function upgradeToSecure() {
    urlDraft.set(secureAddress(shownUrl()));
    errorText.set("");
    notice.set("");
  }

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
      const quiet = await reloginSilently();
      if (!quiet.ok) {
        reloginFailed.set(true);
        silentReason.set(quiet.reason);
        stopHeartbeat();
      }
    })().finally(() => {
      recovering = null;
    });
    return recovering;
  }

  /** What one silent login did, and — when it did not work — why, in the form's words. */
  interface SilentLogin {
    ok: boolean;
    reason: string;
    /** The password is right and the NAS wants a code: the next step is the code. */
    otp?: boolean;
  }

  /**
   * One login with the stored password and the saved did; no window, no prompt. It
   * says why it failed so the caller can put the reason where it belongs: a stored
   * password the NAS no longer accepts, a code it now demands, a store that would
   * not give the password up, or a NAS that could not be reached.
   */
  async function reloginSilently(): Promise<SilentLogin> {
    // A stored password is still a password: an unconfirmed http:// host gets no quiet
    // try. The form asks, and the yes it gets goes out through `signIn`.
    if (!credentials.allows(active().url)) return { ok: false, reason: "" };
    const identity = identityOf(active().url, active().account);
    let candidate = password;
    if (candidate === "" && vault !== undefined) {
      candidate = (await vault.load(identity)) ?? "";
      vaultState.set(vault.state());
      if (vault.state() === "unavailable") vaultReason.set(vault.reason());
    }
    if (candidate === "") {
      return { ok: false, reason: vaultState() === "unavailable" ? vaultReason() : "" };
    }
    const startedAtLogin = Date.now();
    const fresh = new SynologyPhotos(active(), { did: saved?.did, timeoutMs: props.requestTimeoutMs }, credentials);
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
      return { ok: true, reason: "" };
    } catch (error) {
      await appendHeartbeat(`${new Date().toISOString()} relogin failed`);
      const code = error instanceof AuthError ? error.code : 0;
      console.error(`[relogin] failed (${code === 0 ? messageOf(error) : code})`);
      if (error instanceof AuthError) {
        // The password was accepted; only a code is missing. It stays in memory, so
        // the code step has a password to send.
        if (error.code === 403 || error.code === 406) {
          password = candidate;
          return { ok: false, reason: error.message, otp: true };
        }
        if (error.code === 400) {
          return { ok: false, reason: "保存的密码不能用了" };
        }
        return { ok: false, reason: error.message };
      }
      return { ok: false, reason: messageOf(error) };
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
   * filled in. The password stays in the store (log in once): deleting it is the
   * 「忘记密码」 button beside this form, and it takes a second press.
   */
  async function switchAccount(message: string, options?: { keepsView?: boolean }) {
    if (busy) return;
    // A session that ended is not a switch: the album and the scroll it was in stay
    // written, so the re-login comes back to them.
    const keepsView = options?.keepsView === true;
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
    if (!keepsView) {
      // Counted for the account that is leaving: a different one rebuilds it, and
      // the same one may count again. A re-login keeps both — same account, same view.
      await months?.clear();
      await remember?.clear();
    }
    client.set(null);
    password = "";
    passwordDraft.set("");
    codeDraft.set("");
    reloginFailed.set(false);
    silentReason.set("");
    rememberOn.set(true);
    pickerOpen.set(false);
    forgetArmed.set(false);
    forgotten.set("");
    errorOn.set("password");
    reLogin.set(keepsView);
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
      showToast("已退出当前账号 · 5 秒内可撤销", { undo: () => void undoSwitch(keep) });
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
    client.set(
      new SynologyPhotos(active(), { sid: keep.sid, did: keep.did, timeoutMs: props.requestTimeoutMs }, credentials),
    );
    errorText.set("");
    notice.set("");
    // As everywhere: the epoch moves first, so the library mounts once.
    epoch.update((n) => n + 1);
    phase.set("ready");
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
      // The page size, the cache ceiling, the keep-alive step and the two remembered
      // host lists carry over: this form is the address and the account.
      parsed = parseConfig(
        JSON.stringify({
          ...active(),
          url: resolveAddress(urlDraft()),
          account: accountDraft().trim(),
        }),
      );
      parsed = { ...parsed, plaintextHosts: plaintextHosts() };
    } catch (error) {
      errorText.set(messageOf(error));
      errorOn.set("address");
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
      errorOn.set("config");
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
    void signIn();
  }

    function askForPassword(message: string) {
    stopHeartbeat();
    notice.set(message);
    errorText.set("");
    errorOn.set("password");
    passwordDraft.set("");
    codeDraft.set("");
    forgetArmed.set(false);
    reLogin.set(false);
    phase.set("password");
  }

  /**
   * 切换账户, on every login screen: the one way back to the first screen. The
   * pending challenge goes — its code, the password typed for it, its error — and
   * the saved account comes back with the picker open. Nothing stored is touched:
   * the account list and the keychain keep exactly what they had.
   */
  function resetLogin() {
    // A login still in flight is abandoned: its answer must not reopen the code step.
    loginRun += 1;
    stopHeartbeat();
    busy = false;
    signingIn.set(false);
    password = "";
    passwordDraft.set("");
    codeDraft.set("");
    errorText.set("");
    notice.set("");
    errorOn.set("password");
    forgetArmed.set(false);
    forgotten.set("");
    reLogin.set(false);
    urlDraft.set(active().url);
    accountDraft.set(active().account);
    pickerOpen.set(true);
    phase.set("password");
    focusPicker.update((n) => n + 1);
  }

  async function signIn() {
    if (busy) return;
    if (phase() === "otp" && codeDraft().trim() === "") return;
    // Nothing goes out over an unconfirmed http:// link: the form asks for the yes,
    // and the same gate refuses a quiet re-login, so no path around it exists.
    if (!credentials.allows(active().url)) {
      errorText.set("这条连接用 http://：先确认明文发送，密码才会发出去。");
      errorOn.set("address");
      return;
    }
    const run = ++loginRun;
    busy = true;
    signingIn.set(true);
    errorText.set("");
    errorOn.set("password");
    forgetArmed.set(false);
    const current = new SynologyPhotos(active(), { did: saved?.did, timeoutMs: props.requestTimeoutMs }, credentials);
    try {
      const result = await current.login({
        password,
        otp: phase() === "otp" ? codeDraft() : undefined,
        deviceId: saved?.did,
      });
      // 切换账户 was pressed while this ran: the attempt is over, and its answer is not.
      if (run !== loginRun) return;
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
      passwordDraft.set("");
      notice.set("");
      forgotten.set("");
      reLogin.set(false);
      // The epoch first: the library mounts on the epoch it belongs to, so it loads
      // once instead of twice (a second start would drop the page on its way).
      epoch.update((n) => n + 1);
      phase.set("ready");
      startHeartbeat();
      await rememberPassword();
      // The login page's list learns this pair; a refused write is not a login failure.
      void save(withRecentAccount(active(), active().url, active().account)).catch((error: unknown) => {
        console.error(`[config] save recent account failed: ${messageOf(error)}`);
      });
    } catch (error) {
      if (run !== loginRun) return;
      if (error instanceof CertificateError) {
        // The machine's certificate is not trusted, and nsh cannot skip the check: no
        // press could make this https address work. So the line says what that means
        // (the way on is an http:// address, and the password then travels in the
        // clear) and offers nothing that looks like a way past it.
        errorText.set(`${error.message}。${CERTIFICATE_CONSEQUENCE}`);
        errorOn.set("address");
        return;
      }
      if (error instanceof PlaintextRefusedError) {
        errorText.set("这条连接用 http://：先确认明文发送，密码才会发出去。");
        errorOn.set("address");
        return;
      }
      if (error instanceof AuthError) {
        errorOn.set("password");
        // The account and the address stay exactly as they were typed; only what was
        // refused goes, so Enter tries again with one new word.
        if (error.code === 403 || error.code === 406) {
          // The code step opens with the reason as its notice; repeating it in red
          // under the empty code field would say the same thing twice.
          errorText.set("");
          codeDraft.set("");
          notice.set(error.message);
          phase.set("otp");
        } else if (error.code === 400) {
          errorText.set(error.message);
          password = "";
          passwordDraft.set("");
          phase.set("password");
        } else {
          errorText.set(error.message);
        }
        return;
      }
      if (error instanceof SessionExpiredError) {
        void switchAccount("登录已过期，请重新输入密码", { keepsView: true });
        return;
      }
      errorText.set(messageOf(error));
      // A host, a port or a certificate is the address's problem; anything else is
      // about the login itself.
      errorOn.set(error instanceof UnreachableError ? "address" : "password");
    } finally {
      // A newer attempt (or a return to the first screen) owns the form now.
      if (run === loginRun) {
        busy = false;
        signingIn.set(false);
      }
    }
  }

  async function resume() {
    saved = await store.load();
    const sameServer =
      saved !== null && saved.url === active().url && saved.account === active().account;
    const sessionAlive =
      sameServer &&
      saved !== null &&
      saved.sid !== "" &&
      Date.now() - saved.lastAccess <= SESSION_MAX_AGE_MS;

    if (!sessionAlive) {
      let deviceRemembered = false;
      if (saved !== null) {
        deviceRemembered =
          sameServer &&
          saved.did !== undefined &&
          saved.didAt !== undefined &&
          Date.now() - saved.didAt < DID_MAX_AGE_MS;
        saved = { ...saved, sid: "", did: deviceRemembered ? saved.did : undefined };
      }
      // The password from the store gets its try before anything is asked: a start
      // after a day away, or on a machine that never had a session, opens the library.
      const quiet = await reloginSilently();
      if (quiet.ok) {
        epoch.update((n) => n + 1);
        phase.set("ready");
        console.log(`[perf] auth ${Date.now() - startedAt}ms (silent)`);
        startHeartbeat();
        return;
      }
      if (quiet.otp === true) {
        // The password is right and DSM wants a code: that is the next field, not a
        // reason to start over.
        askForPassword("");
        notice.set(quiet.reason);
        phase.set("otp");
        return;
      }
      askForPassword(
        quiet.reason !== ""
          ? quiet.reason
          : deviceRemembered
            ? "需要密码重新登录（这台设备已记住，不用验证码）"
            : "",
      );
      return;
    }

    // A live session is a session; the type cannot follow the branch above.
    if (saved === null) {
      askForPassword("");
      return;
    }
    const current = new SynologyPhotos(
      active(),
      { sid: saved.sid, did: saved.did, timeoutMs: props.requestTimeoutMs },
      credentials,
    );
    try {
      await current.heartbeat();
      client.set(current);
      saved = await store.touch(saved);
      // The epoch first: the library mounts on the epoch it belongs to, so it loads
      // once instead of twice (a second start would drop the page on its way).
      epoch.update((n) => n + 1);
      phase.set("ready");
      console.log(`[perf] auth ${Date.now() - startedAt}ms (resumed)`);
      startHeartbeat();
    } catch (error) {
      if (error instanceof SessionExpiredError) {
        saved = await store.dropSession(saved);
        // The stored password gets one silent try here too: a start that lands on a
        // swept session should not ask for anything.
        if ((await reloginSilently()).ok) {
          epoch.update((n) => n + 1);
          phase.set("ready");
          startHeartbeat();
          return;
        }
        void switchAccount("登录已过期，请重新输入密码", { keepsView: true });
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
          // A host typed without a scheme is understood: it becomes https on 5001,
          // and a typed port decides (see `resolveAddress` in security.ts).
          url: resolveAddress(urlDraft()),
          account: accountDraft().trim(),
        }),
      );
    } catch (error) {
      errorText.set(messageOf(error));
      errorOn.set("address");
      return;
    }
    // The remembered yes is the config's, and this signal is the truth of it.
    parsed = { ...parsed, plaintextHosts: plaintextHosts() };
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
    // The field keeps what was typed until the login answers: a refusal says which
    // word to change, and a NAS that could not be reached needs no retyping at all.
    password = passwordDraft();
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
    errorOn.set("password");
  }

  /**
   * 忘记密码, beside 退出登录: signing out keeps the password (log in once), so
   * deleting it is an action of its own, and its first press only asks again — in
   * the same place, with the button saying what the second press does. No dialog.
   */
  async function forgetStoredPassword() {
    if (vault === undefined) return;
    if (!forgetArmed()) {
      forgetArmed.set(true);
      forgotten.set("");
      // The second press is due now, not after the user walked away.
      setTimeout(() => forgetArmed.set(false), TOAST_MS);
      return;
    }
    forgetArmed.set(false);
    const gone = await vault.forget(identityOf(active().url, active().account));
    vaultState.set(vault.state());
    if (vault.state() === "unavailable") vaultReason.set(vault.reason());
    forgotten.set(
      gone
        ? "已忘记这台 NAS 的密码，下次启动要重新输入。"
        : `${vaultReason()}：没能删掉保存的密码`,
    );
  }

  /** The one line under the forms: what happens to the password, or why it is not kept. */
  function vaultNote(): string {
    if (vault === undefined) return "";
    if (vaultState() === "unavailable") {
      return `${vaultReason()}：这次不保存密码，下次启动要重新输入`;
    }
    return "密码保存在系统密钥库，下次启动直接登录";
  }

  /**
   * Where the password goes, as the checkbox's hover help. A machine without a
   * keychain says its reason on screen instead (vaultNote) and has no help to give.
   */
  function vaultHelp(): string {
    if (vault === undefined || vaultState() === "unavailable") return "";
    return "密码保存在系统密钥库，下次启动直接登录";
  }

  /**
   * The 记住这台 NAS 的密码 box: its help is a hover, not a paragraph. The same words
   * are its name for a reader, since the paragraph they used to sit in is gone.
   */
  function rememberBox() {
    const help = vaultHelp();
    const box = (
      <Pressable
        testID="remember-password"
        label={help === "" ? undefined : `记住这台 NAS 的密码。${help}`}
        role="checkbox"
        accessibilityState={{ checked: rememberOn() }}
        onPress={() => rememberOn.update((on) => !on)}
        style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4, paddingHorizontal: 2 }}
      >
        <CheckBox on={rememberOn()} />
        <Text class="text-foreground" style={type("body")}>
          记住这台 NAS 的密码
        </Text>
      </Pressable>
    );
    if (help === "") return box;
    return (
      <View
        tooltip={
          <Tooltip
            class="bg-foreground"
            style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: shape.control, ...floatingShadow() }}
          >
            <Text style={{ color: colors.background, fontSize: 12 }}>{help}</Text>
          </Tooltip>
        }
      >
        {box}
      </View>
    );
  }

  // A return to the first screen puts the keyboard on the account picker, after the
  // password field's own autoFocus has had its turn.
  effect(() => {
    if (focusPicker() === 0) return;
    pickerButton?.focus();
  });

  // The login form's keys: A opens the saved accounts, Esc puts them away (and
  // disarms 忘记密码). Neither needs a press first, and a typed "a" stays a letter.
  effect(() => {
    const form = phase();
    if (form !== "password" && form !== "otp" && form !== "switch") return;
    // A is a letter in a field, so it only counts outside one; Esc types nothing and
    // has to reach the list even while the password field has the keyboard.
    const letter = keymap.bind(
      {
        a: () => {
          if (form !== "switch") pickerOpen.update((open) => !open);
        },
      },
      { when: "notEditing" },
    );
    const escape = keymap.bind(
      {
        escape: () => {
          if (pickerOpen()) return pickerOpen.set(false);
          forgetArmed.set(false);
        },
      },
      { when: "always" },
    );
    return () => {
      letter();
      escape();
    };
  });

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
        <Loading testID="auth-checking" text="连接 NAS…" inline />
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
              NAS 地址
            </Text>
            <Input
              testID="login-url"
              value={urlDraft()}
              placeholder="192.168.1.10:5000"
              onChange={(event) => urlDraft.set(event.value)}
              onSubmit={() => void submitLogin()}
              style={{ fontFamily: FONT_SANS, fontSize: 13 }}
            />

            {/* A host, a port or a certificate is this field's problem, so its reason
                sits here and the password stays where it was typed. */}
            <If when={errorOn() === "address" && errorText() !== ""}>
              <Text testID="login-address-error" class="text-destructive" style={type("body")}>
                {errorText()}
              </Text>
            </If>

            {/* The scheme and the port in use, written out unless the plaintext card
                below already says it. An http:// address is never hidden. */}
            <If when={!plaintextAsk()}>
              <Text testID="login-scheme" class="text-muted-foreground" style={type("muted")}>
                {connectionText()}
              </Text>
            </If>

            {/* A password on http:// travels in the clear. The address still works, but
                nothing is sent until this host is confirmed once, and the safe answer —
                the same machine over https — is the one that comes first. */}
            <If when={plaintextAsk()}>
              <View
                testID="plaintext-warning"
                class="bg-card border border-border"
                style={{ borderRadius: shape.control, padding: 10, gap: 8 }}
              >
                <Text testID="plaintext-warning-text" class="text-destructive" style={type("body")}>
                  {PLAINTEXT_WARNING}
                </Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <Button testID="plaintext-upgrade" size="sm" onPress={upgradeToSecure}>
                    改用 https://
                  </Button>
                  <Button
                    testID="plaintext-continue"
                    size="sm"
                    variant="secondary"
                    onPress={() => void approvePlaintext()}
                  >
                    仍然用明文发送密码
                  </Button>
                </View>
              </View>
            </If>

            <View style={{ flexDirection: "row", alignItems: "center", marginTop: 4 }}>
              <Text class="text-muted-foreground" style={type("body")}>
                登录账号
              </Text>
              <View style={{ flex: 1 }} />
              <If when={recentAccountsOf(active()).length > 0}>
                <Button
                  testID="login-account-picker"
                  ref={(node) => {
                    pickerButton = node;
                  }}
                  size="sm"
                  variant="outline"
                  selected={pickerOpen()}
                  onPress={() => pickerOpen.update((open) => !open)}
                >
                  选择账号
                </Button>
              </If>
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
                style={{
                  borderRadius: shape.control,
                  paddingVertical: 4,
                  marginTop: 2,
                  maxHeight: 240,
                  ...floatingShadow(),
                }}
              >
                {recentAccountsOf(active()).map((entry, index) => (
                  <Pressable
                    testID={`login-recent-${index}`}
                    label={`${entry.account} @ ${hostOf(entry.url)}`}
                    onPress={() => chooseAccount(entry)}
                    style={{ paddingHorizontal: 10, paddingVertical: 6, marginHorizontal: 4, borderRadius: shape.control }}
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
                  style={{ paddingHorizontal: 10, paddingVertical: 6, marginHorizontal: 4, borderRadius: shape.control }}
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
                submitBehavior="submit"
                onChange={(event) => passwordDraft.set(event.value)}
                onSubmit={() => void submitLogin()}
                style={{ fontFamily: FONT_SANS, fontSize: 13 }}
              />

              <If when={errorOn() === "password" && errorText() !== ""}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Text testID="login-error" class="text-destructive" style={type("body", { flex: 1 })}>
                    {errorText()}
                  </Text>
                  <Button testID="login-retry" size="sm" variant="secondary" busy={signingIn()} onPress={retryLogin}>
                    重试
                  </Button>
                </View>
              </If>

              <Button
                testID="password-submit"
                size="lg"
                variant={plaintextAsk() ? "secondary" : "default"}
                busy={signingIn()}
                onPress={() => void submitLogin()}
              >
                {signingIn() ? "登录中…" : "登录"}
              </Button>

              {rememberBox()}

              {/* A machine without a keychain keeps its reason on screen. */}
              <If when={vaultState() === "unavailable" && vaultNote() !== ""}>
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
              <If when={errorOn() === "password" && errorText() !== ""}>
                <Text testID="login-error" class="text-destructive" style={type("body")}>
                  {errorText()}
                </Text>
              </If>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Button testID="otp-submit" size="lg" busy={signingIn()} onPress={() => void signIn()}>
                  {signingIn() ? "验证中…" : "验证"}
                </Button>
                <Button testID="otp-back" variant="secondary" onPress={resetLogin}>
                  切换账户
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
            {reLogin() ? "重新登录" : "切换账号"}
          </Text>
          <Text class="text-muted-foreground" style={type("body")}>
            {reLogin() ? "登录后会回到刚才的相册和位置。" : "用另一个账号或另一台 NAS 登录。"}
          </Text>

          <If when={notice() !== ""}>
            <Text testID="switch-notice" class="text-muted-foreground" style={type("body")}>
              {notice()}
            </Text>
          </If>

          <View style={{ width: 380, gap: 6 }}>
            <Text class="text-muted-foreground" style={type("body")}>
              NAS 地址
            </Text>
            <Input
              testID="switch-url"
              value={urlDraft()}
              placeholder="192.168.1.10:5000"
              onChange={(event) => urlDraft.set(event.value)}
              onSubmit={() => void submitSwitch()}
              style={{ fontFamily: FONT_SANS, fontSize: 13 }}
            />
            <If when={errorOn() === "address" && errorText() !== ""}>
              <Text testID="switch-address-error" class="text-destructive" style={type("body")}>
                {errorText()}
              </Text>
            </If>

            {/* The same two things the login page says, on the same rules: the scheme and
                port in use, and the plaintext yes. */}
            <If when={!plaintextAsk()}>
              <Text testID="switch-scheme" class="text-muted-foreground" style={type("muted")}>
                {connectionText()}
              </Text>
            </If>

            <If when={plaintextAsk()}>
              <View
                testID="switch-plaintext-warning"
                class="bg-card border border-border"
                style={{ borderRadius: shape.control, padding: 10, gap: 8 }}
              >
                <Text class="text-destructive" style={type("body")}>
                  {PLAINTEXT_WARNING}
                </Text>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <Button testID="switch-plaintext-upgrade" size="sm" onPress={upgradeToSecure}>
                    改用 https://
                  </Button>
                  <Button
                    testID="switch-plaintext-continue"
                    size="sm"
                    variant="secondary"
                    onPress={() => void approvePlaintext()}
                  >
                    仍然用明文发送密码
                  </Button>
                </View>
              </View>
            </If>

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

          <If when={errorOn() === "password" && errorText() !== ""}>
            <Text testID="switch-error" class="text-destructive" style={type("body", { width: 380 })}>
              {errorText()}
            </Text>
          </If>
          <If when={errorOn() === "config" && errorText() !== ""}>
            <Text testID="switch-error" class="text-destructive" style={type("body", { width: 380 })}>
              {errorText()}
            </Text>
          </If>

          <Button
            testID="switch-submit"
            size="lg"
            variant={plaintextAsk() ? "secondary" : "default"}
            busy={switching()}
            style={{ width: 380 }}
            onPress={() => void submitSwitch()}
          >
            {switching() ? "连接中…" : "切换并登录"}
          </Button>
          <Pressable
            testID="remember-password"
            role="checkbox"
            accessibilityState={{ checked: rememberOn() }}
            onPress={() => rememberOn.update((on) => !on)}
            style={{ width: 380, flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4, paddingHorizontal: 2 }}
          >
            <CheckBox on={rememberOn()} />
            <Text class="text-foreground" style={type("body")}>
              记住这台 NAS 的密码
            </Text>
          </Pressable>
          <If when={vaultState() === "unavailable" && vaultNote() !== ""}>
            <Text testID="switch-vault-note" class="text-muted-foreground" style={type("muted", { width: 380 })}>
              {vaultNote()}
            </Text>
          </If>
          {/* 退出登录 keeps the password (log in once); deleting it is the second
              action, and it takes a second press in this same place. */}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, width: 380 }}>
            <Text
              testID="forget-note"
              class="text-muted-foreground"
              style={type("muted", { flex: 1 })}
            >
              {forgotten() !== ""
                ? forgotten()
                : forgetArmed()
                  ? "再按一次，密码就从系统密钥库删掉，下次启动要重新输入。"
                  : "密码还在系统密钥库，下次打开时会自动登录。"}
            </Text>
            <If when={vault !== undefined}>
              <Button
                testID="forget-password"
                size="sm"
                variant="secondary"
                selected={forgetArmed()}
                onPress={() => void forgetStoredPassword()}
              >
                {forgetArmed() ? "再按一次" : "忘记密码"}
              </Button>
            </If>
          </View>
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
            <Button testID="error-switch" variant="secondary" onPress={resetLogin}>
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
            account={active().account}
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
                paddingVertical: 12,
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
              }}
            >
              <Text testID="relogin-reason" class="text-foreground" style={type("body", { flex: 1 })}>
                {reloginText()}
              </Text>
              <Button
                testID="relogin-open"
                onPress={() => void switchAccount("会话已过期，请重新输入密码", { keepsView: true })}
              >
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
