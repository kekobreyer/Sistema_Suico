/*
 * swiss.js: regras de um torneio no sistema suíço.
 * Serve para qualquer jogo ou esporte em que cada partida tem dois lados
 * e termina em vitória de um deles ou empate.
 *
 * Este arquivo NÃO mexe na tela (DOM). Ele só recebe dados, aplica as regras
 * e devolve resultados. Por isso pode ser usado em dois lugares:
 *   - no navegador: o index.html carrega este arquivo e o app.js usa o objeto `Swiss`;
 *   - no Node: os testes (tests/swiss.test.js) fazem require("../js/swiss.js").
 *
 * ---------------------------------------------------------------------------
 * Modelo de dados do torneio
 * ---------------------------------------------------------------------------
 * Quase toda função recebe o torneio como primeiro parâmetro, chamado `t`.
 * É um objeto comum, e é exatamente isso que vai para o localStorage e para o
 * arquivo .json exportado:
 *
 * {
 *   format: "torneio-suico",       // identifica arquivos deste sistema
 *   version: 1,
 *   name: "Torneio X",
 *   status: "setup" | "running" | "finished",  // inscrições / em andamento / encerrado
 *   nextId: 10,                    // próximo id livre para um jogador novo
 *   players: [{ id: 1, name: "Ana" }, ...],    // a ORDEM deste array é a lista inicial
 *   rounds: [{
 *     number: 1,
 *     pairings: [{ table: 1, a: 1, b: 8, result: null }],
 *         // result: null = ainda sem resultado
 *         //         "A"  = venceu o jogador a
 *         //         "B"  = venceu o jogador b
 *         //         "D"  = empate (de "draw")
 *     bye: 9,                      // id de quem folgou nesta rodada, ou null
 *     rematches: [[a, b], ...],    // revanches que não puderam ser evitadas
 *     byeRepeated: false,          // true se todos já tinham folgado e alguém folgou de novo
 *     method: "regra"              // como os pares foram feitos: "regra", "backtracking" ou "fallback"
 *   }]
 * }
 */

"use strict";

// ===========================================================================
// Configuração
// Os itens marcados [PROVISÓRIO] ainda podem mudar, por isso ficam todos aqui.
// ===========================================================================

const CONFIG = {
  points: { win: 2, draw: 1, loss: 0, bye: 2 },  // a folga vale o mesmo que uma vitória
  maxPlayers: 100,        // [PROVISÓRIO]
  minPlayers: 2,
  byeBuchholz: 0,         // quanto a folga soma no Buchholz de quem folgou
  searchBudget: 200000    // limite de tentativas do backtracking (evita travar a página)
};

const FORMAT = "torneio-suico";
const VERSION = 1;

// Quando alguém folga, registramos no histórico que ele "jogou contra" este id
// especial. É como se existisse um adversário invisível.
const BYE = "BYE";

// Resultados aceitos numa mesa (além de null, que significa "ainda não jogou").
const VALID_RESULTS = ["A", "B", "D"];

// ===========================================================================
// Utilidades
// ===========================================================================

/** Interrompe a operação com uma mensagem de erro, que a tela mostra ao usuário. */
function fail(message) {
  throw new Error(message);
}

/**
 * Cria uma chave única para um par de jogadores, não importa a ordem.
 * pairKey(3, 7) e pairKey(7, 3) devolvem "3-7".
 * Serve para registrar quem já jogou contra quem.
 */
function pairKey(a, b) {
  if (a < b) return a + "-" + b;
  return b + "-" + a;
}

/** Soma 1 no contador `counter[key]`, começando do zero se a chave ainda não existir. */
function addOne(counter, key) {
  if (counter[key] === undefined) counter[key] = 0;
  counter[key] += 1;
}

/**
 * Cria um gerador de números aleatórios previsível: com a mesma semente,
 * sai sempre a mesma sequência. Serve para os testes e para repetir um sorteio.
 *
 * Usa o método de Park-Miller: a cada chamada, multiplica o estado por 16807 e
 * fica com o resto da divisão por 2147483647 (um número primo).
 *
 * Devolve uma função. Cada chamada dela retorna um número de 0 (incluso) a 1 (excluso),
 * igual ao Math.random().
 */
function createRandom(seed) {
  const MODULUS = 2147483647;
  const MULTIPLIER = 16807;

  // O estado precisa ficar entre 1 e MODULUS - 1. Com zero, o gerador só devolveria zeros.
  let state = Math.abs(Math.floor(seed)) % MODULUS;
  if (state === 0) state = 1;

  return function () {
    state = (state * MULTIPLIER) % MODULUS;
    return (state - 1) / (MODULUS - 1);
  };
}

/**
 * Número de rodadas sugerido para n jogadores: log₂(n) arredondado para cima.
 * Ex.: 8 jogadores → 3 rodadas; 9 jogadores → 4 rodadas.
 */
function suggestedRounds(n) {
  if (n < 2) return 0;
  return Math.ceil(Math.log2(n));
}

// ===========================================================================
// Histórico e pontuação
// ===========================================================================

/**
 * Pontos que cada lado ganha numa partida.
 * Retorna { a, b } ou null se a partida ainda não tem resultado.
 */
function gamePoints(result) {
  const P = CONFIG.points;
  if (result === "A") return { a: P.win, b: P.loss };
  if (result === "B") return { a: P.loss, b: P.win };
  if (result === "D") return { a: P.draw, b: P.draw };
  return null;
}

/**
 * Traduz o resultado da mesa para o ponto de vista de um dos lados.
 * side: "a" ou "b".
 * Retorna "W" (vitória), "L" (derrota) ou "D" (empate).
 */
function outcomeFor(side, result) {
  if (result === "D") return "D";
  if (result === "A" && side === "a") return "W";
  if (result === "B" && side === "b") return "W";
  return "L";
}

/** Pontos correspondentes a "W", "D" ou "L". */
function pointsForOutcome(outcome) {
  if (outcome === "W") return CONFIG.points.win;
  if (outcome === "D") return CONFIG.points.draw;
  return CONFIG.points.loss;
}

/**
 * Resume o histórico do torneio.
 *
 * @param {object} t          torneio
 * @param {number} [uptoRound] considera só as rodadas 1..uptoRound (se omitido: todas)
 * @returns {{points, opponents, byes, played}}
 *   points[id]    pontos (contando só partidas com resultado lançado, mais as folgas)
 *   opponents[id] adversários enfrentados: [{ id, result: "W" | "D" | "L" }]
 *                 (a folga aparece como um adversário com id BYE)
 *   byes[id]      quantas folgas o jogador recebeu
 *   played[chave] quantas vezes o par se enfrentou (chave = pairKey(a, b))
 */
function summarize(t, uptoRound) {
  const points = {};
  const opponents = {};
  const byes = {};
  const played = {};

  for (const player of t.players) {
    points[player.id] = 0;
    opponents[player.id] = [];
    byes[player.id] = 0;
  }

  // Quantas rodadas considerar.
  let lastRound = t.rounds.length;
  if (uptoRound !== undefined && uptoRound !== null && uptoRound < lastRound) {
    lastRound = uptoRound;
  }

  for (let r = 0; r < lastRound; r++) {
    const round = t.rounds[r];

    // Folga: dá os pontos de uma vitória e entra no histórico como um jogo
    // contra o adversário invisível (BYE).
    if (round.bye !== null && round.bye !== undefined) {
      const id = round.bye;
      points[id] += CONFIG.points.bye;
      byes[id] += 1;
      opponents[id].push({ id: BYE, result: "W" });
      addOne(played, pairKey(id, BYE));
    }

    for (const game of round.pairings) {
      // O confronto conta como "já aconteceu" mesmo sem resultado lançado.
      addOne(played, pairKey(game.a, game.b));

      const gp = gamePoints(game.result);
      if (gp === null) continue; // partida ainda sem resultado: não soma pontos

      points[game.a] += gp.a;
      points[game.b] += gp.b;
      opponents[game.a].push({ id: game.b, result: outcomeFor("a", game.result) });
      opponents[game.b].push({ id: game.a, result: outcomeFor("b", game.result) });
    }
  }

  return { points: points, opponents: opponents, byes: byes, played: played };
}

// ===========================================================================
// Emparceiramento (como os pares de cada rodada são montados)
//
// A rodada é montada em camadas:
//   1. ordena os jogadores (pairingOrder);
//   2. se o número de jogadores for ímpar, escolhe quem folga (chooseBye);
//   3. tenta a regra simples do requisito (greedyPairing);
//   4. se a regra não fechar sem revanche, faz uma busca completa (searchPairing),
//      permitindo 0 revanches, depois 1, depois 2... até achar.
// ===========================================================================

/**
 * Ordenação da seção 5.2: mais pontos primeiro; em caso de empate,
 * quem vem antes na lista inicial.
 *
 * @param {Array<number>} ids    ids dos jogadores, na ordem da lista inicial
 * @param {object}        points pontos de cada jogador
 * @returns {Array<number>} uma cópia de `ids`, ordenada
 */
function pairingOrder(ids, points) {
  // Posição de cada jogador na lista inicial (0 = primeiro da lista).
  const seedPosition = {};
  for (let i = 0; i < ids.length; i++) {
    seedPosition[ids[i]] = i;
  }

  const order = ids.slice(); // cópia, para não alterar o array recebido
  order.sort(function (x, y) {
    if (points[x] !== points[y]) {
      return points[y] - points[x];           // mais pontos primeiro
    }
    return seedPosition[x] - seedPosition[y]; // depois, quem vem antes na lista inicial
  });
  return order;
}

/**
 * Escolhe quem folga (seção 5.3): o jogador mais abaixo na ordenação
 * que ainda não folgou nenhuma vez.
 *
 * Se todos já folgaram (acontece quando há mais rodadas que jogadores),
 * escolhe o mais abaixo entre os que folgaram menos vezes e marca `repeated`.
 *
 * @returns {{id, repeated}}
 */
function chooseBye(order, byes) {
  function byeCount(id) {
    if (byes[id] === undefined) return 0;
    return byes[id];
  }

  // Caso normal: de baixo para cima, o primeiro que nunca folgou.
  for (let i = order.length - 1; i >= 0; i--) {
    if (byeCount(order[i]) === 0) {
      return { id: order[i], repeated: false };
    }
  }

  // Todos já folgaram: de baixo para cima, quem tem menos folgas.
  // Usamos "<" (e não "<="), então no empate fica o que está mais abaixo.
  let fewest = Infinity;
  let chosen = null;
  for (let i = order.length - 1; i >= 0; i--) {
    if (byeCount(order[i]) < fewest) {
      fewest = byeCount(order[i]);
      chosen = order[i];
    }
  }
  return { id: chosen, repeated: true };
}

/**
 * Emparceiramento pela regra do requisito (seções 5.4, 5.5 e 5.6), sem revanches.
 *
 * Resumo da regra:
 *   - os jogadores são divididos em grupos de mesma pontuação;
 *   - dentro do grupo: 1º × último, 2º × penúltimo, ...;
 *   - se o grupo for ímpar, o 1º (mais forte) "desce" para o grupo de baixo;
 *   - quem desceu (o "flutuante") enfrenta o último do grupo de baixo;
 *   - se um par seria revanche, tenta o penúltimo, depois o antepenúltimo...
 *
 * @param {Array<number>} order     jogadores (já sem quem folga), na ordenação da seção 5.2
 * @param {object}        points    pontos de cada jogador
 * @param {function}      hasPlayed hasPlayed(a, b) diz se a e b já se enfrentaram
 * @returns {Array<[number, number]> | null} lista de pares, ou null se a regra
 *          não conseguir emparceirar todo mundo sem revanche
 */
function greedyPairing(order, points, hasPlayed) {
  // Posição de cada jogador na ordenação (0 = mais bem colocado).
  const rank = {};
  for (let i = 0; i < order.length; i++) {
    rank[order[i]] = i;
  }
  function byRank(x, y) {
    return rank[x] - rank[y];
  }

  // 1) Separa os jogadores em grupos de mesma pontuação, do maior para o menor.
  //    Como `order` já está ordenado por pontos, basta percorrer a lista e abrir
  //    um grupo novo sempre que a pontuação muda.
  //    Ex.: pontos 2,2,2,1,1,0,0,0  →  [[1,2,3], [4,5], [6,7,8]]
  const groups = [];
  for (const id of order) {
    const lastGroup = groups[groups.length - 1];
    if (lastGroup !== undefined && points[lastGroup[0]] === points[id]) {
      lastGroup.push(id);
    } else {
      groups.push([id]);
    }
  }

  const pairs = [];

  // Procura um adversário para `player` dentro de `pool`, começando pelo ÚLTIMO
  // e subindo, e pulando quem ele já enfrentou.
  // O escolhido é RETIRADO de `pool`.
  // Devolve o id do adversário, ou null se todos seriam revanche.
  function takeFromBottom(player, pool) {
    for (let i = pool.length - 1; i >= 0; i--) {
      if (!hasPlayed(player, pool[i])) {
        const opponent = pool[i];
        pool.splice(i, 1); // remove 1 elemento na posição i
        return opponent;
      }
    }
    return null;
  }

  // Emparceira os jogadores de `pool` entre si: 1º × último, 2º × penúltimo...
  // Quem não conseguir par aqui vai para `goingDown` (desce para o próximo grupo):
  //   - se sobrar um número ímpar de jogadores, o 1º (mais forte) desce;
  //   - se o 1º só tiver revanches disponíveis, ele desce também.
  // No final, `pool` fica vazio.
  function pairPool(pool, goingDown) {
    while (pool.length > 0) {
      // Número ímpar: o primeiro desce e olhamos de novo para os que sobraram.
      // (Isso é reavaliado a cada volta, porque alguém pode ter descido por revanche.)
      if (pool.length % 2 === 1) {
        goingDown.push(pool.shift()); // shift() tira e devolve o primeiro elemento
        continue;
      }

      const top = pool.shift();
      const opponent = takeFromBottom(top, pool);
      if (opponent !== null) {
        pairs.push([top, opponent]);
      } else {
        goingDown.push(top);
      }
    }
  }

  // 2) Percorre os grupos do maior para o menor.
  //    `floaters` (flutuantes) são os jogadores que desceram do grupo de cima.
  let floaters = [];
  for (const group of groups) {
    const pool = group.slice(); // cópia: o pool vai sendo esvaziado
    const goingDown = [];

    // 2a) Primeiro os flutuantes, do mais forte para o mais fraco: cada um pega
    //     o último do grupo (se for revanche, o penúltimo, e assim por diante).
    //     Se ninguém do grupo servir, ele continua descendo.
    floaters.sort(byRank);
    for (const floater of floaters) {
      const opponent = takeFromBottom(floater, pool);
      if (opponent !== null) {
        pairs.push([floater, opponent]);
      } else {
        goingDown.push(floater);
      }
    }

    // 2b) Depois, quem sobrou no grupo joga entre si.
    pairPool(pool, goingDown);

    floaters = goingDown;
  }

  // 3) Sobrou alguém depois do último grupo? Tenta emparceirá-los entre si.
  //    Se ainda assim sobrar alguém, a regra simples não resolveu.
  if (floaters.length > 0) {
    floaters.sort(byRank);
    const leftOver = [];
    pairPool(floaters, leftOver);
    if (leftOver.length > 0) return null;
  }

  return pairs;
}

/**
 * Backtracking (seção 5.6): testa combinações até achar um emparceiramento
 * completo com no máximo `maxRematches` revanches.
 *
 * "Backtracking" quer dizer: escolhe um par, tenta resolver o resto; se não der,
 * desfaz a escolha e tenta o próximo candidato.
 *
 * Preferência de adversário: pontuação mais parecida e, entre pontuações iguais,
 * de baixo para cima (para imitar a regra 1º × último).
 *
 * @param {number} budget número máximo de tentativas antes de desistir
 * @returns {{pairs, rematches} | null} null se não achou ou se estourou o limite
 */
function searchPairing(order, points, hasPlayed, maxRematches, budget) {
  const n = order.length;
  const used = new Array(n).fill(false); // used[i] = true quando order[i] já tem par
  const pairs = [];                      // pares escolhidos até agora
  let attempts = 0;                      // quantas tentativas já foram feitas
  let gaveUp = false;                    // vira true quando estoura o limite

  // Para cada posição i, monta a lista de adversários a tentar, em ordem de preferência.
  // Só entram posições j > i: a busca sempre emparceira o primeiro jogador sem par,
  // então quem está acima de i já tem par quando chegamos em i.
  const candidates = [];
  for (let i = 0; i < n; i++) {
    const player = order[i];
    const list = [];
    for (let j = i + 1; j < n; j++) {
      list.push(j);
    }
    list.sort(function (x, y) {
      const diffX = Math.abs(points[player] - points[order[x]]);
      const diffY = Math.abs(points[player] - points[order[y]]);
      if (diffX !== diffY) {
        return diffX - diffY; // pontuação mais parecida primeiro
      }
      return y - x;           // empate: o de mais baixo primeiro
    });
    candidates.push(list);
  }

  // Tenta completar o emparceiramento a partir da situação atual.
  // `rematchesLeft` é quantas revanches ainda podem ser usadas.
  // Devolve true se conseguiu (a resposta fica em `pairs`).
  function tryToComplete(rematchesLeft) {
    attempts++;
    if (attempts > budget) {
      gaveUp = true;
      return false;
    }

    // Pega o primeiro jogador que ainda está sem par.
    const i = used.indexOf(false);
    if (i === -1) return true; // todo mundo tem par: achamos uma solução

    used[i] = true;
    for (const j of candidates[i]) {
      if (used[j]) continue;

      const isRematch = hasPlayed(order[i], order[j]);
      if (isRematch && rematchesLeft === 0) continue; // não podemos usar mais revanches

      // Experimenta o par (i, j) e tenta resolver o resto...
      used[j] = true;
      pairs.push([order[i], order[j]]);
      let remaining = rematchesLeft;
      if (isRematch) remaining = rematchesLeft - 1;
      if (tryToComplete(remaining)) return true;

      // ...não deu certo: desfaz e passa para o próximo candidato.
      pairs.pop();
      used[j] = false;
      if (gaveUp) break;
    }
    used[i] = false;
    return false;
  }

  if (!tryToComplete(maxRematches)) return null;

  const rematches = pairs.filter(function (pair) {
    return hasPlayed(pair[0], pair[1]);
  });
  return { pairs: pairs, rematches: rematches };
}

/**
 * Gera os pares de uma rodada.
 *
 * @param {object} input
 *   ids:    ids dos jogadores, na ordem da lista inicial
 *   points: { id: pontos antes desta rodada }
 *   byes:   { id: quantas folgas já teve }
 *   played: { pairKey: quantas vezes o par já se enfrentou }
 *   searchBudget: (opcional) limite de tentativas do backtracking
 * @returns {{bye, byeRepeated, pairs: Array<[a, b]>, rematches: Array<[a, b]>, method}}
 */
function pairRound(input) {
  let played = input.played;
  if (played === undefined || played === null) played = {};
  let byes = input.byes;
  if (byes === undefined || byes === null) byes = {};

  function hasPlayed(a, b) {
    const times = played[pairKey(a, b)];
    return times !== undefined && times > 0;
  }

  let order = pairingOrder(input.ids, input.points);

  // Número ímpar de jogadores: alguém folga e sai da lista antes de emparceirar.
  let bye = null;
  let byeRepeated = false;
  if (order.length % 2 === 1) {
    const choice = chooseBye(order, byes);
    bye = choice.id;
    byeRepeated = choice.repeated;
    order = order.filter(function (id) { return id !== bye; });
  }

  // Primeira tentativa: a regra simples.
  const pairs = greedyPairing(order, input.points, hasPlayed);
  if (pairs !== null) {
    return { bye: bye, byeRepeated: byeRepeated, pairs: pairs, rematches: [], method: "regra" };
  }

  // A regra não fechou: backtracking, primeiro sem revanche nenhuma,
  // depois aceitando 1, depois 2... Assim o resultado usa o mínimo de revanches.
  let budget = input.searchBudget;
  if (!budget) budget = CONFIG.searchBudget;
  for (let allowed = 0; allowed <= order.length / 2; allowed++) {
    const found = searchPairing(order, input.points, hasPlayed, allowed, budget);
    if (found !== null) {
      return {
        bye: bye,
        byeRepeated: byeRepeated,
        pairs: found.pairs,
        rematches: found.rematches,
        method: "backtracking"
      };
    }
  }

  // Na prática não chega aqui: com revanches liberadas sempre existe solução.
  // Só acontece se o backtracking estourar o limite de tentativas.
  // Nesse caso emparceira na ordem: 1º × 2º, 3º × 4º, ...
  const fallback = [];
  for (let i = 0; i < order.length; i += 2) {
    fallback.push([order[i], order[i + 1]]);
  }
  return {
    bye: bye,
    byeRepeated: byeRepeated,
    pairs: fallback,
    rematches: fallback.filter(function (pair) { return hasPlayed(pair[0], pair[1]); }),
    method: "fallback"
  };
}

// ===========================================================================
// Classificação e desempate (seção 5.9) [PROVISÓRIO]
//
// Critérios, nesta ordem (RF14):
//   1. pontos;
//   2. confronto direto, só se todos os empatados jogaram entre si;
//   3. Buchholz: soma dos pontos de todos os adversários que o jogador enfrentou
//      (quem enfrentou adversários mais fortes fica na frente);
//   4. se continuar empatado, os jogadores dividem a posição (ex.: "3º-4º").
// ===========================================================================

/**
 * Monta a tabela de classificação.
 *
 * @returns Array<{id, name, seed, points, buchholz, rank, rankEnd, label}>
 *   seed:          posição na lista inicial (começa em 1)
 *   rank..rankEnd: faixa de posições (iguais quando não há empate)
 *   label:         texto da posição, ex.: "3º" ou "3º-4º"
 */
function computeStandings(t) {
  const summary = summarize(t);

  // 1) Uma linha por jogador, com pontos e Buchholz.
  const rows = [];
  for (let i = 0; i < t.players.length; i++) {
    const player = t.players[i];

    let buchholz = 0;
    for (const opponent of summary.opponents[player.id]) {
      if (opponent.id === BYE) {
        buchholz += CONFIG.byeBuchholz;
      } else {
        buchholz += summary.points[opponent.id];
      }
    }

    rows.push({
      id: player.id,
      name: player.name,
      seed: i + 1,
      points: summary.points[player.id],
      buchholz: buchholz
    });
  }

  // 2) Ordena por pontos (mais pontos primeiro). No empate, deixa na ordem da
  //    lista inicial só para ter uma ordem fixa; quem decide é o desempate abaixo.
  rows.sort(function (x, y) {
    if (x.points !== y.points) return y.points - x.points;
    return x.seed - y.seed;
  });

  // 3) Desempate, em etapas:
  //    a) quem tem os mesmos pontos forma um "bloco";
  //    b) o bloco passa pelo confronto direto, que pode quebrá-lo em grupos menores;
  //    c) cada grupo que continuar empatado é ordenado pelo Buchholz;
  //    d) quem empatar até no Buchholz divide a posição.
  //    No fim, `tiedGroups` é uma lista de grupos em ordem de classificação;
  //    quem está no mesmo grupo divide a posição.
  const tiedGroups = [];
  let start = 0;
  while (start < rows.length) {
    // Avança `end` enquanto os jogadores têm os mesmos pontos que rows[start].
    let end = start;
    while (end < rows.length && rows[end].points === rows[start].points) {
      end++;
    }

    const block = rows.slice(start, end); // jogadores das posições start até end - 1
    for (const group of headToHead(block, summary)) {   // etapa b
      for (const subgroup of splitByBuchholz(group)) {  // etapa c
        tiedGroups.push(subgroup);
      }
    }
    start = end;
  }

  // 4) Distribui as posições. Um grupo de 2 que começa na 3ª posição fica "3º-4º".
  const standings = [];
  let position = 1;
  for (const group of tiedGroups) {
    const first = position;
    const last = position + group.length - 1;

    // Dentro de um empate, mostra na ordem da lista inicial.
    group.sort(function (x, y) { return x.seed - y.seed; });

    for (const row of group) {
      row.rank = first;
      row.rankEnd = last;
      if (first === last) {
        row.label = first + "º";
      } else {
        row.label = first + "º-" + last + "º";
      }
      standings.push(row);
    }
    position = last + 1;
  }
  return standings;
}

/**
 * Desempate pelo Buchholz: ordena o grupo do maior Buchholz para o menor e
 * junta quem tiver o mesmo valor (esses continuam empatados e dividem a posição).
 *
 * @param {Array} group linhas da classificação que continuam empatadas
 * @returns {Array<Array>} lista de grupos, do maior Buchholz para o menor
 */
function splitByBuchholz(group) {
  const sorted = group.slice();
  sorted.sort(function (x, y) { return y.buchholz - x.buchholz; });

  const groups = [];
  for (const row of sorted) {
    const lastGroup = groups[groups.length - 1];
    if (lastGroup !== undefined && lastGroup[0].buchholz === row.buchholz) {
      lastGroup.push(row);
    } else {
      groups.push([row]);
    }
  }
  return groups;
}

/**
 * Confronto direto entre jogadores empatados.
 *
 * Só vale se TODOS os empatados jogaram entre si. Nesse caso, ordena pelos pontos
 * feitos apenas nas partidas entre eles ("mini-pontos"); quem continuar empatado
 * divide a posição.
 *
 * @param {Array} block   linhas da classificação empatadas
 * @param {object} summary resultado de summarize(t)
 * @returns {Array<Array>} lista de grupos; cada grupo divide uma posição
 */
function headToHead(block, summary) {
  if (block.length < 2) return [block];

  const inBlock = {};    // inBlock[id] = true se o jogador faz parte do bloco
  const miniPoints = {}; // pontos feitos só contra os outros do bloco
  for (const row of block) {
    inBlock[row.id] = true;
    miniPoints[row.id] = 0;
  }

  // Percorre as partidas de cada um, olhando só os adversários de dentro do bloco.
  const met = {}; // met[pairKey] = true se o par já se enfrentou
  for (const row of block) {
    for (const opponent of summary.opponents[row.id]) {
      if (inBlock[opponent.id] !== true) continue;
      met[pairKey(row.id, opponent.id)] = true;
      miniPoints[row.id] += pointsForOutcome(opponent.result);
    }
  }

  // Se algum par do bloco nunca se enfrentou, o confronto direto não se aplica
  // e todos continuam empatados.
  for (let a = 0; a < block.length; a++) {
    for (let b = a + 1; b < block.length; b++) {
      if (met[pairKey(block[a].id, block[b].id)] !== true) return [block];
    }
  }

  // Ordena pelos mini-pontos (maior primeiro) e junta quem tiver o mesmo valor.
  const sorted = block.slice();
  sorted.sort(function (x, y) { return miniPoints[y.id] - miniPoints[x.id]; });

  const groups = [];
  for (const row of sorted) {
    const lastGroup = groups[groups.length - 1];
    if (lastGroup !== undefined && miniPoints[lastGroup[0].id] === miniPoints[row.id]) {
      lastGroup.push(row);
    } else {
      groups.push([row]);
    }
  }
  return groups;
}

// ===========================================================================
// Operações sobre o torneio
// Todas recebem o torneio `t` e o ALTERAM diretamente. Quando a operação não
// é permitida, lançam um erro com uma mensagem para o usuário.
// ===========================================================================

function createTournament(name) {
  if (name === undefined || name === null) name = "";
  name = String(name).trim();
  if (name === "") fail("Informe o nome do torneio.");
  return {
    format: FORMAT,
    version: VERSION,
    name: name,
    status: "setup",
    nextId: 1,
    players: [],
    rounds: []
  };
}

/** Garante que o torneio está na situação esperada; se não estiver, mostra `message`. */
function requireStatus(t, status, message) {
  if (t.status !== status) fail(message);
}

/**
 * Arruma os espaços de um nome: troca qualquer sequência de espaços (ou tabs e
 * quebras de linha) por um único espaço e tira os espaços das pontas.
 * Ex.: "  Ana   Maria " → "Ana Maria".
 */
function normalizeSpaces(name) {
  if (name === undefined || name === null) name = "";
  return String(name).replace(/\s+/g, " ").trim();
}

/** Arruma os espaços do nome e garante que ele não ficou vazio. */
function cleanName(name) {
  name = normalizeSpaces(name);
  if (name === "") fail("O nome do jogador é obrigatório.");
  return name;
}

/** Procura um jogador pelo id. Retorna o jogador ou null. */
function findPlayer(t, id) {
  for (const player of t.players) {
    if (player.id === id) return player;
  }
  return null;
}

function addPlayer(t, name) {
  requireStatus(t, "setup", "As inscrições estão fechadas.");
  if (t.players.length >= CONFIG.maxPlayers) {
    fail("Limite de " + CONFIG.maxPlayers + " jogadores atingido.");
  }
  // Cada jogador novo recebe o próximo id livre. Ids nunca são reaproveitados,
  // mesmo que alguém seja removido.
  const player = { id: t.nextId, name: cleanName(name) };
  t.nextId = t.nextId + 1;
  t.players.push(player);
  return player;
}

// ---------------------------------------------------------------------------
// Cadastro de vários jogadores de uma vez
//   RF21: a partir de um arquivo .txt (um nome por linha);
//   RF22: a partir de nomes separados por vírgula ("Ana, Bruno, Carla").
// ---------------------------------------------------------------------------

/**
 * Separa um texto em uma lista de nomes.
 * Aceita nomes separados por vírgula, um por linha, ou as duas coisas misturadas.
 * Pedaços vazios (linhas em branco, vírgulas sobrando) são ignorados.
 *
 * Ex.: "Ana, Bruno\nCarla,,\n\n  Davi  " → ["Ana", "Bruno", "Carla", "Davi"]
 */
function parsePlayerNames(text) {
  if (text === undefined || text === null) text = "";

  // Corta o texto em cada vírgula e em cada quebra de linha.
  // A quebra de linha pode ser \n (Linux/Mac) ou \r\n (Windows); por isso
  // cortamos tanto no \r quanto no \n. Os pedaços vazios que sobram são ignorados abaixo.
  const pieces = String(text).split(/[,\r\n]/);

  const names = [];
  for (const piece of pieces) {
    const name = normalizeSpaces(piece);
    if (name !== "") names.push(name);
  }
  return names;
}

/**
 * Cadastra vários jogadores, na ordem em que aparecem em `names`.
 *
 * É "tudo ou nada": se houver qualquer problema (inscrições fechadas, lista vazia,
 * nome vazio ou falta de vagas), nenhum jogador é cadastrado.
 *
 * @param {Array<string>} names nomes dos jogadores
 * @returns {Array<object>} os jogadores criados
 */
function addPlayers(t, names) {
  requireStatus(t, "setup", "As inscrições estão fechadas.");
  if (names.length === 0) fail("Nenhum nome de jogador encontrado.");

  const freeSpots = CONFIG.maxPlayers - t.players.length;
  if (names.length > freeSpots) {
    fail("Não há vagas para " + names.length + " jogadores. Limite: " +
         CONFIG.maxPlayers + " jogadores; vagas restantes: " + freeSpots + ".");
  }

  // Primeiro confere TODOS os nomes. Assim, se algum estiver vazio, o erro
  // acontece antes de cadastrar qualquer um.
  const cleanedNames = [];
  for (const name of names) {
    cleanedNames.push(cleanName(name));
  }

  // Tudo certo: agora cadastra um por um.
  const added = [];
  for (const name of cleanedNames) {
    added.push(addPlayer(t, name));
  }
  return added;
}

/**
 * Cadastra os jogadores contidos num texto: o conteúdo de um arquivo .txt (RF21)
 * ou o que foi digitado com vírgulas (RF22).
 * Retorna os jogadores criados.
 */
function addPlayersFromText(t, text) {
  return addPlayers(t, parsePlayerNames(text));
}

function renamePlayer(t, id, name) {
  requireStatus(t, "setup", "Não é possível editar jogadores depois de iniciar o torneio.");
  const player = findPlayer(t, id);
  if (player === null) fail("Jogador não encontrado.");
  player.name = cleanName(name);
}

function removePlayer(t, id) {
  requireStatus(t, "setup", "Não é possível remover jogadores depois de iniciar o torneio.");
  for (let i = 0; i < t.players.length; i++) {
    if (t.players[i].id === id) {
      t.players.splice(i, 1); // remove 1 elemento na posição i
      return;
    }
  }
  fail("Jogador não encontrado.");
}

/** Move um jogador da posição `from` para a posição `to` na lista inicial (posições começam em 0). */
function movePlayer(t, from, to) {
  requireStatus(t, "setup", "A lista inicial não pode mudar depois de iniciar o torneio.");
  const n = t.players.length;
  if (from < 0 || from >= n || to < 0 || to >= n) return;
  const player = t.players.splice(from, 1)[0]; // tira da posição antiga...
  t.players.splice(to, 0, player);             // ...e insere na nova
}

/**
 * Sorteia a lista inicial (embaralhamento de Fisher-Yates): percorre a lista de
 * trás para frente e troca cada jogador com outro de posição aleatória
 * entre o início e ele mesmo.
 *
 * @param {function} [random] gerador de números entre 0 e 1 (padrão: Math.random)
 */
function shufflePlayers(t, random) {
  requireStatus(t, "setup", "A lista inicial não pode mudar depois de iniciar o torneio.");
  if (random === undefined || random === null) random = Math.random;
  const list = t.players;
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1)); // posição sorteada entre 0 e i
    const temp = list[i];
    list[i] = list[j];
    list[j] = temp;
  }
}

function startTournament(t) {
  requireStatus(t, "setup", "O torneio já foi iniciado.");
  if (t.players.length < CONFIG.minPlayers) {
    fail("Cadastre pelo menos " + CONFIG.minPlayers + " jogadores.");
  }
  t.status = "running";
}

/** Última rodada gerada, ou null se ainda não há nenhuma. */
function currentRound(t) {
  if (t.rounds.length === 0) return null;
  return t.rounds[t.rounds.length - 1];
}

/** true se todas as mesas da rodada já têm resultado. */
function roundComplete(round) {
  for (const game of round.pairings) {
    if (!VALID_RESULTS.includes(game.result)) return false;
  }
  return true;
}

/** Pode gerar a próxima rodada? Retorna { ok, reason }. */
function canGenerateRound(t) {
  if (t.status === "setup") return { ok: false, reason: "Inicie o torneio primeiro." };
  if (t.status === "finished") return { ok: false, reason: "O torneio foi encerrado." };
  const current = currentRound(t);
  if (current !== null && !roundComplete(current)) {
    return { ok: false, reason: "Lance todos os resultados da rodada atual." };
  }
  return { ok: true, reason: "" };
}

/** Gera a próxima rodada e a adiciona ao torneio. Retorna a rodada criada. */
function generateRound(t) {
  const check = canGenerateRound(t);
  if (!check.ok) fail(check.reason);

  const summary = summarize(t);
  const ids = t.players.map(function (player) { return player.id; });
  const result = pairRound({
    ids: ids,
    points: summary.points,
    byes: summary.byes,
    played: summary.played
  });

  // Transforma os pares [a, b] em mesas numeradas a partir de 1.
  const pairings = [];
  for (let i = 0; i < result.pairs.length; i++) {
    const pair = result.pairs[i];
    pairings.push({ table: i + 1, a: pair[0], b: pair[1], result: null });
  }

  const round = {
    number: t.rounds.length + 1,
    pairings: pairings,
    bye: result.bye,
    rematches: result.rematches,
    byeRepeated: result.byeRepeated,
    method: result.method
  };
  t.rounds.push(round);
  return round;
}

/**
 * Lança (ou corrige) o resultado de uma mesa. Só funciona na rodada atual.
 * result: "A" (venceu a), "B" (venceu b), "D" (empate) ou null (apaga o resultado).
 */
function setResult(t, roundNumber, table, result) {
  if (t.status !== "running") fail("O torneio não está em andamento.");

  const current = currentRound(t);
  if (current === null || current.number !== roundNumber) {
    fail("Só é possível alterar resultados da rodada atual.");
  }
  if (result !== null && !VALID_RESULTS.includes(result)) fail("Resultado inválido.");

  const game = current.pairings.find(function (g) { return g.table === table; });
  if (game === undefined) fail("Mesa não encontrada.");
  game.result = result;
}

/** Pode encerrar o torneio? Retorna { ok, reason }. */
function canFinish(t) {
  if (t.status !== "running") return { ok: false, reason: "O torneio não está em andamento." };
  const current = currentRound(t);
  if (current !== null && !roundComplete(current)) {
    return { ok: false, reason: "Lance todos os resultados da rodada atual antes de encerrar." };
  }
  return { ok: true, reason: "" };
}

function finishTournament(t) {
  const check = canFinish(t);
  if (!check.ok) fail(check.reason);
  t.status = "finished";
}

// ===========================================================================
// Exportar / importar
// ===========================================================================

/** Converte o torneio em texto JSON (com indentação, para ficar legível no arquivo). */
function serialize(t) {
  return JSON.stringify(t, null, 2);
}

/** Lê e valida um torneio a partir de texto JSON. Lança um erro com mensagem amigável. */
function parseTournament(text) {
  let t;
  try {
    t = JSON.parse(text);
  } catch (error) {
    fail("Arquivo inválido: não é um JSON.");
  }
  validate(t);
  return t;
}

/**
 * Confere se um torneio lido de arquivo está consistente.
 * Também completa campos opcionais que estejam faltando (nextId, bye, rematches...).
 */
function validate(t) {
  function bad(message) {
    fail("Arquivo de torneio inválido: " + message);
  }

  // --- Dados gerais ---
  if (t === null || typeof t !== "object") bad("conteúdo vazio.");
  if (t.format !== FORMAT) bad("não é um torneio deste sistema.");
  if (t.version !== VERSION) bad("versão " + t.version + " não suportada.");
  if (typeof t.name !== "string" || t.name.trim() === "") bad("torneio sem nome.");
  if (!["setup", "running", "finished"].includes(t.status)) bad("situação desconhecida.");
  if (!Array.isArray(t.players) || !Array.isArray(t.rounds)) bad("faltam jogadores ou rodadas.");

  // --- Jogadores: id numérico, nome preenchido, sem ids repetidos ---
  const knownIds = {};
  let maxId = 0;
  for (const player of t.players) {
    if (player === null || typeof player !== "object" ||
        typeof player.id !== "number" ||
        typeof player.name !== "string" || player.name.trim() === "") {
      bad("jogador malformado.");
    }
    if (knownIds[player.id] === true) bad("jogador repetido (id " + player.id + ").");
    knownIds[player.id] = true;
    if (player.id > maxId) maxId = player.id;
  }

  // O próximo id precisa ser maior que todos os existentes; se não for, corrigimos.
  if (typeof t.nextId !== "number" || t.nextId <= maxId) t.nextId = maxId + 1;

  if (t.status === "setup" && t.rounds.length > 0) bad("rodadas num torneio não iniciado.");

  // --- Rodadas ---
  for (let i = 0; i < t.rounds.length; i++) {
    const round = t.rounds[i];
    const isLastRound = i === t.rounds.length - 1;

    if (round === null || typeof round !== "object" ||
        round.number !== i + 1 || !Array.isArray(round.pairings)) {
      bad("rodada " + (i + 1) + " malformada.");
    }

    // Cada jogador precisa existir e só pode aparecer uma vez na rodada
    // (numa mesa ou na folga).
    const seenThisRound = {};
    const checkPlayer = function (id) {
      if (knownIds[id] !== true) bad("rodada " + round.number + " cita um jogador inexistente.");
      if (seenThisRound[id] === true) bad("jogador aparece duas vezes na rodada " + round.number + ".");
      seenThisRound[id] = true;
    };

    for (const game of round.pairings) {
      checkPlayer(game.a);
      checkPlayer(game.b);
      if (game.result !== null && !VALID_RESULTS.includes(game.result)) {
        bad("resultado inválido na rodada " + round.number + ".");
      }
      // Só a rodada atual (a última) pode ter partidas sem resultado.
      if (game.result === null && !isLastRound) {
        bad("rodada " + round.number + " tem resultado pendente.");
      }
    }

    // Campos opcionais: completa com valores padrão se estiverem faltando.
    if (round.bye === undefined || round.bye === null) {
      round.bye = null;
    } else {
      checkPlayer(round.bye);
    }
    if (!Array.isArray(round.rematches)) round.rematches = [];
    round.byeRepeated = Boolean(round.byeRepeated);
    if (typeof round.method !== "string") round.method = "regra";
  }

  return t;
}

// ===========================================================================
// O que este arquivo oferece para o resto do programa
// ===========================================================================

const Swiss = {
  CONFIG: CONFIG,
  BYE: BYE,
  pairKey: pairKey,
  createRandom: createRandom,
  suggestedRounds: suggestedRounds,
  summarize: summarize,
  pairingOrder: pairingOrder,
  chooseBye: chooseBye,
  pairRound: pairRound,
  computeStandings: computeStandings,
  createTournament: createTournament,
  addPlayer: addPlayer,
  parsePlayerNames: parsePlayerNames,
  addPlayers: addPlayers,
  addPlayersFromText: addPlayersFromText,
  renamePlayer: renamePlayer,
  removePlayer: removePlayer,
  movePlayer: movePlayer,
  shufflePlayers: shufflePlayers,
  startTournament: startTournament,
  currentRound: currentRound,
  roundComplete: roundComplete,
  canGenerateRound: canGenerateRound,
  generateRound: generateRound,
  setResult: setResult,
  canFinish: canFinish,
  finishTournament: finishTournament,
  serialize: serialize,
  parseTournament: parseTournament,
  validate: validate
};

// No Node (testes), `module` existe e exportamos o objeto para o require().
// No navegador, `module` não existe; o app.js usa diretamente a constante `Swiss`.
if (typeof module !== "undefined") {
  module.exports = Swiss;
}
