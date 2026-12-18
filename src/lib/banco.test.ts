// Banco no Blob privado com backend falso fiel (ETag + conflito):
// conta/sessão/dados sobrevivem a "cold start" (instância nova, mesmo
// backend), isolam por conta e nunca guardam senha/token em claro.
import { describe, expect, it } from "vitest";
import {
  ConflitoBanco, CONFIG_BANCO, criarBanco,
  type BackendBanco, type EstadoBanco,
} from "../../api/banco";

class BackendFalso implements BackendBanco {
  nome = "falso";
  persistente = true;
  documento: string | null = null;
  seq = 0;
  aoSalvar: (() => void) | null = null;
  async carregar() {
    if (this.documento === null) return null;
    return { estado: JSON.parse(this.documento) as EstadoBanco, etag: `etag-${this.seq}` };
  }
  async salvar(estado: EstadoBanco, etag: string | null) {
    if (this.aoSalvar) { const g = this.aoSalvar; this.aoSalvar = null; g(); }
    const atual = this.documento === null ? null : `etag-${this.seq}`;
    if (etag !== null && atual !== etag) throw new ConflitoBanco();
    this.documento = JSON.stringify(estado);
    this.seq++;
  }
}

const CADASTRO = { nome: "Victor Teste", email: "victor@teste.local", senha: "senha-forte-123" };
const cookieDe = (setCookie?: string) => (setCookie ?? "").split(";")[0];

describe("banco (Blob privado)", () => {
  it("cadastro, dados e sessão sobrevivem a cold start e sincronizam", async () => {
    const backend = new BackendFalso();
    const banco = criarBanco(CONFIG_BANCO, backend);
    const cadastro = await banco.processar({ metodo: "POST", rota: "auth/cadastro", corpo: CADASTRO });
    expect(cadastro.status).toBe(201);
    const cookie = cookieDe(cadastro.setCookie);
    expect(cookie).toContain("=");
    expect(cadastro.setCookie).toContain("HttpOnly");

    const salvar = await banco.processar({ metodo: "PUT", rota: "dados", corpo: { dados: { itens: [1, 2, 3] } }, cookie });
    expect(salvar.status).toBe(200);

    // Cold start / outro aparelho: instância nova, mesmo backend.
    const outro = criarBanco(CONFIG_BANCO, backend);
    const eu = await outro.processar({ metodo: "GET", rota: "auth/eu", cookie });
    expect((eu.corpo as any).usuario.email).toBe("victor@teste.local");
    const dados = await outro.processar({ metodo: "GET", rota: "dados", cookie });
    expect((dados.corpo as any).dados).toEqual({ itens: [1, 2, 3] });

    // Login novo (outro aparelho) enxerga os mesmos dados.
    const login = await outro.processar({ metodo: "POST", rota: "auth/login", corpo: { email: CADASTRO.email, senha: CADASTRO.senha } });
    expect(login.status).toBe(200);
    const dados2 = await outro.processar({ metodo: "GET", rota: "dados", cookie: cookieDe(login.setCookie) });
    expect((dados2.corpo as any).dados).toEqual({ itens: [1, 2, 3] });
  });

  it("isola contas, recusa e-mail duplicado e senha errada sem vazar", async () => {
    const backend = new BackendFalso();
    const banco = criarBanco(CONFIG_BANCO, backend);
    const a = await banco.processar({ metodo: "POST", rota: "auth/cadastro", corpo: CADASTRO });
    const dup = await banco.processar({ metodo: "POST", rota: "auth/cadastro", corpo: CADASTRO });
    expect(dup.status).toBe(409);
    const errada = await banco.processar({ metodo: "POST", rota: "auth/login", corpo: { email: CADASTRO.email, senha: "senha-errada-123" } });
    const inexistente = await banco.processar({ metodo: "POST", rota: "auth/login", corpo: { email: "ninguem@teste.local", senha: "senha-errada-123" } });
    expect(errada.status).toBe(401);
    expect(inexistente.corpo).toEqual(errada.corpo);

    await banco.processar({ metodo: "PUT", rota: "dados", corpo: { dados: { segredo: "da conta A" } }, cookie: cookieDe(a.setCookie) });
    const b = await banco.processar({ metodo: "POST", rota: "auth/cadastro", corpo: { ...CADASTRO, email: "ana@teste.local", nome: "Ana Teste" } });
    const dadosB = await banco.processar({ metodo: "GET", rota: "dados", cookie: cookieDe(b.setCookie) });
    expect((dadosB.corpo as any).dados).toBeNull();
    const semLogin = await banco.processar({ metodo: "GET", rota: "dados" });
    expect(semLogin.status).toBe(401);
  });

  it("documento não guarda senha nem token em claro; sair revoga a sessão", async () => {
    const backend = new BackendFalso();
    const banco = criarBanco(CONFIG_BANCO, backend);
    const cadastro = await banco.processar({ metodo: "POST", rota: "auth/cadastro", corpo: CADASTRO });
    const cookie = cookieDe(cadastro.setCookie);
    const token = cookie.split("=").slice(1).join("=");
    expect(backend.documento).not.toContain(CADASTRO.senha);
    expect(backend.documento).not.toContain(token);
    await banco.processar({ metodo: "POST", rota: "auth/sair", cookie });
    const eu = await banco.processar({ metodo: "GET", rota: "auth/eu", cookie });
    expect((eu.corpo as any).usuario).toBeNull();
  });

  it("conflito de ETag reaplica sem perder a escrita concorrente", async () => {
    const backend = new BackendFalso();
    const banco = criarBanco(CONFIG_BANCO, backend);
    const cadastro = await banco.processar({ metodo: "POST", rota: "auth/cadastro", corpo: CADASTRO });
    const cookie = cookieDe(cadastro.setCookie);
    backend.aoSalvar = () => {
      // Outra instância cadastra alguém entre a leitura e a gravação.
      const estado = JSON.parse(backend.documento!) as EstadoBanco;
      estado.usuarios.push({ id: "concorrente", nome: "Concorrente", email: "concorrente@teste.local", extras: {}, salt: "aa", hash: "bb", criadoEm: new Date().toISOString() });
      backend.documento = JSON.stringify(estado);
      backend.seq++;
    };
    const salvar = await banco.processar({ metodo: "PUT", rota: "dados", corpo: { dados: { ok: true } }, cookie });
    expect(salvar.status).toBe(200);
    const estado = JSON.parse(backend.documento!) as EstadoBanco;
    expect(estado.usuarios.map((u) => u.email).sort()).toEqual(["concorrente@teste.local", "victor@teste.local"]);
    expect(Object.values(estado.dados)).toEqual([{ ok: true }]);
  });

  it("saude anuncia o armazenamento", async () => {
    const banco = criarBanco(CONFIG_BANCO, new BackendFalso());
    const saude = await banco.processar({ metodo: "GET", rota: "saude" });
    expect(saude.status).toBe(200);
    expect((saude.corpo as any).app).toBe(CONFIG_BANCO.app);
  });
});
