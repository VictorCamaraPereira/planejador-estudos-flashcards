import { describe, expect, it } from "vitest";
import {
  buscarDados, cadastrarConta, chaveDadosDoUsuario, coletarDadosLegados,
  entrarNaConta, sairDaConta, salvarDadosRemotos, usuarioDaSessao,
  validarCadastro, type Armazenamento,
} from "./auth";

// API de mentirinha fiel: o fetch do cliente cai direto no núcleo do
// banco (mesmo código da Vercel) com backend em memória e jar de
// cookie — dá pra simular cold start e troca de aparelho.
import { CONFIG_BANCO, criarBanco, type BackendBanco, type EstadoBanco } from "../../api/banco";

class BackendMemoria implements BackendBanco {
  nome = "memoria";
  persistente = true;
  documento: string | null = null;
  seq = 0;
  async carregar() {
    return this.documento === null
      ? null
      : { estado: JSON.parse(this.documento) as EstadoBanco, etag: `etag-${this.seq}` };
  }
  async salvar(estado: EstadoBanco) {
    this.documento = JSON.stringify(estado);
    this.seq++;
  }
}

function instalarApi() {
  const backend = new BackendMemoria();
  const banco = criarBanco(CONFIG_BANCO, backend);
  let cookie = "";
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const resposta = await banco.processar({
      metodo: init?.method ?? "GET",
      rota: String(url).replace(/^\/api\//, ""),
      corpo: init?.body ? JSON.parse(String(init.body)) : undefined,
      cookie: cookie || null,
    });
    if (resposta.setCookie) {
      cookie = resposta.setCookie.includes("Max-Age=0") ? "" : resposta.setCookie.split(";")[0];
    }
    return {
      ok: resposta.status >= 200 && resposta.status < 300,
      status: resposta.status,
      json: async () => resposta.corpo,
    } as Response;
  }) as typeof fetch;
  return { backend, trocarAparelho: () => { cookie = ""; } };
}

const ANA = { nome: "Ana Exemplo", email: "ana@exemplo.com", senha: "senha-da-ana", confirmacao: "senha-da-ana" };
const BIA = { nome: "Bia Exemplo", email: "bia@exemplo.com", senha: "senha-da-bia", confirmacao: "senha-da-bia" };

describe("cadastro e login (conta no servidor)", () => {
  it("cria a conta, já entra logado e a sessão sobrevive à releitura", async () => {
    instalarApi();
    const resultado = await cadastrarConta(ANA);
    expect(resultado.ok).toBe(true);
    if (!resultado.ok) return;
    expect(resultado.usuario.nome).toBe("Ana Exemplo");
    expect((await usuarioDaSessao())?.email).toBe("ana@exemplo.com");
  });

  it("nunca guarda a senha em texto puro no banco — só hash com salt", async () => {
    const { backend } = instalarApi();
    await cadastrarConta(ANA);
    await cadastrarConta({ ...BIA, senha: ANA.senha, confirmacao: ANA.senha });
    expect(backend.documento).not.toContain(ANA.senha);
    const estado = JSON.parse(backend.documento!) as EstadoBanco;
    expect(estado.usuarios).toHaveLength(2);
    // Mesma senha, contas diferentes: salt (e hash) diferentes.
    expect(estado.usuarios[0].salt).not.toBe(estado.usuarios[1].salt);
    expect(estado.usuarios[0].hash).not.toBe(estado.usuarios[1].hash);
  });

  it("recusa e-mail repetido e valida cadastro", async () => {
    instalarApi();
    await cadastrarConta(ANA);
    const dup = await cadastrarConta({ ...ANA, email: "ANA@exemplo.com" });
    expect(dup.ok).toBe(false);
    expect(validarCadastro({ nome: "A", email: "sem-arroba", senha: "123", confirmacao: "456" }).length).toBeGreaterThanOrEqual(3);
  });

  it("login certo entra em outro aparelho e vê os mesmos dados; errado não", async () => {
    const { trocarAparelho } = instalarApi();
    await cadastrarConta(ANA);
    await salvarDadosRemotos({ segredo: "da Ana" });
    await sairDaConta();
    expect(await usuarioDaSessao()).toBeNull();

    trocarAparelho(); // celular novo: sem cookie, login de novo
    const errada = await entrarNaConta(ANA.email, "senha-errada");
    const inexistente = await entrarNaConta("ninguem@exemplo.com", "senha-errada");
    expect(errada).toEqual(inexistente);
    const certa = await entrarNaConta(ANA.email, ANA.senha);
    expect(certa.ok).toBe(true);
    expect(await buscarDados()).toEqual({ segredo: "da Ana" });
  });

  it("dados de uma conta não vazam pra outra", async () => {
    instalarApi();
    await cadastrarConta(ANA);
    await salvarDadosRemotos({ segredo: "da Ana" });
    await sairDaConta();
    await cadastrarConta(BIA);
    expect(await buscarDados()).toBeNull();
    await salvarDadosRemotos({ segredo: "da Bia" });
    await sairDaConta();
    await entrarNaConta(ANA.email, ANA.senha);
    expect(await buscarDados()).toEqual({ segredo: "da Ana" });
  });

  it("migra dados legados deste aparelho e apaga as chaves antigas", () => {
    const mapa = new Map<string, string>([
      ["caderno-revisao:usuarios:v1", JSON.stringify([{ id: "velho1", email: "ana@exemplo.com" }, { id: "velho2", email: "bia@exemplo.com" }])],
      ["caderno-revisao:sessao:v1", "{}"],
      [chaveDadosDoUsuario("caderno-revisao-v1", "velho1"), '{"meus":"dados"}'],
      [chaveDadosDoUsuario("caderno-revisao-v1", "velho2"), '{"dela":"dados"}'],
    ]);
    const storage: Armazenamento = {
      getItem: (k) => mapa.get(k) ?? null,
      setItem: (k, v) => void mapa.set(k, v),
      removeItem: (k) => void mapa.delete(k),
    };
    const legado = coletarDadosLegados(storage, "caderno-revisao:usuarios:v1", "caderno-revisao:sessao:v1", "caderno-revisao-v1", "ANA@exemplo.com");
    expect(legado).toBe('{"meus":"dados"}');
    expect(mapa.size).toBe(0);
  });
});
