// Where a typed address goes, and when a DSM password may go there: https by default,
// and http only after the user said yes for that one host. Pure functions plus the
// client's own gate — no window, no stub: a refused send is refused before any request.
import { expect, test } from "nsh/test";
import {
  addressLabel,
  certificateFailure,
  connectionOf,
  hostKey,
  maySendCredentials,
  PlaintextRefusedError,
  rememberHost,
  resolveAddress,
  secureAddress,
} from "../src/security";
import { SynologyPhotos } from "../src/synology";

test("a host on its own becomes https on DSM's secure port", () => {
  expect(resolveAddress("nas.local")).toBe("https://nas.local:5001");
  expect(resolveAddress("  192.168.1.10  ")).toBe("https://192.168.1.10:5001");
  // The scheme and port a bare host gets are the ones the window shows.
  expect(connectionOf(resolveAddress("nas.local")).plaintext).toBe(false);
  expect(connectionOf(resolveAddress("nas.local")).port).toBe(5001);
});

test("an explicit port says its own scheme: 5000 and 80 are plaintext, the rest secure", () => {
  expect(resolveAddress("nas.local:5001")).toBe("https://nas.local:5001");
  expect(resolveAddress("nas.local:443")).toBe("https://nas.local:443");
  expect(resolveAddress("nas.local:8443")).toBe("https://nas.local:8443");
  expect(resolveAddress("nas.local:5000")).toBe("http://nas.local:5000");
  expect(resolveAddress("nas.local:80")).toBe("http://nas.local:80");
});

test("an address typed with its scheme is used as typed, and its port is shown", () => {
  expect(resolveAddress("http://nas.local:5000/")).toBe("http://nas.local:5000");
  expect(resolveAddress("https://nas.local")).toBe("https://nas.local");
  // https with no port is 443; http with no port is 80. Both are written out.
  expect(connectionOf("https://nas.local").port).toBe(443);
  expect(connectionOf("https://nas.local").plaintext).toBe(false);
  expect(addressLabel("https://nas.local")).toBe("https://nas.local:443");
  expect(addressLabel("http://nas.local")).toBe("http://nas.local:80");
  expect(addressLabel("https://nas.local:5001")).toBe("https://nas.local:5001");
});

test("a plaintext send is refused until this host is confirmed, and only this host", () => {
  // https never needs a yes.
  expect(maySendCredentials("https://nas.local:5001", [])).toBe(true);
  // http does, and no list means no send.
  expect(maySendCredentials("http://nas.local:5000", [])).toBe(false);
  expect(maySendCredentials("http://nas.local:5000", ["nas.local:5000"])).toBe(true);
  // Another machine's yes is not this machine's.
  expect(maySendCredentials("http://nas2.local:5000", ["nas.local:5000"])).toBe(false);
  // Another port on the same machine is another connection.
  expect(maySendCredentials("http://nas.local:5001", ["nas.local:5000"])).toBe(false);

  expect(hostKey("http://NAS.local:5000")).toBe("nas.local:5000");
  expect(rememberHost(["nas.local:5000"], "http://nas.local:5000").join(",")).toBe("nas.local:5000");
  expect(rememberHost(["nas.local:5000"], "http://nas2.local:5000").join(",")).toBe(
    "nas.local:5000,nas2.local:5000",
  );
  expect(secureAddress("http://nas.local:5000")).toBe("https://nas.local:5001");
});

test("the client refuses a password over an unconfirmed http:// address, before any request", async () => {
  const refused = new SynologyPhotos(
    { url: "http://nas.local:5000", account: "someone" },
    {},
    { allows: () => false },
  );

  let sent: unknown = null;
  try {
    await refused.login({ password: "not-a-real-one" });
  } catch (error) {
    sent = error;
  }
  expect(sent instanceof PlaintextRefusedError).toBe(true);
  // No session: nothing was asked, so nothing came back.
  expect(refused.sessionId).toBe("");

  // The same address with the host confirmed passes the gate (the stub below is the
  // address it would reach; the gate is what this checks).
  const allowed = new SynologyPhotos(
    { url: "http://nas.local:5000", account: "someone" },
    {},
    { allows: () => true },
  );
  let other: unknown = null;
  try {
    await allowed.login({ password: "not-a-real-one" });
  } catch (error) {
    other = error;
  }
  expect(other instanceof PlaintextRefusedError).toBe(false);
});

test("a certificate refusal names the problem, and a plain refusal is not one", () => {
  expect(certificateFailure("tls handshake failed: self signed certificate")).toBe("self-signed");
  expect(certificateFailure("certificate has expired")).toBe("expired");
  expect(certificateFailure("certificate is not valid for this hostname")).toBe("wrong-name");
  expect(certificateFailure("certificate signed by unknown authority")).toBe("unknown-authority");
  expect(certificateFailure("tls handshake failed")).toBe("unknown");
  expect(certificateFailure("connect refused (os error 10061)")).toBe(null);
  expect(certificateFailure("hostname not found")).toBe(null);
});
