import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../web/dist");
const { server, close } = createApp({ webRoot: fs.existsSync(webRoot) ? webRoot : undefined });
const port = Number(process.env.PORT) || 8787;
const host = process.env.HOST || "127.0.0.1";

server.listen(port, host, () => {
  console.log(`网关已监听 http://${host}:${port}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void close().finally(() => process.exit(0));
  });
}
