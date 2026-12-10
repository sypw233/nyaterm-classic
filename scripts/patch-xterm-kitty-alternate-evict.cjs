#!/usr/bin/env node
/* global process, console */
/**
 * Keep live Kitty images alive when a TUI redraws over their cells.
 *
 * @xterm/addon-image@0.10.0-beta.288 evicts alternate-buffer images by
 * counting, for every stored image, the cells that still carry the
 * HAS_EXTENDED background flag and an imageId in `_extendedAttrs`. When a
 * full-screen TUI such as opencode/yazi redraws, xterm clears HAS_EXTENDED on
 * every text/erase write but deliberately leaves the sparse `_extendedAttrs`
 * entry behind (that is how top-layer images are allowed to survive text
 * overwrites). The next `addImage` therefore sees tileCount=0 and destroys the
 * still-visible image: the preview flashes once and then vanishes, leaving a
 * black placeholder behind.
 *
 * Fix: count tiles from the sparse `_extendedAttrs` map directly, ignoring the
 * HAS_EXTENDED flag, exactly like NyaTerm's stale-tile render patch already
 * does for drawing. This keeps a placement alive while its imageId/tileId is
 * still referenced in the buffer, which is the lifetime Kitty placements
 * expect. Truly dead images (cleared by ED/EL or scrolled out) have no
 * references left and are still evicted.
 *
 * Intended for @xterm/addon-image@0.10.0-beta.288. Idempotent and fails fast
 * when the installed version or minified bundles change.
 */

"use strict";

const fs = require("node:fs");
const path = require("node:path");

const PACKAGE_NAME = "@xterm/addon-image";
const EXPECTED_VERSION = "0.10.0-beta.288";
const MARKER = "/*nyaterm:kitty-alternate-evict*/";

const PACKAGE_DIR = path.resolve(
  process.cwd(),
  "node_modules",
  "@xterm",
  "addon-image",
);
const PACKAGE_JSON = path.join(PACKAGE_DIR, "package.json");

const TARGETS = [
  {
    file: path.join(PACKAGE_DIR, "lib", "addon-image.mjs"),
    // ESM: count imageId from _extendedAttrs regardless of HAS_EXTENDED.
    // Keep the outer block braces: the loop body is `if(flag){ ... }`, which
    // becomes `{ ... }` after dropping the flag condition.
    from: "if(A._data[r*3+2]&268435456){let a=A._extendedAttrs[r]?.imageId;if(a){let n=this._images.get(a);n&&n.tileCount++}}",
    to: "{let a=A._extendedAttrs[r]?.imageId;if(a){let n=this._images.get(a);n&&n.tileCount++}}" + MARKER,
  },
  {
    file: path.join(PACKAGE_DIR, "lib", "addon-image.js"),
    // CJS: same count with the minifier's expanded nullish checks.
    // Keep the outer block braces for the same reason as ESM.
    from: "if(268435456&i._data[3*t+2]){const A=null===(e=i._extendedAttrs[t])||void 0===e?void 0:e.imageId;if(A){const e=this._images.get(A);e&&e.tileCount++}}",
    to: "{const A=null===(e=i._extendedAttrs[t])||void 0===e?void 0:e.imageId;if(A){const e=this._images.get(A);e&&e.tileCount++}}" + MARKER,
  },
];

function fail(message) {
  throw new Error(`[patch-xterm-kitty-alternate-evict] ${message}`);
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

for (const { file, from, to } of TARGETS) {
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

  const occurrences = source.split(from).length - 1;
  if (occurrences !== 1) {
    fail(
      `expected exactly one alternate-evict count in ${relative}, found ${occurrences}. ` +
        "The minified addon bundle may have changed.",
    );
  }

  const patchedSource = source.replace(from, to);
  if (!patchedSource.includes(MARKER)) {
    fail(`patch verification failed for ${relative}`);
  }

  try {
    writeFileAtomically(file, patchedSource);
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
  `[patch-xterm-kitty-alternate-evict] alternate image eviction: ` +
    `patched=${patched} already=${already} total=${TARGETS.length}`,
);
