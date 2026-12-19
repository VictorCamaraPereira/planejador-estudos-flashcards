# Planejador de Estudos com Flashcards — Caderno de Revisão

Flashcards com **repetição espaçada**: em vez de reler tudo todo dia,
você revisa só o que está vencendo, dá uma nota de 0 a 5 para o quanto
lembrou, e o algoritmo **SM-2** (o mesmo princípio do Anki, aqui em
versão simplificada) decide quando cada cartão volta — amanhã, em 6
dias, em 15, em 39…

Feito em **React 19 + Vite + TypeScript**, com conta e dados no
servidor (banco em Blob privado, sincronizando entre aparelhos) e
backup JSON exportável/importável. A identidade é de **caderno
pautado**: papel com linhas, margem vermelha, espiral, caneta azul,
marca-texto e adesivos de matéria.

## Como rodar

Pré-requisito: Node.js 20+.

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # build de produção em dist/
```

Na primeira abertura vêm dois baralhos de exemplo (Segurança da
informação e Redes, 8 cartões fictícios) já com fila para hoje — pode
apagar no rodapé quando for montar os seus.

## Como funciona o estudo

1. **Sessão de hoje**: a fila monta sozinha — cartões vencidos (mais
   atrasados primeiro) + cartões novos até o limite diário,
   respeitando a meta de cartões por dia.
2. Você lê a pergunta, pensa, clica para virar e se dá uma nota:
   **0** errei feio · **1** errei · **2** quase · **3** lembrei com
   esforço · **4** lembrei bem · **5** fácil demais. Cada botão mostra
   em quantos dias o cartão volta se você clicar nele.
3. Nota baixa faz o cartão voltar no fim da mesma sessão para reforçar.
4. **Plano da semana** mostra a previsão de vencimentos dos próximos 7
   dias e permite ajustar a meta diária e os novos por dia.

## O algoritmo (SM-2 simplificado)

Cada cartão guarda: repetições (acertos seguidos), intervalo em dias e
fator de facilidade **EF** (começa em 2,5, mínimo 1,3).

- Nota **< 3**: repetições zeram, intervalo volta para **1 dia**
- Nota **≥ 3**: 1ª vez → **1 dia**; 2ª → **6 dias**; depois
  **intervalo anterior × EF** (arredondado, teto de 365 dias)
- EF ajusta a cada revisão:
  `EF' = EF + (0,1 − (5−nota)·(0,08 + (5−nota)·0,02))`
  (nota 5: +0,10 · nota 4: ±0 · nota 3: −0,14 · nota 0: −0,80)

Exemplo: cartão novo, notas 4, 4, 4, 5 → intervalos 1, 6, 15, 39 dias.
Errou no meio? Volta para 1 dia e recomeça a escada — é assim que a
repetição espaçada fixa o que você quase esqueceu.

Também tem: sequência de dias estudados (streak), retenção (% de notas
≥ 3), estatísticas por baralho (novos/aprendendo/dominados), busca sem
acento, tags e backup JSON validado.

## Arquitetura

Regra de negócio pura em `src/lib/estudos.ts` (`aplicarNota`,
`filaDoDia`, `previsao`, `sequenciaDias`…), sem React e sem
`localStorage` — o `App.tsx` só segura estado e renderiza. Algoritmo
testável sem navegador.

## Como testar

```bash
npm test           # 30 testes (Vitest)
npm run build      # tsc + vite, tem que fechar limpo
```

Cobertura: EF (subida, piso 1,3, notas extremas), escada de intervalos
1→6→×EF, erro zerando, teto de 365 dias, prévia dos botões, revisão
com histórico e imutabilidade, fila do dia (ordem por atraso, meta,
limite de novos, já revisado hoje, por baralho), previsão de 7 dias,
sequência de dias, retenção, estatísticas, busca sem acento, backup
ida-e-volta e rejeição de backup inválido.

## Limites

- SM-2 **simplificado**: sem lapsos graduados, sem "fuzz" de
  intervalo, sem tipos de cartão além de frente/verso — não substitui
  o Anki para quem estuda pesado, mas o princípio é o mesmo
- Sem baralhos compartilhados; backup JSON continua valendo como cópia extra

## Conta e isolamento por estudante

- **Criar conta / entrar** (nome, e-mail, senha) na "etiqueta do
  caderno", na mesma identidade de caderno pautado. Sem login, o
  caderno não abre.
- Senha **nunca em texto puro**: hash scrypt com salt por conta no
  servidor; sessão em cookie HttpOnly, 7 dias; erro de login genérico.
- **Cada estudante vê só o próprio caderno**: baralhos, cartões e
  histórico ficam no banco, isolados por conta e sincronizados entre
  aparelhos. Conta nova começa com os baralhos de exemplo; dados
  legados deste aparelho migram na primeira entrada com o mesmo e-mail.
- Testes em `src/lib/auth.test.ts` e `src/lib/banco.test.ts`.

## Banco de dados (gratuito) e sincronização

Conta, sessão e dados por conta ficam no servidor, num documento JSON
em **Vercel Blob privado** (mesmo padrão do mini-SIEM/encurtador/uptime):
senha só como hash scrypt com salt, sessão em cookie HttpOnly (no
banco fica só o hash do token, 7 dias), escrita condicional por ETag
com retry em conflito. É isso que sincroniza entre celular e PC — o
`localStorage` só guarda preferência/rascunho e, na primeira entrada
com o mesmo e-mail, os dados legados deste aparelho migram para o
banco (as chaves antigas são apagadas). Sem `BLOB_READ_WRITE_TOKEN`
(dev local), o banco cai para arquivo em `/tmp` e o `GET /api/saude`
avisa (`armazenamento`/`persistente`). Limite: Blob não é Postgres — é
um documento por projeto, ótimo para escala de portfólio; sem
recuperação de senha por e-mail.
