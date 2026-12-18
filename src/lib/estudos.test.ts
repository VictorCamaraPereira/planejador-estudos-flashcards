import { describe, expect, it } from 'vitest';
import {
  EF_INICIAL, aplicarNota, buscarCartoes, criarBaralho,
  criarCartao, diasAtraso, diferencaDias, ehNovo, estaDominado,
  estaVencido, estatisticasBaralho, excluirBaralho, exportarJSON, filaDoDia,
  formatarData, hojeISO, importarJSON, novoEF, planoExemplo, previsao,
  previaIntervalos, retencao, revisar, revisoesNoDia, sequenciaDias,
  somarDias, validarCartao,
} from './estudos';
import type { Cartao, Plano } from './estudos';

const HOJE = '2026-12-18'; // sexta

function cartaoBase(extra: Partial<Cartao> = {}): Cartao {
  return {
    ...criarCartao('b1', 'Pergunta?', 'Resposta.', [], HOJE),
    id: 'c1',
    ...extra,
  };
}

function planoBase(cartoes: Cartao[], extra: Partial<Plano> = {}): Plano {
  return {
    versao: 1,
    baralhos: [{ id: 'b1', nome: 'Matéria', cor: '#ffd54d', criadoEm: HOJE }],
    cartoes,
    revisoes: [],
    metaDiaria: 30,
    novosPorDia: 10,
    ...extra,
  };
}

describe('datas', () => {
  it('hojeISO, somarDias, diferencaDias, formatarData', () => {
    expect(hojeISO(new Date(2026, 11, 18))).toBe(HOJE);
    expect(somarDias(HOJE, 14)).toBe('2027-01-01');
    expect(somarDias('2026-03-01', -1)).toBe('2026-02-28');
    expect(diferencaDias('2026-12-01', HOJE)).toBe(17);
    expect(formatarData(HOJE)).toBe('18/12/2026');
  });
});

describe('SM-2: fator de facilidade', () => {
  it('nota 5 sobe 0,1; nota 4 mantém; nota 3 desce 0,14', () => {
    expect(novoEF(2.5, 5)).toBe(2.6);
    expect(novoEF(2.5, 4)).toBe(2.5);
    expect(novoEF(2.5, 3)).toBe(2.36);
  });
  it('nota 0 derruba forte mas respeita o piso 1,3', () => {
    expect(novoEF(2.5, 0)).toBe(1.7);
    expect(novoEF(1.4, 0)).toBe(1.3);
    expect(novoEF(1.3, 0)).toBe(1.3);
  });
  it('nota fora de 0–5 é limitada no EF', () => {
    expect(novoEF(2.5, 99)).toBe(2.6);
    expect(novoEF(2.5, -3)).toBe(1.7);
  });
});

describe('SM-2: aplicarNota', () => {
  it('cartão novo com nota boa: 1 dia, depois 6, depois intervalo × EF', () => {
    const novo = cartaoBase();
    const r1 = aplicarNota(novo, 4, HOJE);
    expect(r1).toMatchObject({ repeticoes: 1, intervaloDias: 1, vencimento: '2026-12-19' });
    const r2 = aplicarNota({ ...novo, ...r1 }, 4, '2026-12-19');
    expect(r2).toMatchObject({ repeticoes: 2, intervaloDias: 6, vencimento: '2026-12-25' });
    const r3 = aplicarNota({ ...novo, ...r2 }, 4, '2026-12-25');
    expect(r3.intervaloDias).toBe(15); // 6 × 2,5
    expect(r3.repeticoes).toBe(3);
  });
  it('nota 5 acelera mais que nota 3', () => {
    const maduro = cartaoBase({ repeticoes: 3, intervaloDias: 15, facilidade: 2.5 });
    expect(aplicarNota(maduro, 5, HOJE).intervaloDias).toBe(39); // 15 × 2,6
    expect(aplicarNota(maduro, 3, HOJE).intervaloDias).toBe(35); // 15 × 2,36 = 35,4
  });
  it('erro (nota < 3) zera repetições e volta amanhã, mesmo cartão maduro', () => {
    const maduro = cartaoBase({ repeticoes: 6, intervaloDias: 90, facilidade: 2.6 });
    for (const nota of [0, 1, 2]) {
      const r = aplicarNota(maduro, nota, HOJE);
      expect(r.repeticoes).toBe(0);
      expect(r.intervaloDias).toBe(1);
      expect(r.vencimento).toBe('2026-12-19');
    }
  });
  it('intervalo tem teto de 365 dias', () => {
    const velho = cartaoBase({ repeticoes: 10, intervaloDias: 300, facilidade: 2.6 });
    expect(aplicarNota(velho, 5, HOJE).intervaloDias).toBe(365);
  });
  it('nota inválida lança erro', () => {
    expect(() => aplicarNota(cartaoBase(), 6, HOJE)).toThrow();
    expect(() => aplicarNota(cartaoBase(), -1, HOJE)).toThrow();
    expect(() => aplicarNota(cartaoBase(), 3.5, HOJE)).toThrow();
  });
  it('prévia de intervalos bate com aplicarNota', () => {
    const c = cartaoBase({ repeticoes: 2, intervaloDias: 6 });
    const previa = previaIntervalos(c, HOJE);
    for (let nota = 0; nota <= 5; nota++) {
      expect(previa[nota]).toBe(aplicarNota(c, nota, HOJE).intervaloDias);
    }
    expect(previa[0]).toBe(1);
    expect(previa[4]).toBe(15);
  });
});

describe('cartões', () => {
  it('criarCartao nasce vencendo hoje, EF 2,5, tags normalizadas', () => {
    const c = criarCartao('b1', '  P? ', ' R. ', [' SQL ', '', 'Banco'], HOJE);
    expect(c.frente).toBe('P?');
    expect(c.tags).toEqual(['sql', 'banco']);
    expect(c.facilidade).toBe(EF_INICIAL);
    expect(c.vencimento).toBe(HOJE);
    expect(ehNovo(c)).toBe(true);
  });
  it('validarCartao', () => {
    expect(validarCartao('', 'x')).toContain('frente');
    expect(validarCartao('x', ' ')).toContain('verso');
    expect(validarCartao('x', 'y')).toBeNull();
    expect(validarCartao('x'.repeat(501), 'y')).toContain('500');
  });
  it('vencido, atraso e dominado', () => {
    const c = cartaoBase({ vencimento: '2026-12-15' });
    expect(estaVencido(c, HOJE)).toBe(true);
    expect(diasAtraso(c, HOJE)).toBe(3);
    expect(estaVencido(cartaoBase({ vencimento: '2026-12-19' }), HOJE)).toBe(false);
    expect(estaDominado(cartaoBase({ repeticoes: 4, intervaloDias: 21 }))).toBe(true);
    expect(estaDominado(cartaoBase({ repeticoes: 4, intervaloDias: 20 }))).toBe(false);
    expect(estaDominado(cartaoBase({ repeticoes: 3, intervaloDias: 60 }))).toBe(false);
  });
});

describe('revisar (plano imutável + histórico)', () => {
  it('registra revisão, atualiza cartão e não muta o original', () => {
    const plano = planoBase([cartaoBase()]);
    const r = revisar(plano, 'c1', 4, HOJE);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(plano.cartoes[0].totalRevisoes).toBe(0);
    expect(r.valor.cartoes[0].totalRevisoes).toBe(1);
    expect(r.valor.cartoes[0].vencimento).toBe('2026-12-19');
    expect(r.valor.revisoes).toHaveLength(1);
    expect(r.valor.revisoes[0]).toMatchObject({ cartaoId: 'c1', em: HOJE, nota: 4, intervaloResultante: 1 });
  });
  it('erro conta totalErros', () => {
    const r = revisar(planoBase([cartaoBase()]), 'c1', 1, HOJE);
    if (r.ok) {
      expect(r.valor.cartoes[0].totalErros).toBe(1);
      expect(r.valor.cartoes[0].repeticoes).toBe(0);
    }
  });
  it('cartão inexistente e nota inválida falham sem quebrar', () => {
    expect(revisar(planoBase([]), 'nada', 4, HOJE).ok).toBe(false);
    expect(revisar(planoBase([cartaoBase()]), 'c1', 9, HOJE).ok).toBe(false);
  });
});

describe('fila do dia', () => {
  it('vencidos mais atrasados primeiro, novos depois', () => {
    const cartoes = [
      cartaoBase({ id: 'novo1', totalRevisoes: 0, vencimento: HOJE, criadoEm: '2026-12-18T10:00:00Z' }),
      cartaoBase({ id: 'atrasado1', totalRevisoes: 2, vencimento: '2026-12-17' }),
      cartaoBase({ id: 'atrasado5', totalRevisoes: 2, vencimento: '2026-12-13' }),
      cartaoBase({ id: 'futuro', totalRevisoes: 2, vencimento: '2026-12-25' }),
    ];
    const fila = filaDoDia(planoBase(cartoes), HOJE).map((c) => c.id);
    expect(fila).toEqual(['atrasado5', 'atrasado1', 'novo1']);
  });
  it('respeita meta diária e limite de novos', () => {
    const novos = Array.from({ length: 20 }, (_, i) =>
      cartaoBase({ id: `n${i}`, totalRevisoes: 0, vencimento: HOJE, criadoEm: `2026-12-18T10:${String(i).padStart(2, '0')}:00Z` }),
    );
    const plano = planoBase(novos, { metaDiaria: 30, novosPorDia: 5 });
    expect(filaDoDia(plano, HOJE)).toHaveLength(5);
    const planoMeta = planoBase(novos, { metaDiaria: 3, novosPorDia: 10 });
    expect(filaDoDia(planoMeta, HOJE)).toHaveLength(3);
  });
  it('cartão já revisado hoje sai da fila', () => {
    const plano = planoBase(
      [cartaoBase({ id: 'c1', totalRevisoes: 1, vencimento: HOJE })],
      { revisoes: [{ id: 'r1', cartaoId: 'c1', em: HOJE, nota: 1, intervaloResultante: 1 }] },
    );
    expect(filaDoDia(plano, HOJE)).toHaveLength(0);
  });
  it('restringe por baralho', () => {
    const plano = planoBase([
      cartaoBase({ id: 'a', baralhoId: 'b1', vencimento: HOJE }),
      cartaoBase({ id: 'b', baralhoId: 'b2', vencimento: HOJE }),
    ]);
    plano.baralhos.push({ id: 'b2', nome: 'Outra', cor: '#8ecae6', criadoEm: HOJE });
    expect(filaDoDia(plano, HOJE, 'b2').map((c) => c.id)).toEqual(['b']);
  });
});

describe('planejador: previsão, sequência, retenção', () => {
  it('previsão de 7 dias conta vencimentos (hoje inclui atrasados)', () => {
    const plano = planoBase([
      cartaoBase({ id: 'a', vencimento: '2026-12-10', totalRevisoes: 2 }), // atrasado → hoje
      cartaoBase({ id: 'b', vencimento: HOJE, totalRevisoes: 0 }),
      cartaoBase({ id: 'c', vencimento: '2026-12-20', totalRevisoes: 2 }),
      cartaoBase({ id: 'd', vencimento: '2026-12-20', totalRevisoes: 2 }),
      cartaoBase({ id: 'e', vencimento: '2027-01-10', totalRevisoes: 2 }),
    ]);
    const prev = previsao(plano, 7, HOJE);
    expect(prev).toHaveLength(7);
    expect(prev[0]).toMatchObject({ data: HOJE, vencem: 2, novos: 1 });
    expect(prev[2]).toMatchObject({ data: '2026-12-20', vencem: 2 });
    expect(prev.reduce((s, d) => s + d.vencem, 0)).toBe(4);
  });
  it('sequência de dias com revisão', () => {
    const rev = (em: string) => ({ id: em, cartaoId: 'c1', em, nota: 4, intervaloResultante: 1 });
    expect(sequenciaDias([], HOJE)).toBe(0);
    expect(sequenciaDias([rev(HOJE)], HOJE)).toBe(1);
    expect(sequenciaDias([rev('2026-12-17')], HOJE)).toBe(1); // ontem ainda conta
    expect(sequenciaDias([rev('2026-12-16')], HOJE)).toBe(0); // quebrou
    expect(sequenciaDias([rev(HOJE), rev('2026-12-17'), rev('2026-12-16'), rev('2026-12-14')], HOJE)).toBe(3);
  });
  it('retenção e revisões no dia', () => {
    const revs = [
      { id: '1', cartaoId: 'c1', em: HOJE, nota: 5, intervaloResultante: 1 },
      { id: '2', cartaoId: 'c1', em: HOJE, nota: 2, intervaloResultante: 1 },
      { id: '3', cartaoId: 'c1', em: '2026-12-17', nota: 4, intervaloResultante: 6 },
      { id: '4', cartaoId: 'c1', em: '2026-12-17', nota: 3, intervaloResultante: 6 },
    ];
    expect(retencao(revs)).toBe(75);
    expect(retencao([])).toBeNull();
    expect(revisoesNoDia(revs, HOJE)).toBe(2);
  });
});

describe('baralhos, estatísticas e busca', () => {
  it('estatísticas do baralho', () => {
    const plano = planoBase([
      cartaoBase({ id: 'a', totalRevisoes: 0, vencimento: HOJE }),
      cartaoBase({ id: 'b', totalRevisoes: 5, repeticoes: 5, intervaloDias: 40, vencimento: '2027-01-20' }),
      cartaoBase({ id: 'c', totalRevisoes: 2, repeticoes: 2, intervaloDias: 6, vencimento: HOJE }),
    ]);
    expect(estatisticasBaralho(plano, 'b1', HOJE)).toEqual({
      total: 3, vencidosHoje: 2, novos: 1, dominados: 1, aprendendo: 1,
    });
  });
  it('excluir baralho leva cartões e revisões junto', () => {
    const plano = planoBase([cartaoBase()], {
      revisoes: [{ id: 'r1', cartaoId: 'c1', em: HOJE, nota: 4, intervaloResultante: 1 }],
    });
    const depois = excluirBaralho(plano, 'b1');
    expect(depois.baralhos).toHaveLength(0);
    expect(depois.cartoes).toHaveLength(0);
    expect(depois.revisoes).toHaveLength(0);
  });
  it('busca ignora acento e acha por tag', () => {
    const plano = planoBase([
      cartaoBase({ id: 'a', frente: 'O que é criptografia?', tags: ['segurança'] }),
      cartaoBase({ id: 'b', frente: 'Capital da França?', verso: 'Paris', tags: ['geo'] }),
    ]);
    expect(buscarCartoes(plano, 'criptografia').map((c) => c.id)).toEqual(['a']);
    expect(buscarCartoes(plano, 'SEGURANCA').map((c) => c.id)).toEqual(['a']);
    expect(buscarCartoes(plano, 'paris').map((c) => c.id)).toEqual(['b']);
    expect(buscarCartoes(plano, 'nada-a-ver')).toHaveLength(0);
  });
  it('criarBaralho gira as cores do adesivo', () => {
    expect(criarBaralho('A', 0).cor).not.toBe(criarBaralho('B', 1).cor);
    expect(criarBaralho(' A ', 0).nome).toBe('A');
  });
});

describe('backup JSON', () => {
  it('ida e volta preserva o plano', () => {
    const original = planoExemplo(HOJE);
    const r = importarJSON(exportarJSON(original));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.valor.cartoes).toHaveLength(original.cartoes.length);
      expect(r.valor.baralhos).toHaveLength(2);
      expect(r.valor.metaDiaria).toBe(30);
    }
  });
  it('rejeita lixo e cartão órfão', () => {
    expect(importarJSON('{quebrado').ok).toBe(false);
    expect(importarJSON('{"baralhos":[]}').ok).toBe(false);
    const orfao = JSON.stringify({
      versao: 1, baralhos: [], revisoes: [],
      cartoes: [{ ...cartaoBase(), baralhoId: 'fantasma' }],
    });
    expect(importarJSON(orfao).ok).toBe(false);
  });
});

describe('plano de exemplo', () => {
  it('vem com 2 baralhos, fila pra hoje e histórico', () => {
    const ex = planoExemplo(HOJE);
    expect(ex.baralhos).toHaveLength(2);
    expect(ex.cartoes.length).toBeGreaterThanOrEqual(8);
    expect(filaDoDia(ex, HOJE).length).toBeGreaterThan(0);
    expect(sequenciaDias(ex.revisoes, HOJE)).toBeGreaterThanOrEqual(1);
  });
});

describe('importação estrita (backup corrompido não quebra a tela)', () => {
  it('rejeita tags como string, vencimento lixo e meta negativa', () => {
    const base = JSON.parse(exportarJSON(planoExemplo(HOJE)));
    const tagsLixo = structuredClone(base); tagsLixo.cartoes[0].tags = 'web';
    expect(importarJSON(JSON.stringify(tagsLixo)).ok).toBe(false);
    const dataLixo = structuredClone(base); dataLixo.cartoes[0].vencimento = '2026-02-31';
    expect(importarJSON(JSON.stringify(dataLixo)).ok).toBe(false);
    const metaLixo = structuredClone(base); metaLixo.metaDiaria = -5;
    expect(importarJSON(JSON.stringify(metaLixo)).ok).toBe(false);
    const notaLixo = structuredClone(base);
    notaLixo.revisoes = [{ id: 'r1', cartaoId: base.cartoes[0].id, em: HOJE, nota: 99, intervaloResultante: 1 }];
    expect(importarJSON(JSON.stringify(notaLixo)).ok).toBe(false);
    const revisaoOrfa = structuredClone(base);
    revisaoOrfa.revisoes = [{ id: 'r1', cartaoId: 'fantasma', em: HOJE, nota: 4, intervaloResultante: 1 }];
    expect(importarJSON(JSON.stringify(revisaoOrfa)).ok).toBe(false);
  });
  it('criarBaralho com índice negativo ainda tem cor', () => {
    expect(criarBaralho('Matéria', -1).cor).toBeTruthy();
  });
});
