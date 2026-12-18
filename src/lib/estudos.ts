// Domínio do planejador: SM-2 simplificado e regras puras (sem React,
// sem localStorage) — tudo testável em estudos.test.ts.
//
// SM-2 (SuperMemo 2), versão simplificada:
// - Cada cartão tem repetições (acertos seguidos), intervalo em dias e
//   fator de facilidade EF (começa 2,5, mínimo 1,3).
// - Nota 0–2 (errou / quase): repetições zeram, intervalo volta pra 1 dia.
// - Nota 3–5 (lembrou): 1ª vez → 1 dia; 2ª → 6 dias; depois
//   intervalo anterior × EF (arredondado).
// - EF é ajustado a cada revisão: EF' = EF + (0,1 − (5−nota)·(0,08+(5−nota)·0,02)),
//   nunca abaixo de 1,3.

export interface Baralho {
  id: string;
  nome: string;
  cor: string; // cor do adesivo
  criadoEm: string;
}

export interface Cartao {
  id: string;
  baralhoId: string;
  frente: string;
  verso: string;
  tags: string[];
  repeticoes: number;
  intervaloDias: number;
  facilidade: number; // EF
  vencimento: string; // ISO AAAA-MM-DD
  criadoEm: string;
  totalRevisoes: number;
  totalErros: number;
}

export interface Revisao {
  id: string;
  cartaoId: string;
  em: string; // ISO AAAA-MM-DD
  nota: number; // 0–5
  intervaloResultante: number;
}

export interface Plano {
  versao: 1;
  baralhos: Baralho[];
  cartoes: Cartao[];
  revisoes: Revisao[];
  metaDiaria: number; // cartões por dia
  novosPorDia: number;
}

export const CORES_ADESIVO = ['#ffd54d', '#8ecae6', '#ffb4a2', '#b7e4c7', '#e7c6ff', '#ffc8dd'] as const;
export const EF_INICIAL = 2.5;
export const EF_MINIMO = 1.3;
export const INTERVALO_MAXIMO_DIAS = 365;

export function novoId(): string {
  const c = globalThis.crypto;
  if (c && 'randomUUID' in c) return c.randomUUID();
  return 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

// --- Datas locais AAAA-MM-DD ---

export function hojeISO(agora = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${agora.getFullYear()}-${pad(agora.getMonth() + 1)}-${pad(agora.getDate())}`;
}

export function somarDias(iso: string, dias: number): string {
  const [ano, mes, dia] = iso.split('-').map(Number);
  return hojeISO(new Date(ano, mes - 1, dia + dias));
}

export function diferencaDias(de: string, ate: string): number {
  const ms = (iso: string) => {
    const [ano, mes, dia] = iso.split('-').map(Number);
    return Date.UTC(ano, mes - 1, dia);
  };
  return Math.round((ms(ate) - ms(de)) / 86_400_000);
}

export function formatarData(iso: string): string {
  const [ano, mes, dia] = iso.slice(0, 10).split('-');
  return `${dia}/${mes}/${ano}`;
}

const DIAS_SEMANA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
export function diaSemana(iso: string): string {
  const [ano, mes, dia] = iso.split('-').map(Number);
  return DIAS_SEMANA[new Date(ano, mes - 1, dia).getDay()];
}

// --- SM-2 ---

export function novoEF(efAtual: number, nota: number): number {
  const q = Math.max(0, Math.min(5, nota));
  const ajustado = efAtual + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
  return Math.max(EF_MINIMO, Math.round(ajustado * 100) / 100);
}

export interface ResultadoRevisao {
  repeticoes: number;
  intervaloDias: number;
  facilidade: number;
  vencimento: string;
}

/** Aplica uma nota (0–5) a um cartão e devolve o novo agendamento. */
export function aplicarNota(
  cartao: Pick<Cartao, 'repeticoes' | 'intervaloDias' | 'facilidade'>,
  nota: number,
  hoje = hojeISO(),
): ResultadoRevisao {
  if (!Number.isInteger(nota) || nota < 0 || nota > 5) {
    throw new Error('Nota deve ser um inteiro de 0 a 5.');
  }
  const facilidade = novoEF(cartao.facilidade, nota);
  if (nota < 3) {
    return { repeticoes: 0, intervaloDias: 1, facilidade, vencimento: somarDias(hoje, 1) };
  }
  const repeticoes = cartao.repeticoes + 1;
  let intervalo: number;
  if (repeticoes === 1) intervalo = 1;
  else if (repeticoes === 2) intervalo = 6;
  else intervalo = Math.round(cartao.intervaloDias * facilidade);
  intervalo = Math.max(1, Math.min(INTERVALO_MAXIMO_DIAS, intervalo));
  return { repeticoes, intervaloDias: intervalo, facilidade, vencimento: somarDias(hoje, intervalo) };
}

/** Prévia dos intervalos de cada botão de nota, pra UI mostrar "em X dias". */
export function previaIntervalos(
  cartao: Pick<Cartao, 'repeticoes' | 'intervaloDias' | 'facilidade'>,
  hoje = hojeISO(),
): Record<number, number> {
  const previa: Record<number, number> = {};
  for (let nota = 0; nota <= 5; nota++) {
    previa[nota] = aplicarNota(cartao, nota, hoje).intervaloDias;
  }
  return previa;
}

export const ROTULOS_NOTA: Record<number, string> = {
  0: 'Errei feio',
  1: 'Errei',
  2: 'Quase',
  3: 'Lembrei com esforço',
  4: 'Lembrei bem',
  5: 'Fácil demais',
};

// --- Cartões e baralhos ---

export function criarBaralho(nome: string, indiceCor = 0): Baralho {
  return {
    id: novoId(),
    nome: nome.trim(),
    cor: CORES_ADESIVO[((indiceCor % CORES_ADESIVO.length) + CORES_ADESIVO.length) % CORES_ADESIVO.length],
    criadoEm: new Date().toISOString(),
  };
}

export function criarCartao(
  baralhoId: string,
  frente: string,
  verso: string,
  tags: string[] = [],
  hoje = hojeISO(),
): Cartao {
  return {
    id: novoId(),
    baralhoId,
    frente: frente.trim(),
    verso: verso.trim(),
    tags: tags.map((t) => t.trim().toLowerCase()).filter(Boolean),
    repeticoes: 0,
    intervaloDias: 0,
    facilidade: EF_INICIAL,
    vencimento: hoje, // cartão novo já entra na fila de hoje
    criadoEm: new Date().toISOString(),
    totalRevisoes: 0,
    totalErros: 0,
  };
}

export function validarCartao(frente: string, verso: string): string | null {
  if (!frente.trim()) return 'A frente do cartão (pergunta) é obrigatória.';
  if (!verso.trim()) return 'O verso do cartão (resposta) é obrigatório.';
  if (frente.trim().length > 500) return 'Frente longa demais (máx. 500 caracteres).';
  if (verso.trim().length > 2000) return 'Verso longo demais (máx. 2000 caracteres).';
  return null;
}

export function ehNovo(c: Cartao): boolean {
  return c.totalRevisoes === 0;
}

export function estaVencido(c: Cartao, hoje = hojeISO()): boolean {
  return diferencaDias(c.vencimento, hoje) >= 0;
}

export function diasAtraso(c: Cartao, hoje = hojeISO()): number {
  return Math.max(0, diferencaDias(c.vencimento, hoje));
}

/** "Dominado": intervalo longo e várias repetições seguidas. */
export function estaDominado(c: Cartao): boolean {
  return c.repeticoes >= 4 && c.intervaloDias >= 21;
}

export type Resultado<T> = { ok: true; valor: T } | { ok: false; erro: string };

export function revisar(plano: Plano, cartaoId: string, nota: number, hoje = hojeISO()): Resultado<Plano> {
  const cartao = plano.cartoes.find((c) => c.id === cartaoId);
  if (!cartao) return { ok: false, erro: 'Cartão não encontrado.' };
  let agendamento: ResultadoRevisao;
  try {
    agendamento = aplicarNota(cartao, nota, hoje);
  } catch (e) {
    return { ok: false, erro: e instanceof Error ? e.message : 'Nota inválida.' };
  }
  const atualizado: Cartao = {
    ...cartao,
    ...agendamento,
    totalRevisoes: cartao.totalRevisoes + 1,
    totalErros: cartao.totalErros + (nota < 3 ? 1 : 0),
  };
  const revisao: Revisao = {
    id: novoId(), cartaoId, em: hoje, nota,
    intervaloResultante: agendamento.intervaloDias,
  };
  return {
    ok: true,
    valor: {
      ...plano,
      cartoes: plano.cartoes.map((c) => (c.id === cartaoId ? atualizado : c)),
      revisoes: [...plano.revisoes, revisao],
    },
  };
}

export function excluirBaralho(plano: Plano, baralhoId: string): Plano {
  const idsCartoes = new Set(plano.cartoes.filter((c) => c.baralhoId === baralhoId).map((c) => c.id));
  return {
    ...plano,
    baralhos: plano.baralhos.filter((b) => b.id !== baralhoId),
    cartoes: plano.cartoes.filter((c) => c.baralhoId !== baralhoId),
    revisoes: plano.revisoes.filter((r) => !idsCartoes.has(r.cartaoId)),
  };
}

// --- Fila do dia e planejador ---

/**
 * Monta a sessão: vencidos (mais atrasados primeiro) até a meta diária,
 * completando com cartões novos até o limite de novos por dia.
 * `baralhoId` opcional restringe a um baralho.
 */
export function filaDoDia(plano: Plano, hoje = hojeISO(), baralhoId?: string): Cartao[] {
  const escopo = baralhoId ? plano.cartoes.filter((c) => c.baralhoId === baralhoId) : plano.cartoes;
  const revisadosHoje = new Set(plano.revisoes.filter((r) => r.em === hoje).map((r) => r.cartaoId));
  const pendentes = escopo.filter((c) => !revisadosHoje.has(c.id) && estaVencido(c, hoje));
  const vencidos = pendentes
    .filter((c) => !ehNovo(c))
    .sort((a, b) => diasAtraso(b, hoje) - diasAtraso(a, hoje) || a.vencimento.localeCompare(b.vencimento));
  const novos = pendentes
    .filter(ehNovo)
    .sort((a, b) => a.criadoEm.localeCompare(b.criadoEm))
    .slice(0, Math.max(0, plano.novosPorDia));
  return [...vencidos, ...novos].slice(0, Math.max(1, plano.metaDiaria));
}

export interface DiaPrevisao {
  data: string;
  diaSemana: string;
  vencem: number;
  novos: number;
}

/** Quantos cartões vencem em cada um dos próximos `dias` dias (hoje incluso). */
export function previsao(plano: Plano, dias = 7, hoje = hojeISO()): DiaPrevisao[] {
  const resultado: DiaPrevisao[] = [];
  for (let i = 0; i < dias; i++) {
    const data = somarDias(hoje, i);
    const doDia = plano.cartoes.filter((c) =>
      i === 0 ? estaVencido(c, hoje) : c.vencimento === data,
    );
    resultado.push({
      data,
      diaSemana: diaSemana(data),
      vencem: doDia.length,
      novos: doDia.filter(ehNovo).length,
    });
  }
  return resultado;
}

/** Dias seguidos com pelo menos uma revisão, contando até hoje (ou ontem). */
export function sequenciaDias(revisoes: Revisao[], hoje = hojeISO()): number {
  const dias = new Set(revisoes.map((r) => r.em));
  let cursor = hoje;
  if (!dias.has(cursor)) {
    cursor = somarDias(hoje, -1);
    if (!dias.has(cursor)) return 0;
  }
  let sequencia = 0;
  while (dias.has(cursor)) {
    sequencia++;
    cursor = somarDias(cursor, -1);
  }
  return sequencia;
}

export function revisoesNoDia(revisoes: Revisao[], dia: string): number {
  return revisoes.filter((r) => r.em === dia).length;
}

/** Retenção: % de revisões com nota ≥ 3 (lembrou). Null sem revisões. */
export function retencao(revisoes: Revisao[]): number | null {
  if (revisoes.length === 0) return null;
  const lembradas = revisoes.filter((r) => r.nota >= 3).length;
  return Math.round((lembradas / revisoes.length) * 100);
}

export interface EstatisticasBaralho {
  total: number;
  vencidosHoje: number;
  novos: number;
  dominados: number;
  aprendendo: number;
}

export function estatisticasBaralho(plano: Plano, baralhoId: string, hoje = hojeISO()): EstatisticasBaralho {
  const cartoes = plano.cartoes.filter((c) => c.baralhoId === baralhoId);
  return {
    total: cartoes.length,
    vencidosHoje: cartoes.filter((c) => estaVencido(c, hoje)).length,
    novos: cartoes.filter(ehNovo).length,
    dominados: cartoes.filter(estaDominado).length,
    aprendendo: cartoes.filter((c) => !ehNovo(c) && !estaDominado(c)).length,
  };
}

export function buscarCartoes(plano: Plano, termo: string, baralhoId?: string): Cartao[] {
  const busca = termo.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  return plano.cartoes.filter((c) => {
    if (baralhoId && c.baralhoId !== baralhoId) return false;
    if (!busca) return true;
    const texto = `${c.frente} ${c.verso} ${c.tags.join(' ')}`
      .normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    return texto.includes(busca);
  });
}

// --- Backup ---

export function exportarJSON(plano: Plano): string {
  return JSON.stringify(plano, null, 2);
}

export function importarJSON(texto: string): Resultado<Plano> {
  let dados: unknown;
  try {
    dados = JSON.parse(texto);
  } catch {
    return { ok: false, erro: 'Arquivo não é um JSON válido.' };
  }
  if (typeof dados !== 'object' || dados === null) {
    return { ok: false, erro: 'Backup em formato desconhecido.' };
  }
  const obj = dados as Partial<Plano>;
  if (!Array.isArray(obj.baralhos) || !Array.isArray(obj.cartoes) || !Array.isArray(obj.revisoes)) {
    return { ok: false, erro: 'Backup sem baralhos/cartões/revisões.' };
  }
  // Validação estrita: backup editado/corrompido não pode entrar e quebrar
  // a tela depois (ex.: tags como string derrubava a busca com TypeError).
  const dataReal = (iso: unknown): iso is string => {
    if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
    const [ano, mes, dia] = iso.split('-').map(Number);
    const d = new Date(Date.UTC(ano, mes - 1, dia));
    return d.getUTCFullYear() === ano && d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia;
  };
  const inteiroNaoNegativo = (n: unknown): n is number =>
    typeof n === 'number' && Number.isInteger(n) && n >= 0;
  const idsBaralhos = new Set<string>();
  for (const b of obj.baralhos) {
    if (!b || typeof b.id !== 'string' || !b.id || idsBaralhos.has(b.id)
      || typeof b.nome !== 'string' || !b.nome.trim()
      || typeof b.cor !== 'string' || typeof b.criadoEm !== 'string') {
      return { ok: false, erro: 'Baralho inválido no backup.' };
    }
    idsBaralhos.add(b.id);
  }
  const idsCartoes = new Set<string>();
  for (const c of obj.cartoes) {
    if (!c || typeof c.id !== 'string' || !c.id || idsCartoes.has(c.id)
      || !idsBaralhos.has(c.baralhoId)
      || typeof c.frente !== 'string' || typeof c.verso !== 'string'
      || validarCartao(c.frente, c.verso)
      || !Array.isArray(c.tags) || !c.tags.every((t) => typeof t === 'string')
      || !inteiroNaoNegativo(c.repeticoes) || !inteiroNaoNegativo(c.intervaloDias)
      || !inteiroNaoNegativo(c.totalRevisoes) || !inteiroNaoNegativo(c.totalErros)
      || !dataReal(c.vencimento) || typeof c.criadoEm !== 'string') {
      return { ok: false, erro: 'Cartão inválido no backup.' };
    }
    if (typeof c.facilidade !== 'number' || !Number.isFinite(c.facilidade) || c.facilidade < EF_MINIMO) {
      return { ok: false, erro: 'Cartão com fator de facilidade inválido no backup.' };
    }
    idsCartoes.add(c.id);
  }
  for (const r of obj.revisoes) {
    if (!r || typeof r.id !== 'string' || !idsCartoes.has(r.cartaoId)
      || !dataReal(r.em) || !Number.isInteger(r.nota) || r.nota < 0 || r.nota > 5
      || !inteiroNaoNegativo(r.intervaloResultante)) {
      return { ok: false, erro: 'Revisão inválida no backup.' };
    }
  }
  if ((obj.metaDiaria !== undefined && (!Number.isInteger(obj.metaDiaria) || obj.metaDiaria < 1))
    || (obj.novosPorDia !== undefined && !inteiroNaoNegativo(obj.novosPorDia))) {
    return { ok: false, erro: 'Meta diária inválida no backup.' };
  }
  return {
    ok: true,
    valor: {
      versao: 1,
      baralhos: obj.baralhos,
      cartoes: obj.cartoes,
      revisoes: obj.revisoes,
      metaDiaria: obj.metaDiaria ?? 30,
      novosPorDia: obj.novosPorDia ?? 10,
    },
  };
}

// --- Exemplo da primeira abertura (fictício) ---

export function planoExemplo(hoje = hojeISO()): Plano {
  const seguranca = criarBaralho('Segurança da informação', 0);
  const redes = criarBaralho('Redes', 1);
  const perguntas: Array<[Baralho, string, string, string[]]> = [
    [seguranca, 'O que é SSRF?', 'Server-Side Request Forgery: o atacante faz o servidor requisitar endereços internos (ex.: 169.254.169.254) em nome dele.', ['web', 'owasp']],
    [seguranca, 'Diferença entre autenticação e autorização?', 'Autenticação = quem você é. Autorização = o que você pode fazer depois de entrar.', ['conceitos']],
    [seguranca, 'O que um hash de senha precisa ter além de ser forte?', 'Salt único por usuário e custo computacional (bcrypt/argon2) pra inviabilizar força bruta offline.', ['cripto']],
    [seguranca, 'Pra que serve o princípio do menor privilégio?', 'Cada usuário/processo só acessa o mínimo necessário — limita o estrago se algo for comprometido.', ['conceitos']],
    [redes, 'Portas padrão: HTTP, HTTPS, SSH, DNS?', '80, 443, 22 e 53 (UDP/TCP).', ['portas']],
    [redes, 'TCP x UDP em uma frase?', 'TCP garante entrega e ordem (com custo); UDP manda e torce (rápido, sem garantia).', ['transporte']],
    [redes, 'O que o DNS faz?', 'Traduz nome (exemplo.com) em IP, consultando resolvedor → raiz → TLD → autoritativo.', ['dns']],
    [redes, 'O que é um IP privado?', 'Faixas não roteáveis na internet: 10/8, 172.16/12 e 192.168/16 — só valem dentro da rede local.', ['ip']],
  ];
  const cartoes = perguntas.map(([baralho, frente, verso, tags]) =>
    criarCartao(baralho.id, frente, verso, tags, hoje),
  );
  // Deixa a fila interessante: dois já revisados antes, um vencido ontem.
  cartoes[0] = { ...cartoes[0], repeticoes: 2, intervaloDias: 6, totalRevisoes: 2, vencimento: somarDias(hoje, -1) };
  cartoes[4] = { ...cartoes[4], repeticoes: 1, intervaloDias: 1, totalRevisoes: 1, vencimento: hoje };
  cartoes[5] = { ...cartoes[5], repeticoes: 3, intervaloDias: 15, totalRevisoes: 4, totalErros: 1, vencimento: somarDias(hoje, 3) };
  const revisoes: Revisao[] = [
    { id: novoId(), cartaoId: cartoes[0].id, em: somarDias(hoje, -7), nota: 4, intervaloResultante: 6 },
    { id: novoId(), cartaoId: cartoes[4].id, em: somarDias(hoje, -1), nota: 5, intervaloResultante: 1 },
    { id: novoId(), cartaoId: cartoes[5].id, em: somarDias(hoje, -12), nota: 3, intervaloResultante: 15 },
  ];
  return {
    versao: 1,
    baralhos: [seguranca, redes],
    cartoes,
    revisoes,
    metaDiaria: 30,
    novosPorDia: 10,
  };
}
