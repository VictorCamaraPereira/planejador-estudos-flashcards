import { useState } from 'react';
import {
  cadastrarConta, entrarNaConta, temContas, type UsuarioPublico,
} from './lib/auth';

// Capa do caderno: a conta é a etiqueta com o nome do dono. Cada
// estudante tem os próprios baralhos, cartões e histórico de revisão.
export default function TelaAuth({
  onAutenticado,
}: {
  onAutenticado: (usuario: UsuarioPublico) => void;
}) {
  const [modo, setModo] = useState<'entrar' | 'criar'>(() =>
    temContas(localStorage) ? 'entrar' : 'criar',
  );
  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [confirmacao, setConfirmacao] = useState('');
  const [erros, setErros] = useState<string[]>([]);
  const [ocupado, setOcupado] = useState(false);

  async function enviar(evento: React.FormEvent) {
    evento.preventDefault();
    setOcupado(true);
    setErros([]);
    try {
      const resultado =
        modo === 'criar'
          ? await cadastrarConta(localStorage, { nome, email, senha, confirmacao })
          : await entrarNaConta(localStorage, email, senha);
      if (resultado.ok) onAutenticado(resultado.usuario);
      else setErros(resultado.erros);
    } catch {
      setErros(['Deu ruim ao processar. Tenta de novo.']);
    } finally {
      setOcupado(false);
    }
  }

  function trocarModo(novo: 'entrar' | 'criar') {
    setModo(novo);
    setErros([]);
  }

  return (
    <div className="caderno">
      <div className="espiral" aria-hidden="true">
        {Array.from({ length: 18 }).map((_, i) => <span key={i} />)}
      </div>
      <div className="folha">
        <header>
          <p className="cabecalho-data">repetição espaçada (SM-2) · cada um com seu caderno</p>
          <h1>Caderno de <mark>Revisão</mark></h1>
          <p className="subtitulo">
            {modo === 'criar'
              ? 'Escreve teu nome na capa pra começar: teus baralhos e cartões ficam só teus.'
              : 'De volta aos estudos! Entra aí que tua fila de hoje tá te esperando.'}
          </p>
        </header>

        <nav className="abas" aria-label="Entrar ou criar conta">
          <button type="button" className={modo === 'entrar' ? 'ativa' : ''} onClick={() => trocarModo('entrar')}>
            Entrar
          </button>
          <button type="button" className={modo === 'criar' ? 'ativa' : ''} onClick={() => trocarModo('criar')}>
            Criar conta
          </button>
        </nav>

        <section className="painel auth-painel" aria-label={modo === 'criar' ? 'Criar conta' : 'Entrar'}>
          <h2>{modo === 'criar' ? 'Etiqueta do caderno novo' : 'Abrir meu caderno'}</h2>
          <form className="form-cartao" onSubmit={enviar}>
            {modo === 'criar' && (
              <label>Teu nome
                <input value={nome} onChange={(e) => setNome(e.target.value)}
                       placeholder="Ex.: Ana Estudante" autoComplete="name" />
              </label>
            )}
            <label>E-mail
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)}
                     placeholder="voce@exemplo.com" autoComplete="email" />
            </label>
            <label>Senha
              <input type="password" value={senha} onChange={(e) => setSenha(e.target.value)}
                     placeholder="Mínimo 6 caracteres"
                     autoComplete={modo === 'criar' ? 'new-password' : 'current-password'} />
            </label>
            {modo === 'criar' && (
              <label>Confirmar senha
                <input type="password" value={confirmacao} onChange={(e) => setConfirmacao(e.target.value)}
                       placeholder="Repete a senha" autoComplete="new-password" />
              </label>
            )}
            {erros.length > 0 && (
              <div className="mensagem erro" role="alert">
                {erros.map((erro) => <div key={erro}>{erro}</div>)}
              </div>
            )}
            <button type="submit" className="primario" disabled={ocupado}>
              {ocupado ? 'Processando…' : modo === 'criar' ? 'Criar conta e estudar' : 'Entrar e revisar'}
            </button>
          </form>
          <p className="dica">
            Conta local, sem servidor: fica só neste navegador e a senha é
            guardada só como hash (PBKDF2 com salt) — nada de senha em texto puro.
          </p>
        </section>
      </div>
    </div>
  );
}
