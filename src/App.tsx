import { useEffect, useMemo, useState } from 'react';
import {
  ROTULOS_NOTA, buscarCartoes, criarBaralho, criarCartao, diasAtraso,
  ehNovo, estaDominado, estatisticasBaralho, excluirBaralho, exportarJSON,
  filaDoDia, formatarData, hojeISO, importarJSON, planoExemplo, previsao,
  previaIntervalos, retencao, revisar, revisoesNoDia, sequenciaDias,
  validarCartao,
} from './lib/estudos';
import type { Plano } from './lib/estudos';
import {
  agendarSalvarDados, buscarDados, coletarDadosLegados, flushSalvarDados,
  sairDaConta, usuarioDaSessao, type UsuarioPublico,
} from './lib/auth';
import TelaAuth from './TelaAuth';

// Chaves legadas (pré-banco) só pra migrar os dados deste aparelho
// pro banco na primeira entrada; depois, baralhos/cartões moram no
// servidor, isolados por conta e sincronizados entre aparelhos.
const CHAVE_BASE_LEGADA = 'caderno-revisao-v1';
const CHAVE_USUARIOS_LEGADA = 'caderno-revisao:usuarios:v1';
const CHAVE_SESSAO_LEGADA = 'caderno-revisao:sessao:v1';
const HOJE = hojeISO();

type Aba = 'hoje' | 'baralhos' | 'plano';

function planoDe(bruto: string | null): Plano | null {
  if (!bruto) return null;
  try {
    const resultado = importarJSON(bruto);
    return resultado.ok ? resultado.valor : null;
  } catch {
    return null;
  }
}

export default function App() {
  const [usuario, setUsuario] = useState<UsuarioPublico | null>(null);
  const [verificandoSessao, setVerificandoSessao] = useState(true);

  // Sessão salva? Confere o token (hash) antes de abrir o caderno.
  useEffect(() => {
    usuarioDaSessao()
      .then((u) => { if (u) setUsuario(u); })
      .catch(() => { /* sem sessão válida: fica na capa */ })
      .finally(() => setVerificandoSessao(false));
  }, []);
  // De quem é o plano na tela — impede salvar o caderno de um estudante
  // por cima da chave do outro na troca de login.
  const [carregadoPara, setCarregadoPara] = useState<string | null>(null);
  const [plano, setPlano] = useState<Plano>(() => planoExemplo(HOJE));
  const [aba, setAba] = useState<Aba>('hoje');
  const [mensagem, setMensagem] = useState<{ texto: string; erro: boolean } | null>(null);

  // Sessão de revisão
  const [fila, setFila] = useState<string[] | null>(null); // ids restantes
  const [virado, setVirado] = useState(false);
  const [feitosNaSessao, setFeitosNaSessao] = useState(0);
  const [baralhoSessao, setBaralhoSessao] = useState<string>('');

  // Formulários
  const [novoBaralho, setNovoBaralho] = useState('');
  const [cartaoBaralho, setCartaoBaralho] = useState('');
  const [frente, setFrente] = useState('');
  const [verso, setVerso] = useState('');
  const [tags, setTags] = useState('');
  const [busca, setBusca] = useState('');

  // Ao entrar (ou trocar de conta), abre SÓ o caderno daquela conta
  // (do banco); conta nova começa com os baralhos de exemplo, e dados
  // legados deste aparelho sobem pro banco na primeira entrada.
  useEffect(() => {
    if (!usuario) return;
    let cancelado = false;
    (async () => {
      const legado = coletarDadosLegados(
        localStorage, CHAVE_USUARIOS_LEGADA, CHAVE_SESSAO_LEGADA,
        CHAVE_BASE_LEGADA, usuario.email,
      );
      let salvo: Plano | null = null;
      try {
        const remoto = await buscarDados<unknown>();
        salvo = remoto ? planoDe(JSON.stringify(remoto)) : null;
        if (!salvo) salvo = planoDe(legado);
      } catch {
        salvo = planoDe(legado);
      }
      if (cancelado) return;
      setPlano(salvo ?? planoExemplo(HOJE));
      setFila(null);
      setCarregadoPara(usuario.id);
    })();
    return () => { cancelado = true; };
  }, [usuario]);

  // Toda mudança salva no banco (debounce) — sincroniza entre aparelhos.
  useEffect(() => {
    if (!usuario || carregadoPara !== usuario.id) return;
    agendarSalvarDados(JSON.parse(exportarJSON(plano)) as unknown);
  }, [plano, usuario, carregadoPara]);

  async function sair() {
    try { await flushSalvarDados(); } catch { /* sai mesmo assim */ }
    await sairDaConta();
    setUsuario(null);
    setCarregadoPara(null);
    setFila(null);
  }

  const filaHoje = useMemo(() => filaDoDia(plano, HOJE), [plano]);
  const sequencia = sequenciaDias(plano.revisoes, HOJE);
  const feitasHoje = revisoesNoDia(plano.revisoes, HOJE);
  const ret = retencao(plano.revisoes);
  const previsaoSemana = useMemo(() => previsao(plano, 7, HOJE), [plano]);
  const maxPrevisao = Math.max(1, ...previsaoSemana.map((d) => d.vencem));

  const cartaoAtual = fila && fila.length > 0
    ? plano.cartoes.find((c) => c.id === fila[0])
    : undefined;
  const previa = cartaoAtual ? previaIntervalos(cartaoAtual, HOJE) : null;

  function avisar(texto: string, erro = false) {
    setMensagem({ texto, erro });
  }

  function comecarSessao(baralhoId?: string) {
    const ids = filaDoDia(plano, HOJE, baralhoId || undefined).map((c) => c.id);
    if (ids.length === 0) {
      avisar('Nada vencendo agora nesse escopo. Caderno em dia!');
      return;
    }
    setFila(ids);
    setVirado(false);
    setFeitosNaSessao(0);
    setAba('hoje');
  }

  function avaliar(nota: number) {
    if (!cartaoAtual || !fila) return;
    const resultado = revisar(plano, cartaoAtual.id, nota, HOJE);
    if (!resultado.ok) {
      avisar(resultado.erro, true);
      return;
    }
    setPlano(resultado.valor);
    setFeitosNaSessao((n) => n + 1);
    setVirado(false);
    // Nota baixa: cartão volta pro fim da sessão de hoje pra reforçar.
    const restantes = fila.slice(1);
    setFila(nota < 3 ? [...restantes, cartaoAtual.id] : restantes);
  }

  function adicionarBaralho() {
    const nome = novoBaralho.trim();
    if (!nome) return avisar('Dá um nome pro baralho (a matéria).', true);
    if (plano.baralhos.some((b) => b.nome.toLowerCase() === nome.toLowerCase())) {
      return avisar('Já existe um baralho com esse nome.', true);
    }
    const baralho = criarBaralho(nome, plano.baralhos.length);
    setPlano({ ...plano, baralhos: [...plano.baralhos, baralho] });
    setNovoBaralho('');
    avisar(`Baralho "${nome}" criado. Bora encher de cartão.`);
  }

  function adicionarCartao() {
    const baralhoId = cartaoBaralho || plano.baralhos[0]?.id;
    if (!baralhoId) return avisar('Cria um baralho primeiro.', true);
    const erro = validarCartao(frente, verso);
    if (erro) return avisar(erro, true);
    const cartao = criarCartao(baralhoId, frente, verso, tags.split(','), HOJE);
    setPlano({ ...plano, cartoes: [...plano.cartoes, cartao] });
    setFrente('');
    setVerso('');
    setTags('');
    avisar('Cartão anotado no caderno — já entra na fila de hoje.');
  }

  function excluirCartao(id: string) {
    if (!confirm('Arrancar essa página do caderno (excluir o cartão)?')) return;
    setPlano({
      ...plano,
      cartoes: plano.cartoes.filter((c) => c.id !== id),
      revisoes: plano.revisoes.filter((r) => r.cartaoId !== id),
    });
  }

  function exportar() {
    const blob = new Blob([exportarJSON(plano)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `caderno-revisao-backup-${HOJE}.json`;
    a.click();
    URL.revokeObjectURL(url);
    avisar('Backup baixado.');
  }

  function importar(evento: React.ChangeEvent<HTMLInputElement>) {
    const arquivo = evento.target.files?.[0];
    if (!arquivo) return;
    arquivo.text().then((texto) => {
      const resultado = importarJSON(texto);
      if (!resultado.ok) return avisar(resultado.erro, true);
      if (!confirm('Importar substitui tudo pelo backup. Continuar?')) return;
      setPlano(resultado.valor);
      setFila(null);
      avisar(`Backup importado: ${resultado.valor.cartoes.length} cartão(ões).`);
    });
    evento.target.value = '';
  }

  const cartoesBusca = buscarCartoes(plano, busca);
  const nomeBaralho = (id: string) => plano.baralhos.find((b) => b.id === id)?.nome ?? '?';
  const corBaralho = (id: string) => plano.baralhos.find((b) => b.id === id)?.cor ?? '#eee';

  if (!usuario && verificandoSessao) {
    return <div className="caderno"><div className="folha"><p>Abrindo teu caderno…</p></div></div>;
  }
  if (!usuario) return <TelaAuth onAutenticado={setUsuario} />;

  return (
    <div className="caderno">
      <div className="espiral" aria-hidden="true">
        {Array.from({ length: 18 }).map((_, i) => <span key={i} />)}
      </div>
      <div className="folha">
        <header>
          <p className="cabecalho-data">
            {formatarData(HOJE)} · repetição espaçada (SM-2)
          </p>
          <h1>Caderno de <mark>Revisão</mark></h1>
          <p className="subtitulo">
            Revisa um pouco todo dia e o algoritmo decide quando cada cartão volta.
            Sem reler tudo, sem esquecer o que importa.
          </p>
          <p className="dono-caderno">
            <span className="adesivo novo">caderno de {usuario.nome}</span>
            <span className="dono-email">{usuario.email}</span>
            <button type="button" className="botao-sair" onClick={() => void sair()}>Sair</button>
          </p>
          <div className="resumo">
            <div><strong>{filaHoje.length}</strong><span>na fila de hoje</span></div>
            <div><strong>{feitasHoje}</strong><span>revisões hoje</span></div>
            <div><strong>{sequencia} dia(s)</strong><span>sequência</span></div>
            <div><strong>{ret === null ? '—' : `${ret}%`}</strong><span>retenção</span></div>
            <div><strong>{plano.cartoes.length}</strong><span>cartões no total</span></div>
          </div>
        </header>

        {mensagem && (
          <div className={`mensagem ${mensagem.erro ? 'erro' : ''}`} role="status">
            {mensagem.texto}
          </div>
        )}

        <nav className="abas" aria-label="Seções">
          <button className={aba === 'hoje' ? 'ativa' : ''} onClick={() => setAba('hoje')}>Sessão de hoje</button>
          <button className={aba === 'baralhos' ? 'ativa' : ''} onClick={() => setAba('baralhos')}>Baralhos e cartões</button>
          <button className={aba === 'plano' ? 'ativa' : ''} onClick={() => setAba('plano')}>Plano da semana</button>
        </nav>

        {aba === 'hoje' && (
          <section>
            {fila === null && (
              <div className="painel">
                <h2>O que tem pra hoje</h2>
                {filaHoje.length === 0 ? (
                  <p>Tudo revisado por hoje. Fecha o caderno e descansa — amanhã tem mais. 🎉</p>
                ) : (
                  <>
                    <p>
                      <strong>{filaHoje.length} cartão(ões)</strong> na fila
                      ({filaHoje.filter((c) => !ehNovo(c)).length} vencido(s) +{' '}
                      {filaHoje.filter(ehNovo).length} novo(s), meta de {plano.metaDiaria}/dia).
                    </p>
                    <div className="acoes">
                      <select value={baralhoSessao} onChange={(e) => setBaralhoSessao(e.target.value)}
                              aria-label="Baralho da sessão">
                        <option value="">Todos os baralhos</option>
                        {plano.baralhos.map((b) => (
                          <option key={b.id} value={b.id}>{b.nome}</option>
                        ))}
                      </select>
                      <button className="primario" onClick={() => comecarSessao(baralhoSessao)}>
                        Começar a revisar
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {fila !== null && cartaoAtual && previa && (
              <div className="sessao">
                <p className="progresso">
                  Revisados nesta sessão: {feitosNaSessao} · faltam {fila.length}
                  {' '}· <span className="adesivo" style={{ background: corBaralho(cartaoAtual.baralhoId) }}>
                    {nomeBaralho(cartaoAtual.baralhoId)}
                  </span>
                  {ehNovo(cartaoAtual) && <span className="adesivo novo">novo</span>}
                  {diasAtraso(cartaoAtual, HOJE) > 0 && (
                    <span className="adesivo atraso">{diasAtraso(cartaoAtual, HOJE)}d atrasado</span>
                  )}
                </p>
                <button
                  className={`cartao ${virado ? 'virado' : ''}`}
                  onClick={() => setVirado((v) => !v)}
                  aria-label={virado ? 'Verso do cartão, clique pra voltar' : 'Frente do cartão, clique pra revelar a resposta'}
                >
                  <span className="cartao-rotulo">{virado ? 'Resposta' : 'Pergunta — clica pra virar'}</span>
                  <span className="cartao-texto">{virado ? cartaoAtual.verso : cartaoAtual.frente}</span>
                  {cartaoAtual.tags.length > 0 && (
                    <span className="tags">{cartaoAtual.tags.map((t) => `#${t}`).join(' ')}</span>
                  )}
                </button>

                {virado ? (
                  <>
                    <p className="pergunta-nota">Quanto você lembrou? O número embaixo é quando o cartão volta.</p>
                    <div className="notas">
                      {[0, 1, 2, 3, 4, 5].map((nota) => (
                        <button key={nota} className={`nota nota-${nota}`} onClick={() => avaliar(nota)}>
                          <strong>{nota}</strong>
                          <span>{ROTULOS_NOTA[nota]}</span>
                          <small>volta em {previa[nota]}d</small>
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="dica">Pensa na resposta primeiro, depois clica no cartão. Sem trapacear, hein.</p>
                )}
                <div className="acoes">
                  <button onClick={() => { setFila(null); avisar('Sessão pausada. O que você já revisou ficou salvo.'); }}>
                    Pausar sessão
                  </button>
                </div>
              </div>
            )}

            {fila !== null && fila.length === 0 && (
              <div className="painel">
                <h2>Sessão completa! ✔</h2>
                <p>
                  Você revisou {feitosNaSessao} cartão(ões) agora. Os intervalos já foram
                  recalculados pelo SM-2 — cada um volta no dia certo.
                </p>
                <button className="primario" onClick={() => setFila(null)}>Voltar</button>
              </div>
            )}
          </section>
        )}

        {aba === 'baralhos' && (
          <section>
            <div className="grade-baralhos">
              {plano.baralhos.map((b) => {
                const stats = estatisticasBaralho(plano, b.id, HOJE);
                return (
                  <article key={b.id} className="baralho" style={{ borderTopColor: b.cor }}>
                    <h3><span className="adesivo" style={{ background: b.cor }}>{b.nome}</span></h3>
                    <ul>
                      <li>{stats.total} cartão(ões)</li>
                      <li>{stats.vencidosHoje} vencendo hoje</li>
                      <li>{stats.novos} novos · {stats.aprendendo} aprendendo · {stats.dominados} dominados</li>
                    </ul>
                    <div className="acoes">
                      <button className="primario" onClick={() => comecarSessao(b.id)}>Revisar este</button>
                      <button className="perigo" onClick={() => {
                        if (confirm(`Excluir o baralho "${b.nome}" e todos os cartões dele?`)) {
                          setPlano(excluirBaralho(plano, b.id));
                        }
                      }}>Excluir</button>
                    </div>
                  </article>
                );
              })}
            </div>

            <div className="painel">
              <h2>Novo baralho</h2>
              <div className="acoes">
                <input value={novoBaralho} onChange={(e) => setNovoBaralho(e.target.value)}
                       placeholder="Nome da matéria (ex.: Inglês, Matemática…)"
                       onKeyDown={(e) => e.key === 'Enter' && adicionarBaralho()} />
                <button className="primario" onClick={adicionarBaralho}>Criar baralho</button>
              </div>
            </div>

            <div className="painel">
              <h2>Anotar cartão novo</h2>
              <div className="form-cartao">
                <label>Baralho
                  <select value={cartaoBaralho || plano.baralhos[0]?.id || ''}
                          onChange={(e) => setCartaoBaralho(e.target.value)}>
                    {plano.baralhos.map((b) => <option key={b.id} value={b.id}>{b.nome}</option>)}
                  </select>
                </label>
                <label>Frente (pergunta)
                  <textarea rows={2} value={frente} onChange={(e) => setFrente(e.target.value)}
                            placeholder="Ex.: O que é um índice em banco de dados?" />
                </label>
                <label>Verso (resposta)
                  <textarea rows={3} value={verso} onChange={(e) => setVerso(e.target.value)}
                            placeholder="Resposta curta e direta — cartão bom é cartão específico." />
                </label>
                <label>Tags (separadas por vírgula)
                  <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="banco, sql" />
                </label>
                <button className="primario" onClick={adicionarCartao}>Anotar no caderno</button>
              </div>
            </div>

            <div className="painel">
              <h2>Todos os cartões ({cartoesBusca.length})</h2>
              <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)}
                     placeholder="Buscar por texto ou tag…" aria-label="Buscar cartões" />
              <ul className="lista-cartoes">
                {cartoesBusca.map((c) => (
                  <li key={c.id}>
                    <div>
                      <strong>{c.frente}</strong>
                      <div className="meta-cartao">
                        <span className="adesivo" style={{ background: corBaralho(c.baralhoId) }}>
                          {nomeBaralho(c.baralhoId)}
                        </span>
                        {ehNovo(c)
                          ? ' novo, ainda não revisado'
                          : ` volta em ${formatarData(c.vencimento)} · intervalo ${c.intervaloDias}d · ${c.repeticoes} acerto(s) seguido(s)`}
                        {estaDominado(c) && ' · dominado ✔'}
                        {c.tags.length > 0 && ` · ${c.tags.map((t) => `#${t}`).join(' ')}`}
                      </div>
                    </div>
                    <button className="perigo" onClick={() => excluirCartao(c.id)}>Excluir</button>
                  </li>
                ))}
              </ul>
              {cartoesBusca.length === 0 && <p className="vazio">Nenhum cartão bate com a busca.</p>}
            </div>
          </section>
        )}

        {aba === 'plano' && (
          <section>
            <div className="painel">
              <h2>Previsão dos próximos 7 dias</h2>
              <div className="previsao">
                {previsaoSemana.map((dia) => (
                  <div key={dia.data} className="dia-previsao">
                    <div className="barra-wrap">
                      <div className="barra" style={{ height: `${(dia.vencem / maxPrevisao) * 100}%` }} />
                    </div>
                    <strong>{dia.vencem}</strong>
                    <span>{dia.data === HOJE ? 'hoje' : dia.diaSemana}</span>
                    <small>{formatarData(dia.data).slice(0, 5)}</small>
                  </div>
                ))}
              </div>
              <p className="dica">
                Dia com barra alta = muita revisão vencendo. Se passar da meta, o excedente
                escorrega pro dia seguinte (e volta como atrasado) — constância ganha de maratona.
              </p>
            </div>

            <div className="painel">
              <h2>Metas do plano</h2>
              <div className="form-cartao">
                <label>Meta diária (cartões por sessão)
                  <input type="number" min={1} max={500} value={plano.metaDiaria}
                         onChange={(e) => setPlano({ ...plano, metaDiaria: Math.max(1, Number(e.target.value) || 1) })} />
                </label>
                <label>Cartões novos por dia
                  <input type="number" min={0} max={200} value={plano.novosPorDia}
                         onChange={(e) => setPlano({ ...plano, novosPorDia: Math.max(0, Number(e.target.value) || 0) })} />
                </label>
              </div>
              <p className="dica">
                Poucos novos por dia = fila sustentável. Cartão novo de hoje é revisão de
                amanhã, da semana que vem, do mês que vem…
              </p>
            </div>

            <div className="painel">
              <h2>Como o SM-2 decide</h2>
              <ol className="explicacao">
                <li>Nota <strong>0–2</strong> (errou/quase): o cartão volta <strong>amanhã</strong> e as repetições zeram.</li>
                <li>Nota <strong>3–5</strong> (lembrou): 1ª vez volta em <strong>1 dia</strong>, 2ª em <strong>6 dias</strong>, depois o intervalo multiplica pelo fator de facilidade (começa em 2,5).</li>
                <li>Nota alta aumenta o fator (volta mais tarde); nota baixa diminui (volta mais cedo). Mínimo 1,3.</li>
              </ol>
            </div>
          </section>
        )}

        <footer>
          <p>Dados guardados na tua conta no servidor, sincronizados entre aparelhos. Backup continua sendo vida:</p>
          <div className="acoes centro">
            <button onClick={exportar}>Exportar backup JSON</button>
            <label className="botao-arquivo">
              Importar backup
              <input type="file" accept="application/json" hidden onChange={importar} />
            </label>
            <button className="perigo" onClick={() => {
              if (confirm('Apagar TODOS os baralhos, cartões e histórico?')) {
                setPlano({ versao: 1, baralhos: [], cartoes: [], revisoes: [], metaDiaria: 30, novosPorDia: 10 });
                setFila(null);
              }
            }}>Apagar tudo</button>
          </div>
          <p className="miudo">
            React + Vite + TypeScript · SM-2 simplificado · baralhos de exemplo são fictícios.
          </p>
        </footer>
      </div>
    </div>
  );
}
