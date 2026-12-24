import { createServer, type AddressInfo } from "node:net";
import { afterEach, expect, it, vi } from "vitest";

import { checkEndpointHealth } from "../src/health-check/check-endpoint.js";

// The other health check tests replace node:https, so they can't notice when
// Node refuses the pinned address. This one opens a real socket. Only the DNS
// answer and the public address rule are replaced, to stay on this computer.
vi.mock("node:dns/promises", () => ({
  lookup: async () => [{ address: "127.0.0.1", family: 4 }]
}));
vi.mock("ipaddr.js", () => ({
  default: { parse: () => ({ range: () => "unicast" }) }
}));

const server = createServer();
afterEach(() => server.close());

it("connects to the validated address and names the host", async () => {
  const received = new Promise<string>((resolve) => {
    server.on("connection", (socket) => {
      socket.on("error", () => {});
      socket.once("data", (hello) => {
        resolve(hello.toString("latin1"));
        socket.destroy();
      });
    });
  });
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", resolve)
  );
  const { port } = server.address() as AddressInfo;

  const [hello] = await Promise.all([
    Promise.race([
      received,
      new Promise<string>((resolve) =>
        setTimeout(() => resolve("never connected"), 2_000)
      )
    ]),
    checkEndpointHealth(`https://service.example.com:${port}/health`)
  ]);

  // The first TLS message carries the host name in plain text.
  expect(hello).toContain("service.example.com");
});
