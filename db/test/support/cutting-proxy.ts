import { connect, createServer, type Socket } from "node:net";

/**
 * Intermediario ante PostgreSQL que puede cortar la conexión JUSTO después de que el servidor confirme y antes de que el cliente
 * lo sepa: el único caso en que nadie puede decir si el cambio se aplicó.
 */
export async function cuttingProxy(target: string): Promise<{ url: string; cutNextCommit: () => void; cuts: () => number; close: () => Promise<void> }> {
  const { port } = new URL(target);
  const sockets = new Set<Socket>();
  let armed = false;
  let cuts = 0;
  const server = createServer((client) => {
    const upstream = connect(Number(port), "127.0.0.1");
    let committing = false;
    for (const s of [client, upstream]) {
      sockets.add(s);
      s.on("error", () => undefined);
      s.on("close", () => { sockets.delete(s); client.destroy(); upstream.destroy(); });
    }
    client.on("data", (data) => {
      if (armed && data.includes("commit\0")) { // la instrucción entera: «read committed» no cuenta
        armed = false;
        committing = true;
      }
      upstream.write(data);
    });
    upstream.on("data", (data) => {
      if (!committing) {
        client.write(data);
        return;
      }
      cuts++; // PostgreSQL ya respondió: la transacción está confirmada
      client.destroy();
    });
  });
  await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  const address = server.address();
  const url = new URL(target);
  url.port = String(typeof address === "object" && address !== null ? address.port : 0);
  return {
    url: url.href, cutNextCommit: () => { armed = true; }, cuts: () => cuts,
    close: async () => {
      for (const s of sockets) s.destroy();
      await new Promise<void>((resolve) => { server.close(() => { resolve(); }); });
    },
  };
}
