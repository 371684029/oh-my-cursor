import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../web/dist");
const { server, close } = createApp({ webRoot: fs.existsSync(webRoot) ? webRoot : undefined });
const port = Number(process.env.PORT) || 38787;
const host = process.env.HOST || "127.0.0.1";

server.listen(port, host, () => {
  console.log(`网关已监听 http://${host}:${port}`);
  if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") {
    console.warn("提示：当前监听非回环地址，终端与接口仅应通过受控本机或预览环境访问。");
  }
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void close().finally(() => process.exit(0));
  });
}
