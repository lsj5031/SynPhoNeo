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

test("grid loads a page, the viewer opens, arrows switch, escape closes", async () => {
  const app = await open("./FixtureApp.tsx", {
    network: {
      [ENDPOINT]: (request) => {
        const params = new URLSearchParams(request.body ?? "");
        const api = params.get("api");
        const method = params.get("method");
        if (api === "SYNO.API.Auth") return { body: { success: true, data: { sid: "FAKE-SID" } } };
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
    },
  });

  await app.waitFor("label:IMG_00001.jpg", { timeout: 20_000 });
  expect(app.texts()).toContain("120 / 20,000 张");

  await app.press("label:IMG_00001.jpg");
  await app.waitUntil(() => app.texts().some((t) => t.includes("1 / 120 · IMG_00001.jpg")));

  await app.keyboard.press("right");
  await app.waitUntil(() => app.texts().some((t) => t.includes("2 / 120 · IMG_00002.jpg")));

  await app.keyboard.press("left");
  await app.waitUntil(() => app.texts().some((t) => t.includes("1 / 120 · IMG_00001.jpg")));

  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.texts().some((t) => t.includes("Esc 退出")));
  expect(app.texts()).toContain("120 / 20,000 张");
});
