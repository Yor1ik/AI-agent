import { it, expect, beforeEach, afterEach } from "vitest";
import { fixture, response } from "./helpers.js";
import { handleApi } from "../server/api.js";
let f;
beforeEach(async () => (f = await fixture()));
afterEach(async () => f?.mf.dispose());
const request = (path, method = "GET", data) =>
  new Request(`http://127.0.0.1:8788/api${path}`, {
    method,
    headers: {
      origin: "http://127.0.0.1:8788",
      ...(data ? { "content-type": "application/json" } : {}),
    },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
const local = { ENVIRONMENT: "local", LOCAL_DEV: "true" };
it("creates, reads and validates a local session through the real route", async () => {
  const env = { ...local, DB: f.ctx.db };
  const s = await (
    await handleApi(request("/sessions", "POST", {}), env)
  ).json();
  expect(s.id).toBeTruthy();
  expect(
    (await (await handleApi(request(`/sessions/${s.id}`), env)).json())
      .messages,
  ).toEqual([]);
  const bad = await handleApi(
    request(`/sessions/${s.id}/messages`, "POST", {
      content: "",
      expectedRevision: 0,
    }),
    env,
  );
  expect(bad.status).toBe(400);
});
it("rejects unauthenticated remote API before reading D1", async () => {
  const r = await handleApi(
    new Request("https://app.pages.dev/api/sessions"),
    {},
  );
  expect(r.status).toBe(503);
  expect((await r.json()).error.code).toBe("AUTH_CONFIG");
});
it("keeps public preview guests and existing account data separate", async () => {
  const host = "preview.example.pages.dev";
  const origin = `https://${host}`;
  const env = { PUBLIC_PREVIEW_HOST: host, DB: f.ctx.db };
  const visit = (path, { cookie, method = "GET" } = {}) =>
    handleApi(
      new Request(`${origin}/api${path}`, {
        method,
        headers: {
          origin,
          ...(cookie ? { cookie } : {}),
          "content-type": "application/json",
        },
        ...(method === "POST" ? { body: "{}" } : {}),
      }),
      env,
    );
  const init = await visit("/config");
  expect((await init.json()).guest).toBe(true);
  const setCookie = init.headers.get("Set-Cookie");
  expect(setCookie).toMatch(
    /^__Host-socratic-guest=[a-f0-9]{64}; Path=\/; Secure; HttpOnly; SameSite=Lax/,
  );
  const cookie = setCookie.split(";")[0];
  const secondCookie = (await visit("/config")).headers
    .get("Set-Cookie")
    .split(";")[0];

  const privateResponse = await handleApi(request("/sessions", "POST", {}), {
    ...local,
    DB: f.ctx.db,
  });
  const privateId = (await privateResponse.json()).id;
  const created = await visit("/sessions", { cookie, method: "POST" });
  expect(created.status).toBe(201);
  const id = (await created.json()).id;
  expect(
    (await (await visit("/sessions", { cookie })).json()).map((s) => s.id),
  ).toEqual([id]);
  expect(
    await (await visit("/sessions", { cookie: secondCookie })).json(),
  ).toEqual([]);
  expect(
    (await visit(`/sessions/${id}`, { cookie: secondCookie })).status,
  ).toBe(404);
  expect((await visit(`/sessions/${privateId}`, { cookie })).status).toBe(404);
  expect((await visit("/sessions", { method: "POST" })).status).toBe(401);
  const otherHost = await handleApi(
    new Request("https://other.pages.dev/api/config", {
      headers: { cookie },
    }),
    env,
  );
  expect(otherHost.status).toBe(503);
});
