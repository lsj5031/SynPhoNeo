import { expect, open, test } from "nsh/test";

const TOTAL = 20_000;
const PAGE = 120;
const ENDPOINT = "POST http://127.0.0.1:5099/webapi/entry.cgi*";

function rows(offset: number, limit: number) {
  const list = [];
  for (let i = offset; i < Math.min(TOTAL, offset + limit); i++) {
    const unit = 900000 + i;
    list.push({
      id: 800000 + i,
      filename: `IMG_${String(i + 1).padStart(5, "0")}.jpg`,
      type: "photo",
      time: 1_700_000_000 - i * 3600,
      additional: {
        thumbnail: { unit_id: unit, cache_key: `${unit}_1`, sm: "ready", m: "ready", xl: "ready" },
      },
    });
  }
  return list;
}

/** The NAS's answers: no code first (403), a wrong code (404), then the real one with a did. */
function routes() {
  return {
    [ENDPOINT]: (request: { body?: string | null }) => {
      const params = new URLSearchParams(request.body ?? "");
      const api = params.get("api");
      const method = params.get("method");

      if (api === "SYNO.API.Auth") {
        const otp = params.get("otp_code");
        if (otp === null || otp === "") return { body: { success: false, error: { code: 403 } } };
        if (otp !== "123456") return { body: { success: false, error: { code: 404 } } };
        return { body: { success: true, data: { sid: "SID-OTP", did: "DID-1" } } };
      }
      if (api === "SYNO.Foto.UserInfo") return { body: { success: true, data: { user_id: 1 } } };
      if (api === "SYNO.Foto.Browse.Item" && method === "count") {
        return { body: { success: true, data: { count: TOTAL } } };
      }
      if (api === "SYNO.Foto.Browse.Item" && method === "list") {
        const offset = Number(params.get("offset") ?? 0);
        const limit = Number(params.get("limit") ?? PAGE);
        return { body: { success: true, data: { list: rows(offset, limit) } } };
      }
      return { body: { success: false, error: { code: 103 } } };
    },
  };
}

test("a password without an OTP gets the 403 step, in the copy table's words", async () => {
  const app = await open("./FixtureApp.tsx", { network: routes() });

  await app.waitFor("text:DSM 密码", { timeout: 20_000 });
  await app.type("text:DSM 密码", "hunter2");
  await app.keyboard.press("enter");

  await app.waitFor("text:输入认证器里的 6 位验证码", { timeout: 10_000 });
  expect(app.texts()).toContain("需要两步验证码");

  // A wrong code keeps the field open with the 404 copy, not a dead end.
  await app.type("text:123456", "000000");
  await app.keyboard.press("enter");
  await app.waitUntil(() => app.texts().some((t) => t.includes("验证码不对")), { timeout: 10_000 });
});

test("a correct OTP logs in and the grid loads", async () => {
  const app = await open("./FixtureApp.tsx", { network: routes() });

  await app.waitFor("text:DSM 密码", { timeout: 20_000 });
  await app.type("text:DSM 密码", "hunter2");
  await app.keyboard.press("enter");

  await app.waitFor("text:输入认证器里的 6 位验证码", { timeout: 10_000 });
  await app.type("text:123456", "123456");
  await app.keyboard.press("enter");

  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  expect(app.texts()).toContain("120 / 20,000 张");

  await app.press("label:IMG_00001.jpg");
  await app.waitUntil(() => app.texts().some((t) => t.includes("1 / 120 · IMG_00001.jpg")));
  await app.keyboard.press("right");
  await app.waitUntil(() => app.texts().some((t) => t.includes("2 / 120 · IMG_00002.jpg")));
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.texts().some((t) => t.includes("Esc 退出")));
});
