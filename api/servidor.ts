// Função serverless da Vercel: /api/* cai aqui via rewrite do
// vercel.json (?rota=...). Conta/login/dados moram no Blob privado
// (api/banco.ts) — é o que sincroniza entre aparelhos.
import type { IncomingMessage, ServerResponse } from "node:http";
import { CONFIG_BANCO, criarBanco } from "./banco.js";

const banco = criarBanco(CONFIG_BANCO);

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", "http://localhost");
  const rota = url.searchParams.get("rota") ?? url.pathname.replace(/^\/api\//, "");
  let corpo: unknown;
  if (req.method !== "GET") {
    const partes: Buffer[] = [];
    for await (const parte of req) partes.push(parte as Buffer);
    const texto = Buffer.concat(partes).toString("utf-8");
    try { corpo = texto ? JSON.parse(texto) : undefined; } catch { corpo = undefined; }
  }
  const resposta = await banco.processar({
    metodo: req.method ?? "GET",
    rota,
    corpo,
    cookie: req.headers.cookie ?? null,
    seguro: req.headers["x-forwarded-proto"] === "https",
  });
  res.writeHead(resposta.status, {
    "Content-Type": "application/json; charset=utf-8",
    ...(resposta.setCookie ? { "Set-Cookie": resposta.setCookie } : {}),
  });
  res.end(JSON.stringify(resposta.corpo));
}
