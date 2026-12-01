# Gerenciador de Torneios — Sistema Suíço

Aplicação web para organizar torneios pelo **sistema suíço**, para qualquer jogo ou esporte em
que cada partida tem dois lados e termina em vitória de um deles ou empate.

Em cada rodada, o sistema emparceira jogadores com pontuação parecida, evita que a mesma dupla se
enfrente de novo e dá folga a um jogador quando o número de participantes é ímpar. O árbitro lança
os resultados e o sistema calcula a classificação com os critérios de desempate.

Roda direto no navegador, sem servidor nem instalação. Os dados ficam salvos no próprio navegador
e podem ser exportados ou importados em arquivo `.json`.

## Vídeo de demonstração

O arquivo [`demonstracao.mp4`](demonstracao.mp4) (cerca de 7 minutos) mostra um torneio completo:
criação, inscrição dos participantes (por `.txt`, por vírgula e um a um), ordenação da lista inicial,
as rodadas com lançamento de resultados, a classificação, o histórico, o encerramento e a exportação
e importação do torneio.

## Como executar

Abra o arquivo `index.html` em um navegador (Chrome, Firefox, Edge).

Para rodar os testes automatizados (precisa do Node.js 18 ou mais recente), na pasta do projeto:

```bash
node --test
```

## Exemplo de uso

1. **Criar o torneio:** digite um nome (ex.: `Torneio da Semana Acadêmica`) e clique em **Criar torneio**.
2. **Inscrever os participantes**, de três formas que podem ser combinadas:
   - um por vez: digite `Gabriela` e clique em **Adicionar**;
   - vários de uma vez, separados por vírgula: `Eduarda, Felipe`;
   - por arquivo: clique em **Importar .txt** e escolha um arquivo com um nome por linha,
     como o [`exemplos/jogadores.txt`](exemplos/jogadores.txt).
3. **Definir a lista inicial** (do mais forte para o mais fraco): arraste os nomes, use ↑ ↓
   ou clique em **Sortear ordem**.
4. **Iniciar o torneio:** as inscrições são fechadas e o sistema sugere o número de rodadas
   (com 7 jogadores, ⌈log₂ 7⌉ = 3).
5. **Jogar as rodadas:** clique em **Gerar 1ª rodada**. Na 1ª rodada joga o 1º contra o último,
   o 2º contra o penúltimo, e assim por diante; com número ímpar, o último da lista folga.
   Em cada mesa, marque **Venceu** (de um lado ou do outro) ou **Empate**. Com todos os
   resultados lançados, clique em **Gerar próxima rodada**.
6. **Acompanhar:** a aba **Classificação** mostra pontos e Buchholz (e pode ser impressa);
   a aba **Histórico** mostra todas as rodadas com os placares.
7. **Encerrar:** clique em **Encerrar torneio** quando quiser. Use **Exportar** para guardar
   o torneio em `.json`.

Pontuação: vitória 2, empate 1, derrota 0, folga 2.

## Requisitos funcionais

- RF01. Criar torneio com nome (um torneio por vez).
- RF02. Cadastrar, editar e remover jogadores (só nome), antes de iniciar.
- RF03. Ordenar a lista inicial manualmente (arrastar ou subir/descer) ou sortear.
- RF04. Iniciar o torneio, fechando as inscrições.
- RF05. Sugerir o número de rodadas (teto de log₂ do número de jogadores), sem ser fixo.
- RF06. Pontuar vitória 2, empate 1, derrota 0, folga 2.
- RF07. Dar folga, com número ímpar de jogadores, ao mais abaixo que ainda não folgou.
- RF08. Emparceirar a 1ª rodada pela lista inicial: 1º × último, 2º × penúltimo...
- RF09. Emparceirar as rodadas seguintes por grupos de pontuação, com flutuante descendo para o grupo de baixo.
- RF10. Evitar revanche; se for inevitável, permitir o mínimo e avisar o árbitro.
- RF11. Lançar resultado por mesa: A venceu, empate ou B venceu.
- RF12. Só gerar a próxima rodada com todos os resultados lançados.
- RF13. Corrigir resultados apenas da rodada atual.
- RF14. Mostrar classificação com desempate: pontos, confronto direto, Buchholz, posição dividida.
- RF15. Imprimir a classificação.
- RF16. Mostrar histórico das rodadas com resultados.
- RF17. Salvar automaticamente no navegador a cada alteração.
- RF18. Exportar e importar o torneio em arquivo `.json`.
- RF19. Novo torneio: avisar que apaga o atual e oferecer exportar antes.
- RF20. Encerrar o torneio quando o árbitro quiser.
- RF21. Cadastrar jogadores por arquivo `.txt`.
- RF22. Cadastro múltiplo de jogadores em formato separado por vírgulas.

## Organização dos arquivos

```
index.html                     Página principal (estrutura da tela)
css/style.css                  Aparência da página, incluindo o layout de impressão
js/swiss.js                    Regras do sistema suíço: emparceiramento, pontuação, desempate.
                               Não mexe na tela, por isso também é usado pelos testes
js/app.js                      Interface: desenha as telas, trata os cliques e salva no navegador
tests/swiss.test.js            Testes automatizados das regras (node --test)
img/lobo.webp                  Imagem do topo da página
exemplos/jogadores.txt         Lista de jogadores de exemplo para o "Importar .txt"
demonstracao.mp4               Vídeo de demonstração da ferramenta
docs/REQUISITOS-FUNCIONAIS.txt Lista dos requisitos funcionais
```
