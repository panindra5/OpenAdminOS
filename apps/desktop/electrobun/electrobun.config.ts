import type { ElectrobunConfig } from "electrobun";

export default {
  app: {
    name: "OpenAdminOS Electrobun Preview",
    identifier: "com.openadminos.electrobun-preview",
    version: "0.1.0",
  },
  build: {
    mainProcess: "bun",
    bun: { entrypoint: "main.ts" },
    copy: { "dist": "views/preview" },
    mac: { bundleCEF: false },
    win: { bundleCEF: false },
    linux: { bundleCEF: false },
  },
} satisfies ElectrobunConfig;
