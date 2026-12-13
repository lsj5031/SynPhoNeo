// The one place that turns a typed address into a URL — its scheme and its port — and
// the one place that decides whether a DSM password may leave the app for that URL.
//
// Two rules, both from the same fact: a password on http:// travels in the clear.
//
// 1. https is the default. A bare host becomes https://host:5001, DSM's own secure
//    port. Only an http:// address typed in full, or an explicit plaintext port, gets
//    http — and then it is shown, not hidden.
// 2. A password is sent to an http:// address only after the user says yes for that
//    host, and the app remembers that yes. Nothing here talks to the NAS: the screens
//    and the client both ask these functions.

export type Scheme = "http" | "https";

/** DSM's secure web port: what a bare host gets. */
export const HTTPS_PORT = 5001;
/** DSM's plaintext web port, and the http default: the only two that mean http. */
export const PLAINTEXT_PORTS: readonly number[] = [5000, 80];
const IMPLIED_HTTPS_PORT = 443;
const IMPLIED_HTTP_PORT = 80;

/**
 * What the login form says when an http:// connection would carry the password: the
 * words are named here so every screen says the same thing.
 */
export const PLAINTEXT_WARNING =
  "这个地址用 http://，DSM 密码会以明文在网络上传输，同一网络里的人可以读到。";

/**
 * What a certificate the system will not accept means: the senders cannot check that
 * the machine is this NAS, and this client cannot skip the check, so https cannot
 * connect. The way on is an http:// address, which carries the password in the clear;
 * the login page says so and offers no button that looks like a way past it.
 */
export const CERTIFICATE_CONSEQUENCE =
  "https:// 用不了，这个应用不能跳过证书检查。要连这台 NAS 只能用 http:// 地址，那时 DSM 密码会以明文在网络上传输。";

/** One address, read as the app will use it: scheme, host, and the port that results. */
export interface Connection {
  /** The address as stored, without a trailing slash. */
  url: string;
  scheme: Scheme;
  /** The host as typed (an IPv6 literal keeps its brackets). */
  host: string;
  /** The port that will be used: 443 or 80 when the address leaves it out. */
  port: number;
  /** http: the DSM password would travel unencrypted on the network. */
  plaintext: boolean;
}

const ADDRESS = /^(https?):\/\/([^/?#]+)(.*)$/i;
const SCHEME_ONLY = /^[a-z][a-z0-9+.-]*:\/\//i;

/** `nas.local:5001` → host and port; a bare `nas.local` has no port. */
function splitAuthority(authority: string): { host: string; port?: number } {
  const bracketed = /^\[([^\]]+)\](?::(\d+))?$/.exec(authority);
  if (bracketed !== null) {
    return {
      host: `[${bracketed[1]}]`,
      port: bracketed[2] === undefined ? undefined : Number(bracketed[2]),
    };
  }
  const match = /^(.*):(\d+)$/.exec(authority);
  if (match !== null) return { host: match[1], port: Number(match[2]) };
  return { host: authority };
}

/** The port a typed address names, or undefined when it names none. */
function typedPort(address: string): number | undefined {
  return splitAuthority(address).port;
}

/**
 * An address typed into a form, in the shape the app stores it. A host on its own gets
 * https on DSM's secure port (5001); a port typed explicitly says which scheme it is —
 * 5000 and 80 are DSM's / http's plaintext ports, every other port is https. An
 * http:// or https:// address, and any other scheme, is left as typed for the checks
 * to read. A trailing slash goes, so the form never answers a typed host with a rule
 * about schemes.
 */
export function resolveAddress(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (trimmed === "") return "";
  if (SCHEME_ONLY.test(trimmed)) return trimmed;
  const port = typedPort(trimmed);
  if (port === undefined) return `https://${trimmed}:${HTTPS_PORT}`;
  const scheme = PLAINTEXT_PORTS.includes(port) ? "http" : "https";
  return `${scheme}://${trimmed}`;
}

/** An address read as the app will use it. Anything unreadable counts as plaintext. */
export function connectionOf(raw: string): Connection {
  const url = raw.trim().replace(/\/+$/, "");
  const match = ADDRESS.exec(url);
  if (match === null) {
    const { host, port } = splitAuthority(url);
    return { url, scheme: "http", host, port: port ?? IMPLIED_HTTP_PORT, plaintext: true };
  }
  const scheme = match[1].toLowerCase() as Scheme;
  const { host, port } = splitAuthority(match[2]);
  return {
    url,
    scheme,
    host,
    port: port ?? (scheme === "https" ? IMPLIED_HTTPS_PORT : IMPLIED_HTTP_PORT),
    plaintext: scheme === "http",
  };
}

/** `https://nas.local:5001` — the scheme and the port written out, always both. */
export function addressLabel(url: string): string {
  const connection = connectionOf(url);
  return `${connection.scheme}://${connection.host}:${connection.port}`;
}

/** One key per machine and port: what a remembered yes is kept under. */
export function hostKey(url: string): string {
  const connection = connectionOf(url);
  return `${connection.host.toLowerCase()}:${connection.port}`;
}

/** The same machine over https on DSM's secure port: the safe answer to an http:// one. */
export function secureAddress(url: string): string {
  return `https://${connectionOf(url).host}:${HTTPS_PORT}`;
}

/** A remembered list, one entry per host, no repeats. */
export function rememberHost(list: readonly string[], url: string): string[] {
  const key = hostKey(url);
  return list.some((entry) => entry.trim().toLowerCase() === key) ? [...list] : [...list, key];
}

/** Does `list` already hold a yes for this address's host? */
export function hostRemembered(list: readonly string[], url: string): boolean {
  const key = hostKey(url);
  return list.some((entry) => entry.trim().toLowerCase() === key);
}

/**
 * May a password go to this address now? https: yes, always. http: only when this
 * host was confirmed before — another host's yes does not count, and no list at all
 * means nothing is sent.
 */
export function maySendCredentials(url: string, approvedHosts: readonly string[]): boolean {
  return !connectionOf(url).plaintext || hostRemembered(approvedHosts, url);
}

/** Why a certificate was refused. */
export type CertificateProblem =
  | "self-signed"
  | "expired"
  | "wrong-name"
  | "unknown-authority"
  | "unknown";

const CERTIFICATE_HINT = /certificate|\bcert\b|\btls\b|\bssl\b|handshake/i;

/**
 * What a transport's refusal says about the certificate, or null when it is not about
 * a certificate at all. The four named problems are the ones a person can act on.
 */
export function certificateFailure(detail: string): CertificateProblem | null {
  if (!CERTIFICATE_HINT.test(detail)) return null;
  if (/self.?signed/i.test(detail)) return "self-signed";
  if (/expired|not yet valid|out of date/i.test(detail)) return "expired";
  if (/hostname|name mismatch|wrong host|does not match|alt(ernative)? ?name/i.test(detail)) {
    return "wrong-name";
  }
  if (/unknown (issuer|authority)|unable to (get|verify)|verify failed|not trusted|untrusted/i.test(detail)) {
    return "unknown-authority";
  }
  return "unknown";
}

/** The reason, in the form's words. */
export function certificateReasonText(problem: CertificateProblem): string {
  switch (problem) {
    case "self-signed":
      return "证书是自己签的";
    case "expired":
      return "证书已经过期";
    case "wrong-name":
      return "证书上的名字和这个地址不一样";
    case "unknown-authority":
      return "没有机构为这张证书背书（签发者不被系统认识）";
    default:
      return "系统没有说清原因";
  }
}

/** Thrown by the client when a password would go out over an unconfirmed http:// link. */
export class PlaintextRefusedError extends Error {
  constructor() {
    super("这个地址用 http://，确认之前不发密码");
    this.name = "PlaintextRefusedError";
  }
}

/** What the client asks before it sends a password. One object, made by the app. */
export interface CredentialPolicy {
  /** May a password go to this address now? */
  allows(url: string): boolean;
}
