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

const MARKER = "/*nyaterm:kitty-alternate-evict*/";

const cases = [
  {
    name: "ESM",
    file: "addon-image.mjs",
    marker: "{let a=A._extendedAttrs[r]?.imageId;if(a){let n=this._images.get(a);n&&n.tileCount++}}",
    old: "if(A._data[r*3+2]&268435456){let a=A._extendedAttrs[r]?.imageId",
  },
  {
    name: "CJS",
    file: "addon-image.js",
    marker: "{const A=null===(e=i._extendedAttrs[t])||void 0===e?void 0:e.imageId;if(A){const e=this._images.get(A);e&&e.tileCount++}}",
    old: "if(268435456&i._data[3*t+2]){const A=null===(e=i._extendedAttrs[t])",
  },
] as const;

describe("xterm kitty alternate-buffer eviction patch", () => {
  it.each(cases)(
    "$name counts image tiles without requiring HAS_EXTENDED",
    ({ file, marker, old }) => {
      const source = fs.readFileSync(path.join(packageDir, file), "utf8");

      expect(source).toContain(MARKER);
      expect(source).toContain(marker);
      // The old flag-gated count must be gone; otherwise live images are
      // evicted as soon as a TUI redraw clears the HAS_EXTENDED flag.
      expect(source).not.toContain(old);
    },
  );
});
