// Conta local do Caderno de Revisão (flashcards): criar conta + login SEM backend e sem serviço
// externo. As contas ficam no armazenamento do próprio navegador
// (localStorage), então isto isola os dados entre contas NESTE aparelho —
// não é autenticação de servidor (ver limitações no README).
//
// Segurança do que dá pra fazer localmente:
// - senha NUNCA em texto puro: PBKDF2-HMAC-SHA256 (WebCrypto) com salt
//   aleatório de 16 bytes por conta e 120 mil iterações;
// - comparação do hash em tempo constante;
// - sessão com token aleatório de 32 bytes e expiração (7 dias);
// - erro de login genérico (não revela se o e-mail existe).
//
// Tudo aqui é testável sem navegador: as funções recebem um
// "Armazenamento" (a mesma cara do localStorage) por parâmetro.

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

interface UsuarioSalvo extends UsuarioPublico {
  salt: string; // base64
  hash: string; // base64 do PBKDF2 — nunca a senha
  iteracoes: number;
  criadoEm: string;
}

interface SessaoSalva {
  token: string;
  usuarioId: string;
  expiraEm: string; // ISO
}

export type ResultadoAuth =
  | { ok: true; usuario: UsuarioPublico }
  | { ok: false; erros: string[] };

const PREFIXO = 'caderno-revisao';
const CHAVE_USUARIOS = `${PREFIXO}:usuarios:v1`;
const CHAVE_SESSAO = `${PREFIXO}:sessao:v1`;

export const ITERACOES_PBKDF2 = 120_000;
export const DURACAO_SESSAO_MS = 7 * 24 * 60 * 60 * 1000; // 7 dias
export const SENHA_MINIMA = 6;

/** Chave onde os dados de UM usuário ficam — é isto que isola as contas. */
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
  if (dados.nome.trim().length < 2) erros.push('Escreve seu nome (pelo menos 2 letras).');
  const email = normalizarEmail(dados.email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) erros.push('Esse e-mail não parece válido.');
  if (dados.senha.length < SENHA_MINIMA) {
    erros.push(`A senha precisa de pelo menos ${SENHA_MINIMA} caracteres.`);
  }
  if (dados.senha !== dados.confirmacao) erros.push('A confirmação não bate com a senha.');
  return erros;
}

// --- base64 / aleatoriedade / hash (WebCrypto, navegador e Node) ---

function paraBase64(bytes: Uint8Array): string {
  let binario = '';
  for (const b of bytes) binario += String.fromCharCode(b);
  return btoa(binario);
}

function deBase64(texto: string): Uint8Array {
  const binario = atob(texto);
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i);
  return bytes;
}

function bytesAleatorios(quantidade: number): Uint8Array {
  const bytes = new Uint8Array(quantidade);
  crypto.getRandomValues(bytes);
  return bytes;
}

function novoId(): string {
  return typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : paraBase64(bytesAleatorios(16)).replace(/[^a-zA-Z0-9]/g, '');
}

/** PBKDF2-HMAC-SHA256 da senha com o salt dado. Retorna base64. */
export async function derivarHash(
  senha: string,
  saltBase64: string,
  iteracoes: number = ITERACOES_PBKDF2,
): Promise<string> {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(senha),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: deBase64(saltBase64) as BufferSource,
      iterations: iteracoes,
    },
    material,
    256,
  );
  return paraBase64(new Uint8Array(bits));
}

function iguaisEmTempoConstante(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diferenca = 0;
  for (let i = 0; i < a.length; i++) diferenca |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diferenca === 0;
}

// --- persistência das contas e da sessão ---

function lerUsuarios(storage: Armazenamento): UsuarioSalvo[] {
  try {
    const bruto = storage.getItem(CHAVE_USUARIOS);
    if (!bruto) return [];
    const parsed: unknown = JSON.parse(bruto);
    return Array.isArray(parsed) ? (parsed as UsuarioSalvo[]) : [];
  } catch {
    return [];
  }
}

function salvarUsuarios(storage: Armazenamento, usuarios: UsuarioSalvo[]): void {
  storage.setItem(CHAVE_USUARIOS, JSON.stringify(usuarios));
}

function abrirSessao(storage: Armazenamento, usuarioId: string, agora: Date): void {
  const sessao: SessaoSalva = {
    token: paraBase64(bytesAleatorios(32)),
    usuarioId,
    expiraEm: new Date(agora.getTime() + DURACAO_SESSAO_MS).toISOString(),
  };
  storage.setItem(CHAVE_SESSAO, JSON.stringify(sessao));
}

function publico(u: UsuarioSalvo): UsuarioPublico {
  return { id: u.id, nome: u.nome, email: u.email };
}

/** Já existe alguma conta neste aparelho? (pra tela abrir no modo certo) */
export function temContas(storage: Armazenamento): boolean {
  return lerUsuarios(storage).length > 0;
}

/**
 * Cria a conta (senha só como hash com salt) e já entra logado.
 * E-mail repetido (sem diferenciar maiúsculas) é recusado.
 */
export async function cadastrarConta(
  storage: Armazenamento,
  dados: { nome: string; email: string; senha: string; confirmacao: string },
  agora: Date = new Date(),
): Promise<ResultadoAuth> {
  const erros = validarCadastro(dados);
  if (erros.length > 0) return { ok: false, erros };

  const email = normalizarEmail(dados.email);
  const usuarios = lerUsuarios(storage);
  if (usuarios.some((u) => u.email === email)) {
    return { ok: false, erros: ['Já existe uma conta com esse e-mail. Tenta entrar.'] };
  }

  const salt = paraBase64(bytesAleatorios(16));
  const novo: UsuarioSalvo = {
    id: novoId(),
    nome: dados.nome.trim(),
    email,
    salt,
    hash: await derivarHash(dados.senha, salt),
    iteracoes: ITERACOES_PBKDF2,
    criadoEm: agora.toISOString(),
  };
  salvarUsuarios(storage, [...usuarios, novo]);
  abrirSessao(storage, novo.id, agora);
  return { ok: true, usuario: publico(novo) };
}

/** Login: confere o hash e abre sessão com token novo. Erro sempre genérico. */
export async function entrarNaConta(
  storage: Armazenamento,
  emailBruto: string,
  senha: string,
  agora: Date = new Date(),
): Promise<ResultadoAuth> {
  const email = normalizarEmail(emailBruto);
  const usuario = lerUsuarios(storage).find((u) => u.email === email);
  if (!usuario) {
    // Deriva um hash mesmo assim pra não vazar pelo tempo de resposta
    // que esse e-mail não existe.
    await derivarHash(senha, paraBase64(new Uint8Array(16)));
    return { ok: false, erros: ['E-mail ou senha não conferem.'] };
  }
  const hash = await derivarHash(senha, usuario.salt, usuario.iteracoes);
  if (!iguaisEmTempoConstante(hash, usuario.hash)) {
    return { ok: false, erros: ['E-mail ou senha não conferem.'] };
  }
  abrirSessao(storage, usuario.id, agora);
  return { ok: true, usuario: publico(usuario) };
}

/** Usuário da sessão vigente, ou null (sem sessão / expirada / conta sumiu). */
export function usuarioDaSessao(
  storage: Armazenamento,
  agora: Date = new Date(),
): UsuarioPublico | null {
  try {
    const bruto = storage.getItem(CHAVE_SESSAO);
    if (!bruto) return null;
    const sessao = JSON.parse(bruto) as SessaoSalva;
    if (!sessao.token || new Date(sessao.expiraEm).getTime() <= agora.getTime()) {
      storage.removeItem(CHAVE_SESSAO);
      return null;
    }
    const usuario = lerUsuarios(storage).find((u) => u.id === sessao.usuarioId);
    if (!usuario) {
      storage.removeItem(CHAVE_SESSAO);
      return null;
    }
    return publico(usuario);
  } catch {
    return null;
  }
}

/** Encerra a sessão (os dados da conta continuam guardados pra próxima). */
export function sairDaConta(storage: Armazenamento): void {
  storage.removeItem(CHAVE_SESSAO);
}
