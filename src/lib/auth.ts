// Conta + login do Caderno de Revisão (flashcards) — agora no servidor (banco em Blob
// privado), sincronizando entre aparelhos.
// Cliente da API do banco (Blob privado no servidor — ver api/banco.ts
// ou lib/banco.ts). Conta, sessão e dados por conta moram no servidor
// e sincronizam entre aparelhos; o navegador só guarda o cookie
// HttpOnly da sessão (nem o JS lê) e, no máximo, preferência/rascunho
// no localStorage.

export interface RespostaApi<T> {
  ok: boolean;
  status: number;
  corpo: T & { erros?: string[] };
}

export async function chamarApi<T>(
  rota: string,
  metodo: string,
  corpo?: unknown,
): Promise<RespostaApi<T>> {
  const resposta = await fetch(`/api/${rota}`, {
    method: metodo,
    credentials: "same-origin",
    headers: corpo === undefined ? undefined : { "Content-Type": "application/json" },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  let dados: T & { erros?: string[] };
  try {
    dados = (await resposta.json()) as T & { erros?: string[] };
  } catch {
    dados = { erros: ["Resposta estranha do servidor. Tenta de novo, mano."] } as T & { erros?: string[] };
  }
  return { ok: resposta.ok, status: resposta.status, corpo: dados };
}

const ERRO_REDE = "Sem conexão com o servidor. Confere a internet e tenta de novo, mano.";

/** Dados da conta logada no banco (null = conta nova, ainda sem dados). */
export async function buscarDados<T>(): Promise<T | null> {
  const { ok, corpo } = await chamarApi<{ dados: T | null }>("dados", "GET");
  if (!ok) throw new Error(corpo.erros?.[0] ?? ERRO_REDE);
  return corpo.dados;
}

/** Grava os dados da conta logada no banco (sincroniza entre aparelhos). */
export async function salvarDadosRemotos(dados: unknown): Promise<void> {
  const { ok, corpo } = await chamarApi<{ ok: boolean }>("dados", "PUT", { dados });
  if (!ok) throw new Error(corpo.erros?.[0] ?? ERRO_REDE);
}

// Salvamento com debounce: digitar/mexer não vira uma gravação por
// tecla; flushSalvarDados() garante o envio antes de sair da conta.
let timerSalvar: ReturnType<typeof setTimeout> | null = null;
let dadosPendentes: unknown;
let temPendente = false;
let ultimoErroSalvar: Error | null = null;

export function agendarSalvarDados(dados: unknown): void {
  dadosPendentes = dados;
  temPendente = true;
  if (timerSalvar) clearTimeout(timerSalvar);
  timerSalvar = setTimeout(() => { void flushSalvarDados().catch(() => {}); }, 600);
}

export async function flushSalvarDados(): Promise<void> {
  if (timerSalvar) { clearTimeout(timerSalvar); timerSalvar = null; }
  if (!temPendente) {
    if (ultimoErroSalvar) { const e = ultimoErroSalvar; ultimoErroSalvar = null; throw e; }
    return;
  }
  const dados = dadosPendentes;
  temPendente = false;
  dadosPendentes = undefined;
  try {
    await salvarDadosRemotos(dados);
    ultimoErroSalvar = null;
  } catch (e) {
    ultimoErroSalvar = e instanceof Error ? e : new Error(ERRO_REDE);
    throw ultimoErroSalvar;
  }
}

export interface Armazenamento {
  getItem(chave: string): string | null;
  setItem(chave: string, valor: string): void;
  removeItem(chave: string): void;
}

export interface UsuarioPublico {
  id: string;
  nome: string;
  email: string;
}

export type ResultadoAuth =
  | { ok: true; usuario: UsuarioPublico }
  | { ok: false; erros: string[] };

export const SENHA_MINIMA = 6;

/** Chave legada (pré-banco) onde os dados de um usuário ficavam neste aparelho. */
export function chaveDadosDoUsuario(chaveBase: string, usuarioId: string): string {
  return `${chaveBase}:u:${usuarioId}`;
}

export function normalizarEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function validarCadastro(dados: {
  nome: string;
  email: string;
  senha: string;
  confirmacao: string;
}): string[] {
  const erros: string[] = [];
  if (dados.nome.trim().length < 2 || dados.nome.trim().length > 80) erros.push("Escreve seu nome (2 a 80 letras).");
  const email = normalizarEmail(dados.email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) erros.push("Esse e-mail não parece válido.");
  if (dados.senha.length > 128) erros.push("Senha longa demais (máx. 128 caracteres).");
  if (dados.senha.length < SENHA_MINIMA) {
    erros.push(`A senha precisa de pelo menos ${SENHA_MINIMA} caracteres.`);
  }
  if (dados.senha !== dados.confirmacao) erros.push("A confirmação não bate com a senha.");
  return erros;
}

/** Cria a conta no servidor e já entra logado (cookie HttpOnly). */
export async function cadastrarConta(dados: {
  nome: string;
  email: string;
  senha: string;
  confirmacao: string;
}): Promise<ResultadoAuth> {
  const erros = validarCadastro(dados);
  if (erros.length > 0) return { ok: false, erros };
  try {
    const { ok, corpo } = await chamarApi<{ usuario: UsuarioPublico }>("auth/cadastro", "POST", {
      nome: dados.nome.trim(),
      email: normalizarEmail(dados.email),
      senha: dados.senha,
    });
    if (!ok) return { ok: false, erros: corpo.erros ?? ["Não deu pra criar a conta."] };
    return { ok: true, usuario: corpo.usuario };
  } catch {
    return { ok: false, erros: ["Sem conexão com o servidor. Confere a internet e tenta de novo, mano."] };
  }
}

/** Login no servidor. Erro sempre genérico (não revela se o e-mail existe). */
export async function entrarNaConta(emailBruto: string, senha: string): Promise<ResultadoAuth> {
  try {
    const { ok, corpo } = await chamarApi<{ usuario: UsuarioPublico }>("auth/login", "POST", {
      email: normalizarEmail(emailBruto),
      senha,
    });
    if (!ok) return { ok: false, erros: corpo.erros ?? ["E-mail ou senha não conferem."] };
    return { ok: true, usuario: corpo.usuario };
  } catch {
    return { ok: false, erros: ["Sem conexão com o servidor. Confere a internet e tenta de novo, mano."] };
  }
}

/** Usuário da sessão vigente (cookie conferido no servidor), ou null. */
export async function usuarioDaSessao(): Promise<UsuarioPublico | null> {
  try {
    const { ok, corpo } = await chamarApi<{ usuario: UsuarioPublico | null }>("auth/eu", "GET");
    return ok ? corpo.usuario : null;
  } catch {
    return null;
  }
}

/** Encerra a sessão no servidor (os dados da conta continuam no banco). */
export async function sairDaConta(): Promise<void> {
  try { await chamarApi("auth/sair", "POST", {}); } catch { /* sessão expira sozinha */ }
}

/**
 * Migração do aparelho: acha os dados legados (localStorage, pré-banco)
 * da conta com este e-mail, pra subir pro banco na primeira entrada.
 * Devolve o JSON bruto e apaga as chaves legadas de conta/sessão/dados.
 */
export function coletarDadosLegados(
  storage: Armazenamento,
  chaveUsuarios: string,
  chaveSessao: string,
  chaveBaseDados: string,
  email: string,
): string | null {
  try {
    const bruto = storage.getItem(chaveUsuarios);
    const usuarios = bruto ? (JSON.parse(bruto) as unknown) : [];
    let dados: string | null = null;
    if (Array.isArray(usuarios)) {
      for (const u of usuarios as { id?: unknown; email?: unknown }[]) {
        if (typeof u?.id !== "string") continue;
        const chave = chaveDadosDoUsuario(chaveBaseDados, u.id);
        if (typeof u.email === "string" && normalizarEmail(u.email) === normalizarEmail(email)) {
          dados = storage.getItem(chave);
        }
        storage.removeItem(chave);
      }
    }
    storage.removeItem(chaveUsuarios);
    storage.removeItem(chaveSessao);
    return dados;
  } catch {
    return null;
  }
}
