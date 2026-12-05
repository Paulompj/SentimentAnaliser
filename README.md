# EleiSent

O EleiSent coleta mensagens do chat ao vivo de transmissões no YouTube, organiza
os registros por bloco e classifica a polaridade dos textos com o modelo
Transformer `pysentimiento/bertweet-pt-sentiment`. O painel permite consultar
as previsões, as mensagens de origem e indicadores de participação.

A aplicação atual apresenta o chat capturado durante o debate presidencial do
segundo turno transmitido pela Band em 18 de outubro de 2026. A implementação
anterior com WordNet/SentiWordNet permanece disponível e é resumida ao fim
deste arquivo.

## Acessar os resultados existentes

Instale Node.js 22 ou superior. O painel local usa apenas módulos nativos do
Node.js; não é necessário executar `npm install`.

```powershell
node scripts\servir_painel.js
```

Abra **http://127.0.0.1:8765/resultados**. A interface apresenta a distribuição
das previsões por bloco, filtros e consulta aos textos classificados. A aba de
participação mostra contagens por conta, eventos pagos, expressões repetidas e
evolução temporal. A rota **/coleta** acompanha a execução do coletor local.

O painel lê os resultados já processados em `output/2026/`; abri-lo não executa
o modelo novamente. O [resumo da classificação](docs/RESULTADOS_BERTWEET_BAND.md)
e a [descrição da validação](docs/VALIDACAO_BERTWEET.md) detalham os arquivos e
as limitações da análise.

## Estrutura do projeto

```text
analise_sentimentos/
  config/       configuração e leitura do .env
  domain/       períodos, candidatos e regras de associação
  pipelines/    preparação, WordNet, Transformers e validação
  sources/      coleta pela API do YouTube
  web/          HTML, CSS e JavaScript do painel
scripts/        comandos de coleta, classificação e publicação
tests/          testes automatizados
docs/           documentação técnica e resultados
output/         bases capturadas e saídas das análises
Assets/         imagens usadas no painel
```

Veja a [arquitetura](docs/ARQUITETURA.md) para as responsabilidades de cada
camada. O código e os resultados do fluxo WordNet continuam disponíveis, mas
o servidor e a versão publicada do painel exibem o recorte da Band de 2026.

## Preparar o ambiente Python

Para coletar dados, processar textos ou repetir a validação, use Python 3.12:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[modelo]"
```

O grupo `modelo` instala PyTorch, Transformers e `emoji` além das dependências
da aplicação. Para baixar a revisão do modelo usada nos blocos, execute uma
vez por ambiente:

```powershell
.\.venv\Scripts\python.exe scripts\preparar_modelo.py
```

Os pesos ficam no cache local `.cache_huggingface/`, ignorado pelo Git. A lista
de versões do ambiente Windows usado no projeto está em
`requirements-lock-windows-py312.txt`.

## Coletar o chat durante uma transmissão

Copie `.env.example` para `.env` e preencha `YOUTUBE_API_KEY` com sua chave da
YouTube Data API. Defina também `PSEUDONYMIZATION_KEY` como 64 dígitos
hexadecimais gerados aleatoriamente. A chave de pseudonimização deve ser
guardada fora do repositório: ela permite produzir os mesmos códigos de conta
em coletas futuras. O arquivo `.env` é ignorado pelo Git.

Para uma nova transmissão, escolha uma pasta de saída própria, evitando
misturar os registros com a base da Band já versionada:

```powershell
.\.venv\Scripts\python.exe scripts\coletar_chat_ao_vivo.py "URL_DA_LIVE" --output output\nova_transmissao
```

O coletor consulta o chat enquanto ele está ativo, respeita o intervalo de
consulta informado pela API e salva as páginas recebidas em CSV. Ele grava um
estado para permitir retomada e evita duplicatas pelo identificador da
mensagem. A API usada neste projeto não oferece recuperação posterior de todo
o histórico de um chat encerrado; por isso, a coleta precisa começar durante
a transmissão. Interrupções devem ser registradas ao interpretar os dados.

A tela local **/coleta** usa, por padrão, os arquivos em `output/2026/`. Ao
coletar em outra pasta, acompanhe a execução pelo terminal. Para a base padrão,
os botões da tela marcam o início e o fim dos blocos em `blocos.json`. A
exportação aplica esses intervalos ao horário de publicação de cada mensagem:

```powershell
.\.venv\Scripts\python.exe scripts\exportar_blocos_chat.py
```

O CSV bruto, os CSVs dos blocos e as lacunas de coleta permanecem separados.
Os identificadores de canal são substituídos por pseudônimos; o nome público
da conta não é gravado. Texto e horário permanecem nos arquivos e podem conter
pistas de identificação indireta.

## Classificar e validar os blocos da Band

Os cinco CSVs já exportados ficam em `output/2026/blocos/`. Para reproduzir a
classificação com a revisão fixada do BERTweet:

```powershell
.\.venv\Scripts\python.exe scripts\classificar_blocos_band.py
.\.venv\Scripts\python.exe scripts\validar_bertweet.py
```

O primeiro comando grava as mensagens comuns em
`output/2026/bertweet_band/classificacao.csv`, os comentários extraíveis de
Super Chats em `superchats_classificados.csv` e os eventos sem texto
classificável em `nao_classificados.csv`. `execucao.json` documenta parâmetros,
versões, totais e hashes das fontes. O processamento reaproveita previsões de
textos idênticos, mantendo cada ocorrência nos arquivos de saída.

O validador confere identificadores, textos, probabilidades e correspondência
entre entradas e saídas. Ele também repete previsões selecionadas para testar
a consistência da execução e atualiza `output/2026/bertweet_validacao/`. Rode-o
novamente após alterar os arquivos de classificação: o painel e o build
recusam um snapshot cujos hashes não correspondem às fontes atuais.

O arquivo `output/2026/rotulacao_chat_2026.csv` contém uma amostra de 500
mensagens para rotulação humana. As 500 previsões automáticas usadas na
conferência técnica não são rótulos humanos e não medem a acurácia do modelo.

## Resultados incluídos no repositório

O arquivo bruto de 2026 reúne **33.621 eventos**. Cinco intervalos exportados
reúnem **24.522 eventos**, incluindo um intervalo experimental curto. A análise
principal considera quatro blocos: neles, **23.477 mensagens comuns** receberam
previsões de polaridade. As saídas distinguem mensagens comuns, comentários
extraídos de Super Chats e eventos sem texto classificável.

As contagens representam mensagens capturadas, não espectadores únicos nem
intenções de voto. O classificador atribui polaridade ao **texto inteiro**. A
associação com Lula ou Flávio Bolsonaro usa regras nominais e um limiar de
probabilidade, portanto é exploratória. Uma interrupção no segundo bloco
limita a cobertura da coleta. Sem rótulos humanos deste chat, não há estimativa
de acurácia para esse recorte.

Os resultados detalhados estão em
[RESULTADOS_BERTWEET_BAND.md](docs/RESULTADOS_BERTWEET_BAND.md).

## Testes e versão estática

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
npm.cmd test
npm.cmd run build
```

O build verifica os hashes do snapshot de validação e prepara `dist/` com os
arquivos públicos do painel. `dist/`, `.env`, checkpoints SQLite, caches e
ambientes virtuais não são versionados. A configuração de publicação está em
`vercel.json`.

## Implementação anterior: WordNet

O repositório mantém o fluxo WordNet/SentiWordNet para comentários publicados
na página de um vídeo de debate de 2022. Ele usa `main.py`, os módulos
`analise_sentimentos/pipelines/wordnet*.py` e os arquivos históricos em
`output/`. Esse fluxo analisa **comentários do vídeo**, uma fonte diferente do
chat ao vivo usado em 2026. A [documentação do fluxo](docs/FLUXO_DO_PROJETO.md)
descreve seus critérios e saídas. O painel atual apresenta apenas os dados do
chat de 2026.
