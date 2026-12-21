import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import { archiveConfig } from "./scripts/eslint-archives.mjs";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Only exact copies of the reviewed historical artifacts use integrity checks.
  archiveConfig("ca56ac6b5a217593e3941bb5920d3c0ef71db30701e5c5078c30caad36d3b2a9"),
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    ".worktrees/**",
    // Generated local performance bundle; its source remains linted.
    ".scratch/**/performance-dist/**",
    // Version-pinned third-party OCR runtime modules are copied verbatim.
    "public/ocr/ort/**",
  ]),
]);

export default eslintConfig;
