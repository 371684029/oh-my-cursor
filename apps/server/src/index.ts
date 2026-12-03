import { startServer } from "./createServer.js";

const server = await startServer({ host: "127.0.0.1", port: 8787 });
console.log(`网关已启动 ${server.url}`);
