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

const MARKER = "/*nyaterm:image-stale-tile*/";

const cases = [
  {
    name: "ESM",
    file: "addon-image.mjs",
    marker:
      "if(g.getBg(I)&268435456)_=g._extendedAttrs[I]??X;else{let u=g._extendedAttrs[I];if(!u||u.imageId===void 0||u.imageId===-1||!this._images.get(u.imageId))continue;_=u}",
  },
  {
    name: "CJS",
    file: "addon-image.js",
    marker:
      'if(268435456&A.getBg(i))s=null!==(t=A._extendedAttrs[i])&&void 0!==t?t:r;else{const e=A._extendedAttrs[i];if(!e||void 0===e.imageId||-1===e.imageId||!this._images.get(e.imageId))continue;s=e}',
  },
] as const;

describe("xterm image stale-tile patch", () => {
  it.each(cases)(
    "$name keeps live image tiles and skips deleted ones after text overwrite",
    ({ file, marker }) => {
      const source = fs.readFileSync(path.join(packageDir, file), "utf8");

      expect(source).toContain(MARKER);
      expect(source).toContain(marker);
      // The blanket `else continue` must be gone: it hid live images whose
      // HAS_EXTENDED flag a TUI redraw had cleared.
      expect(source).not.toContain("?t:r;else continue;");
      expect(source).not.toContain("??X;else continue;");
    },
  );
});
