/*
 * Interface + persistência (localStorage). Toda a regra do suíço fica em js/swiss.js.
 */
(function () {
  "use strict";

  var STORAGE_KEY = "torneio-suico:torneio";

  var T = null;          // torneio atual (ou null)
  var tab = null;        // aba aberta
  var editingId = null;  // jogador sendo renomeado
  var focusAdd = false;  // devolve o foco ao campo "nome" depois de adicionar
  var dragFrom = null;   // índice arrastado na lista inicial

  var $ = function (id) { return document.getElementById(id); };
  var app = $("app");

  // ---------------------------------------------------------------------------
  // Utilidades
  // ---------------------------------------------------------------------------

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function nameOf(id) {
    for (var i = 0; i < T.players.length; i++) if (T.players[i].id === id) return T.players[i].name;
    return "?";
  }

  function seedOf(id) {
    for (var i = 0; i < T.players.length; i++) if (T.players[i].id === id) return i + 1;
    return 0;
  }

  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }

  var toastTimer = null;
  function toast(msg, isError) {
    var el = $("toast");
    el.textContent = msg;
    el.className = "toast no-print" + (isError ? " toast-error" : "");
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, isError ? 5000 : 3000);
  }

  /** Caixa de diálogo com botões. Resolve com o `value` do botão escolhido ("" = cancelar). */
  function ask(opts) {
    var dlg = $("dialog");
    var buttons = opts.buttons || [
      { label: "Cancelar", value: "" },
      { label: opts.ok || "Confirmar", value: "ok", kind: opts.danger ? "btn-danger" : "btn-primary" }
    ];
    if (typeof dlg.showModal !== "function") {
      // Navegador sem <dialog>: usa confirm() com o primeiro botão que não seja "cancelar".
      var main = buttons.filter(function (b) { return b.value; })[0];
      var tmp = document.createElement("div");
      tmp.innerHTML = opts.message;
      return Promise.resolve(window.confirm(opts.title + "\n\n" + tmp.textContent) ? main.value : "");
    }
    $("dialog-title").textContent = opts.title;
    $("dialog-message").innerHTML = opts.message;
    $("dialog-actions").innerHTML = buttons.map(function (b) {
      return '<button class="btn ' + (b.kind || "") + '" value="' + esc(b.value) + '">' + esc(b.label) + "</button>";
    }).join("");
    dlg.returnValue = "";
    return new Promise(function (resolve) {
      dlg.addEventListener("close", function onClose() {
        dlg.removeEventListener("close", onClose);
        resolve(dlg.returnValue || "");
      });
      dlg.showModal();
      var primary = dlg.querySelector(".dialog-actions .btn-primary, .dialog-actions .btn-danger");
      if (primary) primary.focus();
    });
  }

  // ---------------------------------------------------------------------------
  // Persistência
  // ---------------------------------------------------------------------------

  function load() {
    var raw = null;
    try { raw = localStorage.getItem(STORAGE_KEY); } catch (e) { storageWarning(true); return; }
    if (!raw) return;
    try { T = Swiss.parseTournament(raw); }
    catch (e) { T = null; toast("Não foi possível carregar o torneio salvo: " + e.message, true); }
  }

  function save() {
    try {
      if (T) localStorage.setItem(STORAGE_KEY, Swiss.serialize(T));
      else localStorage.removeItem(STORAGE_KEY);
      storageWarning(false);
    } catch (e) { storageWarning(true); }
  }

  function storageWarning(show) { $("storage-warning").hidden = !show; }

  /** Executa uma alteração no torneio, salva e redesenha. Erros viram aviso na tela. */
  function act(fn) {
    try {
      var r = fn();
      save();
      render();
      return r;
    } catch (e) {
      toast(e.message, true);
      return undefined;
    }
  }

  // ---------------------------------------------------------------------------
  // Exportar / importar / novo
  // ---------------------------------------------------------------------------

  function slug(s) {
    return String(s).normalize("NFD").replace(/[̀-ͯ]/g, "")
      .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "torneio";
  }

  function exportFile() {
    if (!T) { toast("Não há torneio para exportar.", true); return; }
    var d = new Date();
    var date = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    var name = "torneio-" + slug(T.name) + "-" + date + (T.rounds.length ? "-rodada" + T.rounds.length : "") + ".json";
    var blob = new Blob([Swiss.serialize(T)], { type: "application/json" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    toast("Arquivo exportado: " + name);
  }

  /** Pergunta o que fazer com o torneio atual antes de substituí-lo. Resolve true se pode seguir. */
  function confirmReplace(title, action) {
    if (!T) return Promise.resolve(true);
    return ask({
      title: title,
      message: "<p>O torneio atual <strong>" + esc(T.name) + "</strong> será apagado deste computador.</p>" +
        "<p>Deseja exportar uma cópia (.json) antes?</p>",
      buttons: [
        { label: "Cancelar", value: "" },
        { label: action + " sem exportar", value: "discard", kind: "btn-danger" },
        { label: "Exportar e " + action.toLowerCase(), value: "export", kind: "btn-primary" }
      ]
    }).then(function (v) {
      if (v === "export") exportFile();
      return v === "export" || v === "discard";
    });
  }

  function newTournament() {
    confirmReplace("Novo torneio", "Apagar").then(function (ok) {
      if (!ok) return;
      T = null; tab = null; editingId = null;
      save(); render();
    });
  }

  function importFile(file) {
    var reader = new FileReader();
    reader.onload = function () {
      var parsed;
      try { parsed = Swiss.parseTournament(String(reader.result)); }
      catch (e) { toast(e.message, true); return; }
      confirmReplace("Importar torneio", "Substituir").then(function (ok) {
        if (!ok) return;
        T = parsed; tab = null; editingId = null;
        save(); render();
        toast("Torneio “" + T.name + "” importado.");
      });
    };
    reader.onerror = function () { toast("Não foi possível ler o arquivo.", true); };
    reader.readAsText(file);
  }

  // ---------------------------------------------------------------------------
  // Renderização
  // ---------------------------------------------------------------------------

  function defaultTab() {
    if (T.status === "setup") return "players";
    if (T.status === "running") return "round";
    return "standings";
  }

  function statusText() {
    if (T.status === "setup") return "Inscrições abertas · " + plural(T.players.length, "jogador", "jogadores");
    var n = T.rounds.length;
    var base = plural(T.players.length, "jogador", "jogadores");
    if (T.status === "running") return base + " · " + (n ? "Rodada " + n + " em andamento" : "Aguardando a 1ª rodada");
    return base + " · Encerrado após " + plural(n, "rodada", "rodadas");
  }

  function render() {
    var tabs = $("tabs");
    if (!T) {
      $("tournament-name").textContent = "Gerenciador de Torneios";
      $("tournament-status").textContent = "Sistema suíço";
      document.title = "Gerenciador de Torneios — Sistema Suíço";
      tabs.hidden = true;
      app.innerHTML = renderWelcome();
      var input = app.querySelector("input[name=name]");
      if (input) input.focus();
      return;
    }
    $("tournament-name").textContent = T.name;
    $("tournament-status").textContent = statusText();
    document.title = T.name + " — Sistema Suíço";
    tabs.hidden = false;
    if (!tab) tab = defaultTab();
    Array.prototype.forEach.call(tabs.querySelectorAll(".tab"), function (b) {
      var on = b.getAttribute("data-tab") === tab;
      b.classList.toggle("active", on);
      b.setAttribute("aria-current", on ? "page" : "false");
    });

    if (tab === "players") app.innerHTML = renderPlayers();
    else if (tab === "round") app.innerHTML = renderRound();
    else if (tab === "standings") app.innerHTML = renderStandings();
    else app.innerHTML = renderHistory();

    if (editingId != null) {
      var ed = app.querySelector("form[data-form=rename] input");
      if (ed) { ed.focus(); ed.select(); }
    } else if (focusAdd) {
      var add = app.querySelector("form[data-form=add-player] input");
      if (add) add.focus();
    }
    focusAdd = false;
  }

  function renderWelcome() {
    return '<section class="card narrow">' +
      "<h1>Novo torneio</h1>" +
      '<p class="muted">Organize um torneio pelo sistema suíço. Os dados ficam salvos neste navegador.</p>' +
      '<form data-form="create" class="stack">' +
      '<label class="field"><span>Nome do torneio</span>' +
      '<input name="name" maxlength="120" autocomplete="off" placeholder="Ex.: Torneio da Semana Acadêmica" required></label>' +
      '<button class="btn btn-primary">Criar torneio</button>' +
      "</form>" +
      '<p class="muted small">Ou <button type="button" class="link" data-action="import">importe um torneio salvo (.json)</button>.</p>' +
      "</section>";
  }

  // ----- Jogadores -----------------------------------------------------------

  function renderPlayers() {
    var n = T.players.length;
    var max = Swiss.CONFIG.maxPlayers;

    if (T.status !== "setup") {
      return '<section class="card">' +
        '<div class="card-head"><h2>Lista inicial</h2><span class="badge">Inscrições fechadas</span></div>' +
        '<ol class="player-list readonly">' +
        T.players.map(function (p, i) {
          return '<li><span class="seed">' + (i + 1) + '</span><span class="pname">' + esc(p.name) + "</span></li>";
        }).join("") +
        "</ol></section>";
    }

    var items = T.players.map(function (p, i) {
      var nameCell = editingId === p.id
        ? '<form data-form="rename" data-id="' + p.id + '" class="rename-form">' +
          '<input name="name" value="' + esc(p.name) + '" maxlength="80" autocomplete="off" aria-label="Novo nome">' +
          '<button class="btn btn-small btn-primary">Salvar</button>' +
          '<button type="button" class="btn btn-small" data-action="cancel-edit">Cancelar</button></form>'
        : '<span class="pname">' + esc(p.name) + "</span>";
      var actions = editingId === p.id ? "" :
        '<span class="row-actions">' +
        '<button type="button" class="icon-btn" data-action="up" data-index="' + i + '" title="Subir" aria-label="Subir ' + esc(p.name) + '"' + (i === 0 ? " disabled" : "") + ">↑</button>" +
        '<button type="button" class="icon-btn" data-action="down" data-index="' + i + '" title="Descer" aria-label="Descer ' + esc(p.name) + '"' + (i === n - 1 ? " disabled" : "") + ">↓</button>" +
        '<button type="button" class="icon-btn" data-action="edit" data-id="' + p.id + '" title="Editar" aria-label="Editar ' + esc(p.name) + '">✎</button>' +
        '<button type="button" class="icon-btn danger" data-action="remove" data-id="' + p.id + '" title="Remover" aria-label="Remover ' + esc(p.name) + '">✕</button>' +
        "</span>";
      return '<li draggable="' + (editingId === p.id ? "false" : "true") + '" data-index="' + i + '">' +
        '<span class="handle" aria-hidden="true" title="Arraste para reordenar">⠿</span>' +
        '<span class="seed">' + (i + 1) + "</span>" + nameCell + actions + "</li>";
    }).join("");

    var full = n >= max;
    return '<section class="card">' +
      '<div class="card-head"><h2>Jogadores</h2><span class="badge">' + n + " / " + max + "</span></div>" +
      '<form data-form="add-player" class="inline-form">' +
      // maxlength grande porque o campo também aceita vários nomes separados por vírgula (RF22).
      '<input name="name" maxlength="5000" autocomplete="off" placeholder="Nome do jogador" aria-label="Nome do jogador"' + (full ? " disabled" : "") + ">" +
      '<button class="btn btn-primary"' + (full ? " disabled" : "") + ">Adicionar</button>" +
      '<button type="button" class="btn" data-action="import-txt"' + (full ? " disabled" : "") + ">Importar .txt</button></form>" +
      '<p class="hint">Para cadastrar vários de uma vez, separe os nomes por vírgula (ex.: Ana, Bruno, Carla) ' +
      "ou importe um arquivo .txt com um nome por linha.</p>" +
      (n ? '<p class="hint">A ordem abaixo é a <strong>lista inicial</strong>, do mais forte para o mais fraco. ' +
        "Arraste os nomes ou use ↑ ↓ para ordenar, ou clique em “Sortear”.</p>" +
        '<ol class="player-list" id="player-list">' + items + "</ol>"
        : '<p class="empty">Nenhum jogador cadastrado ainda.</p>') +
      '<div class="actions">' +
      '<button type="button" class="btn" data-action="shuffle"' + (n < 2 ? " disabled" : "") + ">Sortear ordem</button>" +
      '<button type="button" class="btn btn-primary" data-action="start"' + (n < Swiss.CONFIG.minPlayers ? " disabled" : "") + ">Iniciar torneio</button>" +
      "</div>" +
      (n < Swiss.CONFIG.minPlayers ? '<p class="hint right">Cadastre pelo menos ' + Swiss.CONFIG.minPlayers + " jogadores para iniciar.</p>" : "") +
      "</section>";
  }

  // ----- Rodada atual --------------------------------------------------------

  function renderRound() {
    if (T.status === "setup") {
      return '<section class="card narrow"><h2>Rodada</h2>' +
        '<p class="muted">O torneio ainda não foi iniciado. Cadastre os jogadores, defina a lista inicial e clique em “Iniciar torneio”.</p>' +
        '<div class="actions"><button type="button" class="btn btn-primary" data-tab-go="players">Ir para Jogadores</button></div></section>';
    }

    var n = T.players.length;
    var sug = Swiss.suggestedRounds(n);
    var cur = Swiss.currentRound(T);
    var finished = T.status === "finished";
    var sugText = '<p class="muted">Número de rodadas sugerido: <strong>' + sug + "</strong> " +
      "(⌈log₂ " + n + "⌉). Você pode gerar mais rodadas ou encerrar antes.</p>";

    if (!cur) {
      return '<section class="card narrow"><h2>Nenhuma rodada gerada</h2>' + sugText +
        '<div class="actions"><button type="button" class="btn btn-primary" data-action="generate">Gerar 1ª rodada</button></div></section>';
    }

    var before = Swiss.summarize(T, cur.number - 1).points;
    var editable = !finished;
    var done = cur.pairings.filter(function (g) { return g.result; }).length;
    var total = cur.pairings.length;

    var warnings = "";
    if (cur.rematches.length) {
      warnings += '<div class="alert alert-warn"><strong>Atenção: revanche inevitável.</strong> ' +
        "Não foi possível emparceirar todos sem repetir adversário. Pares repetidos: " +
        cur.rematches.map(function (p) { return esc(nameOf(p[0])) + " × " + esc(nameOf(p[1])); }).join(", ") + ".</div>";
    }
    if (cur.byeRepeated) {
      warnings += '<div class="alert alert-warn"><strong>Atenção:</strong> todos os jogadores já tiveram folga; ' +
        esc(nameOf(cur.bye)) + " recebeu folga novamente.</div>";
    }
    if (cur.method === "backtracking" && !cur.rematches.length) {
      warnings += '<div class="alert alert-info">A regra direta levaria a uma revanche; os pares foram ajustados por busca (backtracking) para evitá-la.</div>';
    }
    if (!finished && cur.number >= sug && Swiss.roundComplete(cur)) {
      warnings += '<div class="alert alert-info">O número sugerido de rodadas (' + sug + ") já foi atingido. Você pode encerrar o torneio ou gerar mais uma rodada.</div>";
    }

    var games = cur.pairings.map(function (g) {
      var a = nameOf(g.a), b = nameOf(g.b);
      var cls = function (side) {
        if (!g.result) return "";
        if (g.result === "D") return " draw";
        return g.result === side ? " won" : " lost";
      };
      var btn = function (res, label, aria, extra) {
        return '<button type="button" class="res-btn ' + extra + (g.result === res ? " selected" : "") + '" ' +
          'data-action="result" data-table="' + g.table + '" data-result="' + res + '" ' +
          'aria-pressed="' + (g.result === res) + '" aria-label="' + esc(aria) + '"' + (editable ? "" : " disabled") + ">" + label + "</button>";
      };
      return '<div class="game' + (g.result ? " has-result" : "") + '">' +
        '<div class="g-table">Mesa ' + g.table + "</div>" +
        '<div class="g-name g-a' + cls("A") + '">' + esc(a) + ' <span class="pts">' + before[g.a] + " pts</span></div>" +
        btn("A", "Venceu", "Vitória de " + a, "g-win-a") +
        btn("D", "Empate", "Empate entre " + a + " e " + b, "g-draw") +
        btn("B", "Venceu", "Vitória de " + b, "g-win-b") +
        '<div class="g-name g-b' + cls("B") + '">' + esc(b) + ' <span class="pts">' + before[g.b] + " pts</span></div>" +
        "</div>";
    }).join("");

    var bye = cur.bye != null
      ? '<div class="bye"><span class="g-table">Folga</span> <strong>' + esc(nameOf(cur.bye)) + "</strong> " +
        '<span class="pts">' + before[cur.bye] + " pts</span> — recebe " + Swiss.CONFIG.points.bye + " pontos (vale vitória).</div>"
      : "";

    var canGen = Swiss.canGenerateRound(T);
    var canFin = Swiss.canFinish(T);
    var actions = finished
      ? '<div class="alert alert-info">Torneio encerrado. Veja a aba <strong>Classificação</strong>.</div>'
      : '<div class="actions">' +
        '<button type="button" class="btn btn-danger-outline" data-action="finish"' + (canFin.ok ? "" : " disabled") + ">Encerrar torneio</button>" +
        '<button type="button" class="btn btn-primary" data-action="generate"' + (canGen.ok ? "" : " disabled") + ">Gerar próxima rodada</button>" +
        "</div>" +
        (canGen.ok ? "" : '<p class="hint right">' + esc(canGen.reason) + "</p>");

    return '<section class="card">' +
      '<div class="card-head"><div><h2>Rodada ' + cur.number + "</h2>" + sugText + "</div>" +
      '<span class="badge' + (done === total ? " badge-ok" : "") + '">' + done + " de " + total + " resultados</span></div>" +
      warnings +
      '<div class="games">' + games + "</div>" + bye +
      actions + "</section>";
  }

  // ----- Classificação -------------------------------------------------------

  function renderStandings() {
    if (!T.rounds.length) {
      return '<section class="card narrow"><h2>Classificação</h2><p class="muted">A classificação aparece depois que a 1ª rodada for gerada.</p></section>';
    }
    var rows = Swiss.computeStandings(T);
    var cur = Swiss.currentRound(T);
    var complete = Swiss.roundComplete(cur);
    var after = complete ? "após a rodada " + cur.number : "parcial da rodada " + cur.number + " (há resultados pendentes)";
    if (T.status === "finished") after = "final, após " + plural(cur.number, "rodada", "rodadas");

    var body = rows.map(function (r) {
      return "<tr" + (r.rank !== r.rankEnd ? ' class="tied"' : "") + ">" +
        '<td class="pos">' + r.label + "</td>" +
        "<td>" + esc(r.name) + "</td>" +
        '<td class="num">' + r.points + "</td>" +
        '<td class="num">' + r.buchholz + "</td></tr>";
    }).join("");

    return '<section class="card" id="print-area">' +
      '<div class="card-head"><div><h2>Classificação</h2>' +
      '<p class="muted"><span class="print-only">' + esc(T.name) + " — </span>Classificação " + after + ".</p></div>" +
      '<button type="button" class="btn no-print" data-action="print">Imprimir</button></div>' +
      '<div class="table-wrap"><table class="standings">' +
      '<thead><tr><th class="pos">Pos.</th><th>Nome</th><th class="num">Pontos</th><th class="num">Buchholz</th></tr></thead>' +
      "<tbody>" + body + "</tbody></table></div>" +
      '<p class="muted small">Pontuação: vitória ' + Swiss.CONFIG.points.win + ", empate " + Swiss.CONFIG.points.draw +
      ", derrota " + Swiss.CONFIG.points.loss + ", folga " + Swiss.CONFIG.points.bye + ". " +
      "Desempate: confronto direto (se todos os empatados jogaram entre si) → Buchholz (soma dos pontos dos adversários; folga soma 0) → posição dividida.</p>" +
      "</section>";
  }

  // ----- Histórico -----------------------------------------------------------

  function renderHistory() {
    if (!T.rounds.length) {
      return '<section class="card narrow"><h2>Histórico</h2><p class="muted">Nenhuma rodada gerada ainda.</p></section>';
    }
    var P = Swiss.CONFIG.points;
    var score = function (res) {
      if (res === "A") return P.win + " – " + P.loss;
      if (res === "B") return P.loss + " – " + P.win;
      if (res === "D") return P.draw + " – " + P.draw;
      return "pendente";
    };
    var last = T.rounds.length;
    return T.rounds.slice().reverse().map(function (r) {
      var live = r.number === last && T.status === "running";
      var rows = r.pairings.map(function (g) {
        var wa = g.result === "A" ? " won" : "", wb = g.result === "B" ? " won" : "";
        return "<tr><td class=\"num\">" + g.table + "</td>" +
          '<td class="right' + wa + '">' + esc(nameOf(g.a)) + "</td>" +
          '<td class="score' + (g.result ? "" : " pending") + '">' + score(g.result) + "</td>" +
          '<td class="' + wb.trim() + '">' + esc(nameOf(g.b)) + "</td></tr>";
      }).join("");
      if (r.bye != null) {
        rows += '<tr class="bye-row"><td class="num">—</td><td class="right won">' + esc(nameOf(r.bye)) +
          '</td><td class="score">' + P.bye + "</td><td class=\"muted\">folga</td></tr>";
      }
      var notes = r.rematches.length
        ? '<p class="small warn-text">Revanche: ' + r.rematches.map(function (p) { return esc(nameOf(p[0])) + " × " + esc(nameOf(p[1])); }).join(", ") + "</p>"
        : "";
      return '<section class="card">' +
        '<div class="card-head"><h2>Rodada ' + r.number + "</h2>" + (live ? '<span class="badge">em andamento</span>' : "") + "</div>" +
        '<div class="table-wrap"><table class="history"><thead><tr><th class="num">Mesa</th><th class="right">Jogador</th><th class="score">Placar</th><th>Jogador</th></tr></thead>' +
        "<tbody>" + rows + "</tbody></table></div>" + notes + "</section>";
    }).join("");
  }

  // ---------------------------------------------------------------------------
  // Ações
  // ---------------------------------------------------------------------------

  function handleAction(action, el) {
    switch (action) {
      case "export": exportFile(); break;
      case "import": $("import-file").click(); break;
      case "import-txt": $("import-txt").click(); break; // abre a janela de escolher arquivo (RF21)
      case "new": newTournament(); break;
      case "print": window.print(); break;

      case "up":
      case "down": {
        var i = Number(el.getAttribute("data-index"));
        act(function () { Swiss.movePlayer(T, i, action === "up" ? i - 1 : i + 1); });
        break;
      }
      case "edit":
        editingId = Number(el.getAttribute("data-id"));
        render();
        break;
      case "cancel-edit":
        editingId = null;
        render();
        break;
      case "remove": {
        var id = Number(el.getAttribute("data-id"));
        ask({ title: "Remover jogador", message: "<p>Remover <strong>" + esc(nameOf(id)) + "</strong> do torneio?</p>", ok: "Remover", danger: true })
          .then(function (v) { if (v) act(function () { Swiss.removePlayer(T, id); }); });
        break;
      }
      case "shuffle":
        ask({ title: "Sortear lista inicial", message: "<p>A ordem atual da lista será substituída por um sorteio.</p>", ok: "Sortear" })
          .then(function (v) { if (v) act(function () { Swiss.shufflePlayers(T); }); });
        break;
      case "start":
        ask({
          title: "Iniciar torneio",
          message: "<p>Iniciar o torneio com <strong>" + plural(T.players.length, "jogador", "jogadores") + "</strong>?</p>" +
            "<p>As inscrições serão fechadas e a lista inicial não poderá mais ser alterada.</p>",
          ok: "Iniciar torneio"
        }).then(function (v) {
          if (!v) return;
          editingId = null;
          act(function () { Swiss.startTournament(T); tab = "round"; });
        });
        break;
      case "generate":
        act(function () { Swiss.generateRound(T); });
        window.scrollTo(0, 0);
        break;
      case "result": {
        var cur = Swiss.currentRound(T);
        var table = Number(el.getAttribute("data-table"));
        var res = el.getAttribute("data-result");
        var g = cur.pairings.filter(function (x) { return x.table === table; })[0];
        var value = g && g.result === res ? null : res; // clicar de novo no resultado limpa
        act(function () { Swiss.setResult(T, cur.number, table, value); });
        break;
      }
      case "finish": {
        var sug = Swiss.suggestedRounds(T.players.length);
        var n = T.rounds.length;
        var extra = n < sug ? "<p>Foram jogadas " + n + " de " + sug + " rodadas sugeridas.</p>" : "";
        ask({
          title: "Encerrar torneio",
          message: "<p>Encerrar o torneio após <strong>" + plural(n, "rodada", "rodadas") + "</strong>?</p>" + extra +
            "<p>Não será possível gerar novas rodadas nem alterar resultados.</p>",
          ok: "Encerrar torneio", danger: true
        }).then(function (v) {
          if (v) act(function () { Swiss.finishTournament(T); tab = "standings"; });
        });
        break;
      }
    }
  }

  /**
   * Cadastra todos os jogadores contidos em `text` (nomes separados por vírgula
   * ou um por linha) e avisa quantos entraram. A regra fica em Swiss.addPlayersFromText.
   */
  function addManyPlayers(text) {
    var added = act(function () { return Swiss.addPlayersFromText(T, text); });
    if (added) { // se deu erro, `act` já mostrou a mensagem e devolve undefined
      toast(plural(added.length, "jogador adicionado", "jogadores adicionados") + ".");
    }
  }

  /** Lê o arquivo .txt escolhido e cadastra os nomes dele (RF21). */
  function importPlayersFromTxt(file) {
    var reader = new FileReader();
    reader.onload = function () {
      addManyPlayers(String(reader.result));
    };
    reader.onerror = function () { toast("Não foi possível ler o arquivo.", true); };
    reader.readAsText(file); // lê o arquivo como texto (UTF-8)
  }

  function handleSubmit(form) {
    var kind = form.getAttribute("data-form");
    var input = form.querySelector("input[name=name]");
    var value = input ? input.value : "";
    if (kind === "create") {
      try { T = Swiss.createTournament(value); } catch (e) { toast(e.message, true); return; }
      tab = "players"; focusAdd = true;
      save(); render();
    } else if (kind === "add-player") {
      if (!value.trim()) { input.focus(); return; }
      // Tem vírgula? Então são vários nomes de uma vez (RF22).
      if (value.indexOf(",") !== -1) {
        focusAdd = true;
        addManyPlayers(value);
        return;
      }
      var dup = T.players.some(function (p) { return p.name.toLowerCase() === value.trim().replace(/\s+/g, " ").toLowerCase(); });
      focusAdd = true;
      act(function () { Swiss.addPlayer(T, value); });
      if (dup) toast("Atenção: já existe um jogador com o nome “" + value.trim() + "”.");
    } else if (kind === "rename") {
      var id = Number(form.getAttribute("data-id"));
      act(function () { Swiss.renamePlayer(T, id, value); editingId = null; });
    }
  }

  // ---------------------------------------------------------------------------
  // Eventos
  // ---------------------------------------------------------------------------

  document.addEventListener("click", function (e) {
    var tabBtn = e.target.closest("[data-tab], [data-tab-go]");
    if (tabBtn) {
      tab = tabBtn.getAttribute("data-tab") || tabBtn.getAttribute("data-tab-go");
      editingId = null;
      render();
      return;
    }
    var el = e.target.closest("[data-action]");
    if (el && !el.disabled) handleAction(el.getAttribute("data-action"), el);
  });

  document.addEventListener("submit", function (e) {
    var form = e.target.closest("form[data-form]");
    if (!form) return;
    e.preventDefault();
    handleSubmit(form);
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && editingId != null && e.target.closest("form[data-form=rename]")) {
      editingId = null;
      render();
    }
  });

  $("import-file").addEventListener("change", function () {
    var f = this.files && this.files[0];
    this.value = "";
    if (f) importFile(f);
  });

  // Arquivo .txt com nomes de jogadores escolhido (RF21).
  $("import-txt").addEventListener("change", function () {
    var file = this.files && this.files[0];
    this.value = ""; // limpa, para permitir escolher o mesmo arquivo de novo
    if (file) importPlayersFromTxt(file);
  });

  // Arrastar e soltar na lista inicial
  function dragItem(e) { return e.target.closest && e.target.closest("#player-list li[data-index]"); }
  function clearDropMarks() {
    Array.prototype.forEach.call(app.querySelectorAll(".drop-before, .drop-after, .dragging"), function (li) {
      li.classList.remove("drop-before", "drop-after", "dragging");
    });
  }
  document.addEventListener("dragstart", function (e) {
    var li = dragItem(e);
    if (!li) return;
    dragFrom = Number(li.getAttribute("data-index"));
    li.classList.add("dragging");
    e.dataTransfer.effectAllowed = "move";
    try { e.dataTransfer.setData("text/plain", String(dragFrom)); } catch (err) { /* IE */ }
  });
  document.addEventListener("dragover", function (e) {
    var li = dragItem(e);
    if (!li || dragFrom == null) return;
    e.preventDefault();
    var rect = li.getBoundingClientRect();
    var after = e.clientY > rect.top + rect.height / 2;
    Array.prototype.forEach.call(app.querySelectorAll(".drop-before, .drop-after"), function (x) {
      if (x !== li) x.classList.remove("drop-before", "drop-after");
    });
    li.classList.toggle("drop-after", after);
    li.classList.toggle("drop-before", !after);
  });
  document.addEventListener("drop", function (e) {
    var li = dragItem(e);
    if (!li || dragFrom == null) return;
    e.preventDefault();
    var over = Number(li.getAttribute("data-index"));
    var after = li.classList.contains("drop-after");
    var to = over + (after ? 1 : 0);
    if (to > dragFrom) to -= 1;
    var from = dragFrom;
    dragFrom = null;
    clearDropMarks();
    if (to !== from) act(function () { Swiss.movePlayer(T, from, to); });
  });
  document.addEventListener("dragend", function () { dragFrom = null; clearDropMarks(); });

  // Outra aba do navegador alterou o torneio: recarrega.
  window.addEventListener("storage", function (e) {
    if (e.key !== STORAGE_KEY) return;
    T = null;
    load();
    render();
  });

  load();
  render();
})();
