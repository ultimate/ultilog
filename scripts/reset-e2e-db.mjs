import { rm } from "node:fs/promises";

const paths = [
  ".data/playwright.sqlite",
  ".data/playwright.sqlite-shm",
  ".data/playwright.sqlite-wal",
  ".data/playwright-mail",
];

await Promise.all(paths.map((path) => rm(path, { force: true, recursive: true })));
