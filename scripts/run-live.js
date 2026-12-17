"use strict";

/**
 * 运行联网端到端测试：设置 S2L_LIVE=1 后用 node:test 执行 test/live.test.js。
 * 默认 `npm test` 不联网；只有 `npm run test:live` 会真正访问 LRCLIB / iTunes。
 */
const { spawnSync } = require("node:child_process");
const path = require("node:path");

const result = spawnSync(process.execPath, ["--test", path.join(__dirname, "..", "test", "live.test.js")], {
  stdio: "inherit",
  env: Object.assign({}, process.env, { S2L_LIVE: "1" }),
});
if (result.error) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status === null ? 1 : result.status);
