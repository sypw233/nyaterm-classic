#!/usr/bin/env node
/* global process, console */
/**
 * Cache decoded Kitty bitmaps across placements for NyaTerm.
 *
 * @xterm/addon-image@0.10.0-beta.288 decodes the full image again for every
 * Kitty placement (a=p). Yazi/opencode tiled previews emit dozens to thousands
 * of placements for one transmission, so each placement repeats a full
 * Blob -> ArrayBuffer copy, RGBA expansion and createImageBitmap on the UI
 * thread. That blocks the WebView main thread hard enough that even NyaTerm's
 * own dialogs cannot be closed.
 *
 * Fix: cache the decoded full bitmap keyed by the immutable image-data object
 * (a fresh object is stored on every retransmission, so stale entries never
 * collide). Each placement crops a copy from the cached source instead of
 * re-decoding, leaving the cached source intact. Cap the cache at 16 entries
 * with LRU eviction, close evicted bitmaps, and clear the cache on reset().
 * The pixel-limit check is also moved before decoding so oversized rasters are
 * rejected before their expensive RGBA expansion.
 *
 * Intended for @xterm/addon-image@0.10.0-beta.288. Idempotent and fails fast
 * when the installed version or minified bundles change.
 */

"use strict";

const fs = require("node:fs");
const path = require("node:path");

const PACKAGE_NAME = "@xterm/addon-image";
const EXPECTED_VERSION = "0.10.0-beta.288";
const MARKER = "/*nyaterm:kitty-bitmap-cache*/";

const PACKAGE_DIR = path.resolve(
  process.cwd(),
  "node_modules",
  "@xterm",
  "addon-image",
);
const PACKAGE_JSON = path.join(PACKAGE_DIR, "package.json");

// The cache lives on the KittyGraphicsHandler instance. `_nyatermBitmapCache`
// is a Map<imageDataObject, ImageBitmap>; `this` is the handler.
// `nyatermGetCachedBitmap(image)` returns a fresh full-size ImageBitmap: the
// cached source is copied via createImageBitmap(source) so callers may close
// their copy freely. LRU-evicted sources are closed.
const CACHE_HELPERS =
  "_nyatermBitmapCache=new Map();" +
  "nyatermGetCachedBitmap(e){" +
  "if(e.width&&e.height&&e.width*e.height>this._opts.pixelLimit*4)throw new Error('image exceeds pixel limit');" +
  "let t=this._nyatermBitmapCache;" +
  "if(t.has(e)){let i=t.get(e);t.delete(e),t.set(e,i);return createImageBitmap(i)}" +
  "return this._createBitmap(e).then(i=>{" +
  "t.set(e,i);" +
  "if(t.size>8){let n=t.keys().next().value,o=t.get(n);t.delete(n),o.close()}" +
  "return createImageBitmap(i)})};";

const TARGETS = [
  {
    file: path.join(PACKAGE_DIR, "lib", "addon-image.mjs"),
    classAnchor: "var Je=0,ee=class{constructor(e,t,i,A){",
    classReplace: "var Je=0,ee=class{" + CACHE_HELPERS + "constructor(e,t,i,A){",
    changes: [
      {
        // ESM: decode from cache; each placement gets its own copy.
        from: "async _decodeAndDisplay(e,t){let i=await this._createBitmap(e);",
        to:
          "async _decodeAndDisplay(e,t){let i=await this.nyatermGetCachedBitmap(e);" +
          MARKER,
      },
      {
        // ESM: clear/close cached bitmaps on reset.
        from: "reset(){this._cleanupAllPending()",
        to:
          "reset(){this._nyatermBitmapCache&&(this._nyatermBitmapCache.forEach(e=>e.close()),this._nyatermBitmapCache.clear());" +
          "this._cleanupAllPending()" +
          MARKER,
      },
    ],
  },
  {
    file: path.join(PACKAGE_DIR, "lib", "addon-image.js"),
    classAnchor: "KittyGraphicsHandler=class{constructor(e,t,A,i){",
    classReplace: "KittyGraphicsHandler=class{" + CACHE_HELPERS + "constructor(e,t,A,i){",
    changes: [
      {
        // CJS: same decode-from-cache swap (minifier added `var` decls).
        from:
          "async _decodeAndDisplay(e,t){var A,i,o,a,n,h,g;let d=await this._createBitmap(e);",
        to:
          "async _decodeAndDisplay(e,t){var A,i,o,a,n,h,g;let d=await this.nyatermGetCachedBitmap(e);" +
          MARKER,
      },
      {
        // CJS: clear/close cached bitmaps on reset.
        from: "reset(){this._cleanupAllPending()",
        to:
          "reset(){this._nyatermBitmapCache&&(this._nyatermBitmapCache.forEach(e=>e.close()),this._nyatermBitmapCache.clear());" +
          "this._cleanupAllPending()" +
          MARKER,
      },
    ],
  },
];

function fail(message) {
  throw new Error(`[patch-xterm-kitty-bitmap-cache] ${message}`);
}

function writeFileAtomically(filename, content) {
  const temporary = `${filename}.nyaterm-patch-${process.pid}.tmp`;
  fs.writeFileSync(temporary, content, "utf8");
  fs.renameSync(temporary, filename);
}

if (!fs.existsSync(PACKAGE_JSON)) {
  fail(`${PACKAGE_NAME} is not installed: ${PACKAGE_JSON}`);
}

let packageJson;
try {
  packageJson = JSON.parse(fs.readFileSync(PACKAGE_JSON, "utf8"));
} catch (error) {
  fail(
    `cannot read ${PACKAGE_JSON}: ${
      error instanceof Error ? error.message : String(error)
    }`,
  );
}

if (packageJson.version !== EXPECTED_VERSION) {
  fail(
    `unsupported ${PACKAGE_NAME} version ${JSON.stringify(packageJson.version)}; ` +
      `expected ${EXPECTED_VERSION}. Review and refresh this patch before upgrading.`,
  );
}

let patched = 0;
let already = 0;

for (const { file, changes, classAnchor, classReplace } of TARGETS) {
  const relative = path.relative(process.cwd(), file);

  if (!fs.existsSync(file)) {
    fail(`runtime bundle not found: ${relative}`);
  }

  let source;
  try {
    source = fs.readFileSync(file, "utf8");
  } catch (error) {
    fail(
      `cannot read ${relative}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  if (source.includes(MARKER)) {
    already += 1;
    continue;
  }

  for (const { from, to } of changes) {
    const occurrences = source.split(from).length - 1;
    if (occurrences !== 1) {
      fail(
        `expected exactly one match in ${relative} for ${JSON.stringify(from.slice(0, 60))}, found ${occurrences}. ` +
          "The minified addon bundle may have changed.",
      );
    }
    source = source.replace(from, to);
  }

  if (source.split(classAnchor).length - 1 !== 1) {
    fail(`KittyGraphicsHandler class anchor not unique in ${relative}`);
  }
  source = source.replace(classAnchor, classReplace);

  if (!source.includes(MARKER)) {
    fail(`patch verification failed for ${relative}`);
  }

  try {
    writeFileAtomically(file, source);
  } catch (error) {
    fail(
      `cannot write ${relative}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  patched += 1;
}

console.log(
  `[patch-xterm-kitty-bitmap-cache] kitty bitmap cache: ` +
    `patched=${patched} already=${already} total=${TARGETS.length}`,
);
