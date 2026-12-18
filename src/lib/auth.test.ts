import { describe, expect, it } from 'vitest';
import {
  cadastrarConta, chaveDadosDoUsuario, derivarHash, entrarNaConta,
  sairDaConta, temContas, usuarioDaSessao, validarCadastro,
  type Armazenamento,
} from './auth';

// localStorage de mentirinha, em memória — cada teste começa do zero.
function storageFake(): Armazenamento & { mapa: Map<string, string> } {
  const mapa = new Map<string, string>();
  return {
    mapa,
    getItem: (chave) => mapa.get(chave) ?? null,
    setItem: (chave, valor) => { mapa.set(chave, valor); },
    removeItem: (chave) => { mapa.delete(chave); },
  };
}

const ANA = { nome: 'Ana Exemplo', email: 'ana@exemplo.com', senha: 'senha-da-ana', confirmacao: 'senha-da-ana' };
const BIA = { nome: 'Bia Exemplo', email: 'bia@exemplo.com', senha: 'senha-da-bia', confirmacao: 'senha-da-bia' };

describe('cadastro e login (conta local)', () => {
  it('cria a conta, já entra logado e a sessão sobrevive à releitura', async () => {
    const storage = storageFake();
    expect(temContas(storage)).toBe(false);
    const resultado = await cadastrarConta(storage, ANA);
    expect(resultado.ok).toBe(true);
    if (!resultado.ok) return;
    expect(resultado.usuario.nome).toBe('Ana Exemplo');
    expect(resultado.usuario.email).toBe('ana@exemplo.com');
    expect(temContas(storage)).toBe(true);
    expect(usuarioDaSessao(storage)?.id).toBe(resultado.usuario.id);
  });

  it('nunca guarda a senha em texto puro — só hash PBKDF2 com salt', async () => {
    const storage = storageFake();
    await cadastrarConta(storage, ANA);
    const tudo = [...storage.mapa.values()].join('\n');
    expect(tudo).not.toContain('senha-da-ana');
    const usuarios = JSON.parse([...storage.mapa.entries()].find(([k]) => k.includes('usuarios'))![1]);
    expect(usuarios[0].salt).toBeTruthy();
    expect(usuarios[0].hash).toBeTruthy();
    expect(usuarios[0].hash).not.toBe('senha-da-ana');
    expect(usuarios[0].iteracoes).toBeGreaterThanOrEqual(100_000);
    // o hash confere com a senha certa e não com outra
    expect(await derivarHash('senha-da-ana', usuarios[0].salt, usuarios[0].iteracoes)).toBe(usuarios[0].hash);
    expect(await derivarHash('senha-errada', usuarios[0].salt, usuarios[0].iteracoes)).not.toBe(usuarios[0].hash);
  });

  it('mesma senha em contas diferentes gera salt e hash diferentes', async () => {
    const storage = storageFake();
    await cadastrarConta(storage, { ...ANA, senha: 'mesma-senha', confirmacao: 'mesma-senha' });
    await cadastrarConta(storage, { ...BIA, senha: 'mesma-senha', confirmacao: 'mesma-senha' });
    const usuarios = JSON.parse([...storage.mapa.entries()].find(([k]) => k.includes('usuarios'))![1]);
    expect(usuarios[0].salt).not.toBe(usuarios[1].salt);
    expect(usuarios[0].hash).not.toBe(usuarios[1].hash);
  });

  it('recusa e-mail repetido, mesmo com maiúsculas diferentes', async () => {
    const storage = storageFake();
    await cadastrarConta(storage, ANA);
    const repetido = await cadastrarConta(storage, { ...ANA, email: 'ANA@exemplo.com' });
    expect(repetido.ok).toBe(false);
    if (!repetido.ok) expect(repetido.erros.join(' ')).toMatch(/já existe/i);
  });

  it('valida nome, e-mail, senha curta e confirmação divergente', () => {
    const erros = validarCadastro({ nome: 'A', email: 'sem-arroba', senha: '123', confirmacao: '456' });
    expect(erros.length).toBe(4);
    expect(validarCadastro(ANA)).toEqual([]);
  });

  it('login com senha certa entra; errada ou e-mail inexistente, não', async () => {
    const storage = storageFake();
    await cadastrarConta(storage, ANA);
    sairDaConta(storage);
    expect(usuarioDaSessao(storage)).toBeNull();

    const errada = await entrarNaConta(storage, 'ana@exemplo.com', 'senha-errada');
    expect(errada.ok).toBe(false);
    expect(usuarioDaSessao(storage)).toBeNull();

    const inexistente = await entrarNaConta(storage, 'ninguem@exemplo.com', 'senha-da-ana');
    expect(inexistente.ok).toBe(false);
    // erro genérico idêntico nos dois casos (não revela se o e-mail existe)
    if (!errada.ok && !inexistente.ok) expect(errada.erros).toEqual(inexistente.erros);

    const certa = await entrarNaConta(storage, '  Ana@Exemplo.com ', 'senha-da-ana');
    expect(certa.ok).toBe(true);
    expect(usuarioDaSessao(storage)?.email).toBe('ana@exemplo.com');
  });

  it('sessão expira: depois de 7 dias pede login de novo', async () => {
    const storage = storageFake();
    const inicio = new Date('2026-12-18T12:00:00Z');
    await cadastrarConta(storage, ANA, inicio);
    const seisDias = new Date(inicio.getTime() + 6 * 24 * 60 * 60 * 1000);
    const oitoDias = new Date(inicio.getTime() + 8 * 24 * 60 * 60 * 1000);
    expect(usuarioDaSessao(storage, seisDias)).not.toBeNull();
    expect(usuarioDaSessao(storage, oitoDias)).toBeNull();
    // sessão expirada é removida, não fica pendurada
    expect(usuarioDaSessao(storage, inicio)).toBeNull();
  });

  it('sair encerra a sessão mas não apaga a conta', async () => {
    const storage = storageFake();
    await cadastrarConta(storage, ANA);
    sairDaConta(storage);
    expect(usuarioDaSessao(storage)).toBeNull();
    const deNovo = await entrarNaConta(storage, ANA.email, ANA.senha);
    expect(deNovo.ok).toBe(true);
  });
});

describe('isolamento de dados por usuário', () => {
  it('cada conta tem sua própria chave de dados', async () => {
    const storage = storageFake();
    const ana = await cadastrarConta(storage, ANA);
    const bia = await cadastrarConta(storage, BIA);
    if (!ana.ok || !bia.ok) throw new Error('cadastro falhou');
    const chaveAna = chaveDadosDoUsuario('dados-do-app', ana.usuario.id);
    const chaveBia = chaveDadosDoUsuario('dados-do-app', bia.usuario.id);
    expect(chaveAna).not.toBe(chaveBia);
    expect(chaveAna).toContain(ana.usuario.id);
    expect(chaveBia).toContain(bia.usuario.id);
  });

  it('o que uma conta salva a outra não enxerga (e vice-versa)', async () => {
    const storage = storageFake();
    const ana = await cadastrarConta(storage, ANA);
    if (!ana.ok) throw new Error('cadastro falhou');
    // Ana usa o app e salva os dados dela
    storage.setItem(chaveDadosDoUsuario('dados-do-app', ana.usuario.id), '{"dono":"ana"}');
    sairDaConta(storage);

    // Bia cria conta no mesmo aparelho: a chave dela nasce vazia
    const bia = await cadastrarConta(storage, BIA);
    if (!bia.ok) throw new Error('cadastro falhou');
    expect(storage.getItem(chaveDadosDoUsuario('dados-do-app', bia.usuario.id))).toBeNull();
    storage.setItem(chaveDadosDoUsuario('dados-do-app', bia.usuario.id), '{"dono":"bia"}');
    sairDaConta(storage);

    // Ana volta: os dados dela estão intactos, sem nada da Bia
    const volta = await entrarNaConta(storage, ANA.email, ANA.senha);
    if (!volta.ok) throw new Error('login falhou');
    expect(storage.getItem(chaveDadosDoUsuario('dados-do-app', volta.usuario.id))).toBe('{"dono":"ana"}');
    expect(storage.getItem(chaveDadosDoUsuario('dados-do-app', bia.usuario.id))).toBe('{"dono":"bia"}');
  });
});
