import { createApp } from "./app.js";

const { server, close } = createApp();
const port = 8787;
const host = "127.0.0.1";

server.listen(port, host, () => {
  console.log(`网关已监听 http://${host}:${port}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    void close().finally(() => process.exit(0));
  });
}
