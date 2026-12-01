// Rodar na pasta do projeto com:  node --test
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Swiss = require("../js/swiss.js");

// ---------------------------------------------------------------------------
// Auxiliares
// ---------------------------------------------------------------------------

/** Torneio iniciado com N jogadores; o id de cada um é igual à posição na lista inicial. */
function makeTournament(n) {
  const t = Swiss.createTournament("Teste");
  for (let i = 1; i <= n; i++) Swiss.addPlayer(t, String(i));
  Swiss.startTournament(t);
  return t;
}

/** Pares da rodada como strings "a×b" com a<b, ordenados — para comparar como conjunto. */
function pairSet(round) {
  return round.pairings.map((g) => (g.a < g.b ? `${g.a}×${g.b}` : `${g.b}×${g.a}`)).sort();
}

function sortedSet(list) {
  return list.map((s) => { const [a, b] = s.split("×").map(Number); return a < b ? `${a}×${b}` : `${b}×${a}`; }).sort();
}

/** Lança resultados: winners = ids que venceram; draws = ids de quem empatou. */
function setResults(t, { winners = [], draws = [] }) {
  const r = Swiss.currentRound(t);
  for (const g of r.pairings) {
    let res;
    if (winners.includes(g.a)) res = "A";
    else if (winners.includes(g.b)) res = "B";
    else if (draws.includes(g.a) || draws.includes(g.b)) res = "D";
    else throw new Error(`Sem resultado definido para ${g.a}×${g.b}`);
    Swiss.setResult(t, r.number, g.table, res);
  }
}

/** Lança resultados aleatórios (determinísticos) na rodada atual. */
function randomResults(t, rng) {
  const r = Swiss.currentRound(t);
  for (const g of r.pairings) {
    const x = rng();
    Swiss.setResult(t, r.number, g.table, x < 0.4 ? "A" : x < 0.8 ? "B" : "D");
  }
}

/** Todos os pares (incluindo folga) já jogados, para checar repetições. */
function allPairs(t) {
  const seen = new Map();
  for (const r of t.rounds) {
    for (const g of r.pairings) {
      const k = Swiss.pairKey(g.a, g.b);
      seen.set(k, (seen.get(k) || 0) + 1);
    }
  }
  return seen;
}

// ---------------------------------------------------------------------------
// Cenários da seção 7
// ---------------------------------------------------------------------------

test("T1 — 1ª rodada, 8 jogadores: 1×8, 2×7, 3×6, 4×5", () => {
  const t = makeTournament(8);
  const r = Swiss.generateRound(t);
  assert.equal(r.bye, null);
  assert.deepEqual(r.pairings.map((g) => [g.a, g.b]), [[1, 8], [2, 7], [3, 6], [4, 5]]);
  assert.deepEqual(r.pairings.map((g) => g.table), [1, 2, 3, 4]);
});

test("T2 — 1ª rodada, 9 jogadores: 9 folga; 1×8, 2×7, 3×6, 4×5", () => {
  const t = makeTournament(9);
  const r = Swiss.generateRound(t);
  assert.equal(r.bye, 9);
  assert.deepEqual(r.pairings.map((g) => [g.a, g.b]), [[1, 8], [2, 7], [3, 6], [4, 5]]);
  // folga vale vitória
  assert.equal(Swiss.summarize(t).points[9], 2);
});

test("T3 — 2ª rodada com grupo ímpar, 8 jogadores", () => {
  const t = makeTournament(8);
  Swiss.generateRound(t);
  setResults(t, { winners: [1, 2, 3], draws: [4, 5] });
  const pts = Swiss.summarize(t).points;
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map((id) => pts[id]), [2, 2, 2, 1, 1, 0, 0, 0]);

  const r2 = Swiss.generateRound(t);
  assert.equal(r2.bye, null);
  assert.deepEqual(pairSet(r2), sortedSet(["2×3", "1×5", "4×8", "6×7"]));
  assert.deepEqual(r2.rematches, []);
  // O flutuante fica como jogador A (o "de cima")
  assert.ok(r2.pairings.some((g) => g.a === 1 && g.b === 5));
  assert.ok(r2.pairings.some((g) => g.a === 4 && g.b === 8));
});

test("T4 — 2ª rodada com folga e revanche dentro do grupo, 9 jogadores [PROVISÓRIO]", () => {
  const t = makeTournament(9);
  Swiss.generateRound(t);
  setResults(t, { winners: [1, 2, 3], draws: [4, 5] });

  const s = Swiss.summarize(t);
  const order = Swiss.pairingOrder(t.players.map((p) => p.id), s.points);
  assert.deepEqual(order, [1, 2, 3, 9, 4, 5, 6, 7, 8]);

  const r2 = Swiss.generateRound(t);
  assert.equal(r2.bye, 8);
  assert.deepEqual(pairSet(r2), sortedSet(["1×9", "2×3", "4×7", "5×6"]));
  assert.deepEqual(r2.rematches, []);
});

test("T5 — folga não se repete (vários torneios ímpares)", () => {
  for (const n of [3, 5, 7, 9, 11, 15, 21, 33]) {
    for (let seed = 1; seed <= 15; seed++) {
      const rng = Swiss.createRandom(seed * 1000 + n);
      const t = makeTournament(n);
      const rounds = Math.min(n, Swiss.suggestedRounds(n) + 3); // além do sugerido, até n rodadas
      const byes = new Set();
      for (let r = 0; r < rounds; r++) {
        const round = Swiss.generateRound(t);
        assert.notEqual(round.bye, null, `n=${n} deveria ter folga`);
        assert.ok(!byes.has(round.bye), `n=${n} seed=${seed}: ${round.bye} folgou duas vezes`);
        assert.equal(round.byeRepeated, false);
        byes.add(round.bye);
        randomResults(t, rng);
      }
    }
  }
});

test("T5b — com mais rodadas que jogadores, a folga repete o mínimo e avisa", () => {
  const t = makeTournament(3);
  const rng = Swiss.createRandom(7);
  for (let r = 0; r < 3; r++) { Swiss.generateRound(t); randomResults(t, rng); }
  const r4 = Swiss.generateRound(t);
  assert.equal(r4.byeRepeated, true);
  const byes = Swiss.summarize(t, 3).byes;
  assert.deepEqual([byes[1], byes[2], byes[3]], [1, 1, 1]);
});

test("T6 — sem revanche em até ⌈log₂ N⌉ rodadas", () => {
  const sizes = [];
  for (let n = 2; n <= 40; n++) sizes.push(n);
  sizes.push(50, 64, 65, 77, 99, 100);
  for (const n of sizes) {
    for (let seed = 1; seed <= 10; seed++) {
      const rng = Swiss.createRandom(seed * 7919 + n);
      const t = makeTournament(n);
      const rounds = Swiss.suggestedRounds(n);
      for (let r = 0; r < rounds; r++) {
        const round = Swiss.generateRound(t);
        assert.deepEqual(round.rematches, [], `n=${n} seed=${seed} rodada ${r + 1}: revanche`);
        // todo jogador aparece exatamente uma vez na rodada
        const ids = round.pairings.flatMap((g) => [g.a, g.b]).concat(round.bye == null ? [] : [round.bye]);
        assert.equal(ids.length, n);
        assert.equal(new Set(ids).size, n);
        randomResults(t, rng);
      }
      for (const [k, c] of allPairs(t)) assert.equal(c, 1, `n=${n} seed=${seed}: par ${k} repetido`);
    }
  }
});

test("T7 — exportar e importar reproduz o mesmo estado", () => {
  const t = makeTournament(9);
  const rng = Swiss.createRandom(42);
  for (let r = 0; r < 3; r++) { Swiss.generateRound(t); randomResults(t, rng); }
  Swiss.generateRound(t); // rodada 4 sem resultados
  const text = Swiss.serialize(t);
  const back = Swiss.parseTournament(text);
  assert.deepEqual(back, t);
  assert.deepEqual(Swiss.computeStandings(back), Swiss.computeStandings(t));
  // continua funcionando depois de importar
  randomResults(back, rng);
  Swiss.generateRound(back);
  assert.equal(back.rounds.length, 5);
});

// ---------------------------------------------------------------------------
// Regras complementares
// ---------------------------------------------------------------------------

test("pontuação 2/1/0 e folga = 2", () => {
  const t = makeTournament(3); // 3 folga; 1×2
  Swiss.generateRound(t);
  setResults(t, { draws: [1, 2] });
  const p = Swiss.summarize(t).points;
  assert.deepEqual([p[1], p[2], p[3]], [1, 1, 2]);
});

test("folga depois da 1ª rodada: o mais abaixo que ainda não folgou [PROVISÓRIO]", () => {
  const t = makeTournament(5); // R1: 5 folga; 1×4, 2×3
  Swiss.generateRound(t);
  setResults(t, { winners: [4, 3] }); // 5,4,3 com 2 pts; 1,2 com 0
  const r2 = Swiss.generateRound(t);
  // ordenação: 3,4,5 (2) · 1,2 (0) → o último é 2, que não folgou
  assert.equal(r2.bye, 2);
});

test("flutuante pula o grupo vazio e vai para o próximo grupo existente [PROVISÓRIO]", () => {
  const t = makeTournament(6); // R1: 1×6, 2×5, 3×4
  Swiss.generateRound(t);
  setResults(t, { winners: [1, 2, 3] }); // 2 pts {1,2,3}; ninguém com 1; 0 pts {4,5,6}
  const r2 = Swiss.generateRound(t);
  // 1 desce e pega o último do grupo de 0 pts; 6 é revanche → pega o penúltimo (5)
  assert.deepEqual(pairSet(r2), sortedSet(["2×3", "1×5", "4×6"]));
  assert.deepEqual(r2.rematches, []);
});

test("revanche na 1ª opção: 1º tenta o penúltimo", () => {
  // Força um histórico em que 1 já jogou com 4, e todos têm os mesmos pontos.
  const res = Swiss.pairRound({
    ids: [1, 2, 3, 4],
    points: { 1: 2, 2: 2, 3: 2, 4: 2 },
    byes: {},
    played: { [Swiss.pairKey(1, 4)]: 1 }
  });
  assert.equal(res.method, "regra");
  assert.deepEqual(res.pairs, [[1, 3], [2, 4]]);
});

test("revanche inevitável: usa o mínimo e informa", () => {
  // 1×2 e 3×4 já se enfrentaram, 1×3 e 2×4 também; só resta 1×4, 2×3.
  const played = {};
  for (const [a, b] of [[1, 2], [3, 4], [1, 3], [2, 4], [1, 4], [2, 3]]) played[Swiss.pairKey(a, b)] = 1;
  const res = Swiss.pairRound({ ids: [1, 2, 3, 4], points: { 1: 0, 2: 0, 3: 0, 4: 0 }, byes: {}, played });
  assert.equal(res.pairs.length, 2);
  assert.equal(res.rematches.length, 2);

  // Só um par livre: deve ser usado, com uma única revanche.
  const played2 = { ...played };
  delete played2[Swiss.pairKey(1, 4)];
  const res2 = Swiss.pairRound({ ids: [1, 2, 3, 4], points: { 1: 0, 2: 0, 3: 0, 4: 0 }, byes: {}, played: played2 });
  assert.equal(res2.rematches.length, 1);
  assert.ok(res2.pairs.some(([a, b]) => Swiss.pairKey(a, b) === Swiss.pairKey(1, 4)));
});

test("backtracking resolve quando a regra gulosa não fecha", () => {
  // Grupo único 1..4. 1 já jogou com 3 e 4; 2 já jogou com 3.
  // Regra: 1 pega 2 (único livre), sobra 3×4 → ok. Agora 3 também já jogou com 4:
  // regra: 1×2, 3×4 revanche → 3 desce, 4 desce, sobram 3 e 4 sem par → backtracking.
  // Solução sem revanche não existe com 1×2 fixo; a busca deve achar a de menor revanche.
  const played = {};
  for (const [a, b] of [[1, 3], [1, 4], [2, 3], [3, 4]]) played[Swiss.pairKey(a, b)] = 1;
  const res = Swiss.pairRound({ ids: [1, 2, 3, 4], points: { 1: 0, 2: 0, 3: 0, 4: 0 }, byes: {}, played });
  assert.equal(res.method, "backtracking");
  assert.equal(res.rematches.length, 1);
});

test("número de rodadas sugerido = ⌈log₂ N⌉", () => {
  assert.equal(Swiss.suggestedRounds(2), 1);
  assert.equal(Swiss.suggestedRounds(8), 3);
  assert.equal(Swiss.suggestedRounds(9), 4);
  assert.equal(Swiss.suggestedRounds(100), 7);
});

// ---------------------------------------------------------------------------
// Fluxo e restrições
// ---------------------------------------------------------------------------

test("inscrições fecham ao iniciar; lista inicial só muda antes", () => {
  const t = Swiss.createTournament("X");
  Swiss.addPlayer(t, "  Ana   Maria ");
  Swiss.addPlayer(t, "Bruno");
  assert.equal(t.players[0].name, "Ana Maria");
  assert.throws(() => Swiss.addPlayer(t, "   "), /obrigatório/);
  Swiss.movePlayer(t, 1, 0);
  assert.deepEqual(t.players.map((p) => p.name), ["Bruno", "Ana Maria"]);
  Swiss.startTournament(t);
  assert.throws(() => Swiss.addPlayer(t, "Carla"), /fechadas/);
  assert.throws(() => Swiss.removePlayer(t, 1));
  assert.throws(() => Swiss.renamePlayer(t, 1, "Z"));
  assert.throws(() => Swiss.movePlayer(t, 0, 1));
  assert.throws(() => Swiss.shufflePlayers(t));
});

test("não inicia com menos de 2 jogadores; limite de 100", () => {
  const t = Swiss.createTournament("X");
  Swiss.addPlayer(t, "Só");
  assert.throws(() => Swiss.startTournament(t), /pelo menos/);
  for (let i = 2; i <= 100; i++) Swiss.addPlayer(t, "J" + i);
  assert.throws(() => Swiss.addPlayer(t, "J101"), /Limite/);
});

test("sorteio embaralha a lista inicial", () => {
  const t = Swiss.createTournament("X");
  for (let i = 1; i <= 10; i++) Swiss.addPlayer(t, String(i));
  Swiss.shufflePlayers(t, Swiss.createRandom(3));
  const names = t.players.map((p) => p.name);
  assert.notDeepEqual(names, ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
  assert.deepEqual([...names].sort((a, b) => a - b), ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
});

test("próxima rodada só com todos os resultados; correção só na rodada atual", () => {
  const t = makeTournament(4);
  Swiss.generateRound(t);
  assert.equal(Swiss.canGenerateRound(t).ok, false);
  assert.throws(() => Swiss.generateRound(t), /todos os resultados/);
  Swiss.setResult(t, 1, 1, "A");
  Swiss.setResult(t, 1, 2, "D");
  Swiss.setResult(t, 1, 1, "B"); // correção na rodada atual
  assert.equal(t.rounds[0].pairings[0].result, "B");
  Swiss.generateRound(t);
  assert.throws(() => Swiss.setResult(t, 1, 1, "A"), /rodada atual/);
  assert.throws(() => Swiss.setResult(t, 2, 1, "X"), /inválido/);
});

test("encerrar: exige resultados lançados e bloqueia novas rodadas", () => {
  const t = makeTournament(4);
  Swiss.generateRound(t);
  assert.throws(() => Swiss.finishTournament(t));
  setResults(t, { winners: [1, 2] });
  Swiss.finishTournament(t);
  assert.equal(t.status, "finished");
  assert.throws(() => Swiss.generateRound(t), /encerrado/);
  assert.throws(() => Swiss.setResult(t, 1, 1, "D"));
});

// ---------------------------------------------------------------------------
// Classificação e desempate [PROVISÓRIO]
// ---------------------------------------------------------------------------

test("classificação: pontos e Buchholz (folga soma 0)", () => {
  const t = makeTournament(3); // R1: 3 folga, 1×2
  Swiss.generateRound(t);
  setResults(t, { winners: [1] }); // 1:2, 2:0, 3:2 (folga)
  const st = Swiss.computeStandings(t);
  const by = Object.fromEntries(st.map((r) => [r.id, r]));
  assert.equal(by[1].buchholz, 0); // adversário 2 tem 0
  assert.equal(by[2].buchholz, 2); // adversário 1 tem 2
  assert.equal(by[3].buchholz, 0); // folga soma 0
  // 1 e 3 empatados em pontos e Buchholz, não se enfrentaram → posição dividida
  assert.equal(by[1].label, "1º-2º");
  assert.equal(by[3].label, "1º-2º");
  assert.equal(by[2].label, "3º");
});

test("classificação: empatados que se enfrentaram (confronto direto e Buchholz concordam)", () => {
  const t = makeTournament(4); // R1: 1×4, 2×3
  Swiss.generateRound(t);
  setResults(t, { winners: [1, 2] });
  Swiss.generateRound(t); // R2: 1×2, 3×4
  setResults(t, { winners: [1, 3] });
  // pontos: 1=4, 2=2, 3=2, 4=0. 2 e 3 empatam; 2 venceu 3 no confronto direto.
  // Buchholz de 2: (3:2)+(1:4)=6; de 3: (2:2)+(4:0)=2 → também favorece o 2.
  const st = Swiss.computeStandings(t);
  assert.deepEqual(st.map((r) => [r.id, r.label]), [[1, "1º"], [2, "2º"], [3, "3º"], [4, "4º"]]);
  assert.equal(st[1].buchholz, 6);
  assert.equal(st[2].buchholz, 2);
});

test("classificação: confronto direto desempata quando todos jogaram entre si", () => {
  // Monta manualmente: 1 venceu 2; ambos com mesmos pontos e Buchholz.
  const t = Swiss.createTournament("X");
  for (let i = 1; i <= 2; i++) Swiss.addPlayer(t, String(i));
  Swiss.startTournament(t);
  t.rounds = [
    { number: 1, pairings: [{ table: 1, a: 1, b: 2, result: "B" }], bye: null, rematches: [], byeRepeated: false },
    { number: 2, pairings: [{ table: 1, a: 1, b: 2, result: "A" }], bye: null, rematches: [], byeRepeated: false },
    { number: 3, pairings: [{ table: 1, a: 1, b: 2, result: "B" }], bye: null, rematches: [], byeRepeated: false }
  ];
  // 2 tem 4 pts, 1 tem 2 → sem empate. Ajusta: rodada 3 empate → 1:3, 2:3, Buchholz 3/3.
  t.rounds[2].pairings[0].result = "D";
  let st = Swiss.computeStandings(t);
  // empatados em tudo, confronto direto também empatado (3×3) → divididos
  assert.equal(st[0].label, "1º-2º");

  // Agora com 3 jogadores em triangular onde o confronto direto decide.
  const u = Swiss.createTournament("Y");
  for (let i = 1; i <= 4; i++) Swiss.addPlayer(u, String(i));
  Swiss.startTournament(u);
  u.rounds = [
    { number: 1, pairings: [{ table: 1, a: 1, b: 2, result: "A" }, { table: 2, a: 3, b: 4, result: "A" }], bye: null, rematches: [], byeRepeated: false },
    { number: 2, pairings: [{ table: 1, a: 1, b: 3, result: "B" }, { table: 2, a: 2, b: 4, result: "A" }], bye: null, rematches: [], byeRepeated: false },
    { number: 3, pairings: [{ table: 1, a: 1, b: 4, result: "A" }, { table: 2, a: 2, b: 3, result: "D" }], bye: null, rematches: [], byeRepeated: false }
  ];
  // pts: 1=4, 2=3, 3=5, 4=0 → sem empate; só confere que não quebra
  st = Swiss.computeStandings(u);
  assert.deepEqual(st.map((r) => r.id), [3, 1, 2, 4]);
});

test("classificação: confronto direto entre dois empatados", () => {
  // 1 e 2 empatam em pontos e Buchholz, e 2 venceu 1 → 2 fica à frente.
  const t = Swiss.createTournament("X");
  for (let i = 1; i <= 4; i++) Swiss.addPlayer(t, String(i));
  Swiss.startTournament(t);
  t.rounds = [
    { number: 1, pairings: [{ table: 1, a: 1, b: 2, result: "B" }, { table: 2, a: 3, b: 4, result: "D" }], bye: null, rematches: [], byeRepeated: false },
    { number: 2, pairings: [{ table: 1, a: 1, b: 3, result: "A" }, { table: 2, a: 2, b: 4, result: "B" }], bye: null, rematches: [], byeRepeated: false },
    { number: 3, pairings: [{ table: 1, a: 1, b: 4, result: "D" }, { table: 2, a: 2, b: 3, result: "D" }], bye: null, rematches: [], byeRepeated: false }
  ];
  // 1: L,W,D = 3 ; 2: W,L,D = 3 ; 3: D,L,D = 2 ; 4: D,W,D = 4
  // Buchholz 1: 2(3)+3(2)+4(4) = 9 ; Buchholz 2: 1(3)+4(4)+3(2) = 9 → confronto direto: 2 venceu
  const st = Swiss.computeStandings(t);
  assert.deepEqual(st.map((r) => [r.id, r.label]), [[4, "1º"], [2, "2º"], [1, "3º"], [3, "4º"]]);
});

// ---------------------------------------------------------------------------
// RF21 e RF22: cadastro de vários jogadores (arquivo .txt e lista com vírgulas)
// ---------------------------------------------------------------------------

test("RF22 — separa nomes por vírgula e arruma os espaços", () => {
  assert.deepEqual(
    Swiss.parsePlayerNames("Ana,Bruno ,  Carla   Souza ,Davi"),
    ["Ana", "Bruno", "Carla Souza", "Davi"]
  );
});

test("RF21 — separa nomes por linha (Linux \\n e Windows \\r\\n)", () => {
  assert.deepEqual(Swiss.parsePlayerNames("Ana\nBruno\nCarla"), ["Ana", "Bruno", "Carla"]);
  assert.deepEqual(Swiss.parsePlayerNames("Ana\r\nBruno\r\nCarla\r\n"), ["Ana", "Bruno", "Carla"]);
});

test("RF21/RF22 — ignora linhas em branco e vírgulas sobrando; aceita os dois formatos misturados", () => {
  const text = "\n  Ana, Bruno\n\n,,Carla,\n   \nDavi  \n";
  assert.deepEqual(Swiss.parsePlayerNames(text), ["Ana", "Bruno", "Carla", "Davi"]);
  assert.deepEqual(Swiss.parsePlayerNames(""), []);
  assert.deepEqual(Swiss.parsePlayerNames(" , ,\n"), []);
});

test("RF22 — cadastra vários jogadores na ordem digitada", () => {
  const t = Swiss.createTournament("X");
  Swiss.addPlayer(t, "Zé");
  const added = Swiss.addPlayersFromText(t, "Ana, Bruno, Carla");
  assert.equal(added.length, 3);
  assert.deepEqual(t.players.map((p) => p.name), ["Zé", "Ana", "Bruno", "Carla"]);
  // ids continuam a sequência normal
  assert.deepEqual(t.players.map((p) => p.id), [1, 2, 3, 4]);
});

test("RF21 — cadastra jogadores a partir do conteúdo de um .txt (um por linha, com acentos)", () => {
  const t = Swiss.createTournament("X");
  const fileContent = "João da Silva\r\nMárcia Conceição\r\n\r\nÍtalo\r\n";
  Swiss.addPlayersFromText(t, fileContent);
  assert.deepEqual(t.players.map((p) => p.name), ["João da Silva", "Márcia Conceição", "Ítalo"]);
});

test("RF21/RF22 — texto sem nenhum nome dá erro e não cadastra ninguém", () => {
  const t = Swiss.createTournament("X");
  assert.throws(() => Swiss.addPlayersFromText(t, " , \n\n ,"), /Nenhum nome/);
  assert.equal(t.players.length, 0);
});

test("RF21/RF22 — tudo ou nada: se não couberem todos no limite, ninguém é cadastrado", () => {
  const t = Swiss.createTournament("X");
  for (let i = 1; i <= 98; i++) Swiss.addPlayer(t, "J" + i);
  assert.throws(() => Swiss.addPlayersFromText(t, "A, B, C"), /vagas restantes: 2/);
  assert.equal(t.players.length, 98);
  Swiss.addPlayersFromText(t, "A, B"); // exatamente as 2 vagas que restam
  assert.equal(t.players.length, 100);
});

test("RF21/RF22 — tudo ou nada: um nome vazio na lista impede o cadastro de todos", () => {
  const t = Swiss.createTournament("X");
  assert.throws(() => Swiss.addPlayers(t, ["Ana", "   ", "Bruno"]), /obrigatório/);
  assert.equal(t.players.length, 0);
});

test("RF21/RF22 — não cadastra em lote depois de iniciar o torneio", () => {
  const t = makeTournament(4);
  assert.throws(() => Swiss.addPlayersFromText(t, "Ana, Bruno"), /fechadas/);
  assert.equal(t.players.length, 4);
});

test("RF21/RF22 — jogadores cadastrados em lote jogam normalmente", () => {
  const t = Swiss.createTournament("X");
  Swiss.addPlayersFromText(t, "A, B, C, D\nE\nF\nG\nH");
  Swiss.startTournament(t);
  const r = Swiss.generateRound(t);
  // 1ª rodada pela lista inicial: 1×8, 2×7, 3×6, 4×5
  assert.deepEqual(r.pairings.map((g) => [g.a, g.b]), [[1, 8], [2, 7], [3, 6], [4, 5]]);
});

test("classificação: confronto direto vem ANTES do Buchholz (RF14)", () => {
  // 8 jogadores, 3 rodadas montadas à mão.
  const t = Swiss.createTournament("X");
  for (let i = 1; i <= 8; i++) Swiss.addPlayer(t, String(i));
  Swiss.startTournament(t);
  const round = (number, games) => ({
    number,
    pairings: games.map(([a, b, result], i) => ({ table: i + 1, a, b, result })),
    bye: null, rematches: [], byeRepeated: false
  });
  t.rounds = [
    round(1, [[1, 2, "B"], [3, 7, "A"], [4, 8, "B"], [5, 6, "D"]]),
    round(2, [[1, 3, "A"], [2, 4, "B"], [5, 7, "A"], [6, 8, "A"]]),
    round(3, [[1, 5, "D"], [2, 6, "D"], [3, 8, "A"], [4, 7, "B"]])
  ];
  // Pontos: 3, 5 e 6 → 4 · 1 e 2 → 3 · 4, 7 e 8 → 2
  const st = Swiss.computeStandings(t);
  const by = Object.fromEntries(st.map((r) => [r.id, r]));

  // 1 e 2 empatam com 3 pontos e se enfrentaram: 2 venceu.
  // O Buchholz favorece o 1 (11 contra 9), mas o confronto direto vem antes → 2 fica à frente.
  assert.equal(by[1].points, 3);
  assert.equal(by[2].points, 3);
  assert.equal(by[1].buchholz, 11);
  assert.equal(by[2].buchholz, 9);
  assert.equal(by[2].label, "4º");
  assert.equal(by[1].label, "5º");

  // 3, 5 e 6 empatam com 4 pontos, mas o 3 não jogou com 5 nem com 6:
  // o confronto direto não se aplica e o Buchholz decide (5 e 6: 9; 3: 7).
  // 5 e 6 empatam também no Buchholz → dividem a posição.
  assert.equal(by[5].label, "1º-2º");
  assert.equal(by[6].label, "1º-2º");
  assert.equal(by[3].label, "3º");
});

test("importar rejeita arquivos inválidos", () => {
  assert.throws(() => Swiss.parseTournament("isto não é json"), /JSON/);
  assert.throws(() => Swiss.parseTournament("{}"), /não é um torneio/);
  const t = makeTournament(4);
  Swiss.generateRound(t);
  const bad = JSON.parse(Swiss.serialize(t));
  bad.rounds[0].pairings[0].b = 999;
  assert.throws(() => Swiss.parseTournament(JSON.stringify(bad)), /inexistente/);
});
