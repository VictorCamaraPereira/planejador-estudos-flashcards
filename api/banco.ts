// Banco de verdade (gratuito): contas, sessões e dados por conta num
// documento JSON guardado em Vercel Blob PRIVADO — mesmo padrão do
// mini-SIEM, do encurtador e do monitor de uptime. É isso que faz a
// conta e os dados sincronizarem entre celular e PC: nada de conta
// mora mais no localStorage (lá só fica preferência/rascunho).
//
// - Senha: scrypt (crypto nativo) com salt aleatório por conta.
// - Sessão: token aleatório de 32 bytes em cookie HttpOnly; no banco
//   fica só o SHA-256 dele, com validade de 7 dias.
// - Concorrência: leitura fresca (useCache:false) + escrita condicional
//   por ETag (ifMatch). Se outra instância gravou no meio, a operação
//   é reaplicada sobre o estado novo (retry), sem perder escrita.
// - Sem BLOB_READ_WRITE_TOKEN (dev local): arquivo em /tmp — honesto,
//   não persiste entre deploys; na Vercel o token é injetado ao
//   conectar o store Blob privado ao projeto.
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { BlobNotFoundError, BlobPreconditionFailedError, get, head, put } from "@vercel/blob";

export interface ConfigBanco {
  /** Nome do app (aparece no /api/saude). */
  app: string;
  /** Caminho do documento de estado dentro do Blob privado. */
  caminhoBlob: string;
  /** Nome do cookie de sessão. */
  cookie: string;
  senhaMinima: number;
  /** Campos extras públicos da conta (ex.: nomeLoja), validados no cadastro. */
  camposExtras?: { chave: string; rotulo: string; minimo: number }[];
}

export interface UsuarioBanco {
  id: string;
  nome: string;
  email: string;
  extras: Record<string, string>;
  salt: string; // hex
  hash: string; // hex do scrypt — nunca a senha
  criadoEm: string;
}

export interface EstadoBanco {
  versao: 1;
  usuarios: UsuarioBanco[];
  sessoes: { tokenHash: string; usuarioId: string; expiraEm: string }[];
  dados: Record<string, unknown>;
}

export class ConflitoBanco extends Error {}

export interface BackendBanco {
  nome: string;
  persistente: boolean;
  carregar(): Promise<{ estado: EstadoBanco; etag: string | null } | null>;
  salvar(estado: EstadoBanco, etag: string | null): Promise<void>;
}

const estadoVazio = (): EstadoBanco => ({ versao: 1, usuarios: [], sessoes: [], dados: {} });

function saneado(bruto: unknown): EstadoBanco {
  const e = (bruto ?? {}) as Partial<EstadoBanco>;
  return {
    versao: 1,
    usuarios: Array.isArray(e.usuarios) ? e.usuarios : [],
    sessoes: Array.isArray(e.sessoes) ? e.sessoes : [],
    dados: e.dados && typeof e.dados === "object" ? e.dados : {},
  };
}

/** Backend real: documento JSON em Blob privado, escrita condicional por ETag. */
export function backendBlob(caminhoBlob: string): BackendBanco {
  return {
    nome: "vercel-blob-privado",
    persistente: true,
    async carregar() {
      // ETag canônico vem do head (metadado via API): o etag do
      // download pode vir com aspas/formato de header e o ifMatch do
      // put rejeita (412 sempre) — lição do mini-SIEM no deploy real.
      let meta;
      try {
        meta = await head(caminhoBlob);
      } catch (erro) {
        // Nome minificado no SDK: instanceof/mensagem denunciam o 404.
        if (erro instanceof BlobNotFoundError ||
            (erro as Error)?.name === "BlobNotFoundError" ||
            /does not exist/i.test((erro as Error)?.message ?? "")) return null;
        throw erro;
      }
      const resultado = await get(caminhoBlob, { access: "private", useCache: false });
      if (!resultado || resultado.statusCode !== 200 || !resultado.stream) return null;
      const texto = await new Response(resultado.stream as never).text();
      return { estado: saneado(JSON.parse(texto)), etag: meta.etag };
    },
    async salvar(estado, etag) {
      try {
        await put(caminhoBlob, JSON.stringify(estado), {
          access: "private",
          addRandomSuffix: false,
          allowOverwrite: true,
          contentType: "application/json",
          cacheControlMaxAge: 60,
          ...(etag ? { ifMatch: etag } : {}),
        });
      } catch (erro) {
        // O SDK minificado entrega o erro com nome trocado e sem
        // statusCode: quem denuncia o conflito é a MENSAGEM. Sem isto,
        // ETag velho (consistência eventual do Blob) virava 500 no
        // login/logout em vez de retry — achado testando no ar.
        const nome = (erro as Error)?.name ?? "";
        const mensagem = (erro as Error)?.message ?? "";
        const status = (erro as { statusCode?: number })?.statusCode;
        if (erro instanceof BlobPreconditionFailedError ||
            nome === "BlobPreconditionFailedError" || status === 412 ||
            /precondition failed|etag mismatch/i.test(mensagem)) {
          throw new ConflitoBanco();
        }
        throw erro;
      }
    },
  };
}

/** Fallback de dev local sem token: arquivo (não usar como banco na Vercel). */
export function backendArquivo(caminhoArquivo: string): BackendBanco {
  return {
    nome: "arquivo-local",
    persistente: false,
    async carregar() {
      try {
        const texto = fs.readFileSync(caminhoArquivo, "utf-8");
        return { estado: saneado(JSON.parse(texto)), etag: createHash("sha256").update(texto).digest("hex") };
      } catch {
        return null;
      }
    },
    async salvar(estado, etag) {
      let atual: string | null = null;
      try { atual = fs.readFileSync(caminhoArquivo, "utf-8"); } catch { /* ainda não existe */ }
      const etagAtual = atual === null ? null : createHash("sha256").update(atual).digest("hex");
      if (etag !== null && etagAtual !== etag) throw new ConflitoBanco();
      fs.mkdirSync(path.dirname(caminhoArquivo), { recursive: true });
      fs.writeFileSync(caminhoArquivo, JSON.stringify(estado));
    },
  };
}

export function backendPadrao(config: ConfigBanco): BackendBanco {
  return process.env.BLOB_READ_WRITE_TOKEN
    ? backendBlob(config.caminhoBlob)
    : backendArquivo(path.join("/tmp", config.caminhoBlob.replaceAll("/", "-")));
}

// --- senha / sessão ---

const SESSAO_DIAS = 7;
const LIMITE_DADOS_BYTES = 900_000;

function hashSenha(senha: string): { salt: string; hash: string } {
  const salt = randomBytes(16);
  const hash = scryptSync(senha, salt, 64, { N: 16384, r: 8, p: 1 });
  return { salt: salt.toString("hex"), hash: hash.toString("hex") };
}

function confereSenha(senha: string, saltHex: string, hashHex: string): boolean {
  const esperado = Buffer.from(hashHex, "hex");
  if (esperado.length === 0) return false;
  const atual = scryptSync(senha, Buffer.from(saltHex, "hex"), esperado.length, { N: 16384, r: 8, p: 1 });
  return atual.length === esperado.length && timingSafeEqual(atual, esperado);
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function usuarioPublico(u: UsuarioBanco) {
  return { id: u.id, nome: u.nome, email: u.email, criadoEm: u.criadoEm, ...u.extras };
}

export interface PedidoBanco {
  metodo: string;
  rota: string; // ex.: "auth/cadastro", "dados", "saude"
  corpo?: unknown;
  cookie?: string | null;
  seguro?: boolean; // https (cookie Secure)
}

export interface RespostaBanco {
  status: number;
  corpo: unknown;
  setCookie?: string;
}

const erro = (status: number, mensagens: string[]): RespostaBanco => ({
  status,
  corpo: { erros: mensagens },
});

function tokenDoCookie(cookie: string | null | undefined, nome: string): string | null {
  if (!cookie) return null;
  for (const parte of cookie.split(";")) {
    const [chave, ...resto] = parte.trim().split("=");
    if (chave === nome) return resto.join("=") || null;
  }
  return null;
}

/**
 * Núcleo testável: recebe método/rota/corpo/cookie e devolve
 * status/corpo/Set-Cookie. Os adaptadores (Next e função da Vercel)
 * só traduzem HTTP <-> isto aqui.
 */
export function criarBanco(config: ConfigBanco, backend: BackendBanco = backendPadrao(config)) {
  const cookieSessao = (token: string, seguro?: boolean) =>
    `${config.cookie}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSAO_DIAS * 86400}${seguro ? "; Secure" : ""}`;
  const cookieLimpo = (seguro?: boolean) =>
    `${config.cookie}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${seguro ? "; Secure" : ""}`;

  function usuarioDaSessao(estado: EstadoBanco, pedido: PedidoBanco): UsuarioBanco | null {
    const token = tokenDoCookie(pedido.cookie, config.cookie);
    if (!token) return null;
    const sessao = estado.sessoes.find((s) => s.tokenHash === hashToken(token));
    if (!sessao || new Date(sessao.expiraEm).getTime() <= Date.now()) return null;
    return estado.usuarios.find((u) => u.id === sessao.usuarioId) ?? null;
  }

  function abrirSessao(estado: EstadoBanco, usuarioId: string): string {
    const token = randomBytes(32).toString("base64url");
    const agora = Date.now();
    estado.sessoes = estado.sessoes.filter((s) => new Date(s.expiraEm).getTime() > agora);
    estado.sessoes.push({
      tokenHash: hashToken(token),
      usuarioId,
      expiraEm: new Date(agora + SESSAO_DIAS * 86400000).toISOString(),
    });
    return token;
  }

  // Transação: lê, aplica, grava condicional; em conflito de ETag,
  // relê e reaplica (a operação precisa ser idempotente no retry —
  // cadastro confere e-mail de novo, dados sobrescrevem a própria conta).
  async function transacao<T>(
    operacao: (estado: EstadoBanco) => { resposta: RespostaBanco; gravar: boolean; valor?: T },
  ): Promise<RespostaBanco> {
    for (let tentativa = 0; tentativa < 5; tentativa++) {
      const carregado = await backend.carregar();
      const estado = carregado?.estado ?? estadoVazio();
      const { resposta, gravar } = operacao(estado);
      if (!gravar) return resposta;
      try {
        await backend.salvar(estado, carregado?.etag ?? null);
        return resposta;
      } catch (e) {
        if (e instanceof ConflitoBanco && tentativa < 4) continue;
        throw e;
      }
    }
    return erro(500, ["Não consegui salvar agora. Tenta de novo, mano."]);
  }

  async function processar(pedido: PedidoBanco): Promise<RespostaBanco> {
    const corpo = (pedido.corpo ?? {}) as Record<string, unknown>;
    try {
      if (pedido.rota === "saude" && pedido.metodo === "GET") {
        return { status: 200, corpo: { ok: true, app: config.app, armazenamento: backend.nome, persistente: backend.persistente } };
      }

      if (pedido.rota === "auth/cadastro" && pedido.metodo === "POST") {
        const nome = typeof corpo.nome === "string" ? corpo.nome.trim() : "";
        const email = typeof corpo.email === "string" ? corpo.email.trim().toLowerCase() : "";
        const senha = typeof corpo.senha === "string" ? corpo.senha : "";
        const erros: string[] = [];
        if (nome.length < 2 || nome.length > 80) erros.push("Informe seu nome (de 2 a 80 letras).");
        if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) erros.push("E-mail inválido. Confere aí, mano.");
        if (senha.length < config.senhaMinima || senha.length > 128)
          erros.push(`Senha precisa ter de ${config.senhaMinima} a 128 caracteres.`);
        const extras: Record<string, string> = {};
        for (const campo of config.camposExtras ?? []) {
          const valor = typeof corpo[campo.chave] === "string" ? (corpo[campo.chave] as string).trim() : "";
          if (valor.length < campo.minimo || valor.length > 80) erros.push(campo.rotulo);
          extras[campo.chave] = valor;
        }
        if (erros.length) return erro(400, erros);
        const { salt, hash } = hashSenha(senha);
        return await transacao((estado) => {
          if (estado.usuarios.some((u) => u.email === email))
            return { resposta: erro(409, ["Já existe uma conta com esse e-mail. Tenta entrar."]), gravar: false };
          const usuario: UsuarioBanco = {
            id: randomBytes(12).toString("base64url"),
            nome, email, extras, salt, hash,
            criadoEm: new Date().toISOString(),
          };
          estado.usuarios.push(usuario);
          const token = abrirSessao(estado, usuario.id);
          return {
            resposta: { status: 201, corpo: { usuario: usuarioPublico(usuario) }, setCookie: cookieSessao(token, pedido.seguro) },
            gravar: true,
          };
        });
      }

      if (pedido.rota === "auth/login" && pedido.metodo === "POST") {
        const email = typeof corpo.email === "string" ? corpo.email.trim().toLowerCase() : "";
        const senha = typeof corpo.senha === "string" ? corpo.senha : "";
        let conferido: { id: string; ok: boolean } | null = null;
        return await transacao((estado) => {
          const usuario = estado.usuarios.find((u) => u.email === email);
          // Erro genérico + hash mesmo sem conta: não entrega se o e-mail existe.
          // Cache por conta: retry de ETag não re-deriva o scrypt.
          if (!usuario) {
            if (!conferido) scryptSync(senha || "x", randomBytes(16), 64, { N: 16384, r: 8, p: 1 });
            conferido = { id: "", ok: false };
          } else if (!conferido || conferido.id !== usuario.id) {
            conferido = { id: usuario.id, ok: senha.length <= 1024 && confereSenha(senha, usuario.salt, usuario.hash) };
          }
          const ok = conferido.ok;
          if (!usuario || !ok) return { resposta: erro(401, ["E-mail ou senha não conferem."]), gravar: false };
          const token = abrirSessao(estado, usuario.id);
          return {
            resposta: { status: 200, corpo: { usuario: usuarioPublico(usuario) }, setCookie: cookieSessao(token, pedido.seguro) },
            gravar: true,
          };
        });
      }

      if (pedido.rota === "auth/sair" && pedido.metodo === "POST") {
        const token = tokenDoCookie(pedido.cookie, config.cookie);
        const resposta: RespostaBanco = { status: 200, corpo: { ok: true }, setCookie: cookieLimpo(pedido.seguro) };
        if (!token) return resposta;
        return await transacao((estado) => {
          const antes = estado.sessoes.length;
          estado.sessoes = estado.sessoes.filter((s) => s.tokenHash !== hashToken(token));
          return { resposta, gravar: estado.sessoes.length !== antes };
        });
      }

      if (pedido.rota === "auth/eu" && pedido.metodo === "GET") {
        const carregado = await backend.carregar();
        const usuario = carregado ? usuarioDaSessao(carregado.estado, pedido) : null;
        return { status: 200, corpo: { usuario: usuario ? usuarioPublico(usuario) : null } };
      }

      if (pedido.rota === "dados" && pedido.metodo === "GET") {
        const carregado = await backend.carregar();
        const usuario = carregado ? usuarioDaSessao(carregado.estado, pedido) : null;
        if (!usuario) return erro(401, ["Faça login pra ver teus dados, mano."]);
        return { status: 200, corpo: { dados: carregado!.estado.dados[usuario.id] ?? null } };
      }

      if (pedido.rota === "dados" && pedido.metodo === "PUT") {
        if (!("dados" in corpo)) return erro(400, ["Faltou o campo dados."]);
        if (JSON.stringify(corpo.dados ?? null).length > LIMITE_DADOS_BYTES)
          return erro(413, ["Dados grandes demais pra guardar (limite de ~900 KB por conta)."]);
        return await transacao((estado) => {
          const usuario = usuarioDaSessao(estado, pedido);
          if (!usuario) return { resposta: erro(401, ["Faça login pra salvar teus dados, mano."]), gravar: false };
          estado.dados[usuario.id] = corpo.dados;
          return { resposta: { status: 200, corpo: { ok: true } }, gravar: true };
        });
      }

      return erro(404, ["Rota não encontrada."]);
    } catch (e) {
      const detalhe = e as { name?: string; message?: string; statusCode?: number };
      console.error("Falha no banco (Blob):", detalhe?.name, detalhe?.statusCode, detalhe?.message);
      return erro(500, ["Falha ao acessar o banco. Tenta de novo, mano."]);
    }
  }

  return { processar, backend };
}

export const CONFIG_BANCO: ConfigBanco = {
  app: "planejador-estudos-flashcards",
  caminhoBlob: "planejador-estudos-flashcards/estado.json",
  cookie: "planejador_estudos_flashcards_sessao",
  senhaMinima: 6,
  camposExtras: [],
};
