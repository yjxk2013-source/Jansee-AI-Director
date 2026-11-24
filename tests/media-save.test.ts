import assert from "node:assert/strict";
import { test } from "node:test";
import { saveMediaToDevice } from "../apps/web/src/utils/mediaSave.js";

function installBrowserGlobals(navigatorValue: object) {
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: navigatorValue });
  Object.defineProperty(globalThis, "window", { configurable: true, value: {} });

  return () => {
    if (navigatorDescriptor) Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
    else Reflect.deleteProperty(globalThis, "navigator");
    if (windowDescriptor) Object.defineProperty(globalThis, "window", windowDescriptor);
    else Reflect.deleteProperty(globalThis, "window");
  };
}

test("uses native file sharing and reports completion on unclassified mobile browsers", async () => {
  const notices: string[] = [];
  let sharedName = "";
  const restore = installBrowserGlobals({
    userAgent: "UOS Mobile Browser",
    maxTouchPoints: 5,
    canShare: () => true,
    share: async ({ files }: ShareData) => {
      sharedName = files?.[0]?.name ?? "";
    },
  });

  try {
    const saved = await saveMediaToDevice({
      blob: new Blob(["video"], { type: "video/mp4" }),
      filename: "jansee.mp4",
      onNotice: (message) => notices.push(message),
    });

    assert.equal(saved, true);
    assert.equal(sharedName, "jansee.mp4");
    assert.match(notices.at(-1) ?? "", /保存操作已完成/);
  } finally {
    restore();
  }
});

test("reports when a user cancels the native save sheet", async () => {
  const notices: string[] = [];
  const restore = installBrowserGlobals({
    userAgent: "iPhone",
    canShare: () => true,
    share: async () => {
      throw Object.assign(new Error("Share cancelled"), { name: "AbortError" });
    },
  });

  try {
    const saved = await saveMediaToDevice({
      blob: new Blob(["image"], { type: "image/jpeg" }),
      filename: "jansee.jpg",
      onNotice: (message) => notices.push(message),
    });

    assert.equal(saved, false);
    assert.match(notices.at(-1) ?? "", /取消保存/);
  } finally {
    restore();
  }
});
