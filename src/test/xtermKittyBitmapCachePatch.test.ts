import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const packageDir = path.resolve(
  process.cwd(),
  "node_modules",
  "@xterm",
  "addon-image",
  "lib",
);

const MARKER = "/*nyaterm:kitty-bitmap-cache*/";

const cases = [
  {
    name: "ESM",
    file: "addon-image.mjs",
    decode: "let i=await this.nyatermGetCachedBitmap(e);",
  },
  {
    name: "CJS",
    file: "addon-image.js",
    decode: "let d=await this.nyatermGetCachedBitmap(e);",
  },
] as const;

describe("xterm kitty bitmap cache patch", () => {
  it.each(cases)("$name reuses decoded bitmaps across placements", ({ file, decode }) => {
    const source = fs.readFileSync(path.join(packageDir, file), "utf8");

    expect(source).toContain(MARKER);
    // _decodeAndDisplay no longer re-decodes via _createBitmap directly.
    expect(source).toContain(decode);
    // Cache helper with LRU bound is injected.
    expect(source).toContain("_nyatermBitmapCache=new Map()");
    expect(source).toContain("nyatermGetCachedBitmap(e)");
    expect(source).toContain("e.width*e.height>this._opts.pixelLimit*4");
    expect(source).toContain("t.size>8");
    // reset clears and closes cached bitmaps.
    expect(source).toContain("reset(){this._nyatermBitmapCache&&");
    // The full decode path itself must still exist (used on cache miss).
    expect(source).toContain("async _createBitmap(");
  });
});
