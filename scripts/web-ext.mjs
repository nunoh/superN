#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { WEB_EXT_VERSION as version } from "./web-ext-version.mjs";
const args = process.argv.slice(2);
const result = spawnSync(
  "pnpm",
  ["dlx", `web-ext@${version}`, ...args],
  { stdio: "inherit", env: process.env },
);
process.exit(result.status ?? 1);
