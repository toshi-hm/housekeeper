import * as Sentry from "@sentry/react";
import { describe, expect, test } from "bun:test";

import {
  createSentryOptions,
  initSentry,
  isSentryEnabled,
  reportError,
  sanitizeSentryEvent,
} from "@/lib/sentry";

describe("sentry (#67)", () => {
  test("is disabled by default when VITE_SENTRY_DSN is not set (self-hosted, opt-in only)", () => {
    expect(isSentryEnabled).toBe(false);
  });

  test("initSentry() and reportError() are no-ops without a DSN", () => {
    expect(() => initSentry()).not.toThrow();
    expect(() => reportError(new Error("test"))).not.toThrow();
  });

  test("explicitly disables every sensitive SDK collection category without changing error allowlisting", () => {
    const options = createSentryOptions("https://public@example.test/1");
    expect(options.tracesSampleRate).toBe(0);
    expect(options.dataCollection).toEqual({
      userInfo: false,
      hostName: false,
      cookies: false,
      httpHeaders: { request: false, response: false },
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
      frameContextLines: 0,
    });
    expect(options.maxBreadcrumbs).toBe(0);
    expect(options.beforeSend).toBe(sanitizeSentryEvent);
  });

  test("actual SDK init preserves error-only envelopes by default and route sessions when a release is configured", async () => {
    // A separate process registers browser globals before importing the SDK,
    // avoiding changes to the shared unit-test process's instrumentation.
    const probe = String.raw`
      import { GlobalRegistrator } from "@happy-dom/global-registrator";
      GlobalRegistrator.register({ url: "https://example.test/items?token=secret-url" });
      let networkCalls = 0;
      const blockedFetch = async () => {
        networkCalls++;
        throw new Error("Unexpected fetch");
      };
      Object.defineProperty(globalThis, "fetch", { configurable: true, writable: true, value: blockedFetch });
      Object.defineProperty(window, "fetch", { configurable: true, writable: true, value: blockedFetch });
      XMLHttpRequest.prototype.send = () => { networkCalls++; throw new Error("Unexpected XHR"); };
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      const Sentry = await import("@sentry/react");
      const { createSentryOptions } = await import("./src/lib/sentry");
      const sent = [];
      const client = Sentry.init({
        ...createSentryOptions("https://public@example.test/1"),
        ...(process.env.SENTRY_TEST_RELEASE ? { release: "fixture-release" } : {}),
        transport: () => ({
          send: async (envelope) => { sent.push(envelope); return { statusCode: 200 }; },
          flush: async () => true,
        }),
      });
      const names = client.getOptions().integrations.map(integration => integration.name).sort();
      const types = () => sent.flatMap(envelope => envelope[1].map(item => item[0].type));
      await Sentry.flush(1000);
      const initial = types();
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
      document.body.innerHTML = '<button>secret-dom</button>';
      document.querySelector("button").click();
      history.pushState({}, "", "/calendar?token=secret-route");
      console.info("secret-console");
      await Sentry.flush(1000);
      const normal = types();
      if (!process.env.SENTRY_TEST_RELEASE) Sentry.setUser({ id: "secret-user" });
      Sentry.setTag("secret", "secret-tag");
      Sentry.addBreadcrumb({ message: "secret-breadcrumb" });
      Sentry.captureEvent({
        message: "fixture error",
        request: { url: "https://example.test/?token=secret-request", data: "secret-body" },
        exception: { values: [{ type: "Error", value: "fixture" }] },
      });
      await Sentry.flush(1000);
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("pagehide"));
      await Sentry.close(1000);
      const payload = JSON.stringify(sent);
      console.log(JSON.stringify({ names, initial, normal, all: types(), payload, networkCalls }));
      await GlobalRegistrator.unregister();
    `;
    for (const release of [false, true]) {
      const child = Bun.spawn({
        cmd: [process.execPath, "--eval", probe],
        env: { ...process.env, VITE_SENTRY_DSN: "", SENTRY_TEST_RELEASE: release ? "1" : "" },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exit] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);
      expect(exit, stderr).toBe(0);
      const result = JSON.parse(stdout.trim().split("\n").at(-1)!);
      // Verify that SDK defaults were active, not an empty integration list.
      expect(result.names).toContain("BrowserSession");
      expect(result.names).toContain("Breadcrumbs");
      expect(result.names).toContain("GlobalHandlers");
      expect(result.initial).toEqual(release ? ["session"] : []);
      expect(result.normal).toEqual(release ? ["session", "session", "session"] : []);
      expect(result.all).toEqual(
        release ? ["session", "session", "session", "session", "event"] : ["event"],
      );
      expect(result.payload).toContain("fixture error");
      expect(result.payload).toContain('"infer_ip":"never"');
      expect(result.payload).not.toContain("secret-");
      expect(result.payload).not.toContain('"user_agent"');
      expect(result.networkCalls).toBe(0);
    }
  });

  test("actual SDK transport receives only sanitized error data and never infers IP", async () => {
    const sent: unknown[] = [];
    const client = new Sentry.BrowserClient({
      ...createSentryOptions("https://public@example.test/1"),
      integrations: [],
      stackParser: Sentry.defaultStackParser,
      transport: () => ({
        send: async (envelope) => {
          sent.push(envelope);
          return { statusCode: 200 };
        },
        flush: async () => true,
      }),
    });
    try {
      client.init();
      const scope = new Sentry.Scope();
      scope.setUser({ id: "secret-user", email: "secret-email" });
      scope.setTag("secret", "secret-tag");
      client.captureEvent(
        {
          message: "fixture error",
          request: {
            url: "https://example.test/items?token=secret-url",
            data: "secret-body",
            headers: { "x-private": "secret-header" },
          },
          exception: { values: [{ type: "Error", value: "fixture" }] },
        },
        {},
        scope,
      );
      expect(await client.flush(1000)).toBe(true);
      expect(sent).toHaveLength(1);
      const payload = JSON.stringify(sent);
      expect(payload).toContain("fixture error");
      expect(payload).toContain('"infer_ip":"never"');
      expect(payload).not.toContain("secret-");
    } finally {
      await client.close(1000);
    }
  });

  test("sanitizeSentryEvent keeps only messages, safe stack fields, and protocol metadata", () => {
    const sanitized = sanitizeSentryEvent({
      event_id: "event-1",
      timestamp: 123,
      platform: "javascript",
      level: "error",
      message: "render failed",
      environment: "secret-environment",
      release: "secret-release",
      request: { url: "https://example.test/items?token=secret", data: "secret-body" },
      user: { id: "secret-user", email: "secret@example.test" },
      contexts: { inventory: { value: "secret-stock" } },
      tags: { secret: "secret-tag" },
      extra: { componentStack: "secret-component-stack" },
      breadcrumbs: [{ message: "secret-breadcrumb" }],
      transaction: "secret-transaction",
      fingerprint: ["secret-fingerprint"],
      exception: {
        values: [
          {
            type: "TypeError",
            value: "bad render",
            module: "secret-module",
            mechanism: { type: "secret-mechanism", handled: false },
            stacktrace: {
              frames: [
                {
                  filename: "https://example.test/app.js?token=secret#fragment",
                  function: "render",
                  module: "app",
                  lineno: 10,
                  colno: 2,
                  in_app: true,
                  abs_path: "secret-path",
                  context_line: "secret-source",
                  pre_context: ["secret-before"],
                  post_context: ["secret-after"],
                  vars: { inventory: "secret-vars" },
                },
              ],
            },
          },
        ],
      },
    });

    expect(sanitized).toEqual({
      event_id: "event-1",
      timestamp: 123,
      platform: "javascript",
      level: "error",
      message: "render failed",
      exception: {
        values: [
          {
            type: "TypeError",
            value: "bad render",
            stacktrace: {
              frames: [
                {
                  filename: "https://example.test/app.js",
                  function: "render",
                  module: "app",
                  lineno: 10,
                  colno: 2,
                  in_app: true,
                },
              ],
            },
          },
        ],
      },
    });
    expect(JSON.stringify(sanitized)).not.toContain("secret");
  });

  test("sanitizeSentryEvent handles message-only events", () => {
    expect(sanitizeSentryEvent({ message: "plain failure" })).toEqual({
      message: "plain failure",
    });
  });
});
