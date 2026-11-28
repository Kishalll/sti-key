import "dotenv/config";

// libsignal dumps whole sessions, private keys included, on every key rotation
for (const level of ["info", "warn"] as const) {
  const original = console[level];
  console[level] = (...args: unknown[]) => {
    const first = args[0];
    if (typeof first === "string" && /^((Closing|Opening|Removing old closed) session|Session already)/.test(first)) return;
    original(...args);
  };
}
import http from "node:http";
import { createApp } from "./app.js";
import { wsService } from "./ws/WebSocketService.js";
import { whatsAppService } from "./services/WhatsAppService.js";

const PORT = process.env.PORT || 3001;
const app = createApp();
const server = http.createServer(app);

wsService.attach(server);

server.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
  whatsAppService.connect();
});
