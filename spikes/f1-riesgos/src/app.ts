import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { z } from "zod";
import type { Auth } from "./auth.js";

const Pedido = z.strictObject({ nombre: z.string().min(1), cantidad: z.number().int().positive() });

function cabeceras(req: FastifyRequest): Headers {
  const h = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v !== undefined) h.append(k, Array.isArray(v) ? v.join(", ") : v);
  }
  return h;
}

/** `auth` llega como funcion porque su baseURL depende del puerto asignado. */
export function crearApp(auth?: () => Auth): FastifyInstance {
  const app = Fastify({ logger: false });

  app.post("/validar", async (req, reply) => {
    const r = Pedido.safeParse(req.body);
    if (!r.success) return reply.code(400).send({ error: "entrada_invalida", campos: r.error.issues.map((i) => i.path.join(".")) });
    return { total: r.data.cantidad, nombre: r.data.nombre };
  });

  if (auth !== undefined) {
    app.route({
      method: ["GET", "POST"],
      url: "/api/auth/*",
      async handler(req, reply) {
        const res = await auth().handler(
          new Request(new URL(req.url, `http://${req.host}`), {
            method: req.method,
            headers: cabeceras(req),
            ...(req.body === undefined ? {} : { body: JSON.stringify(req.body) }),
          }),
        );
        reply.code(res.status);
        res.headers.forEach((v, k) => { if (k !== "set-cookie") reply.header(k, v); });
        for (const c of res.headers.getSetCookie()) reply.header("set-cookie", c);
        return reply.send(await res.text());
      },
    });

    const exigir = (con2fa: boolean) => async (req: FastifyRequest, reply: FastifyReply) => {
      const s = await auth().api.getSession({ headers: cabeceras(req) });
      if (s === null) return reply.code(401).send({ error: "sin_sesion" });
      if (con2fa && s.user.twoFactorEnabled !== true) return reply.code(403).send({ error: "requiere_2fa" });
    };
    app.get("/privada", { preHandler: exigir(false) }, () => ({ ok: true }));
    app.get("/sensible", { preHandler: exigir(true) }, () => ({ ok: true }));
  }
  return app;
}
