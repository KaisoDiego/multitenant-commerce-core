import { crearApp } from "./app.js";

const app = crearApp();
const url = await app.listen({ host: "127.0.0.1", port: 0 });
const enviar = async (cuerpo: unknown) =>
  (await fetch(`${url}/validar`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo) })).status;
const valido = await enviar({ nombre: "pan", cantidad: 2 });
const invalido = await enviar({ nombre: "", cantidad: -1, extra: true });
await app.close();
console.log(JSON.stringify({ node: process.version, valido, invalido }));
if (valido !== 200 || invalido !== 400) process.exitCode = 1;
