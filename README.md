# RadarData SDK para Node e TypeScript

SDK oficial do [RadarData](https://radardata.com.br) para Node 18+, em
TypeScript, **sem dependência em tempo de execução**. Embrulha a API pública
(`/api/v2`): consultas, CEP gratuito, Verify (verificação de identidade), Motor de Análises,
mensagens (SMS, WhatsApp, Messenger e Instagram), eventos, registro de operações e webhooks.

A API continua disponível para quem preferir chamá-la direto. Este pacote
existe para você não precisar.

```bash
npm i @radardata/sdk
```

## Começando

```ts
import { RadarData, emReais } from "@radardata/sdk";

const radar = new RadarData({ token: process.env.RADARDATA_TOKEN! });

const saldo = await radar.catalogo.saldo();
console.log(emReais(saldo.centavos));   // 5.000,00
console.log(saldo.disponivelCentavos);  // 500000
```

O token é o **token de API**, criado no painel, e não o da sua sessão do
painel. Ele carrega escopos: `consultas`, `verify`, `analises` e `leitura` vêm
ligados por padrão; `webhooks`, `fluxos`, `mensagens`, `modelos` e `certificados`
são marcados à parte. Uma chamada fora do escopo volta `SemEscopo`.

Funciona em ESM e em CommonJS:

```js
const { RadarData } = require("@radardata/sdk");
```

## CEP (gratuito)

Consulta de CEP sem token e sem gastar saldo, com os mesmos campos das APIs
de CEP mais usadas.
Funciona até sem conta no RadarData:

```ts
import { RadarData } from "@radardata/sdk";

const endereco = await new RadarData().cep.buscar("01001-000");

if (endereco === null) {
  // o CEP não existe
} else {
  console.log(endereco.logradouro);  // Praça da Sé
  console.log(endereco.localidade);  // São Paulo
  console.log(endereco.uf);          // SP
  console.log(endereco.ibge);        // 3550308
}
```

- Aceita `01001000` e `01001-000`. Outro formato volta `EntradaInvalida`
  (`cep_invalido`) sem sair para a rede.
- CEP que não existe volta `null`, e não exceção.
- `ErroDoServidor` (503) quer dizer que nenhuma fonte respondeu naquele
  momento. Não é o mesmo que "não existe": tente de novo depois.
- O limite é de 60 consultas por minuto por IP. Acima disso vem
  `MuitasTentativas`, e o SDK não repete sozinho.

Campo que a fonte não tem vem como texto vazio, nunca `null`. Sem token, as
outras chamadas falham com `NaoAutenticado` antes de sair para a rede.

## Consultas

```ts
const resultado = await radar.consultas.executar("cpf", "12345678909");
```

Gasta saldo. O retorno não é tipado porque cada serviço devolve um corpo
diferente e a lista cresce: tipar tudo aqui faria o SDK desatualizar a cada
serviço novo sem ninguém perceber.

Consulta demorada responde que está em andamento e avisa pelo webhook
`consulta.concluida`. O resultado sai pelo `consulta_id`:

```ts
const r = await radar.consultas.resultado(consultaId);
// r.meta.status: em_andamento | concluida | erro | expirada; o dado em r.data
```

Erro terminal chega aqui como resposta, em `r.error`, e não como exceção: a
consulta existe, o que falhou foi ela.

### Documentos do processo

`processo-documentos-publicos` e `processo-autos` são consultas demoradas. O
resultado traz `documentos`, cada um com um `id` para baixar. O download não
cobra: o valor foi o da consulta.

```ts
import { writeFile } from "node:fs/promises";

const { data } = await radar.consultas.resultado(consultaId);
for (const d of data.documentos as { id: string }[]) {
  const arquivo = await radar.consultas.baixarDocumento(d.id); // { conteudo, tipo, nome }
  await writeFile(arquivo.nome, arquivo.conteudo);
}
```

Os autos pedem o certificado digital da sua empresa no campo `certificado`:

```ts
await radar.consultas.executar("processo-autos", "0018063-19.2013.8.26.0002", { certificado: certificadoId });
```

### Certificado digital

Escopo `certificados`, que só o administrador da conta concede, e só com token
de produção. O arquivo e a senha não voltam em nenhuma resposta, e cada
certificado serve só à sua empresa.

```ts
const c = await radar.certificados.cadastrar("/caminho/escritorio.pfx", process.env.SENHA_DO_PFX!, {
  nome: "Escritório SP",
  // Só para tribunais que pedem código do aplicativo autenticador.
  autenticacoes: [{ tribunal: "TRF2", sistemas: ["EPROC-TRF2"], secret_2fa: process.env.SEGREDO_2FA! }],
});
const certificadoId = String(c.id);

await radar.certificados.listar();
await radar.certificados.remover(certificadoId);
```

Mandar o mesmo arquivo de novo devolve o certificado que já existe. O envio
não é repetido sozinho em erro.

Para saber o que a **sua** conta pode consultar, e por quanto:

```ts
for (const s of await radar.catalogo.servicos()) {
  console.log(`${s.slug}: ${s.nome} (${s.precoCentavos} centavos)`);
}
```

## Verify

```ts
const sessao = await radar.verify.criarSessao(
  "kyc-cnpj",                               // uuid do fluxo ou o alias dele
  { cnpj: "11222333000181" },
  { reference_id: "pedido-4471", redirect_url: "https://seusite.com/ok" },
);

console.log(sessao.url);   // mande a pessoa para cá
```

O resultado chega por **webhook**. Dá para consultar também:

```ts
const atual = await radar.verify.sessao(sessao.id);

if (atual.status === "completed" && atual.resultado === "APROVADO") {
  console.log(atual.valorCentavos);   // quanto a sessão custou para você
}
```

`custoCentavos` continua existindo com o mesmo número, mas está depreciado: use
`valorCentavos`.

> **Criar sessão não é idempotente.** Se der timeout, **não chame de novo às
> cegas**: você pagaria duas sessões. Mande um `reference_id` seu e procure por
> ele antes de criar outra.

O link está para vencer? Renove: é o **mesmo link**, com prazo novo contado de
agora (5 a 1440 minutos; sem o número, a validade do fluxo), e nunca passa de 7
dias de vida. Não cobra nada. Se a sessão é de uma análise, ela ganha o mesmo prazo.

```ts
const renovada = await radar.verify.renovar(sessao.id, 1440);
console.log(renovada.expiraEm);
```

Sessão já encerrada (venceu, concluiu, cancelou) não renova: vem `Conflito`
com o código `sessao_nao_renovavel`, e aí é criar outra.

## Análises

Assíncrono: criar devolve o id, o resultado chega por webhook.

```ts
const analise = await radar.analises.criar(
  "kyc-pf",
  { cpf: "12345678909" },
  {},
  "cadastro-90321",   // um id seu: repetir não cobra de novo
);
const estado = await radar.analises.mostrar(String(analise.id));
```

### Quanto a análise custa

A análise não tem preço fixo. Ela cobra a soma das consultas que usou, cada uma
pelo preço que a sua conta paga nela avulsa, mais R$ 0,05 de taxa de uso.
Consulta reaproveitada, sem consultar de novo, não entra na conta. Mudou o
preço de uma consulta na sua conta, a próxima análise já sai pelo valor novo.

- **Ao criar**, a análise reserva o teto: todas as consultas que o produto pode
  fazer, mais a taxa. É o `preco` de cada item em `radar.analises.produtos()`.
- **Ao fechar** (decidida, expirada ou com erro), cobra só o que usou e devolve
  o resto ao saldo. No extrato a devolução é um lançamento de origem `ACERTO`
  ("Devolução da reserva da análise #..."). Se fechar sem entregar nenhuma
  consulta, devolve tudo, taxa inclusive.

```ts
const estado = await radar.analises.mostrar(id);
estado.preco;   // centavos: o reservado enquanto aberta, o valor final depois que fecha
```

A verificação de identidade que a análise abre tem cobrança própria e não entra
no `preco` da análise. O contrato não mudou (o campo continua `preco`, inteiro
em centavos): mudou o que ele significa. No fluxo próprio, `fluxos.validar()`
devolve o mesmo teto, com a taxa, e a taxa também separada em `taxa_motor`.

### Documentos

Produtos que leem documentos recebem o arquivo **antes** da análise. Você envia,
guarda o `id` e manda na entrada:

```ts
const identidade = await radar.documentos.enviar("/tmp/rg.jpg", "identidade");
const contrato = await radar.documentos.enviar(bytesDoPdf, "contrato_social", "contrato.pdf");

await radar.analises.criar("abertura-de-conta", {
  cpf: "52998224725",
  cnpj: "55016784000138",
  documentos: [
    { id: identidade.id, tipo: "identidade" },
    { id: contrato.id, tipo: "contrato_social" },
  ],
});
```

Aceita caminho de arquivo (só no Node), `Blob` ou bytes. JPEG, PNG ou PDF, até
10 MB; os tipos estão em `TIPOS_DE_DOCUMENTO`. Documento que não entra em
análise nenhuma expira em 24 horas. O envio **não se repete sozinho**: a API
não tem idempotência ali.

### Quando a decisão é sua

Quando a análise para esperando o seu time (`pendencia.tipo` = `manual` no
evento `analise.pendente`), responda:

```ts
const r = await radar.analises.decidir(id, "aprovar", {
  motivo: "Confirmado com o titular.",   // obrigatório ao recusar
  responsavel: "ana@sualoja.com.br",     // alguns produtos exigem
});

// Se o próximo passo é a prova de vida, o link já vem aqui:
const link = (r.pendencia as { url?: string } | undefined)?.url;
```

> Até a 0.2.0 este método mandava `decisao` e a API recusava toda chamada com
> 422. A partir da 0.3.0 manda `acao`, que é o contrato da API.

Um `NaoEncontrado` aqui pode querer dizer **"o Motor não está liberado para a
sua conta"**, e não "caminho errado": enquanto ele não está liberado, nada dele
aparece para o cliente, de propósito.

### O link do titular vai vencer, ou ele não passou

Enquanto a análise espera o titular, o prazo do link vem em
`pendencia.expires_at`. Para dar mais tempo, com o **mesmo link**:

```ts
const r = await radar.analises.renovarVerify(id, 1440); // minutos; sem o número, a validade do fluxo
```

Se a análise já fechou porque o titular deixou o link vencer, cancelou ou não
passou na verificação, gere um **link novo para a mesma análise**. Ela volta
para a verificação: o que veio antes não roda nem é cobrado de novo, e o produto
não é cobrado outra vez. A sessão nova cobra só o que o titular fizer nela.

```ts
const r = await radar.analises.novoLinkVerify(id);
const link = (r.pendencia as { url: string }).url;   // mande para o titular
```

Depois chegam `analise.pendente` e `analise.decidida` de novo, com o mesmo `id`.
A análise reaberta já tinha sido decidida e paga: se a segunda rodada vencer ou
der erro, o valor não é estornado.
Vale para análise `REPROVADA`, até 7 dias depois de criada e até 3 links novos
por análise. Não vale quando a verificação foi aprovada ou está em revisão
manual, nem para análise em `REVISAO`, que alguém está conferindo à mão.
Nesses casos vem `Conflito`, com o código dizendo qual (`verificacao_nao_refazivel`,
`nao_permitido`, `limite_de_links` ou `prazo_encerrado`).

### Seus próprios fluxos

Quem monta o pipeline por código usa `radar.fluxos`, com um token de escopo
`fluxos`, separado do de `analises` de propósito:

```ts
const { preco } = await radar.fluxos.validar(definicao, "PF");   // o teto (todas as consultas), não grava nada
await radar.fluxos.publicar("meu-kyc", "Meu KYC", "PF", definicao); // mesma definição não cria versão nova
await radar.analises.criar("meu-kyc", { cpf: "12345678909" });
```

Também há `listar()`, `mostrar(slug)` e `remover(slug)`.

## Mensagens

SMS, WhatsApp, Messenger e Instagram saem pelo mesmo método, mudando o `canal`.

### SMS

Escopo `mensagens`, que **não vem ligado por padrão**: marque ao criar o token.
Cobra **R$ 0,099 por mensagem aceita**; o que falha volta para o saldo.

```ts
const { mensagem, meta } = await radar.mensagens.enviar(
  "+5511999999999",
  "Seu código de acesso é 482913.",
  { chave: "pedido-48213-codigo" },   // repetir com a mesma chave não manda de novo
);

mensagem.status;           // "aceita": saiu para a operadora
mensagem.preco;            // 9 ou 10: o que saiu do saldo nesta mensagem, em centavos
mensagem.preco_milesimos;  // 99: o preço unitário em milésimos de real (R$ 0,099)
meta.saldo;                // em centavos
```

- **Preço**: o saldo é em centavos inteiros e o SMS custa R$ 0,099, então cada
  mensagem debita 9 ou 10 centavos e a fração se acumula: dez SMS saem R$ 0,99.
  `preco` (na mensagem e em `meta.preco`) é o que saiu do saldo **nesta**
  mensagem; `preco_milesimos` (na mensagem e em `meta.preco_milesimos`) é o
  preço unitário, 99. Os webhooks `mensagem.*` trazem os dois campos. A referência
  do total é o extrato: quando um SMS falha, a devolução é recalculada (9 ou 10)
  para o total continuar exato, e pode diferir em 1 centavo do `preco` dele.

- Até 160 caracteres. **Acento sai** antes do envio e **emoji recusa** a
  mensagem (`EntradaInvalida`, `codigo` = `texto_invalido`), sem cobrar.
- `aceita` quer dizer que saiu para a operadora. A confirmação chega depois:
  `entregue` (com `entregue_em`) ou `nao_entregue`, quando a operadora avisa que
  não chegou (número inexistente, desligado ou bloqueado). **`nao_entregue`
  continua cobrada**, porque o envio aconteceu; `falhou` é sempre o que não saiu,
  com o valor devolvido.
- `envio_incerto` (`ErroDoServidor`, 504): não confirmamos se saiu e não foi
  cobrado. Reenviar com chave nova pode fazer a pessoa receber duas.
- `limite_destino` e `limite_diario` (`MuitasTentativas`): 5 por número por
  hora e 1.000 por conta por dia, somando SMS e WhatsApp, avulsos e de lote. A
  sua conta pode ter outros limites: fale com o comercial.
- Os avisos chegam pelos webhooks `mensagem.aceita`, `mensagem.entregue`,
  `mensagem.nao_entregue` e `mensagem.falhou`.
- **A resposta se perdeu?** O erro traz a chave usada em `erro.chaveIdempotencia`.
  Repita com **ela**: `Conflito` (`idempotency_em_processamento`) quer dizer que
  a primeira ainda está saindo; espere e repita com a mesma chave. Chave nova
  pode fazer a pessoa receber duas. Para código de acesso, passe sempre uma
  chave sua.

```ts
const { data, meta: paginacao } = await radar.mensagens.listar(1, 25); // sem o texto
const uma = await radar.mensagens.obter(id);                           // com o texto, por 30 dias
```

### Envio em lote

Uma lista de números numa chamada só, em SMS ou em WhatsApp (só com modelo
aprovado). A api valida e enfileira: os números saem depois, um por vez, no
ritmo da conta, e **cada um é cobrado só quando sai**, pelo mesmo preço do envio
avulso. Cada número chega nos webhooks `mensagem.*` como no `enviar`.

```ts
const lote = await radar.mensagens.enviarLote(
  ["+5511999999999", "(21) 98888-7777"],
  { texto: "Sua fatura vence amanhã.", chave: "campanha-dezembro" },
);
lote.status;              // "processando"
lote.contagem.pendente;   // 2

// WhatsApp: o modelo vale para todos, e cada número pode trazer os parâmetros dele.
await radar.mensagens.enviarLote(
  [{ para: "+5511999999999", parametros: ["Ana"] }, { para: "+5521988887777", parametros: ["Bruno"] }],
  { canal: "whatsapp", modelo: { nome: "aviso_fatura" }, chave: "campanha-dezembro-wa" },
);

await radar.mensagens.lote(lote.id);                                     // a contagem atualizada
await radar.mensagens.numerosDoLote(lote.id, { status: "sem_saldo" });   // número a número
await radar.mensagens.cancelarLote(lote.id);                             // para o que falta
```

- **Ritmo**: até 10 envios por minuto, se a conta não tiver outro limite, somando
  todos os lotes dela. Para ir mais devagar, `ritmo: { por_minuto: 5 }` ou
  `ritmo: { intervalo_segundos: 30 }`. Mais rápido que o máximo volta
  `EntradaInvalida` com `ritmo_invalido`. Ir devagar ajuda a cuidar da reputação
  do seu número.
- **Limites**: até 10.000 números por lote e 5 lotes por hora
  (`MuitasTentativas`, `limite_lotes`). O teto do dia vale também para o lote.
- **Número inválido ou repetido** fica `ignorado`, e o resto segue.
- **Prazo**: todo lote tem 7 dias para terminar; o que faltar fica `cancelado` e
  o lote fecha `parcial`. Lista que não cabe no teto do dia dentro do prazo é
  recusada (`lote_invalido`).
- **Token de teste**: nada sai nem é cobrado, e a lista vai até 100 números.
- **Sem saldo**: o número não sai e não paga. Conforme a conta, o lote fecha
  como `parcial` ou fica `pausado` (com `motivo: "sem_saldo"`) e continua
  sozinho quando o saldo entra. Se não entrar até `pausa_expira_em`, fecha
  `parcial`.
- **Teto do dia**: conforme a conta, o lote fica `pausado` com
  `motivo: "limite_diario"` e continua em `retido_ate`, ou fecha `parcial`.
- `envio_incerto` num número quer dizer que não confirmamos se saiu: ele não é
  reenviado, e não foi cobrado.
- A chave é **gerada** quando você não passa uma; repetir com a mesma chave
  devolve o mesmo lote, sem mandar nada de novo.

### WhatsApp

> Criar, editar e excluir modelos e subir o arquivo do cabeçalho pedem um token com o escopo `modelos` (separado de `mensagens`, que só lê os modelos). Da mensagem recebida, só paga o que a pessoa escreveu ou escolheu (reação e aviso do WhatsApp não), no máximo 50 por pessoa a cada 24 horas.

O mesmo método, com `canal: "whatsapp"`. O número da empresa é conectado no painel,
pelo cadastro da própria Meta, e o envio sai pelo principal ou pelo que você indicar
em `de`. O perfil do número (foto, descrição, endereço, site e o pedido de troca do
nome de exibição) também se acerta no painel.

**Cobrança**: R$ 0,03 por mensagem enviada ou recebida, debitado do saldo (`preco` na
mensagem e em `meta.preco`, em centavos, também no texto livre; `preco_milesimos` = 30). A tarifa da Meta, quando há, vai
direto na conta de WhatsApp do cliente, como antes.

**Janela de atendimento**: 24 horas a partir da **última** mensagem da pessoa, renovada
a cada mensagem dela. Dentro da janela vale texto livre; fora dela, só modelo aprovado.
A mensagem traz `janela` (`{ aberta_por: "cliente", inicio, fim }`, ou `null` quando um
modelo saiu fora da janela) e `modelo_categoria` (`marketing`, `utilidade` ou
`autenticacao`, ou `null` no texto livre).

```ts
// Dentro da janela: texto livre.
await radar.mensagens.enviar("+5511999999999", "Seu pedido saiu para entrega.", { canal: "whatsapp" });

// Fora da janela, só modelo aprovado na Meta.
await radar.mensagens.enviar("+5511999999999", null, {
  canal: "whatsapp",
  modelo: { nome: "pedido_enviado", idioma: "pt_BR", parametros: ["Maria", "48213"] },
  chave: "pedido-48213-aviso",
});
```

- Texto livre até 4096 caracteres, com emoji e acento.
- Fora da janela sem modelo: `EntradaInvalida` com `codigo` = `fora_da_janela`.
- Sem número conectado: `Conflito` com `canal_nao_conectado`.
- Eventos: `mensagem.recebida` (com `texto`, `de` e `nome` de quem escreveu, para
  você responder, e o `preco` cobrado), `mensagem.entregue`, `mensagem.lida`,
  `mensagem.falhou` e `modelo.status`. O conteúdo some da Radar Data em 30 dias.
- Qualidade e limite do número: `numero.qualidade`, `numero.limite`, `numero.situacao` e
  `modelo.qualidade` (veja [Números, qualidade e limites](#números-qualidade-e-limites)).

#### Modelos

Os modelos se criam por aqui (ou pelo painel) e vão para a análise da Meta. Crie com
token de **produção**: com o de sandbox, a escrita volta `EntradaInvalida` com
`somente_producao`, porque o modelo iria para a Meta de verdade.

```ts
// 1. Imagem do cabeçalho: JPEG ou PNG até 5 MB, MP4 ou PDF até 10 MB.
const arquivo = await radar.mensagens.subirArquivoDeModelo("./caixa.jpg");

// 2. O modelo, com variável no corpo e botão de link com o final variável.
const modelo = await radar.mensagens.criarModelo({
  nome: "pedido_enviado",
  idioma: "pt_BR",
  categoria: "utilidade",
  cabecalho: { tipo: "imagem", arquivo_id: arquivo.arquivo_id },
  corpo: { texto: "Oi {{1}}, o seu pedido {{2}} saiu para entrega.", exemplos: ["Maria", "48213"] },
  rodape: { texto: "Loja Exemplo" },
  botoes: [{ tipo: "url", texto: "Rastrear", url: "https://loja.exemplo/rastreio/{{1}}", exemplo: "48213" }],
});
// modelo.status === "pendente": está na análise da Meta.
```

O resultado da análise chega no webhook `modelo.status`:

```ts
if (evento.event === "modelo.status") {
  const { id, nome, idioma, status, motivo_rejeicao } = evento.modelo as {
    id: string; nome: string; idioma: string; status: StatusDeModelo; motivo_rejeicao: MotivoDeRejeicao | null;
  };
  if (status === "rejeitado") console.warn(`${nome} (${idioma}) rejeitado: ${motivo_rejeicao}`);
}
```

Aprovado, o modelo sai com o cabeçalho de imagem e o valor do botão:

```ts
await radar.mensagens.enviar("+5511999999999", null, {
  canal: "whatsapp",
  modelo: {
    nome: "pedido_enviado",
    parametros: ["Maria", "48213"],
    cabecalho: { link: "https://loja.exemplo/fotos/48213.jpg", tipo: "imagem" },
    botoes: [{ indice: 0, valor: "48213" }],   // o {{1}} do link do botão 0
  },
  chave: "pedido-48213-aviso",
});
```

- `modelos(de?)` lista, `modelo(id)` mostra, `editarModelo(id, conteudo)` troca o
  conteúdo e `excluirModelo(id)` exclui só aquele idioma. Todos aceitam o `de` do número.
- **Status** em português: `aprovado`, `pendente`, `rejeitado`, `pausado`, `desativado`,
  `em_recurso`, `excluindo`, `excluido`, `arquivado`, `desarquivado`, `limite_excedido`,
  `bloqueado` e `sinalizado`. Só `aprovado` pode ser enviado.
- **Motivo da rejeição**: `conteudo_abusivo`, `categoria_incorreta`, `formato_invalido`,
  `promocional`, `golpe`, `conteudo_divergente` ou `categoria_indisponivel`.
- **Categoria** `autenticacao` tem texto fixo da Meta: mande só
  `autenticacao: { recomendacao_seguranca: true, expira_minutos: 10 }`, sem cabeçalho,
  corpo, rodapé nem botões.
- **Editar**: só modelo aprovado, rejeitado ou pausado (senão `Conflito` com
  `modelo_nao_editavel`); nome e idioma não mudam, e o editado volta para a análise. A
  Meta deixa editar o aprovado uma vez por dia e dez vezes por mês. O cabeçalho de mídia
  volta sem `arquivo_id`: para editar, suba o arquivo de novo.
- **Validação antes da Meta**: campo errado volta `EntradaInvalida` com
  `modelo_invalido`, e o motivo de cada campo em `erro.corpo.error.campos`
  (`{ "corpo.texto": "...", "botoes.0.url": "..." }`). Cabeçalho de texto até 60
  caracteres e uma variável, corpo até 1024 (sem começar nem terminar com variável),
  rodapé até 60 sem variável, até 10 botões (2 de link, 1 de telefone, 1 de copiar
  código) com texto até 25.
- A Meta recusando o pedido volta `EntradaInvalida` com `meta_recusou`, e o texto dela,
  quando vem, em `erro.corpo.error.detalhe`. Modelo que não existe no número:
  `NaoEncontrado` com `modelo_nao_encontrado`. Arquivo fora do aceito: `EntradaInvalida`
  com `arquivo_invalido`.
- No envio, `cabecalho` é `{ texto }` (a variável do cabeçalho de texto) ou `{ link, tipo? }`
  (a mídia, https; sem `tipo`, deduzido pela extensão), e `botoes` são
  `{ indice, valor, tipo? }` (`url` por padrão, ou `copiar_codigo`). Errado volta
  `modelo_invalido`.

#### Números, qualidade e limites

A Meta dá a cada número uma nota de qualidade, pelo que as pessoas fazem com as
mensagens (bloquear e denunciar derrubam a nota), e um limite de quantos **contatos
diferentes** a conta pode procurar com modelo em **24 horas**. Responder quem escreveu
dentro da janela não conta nesse limite. A Radar Data lê isso da Meta de tempos em
tempos e devolve já traduzido, sem chamar a Meta na hora:

```ts
const numeros = await radar.mensagens.numeros();
for (const n of numeros) {
  console.log(n.numero, n.qualidade, n.limite?.nivel ?? "não informado");
}

const um = await radar.mensagens.numero(numeros[0]!.id);   // o mesmo `id` do `de`
```

```json
{
  "id": "f3a9c1e7b5d2084a6c1e9b37",
  "canal": "whatsapp",
  "numero": "+55 (11) *****-9999",
  "nome": "Loja Exemplo",
  "status": "ativo",
  "principal": true,
  "qualidade": "alta",
  "limite": { "nivel": "2k", "contatos_24h": 2000 },
  "vazao": "padrao",
  "nome_status": "aprovado",
  "situacao_conta": "disponivel",
  "atualizado_em": "2026-12-03T10:00:00-03:00"
}
```

- `qualidade` (`QualidadeNumero`): `alta`, `media`, `baixa`, ou `null` enquanto a Meta não
  deu nota. Com `baixa`, a Meta pode reduzir o limite: reveja o que está mandando.
- `limite` (`LimiteNumero`): `nivel` é `250`, `1k`, `2k`, `10k`, `100k` ou `ilimitado`, e
  `contatos_24h` é o número (`null` em `ilimitado`). O limite é da conta de WhatsApp
  Business, não do número: dois números da mesma conta mostram o mesmo. `limite` inteiro
  vem `null` quando a Meta não informou.
- `vazao`: `padrao` ou `alta`, quantas mensagens por segundo o número aguenta.
- `nome_status` (`StatusDoNome`): o nome de exibição está `aprovado`, `pendente` (em
  análise), `recusado` ou `sem_nome`.
- `situacao_conta` (`SituacaoDaConta`): a conta pode mandar mensagem (`disponivel`), está
  `limitada` ou `bloqueada`.
- `status`: `ativo`, `pendente` ou `erro`. A lista traz os três.
- Número de outra conta: `NaoEncontrado` com `nao_encontrado`. Escopo `mensagens`.

Quando algo muda, chega um webhook. Inscreva o endereço nesses eventos na configuração
de webhooks do painel; a primeira leitura de um número recém conectado não avisa.

| Evento | Quando |
|---|---|
| `numero.qualidade` | A nota do número mudou |
| `numero.limite` | O nível do limite mudou |
| `numero.situacao` | A situação do nome ou da conta mudou |
| `modelo.qualidade` | A nota de um modelo mudou |

```ts
import type { EventoDeNumero, EventoDeQualidadeDeModelo } from "@radardata/sdk";

if (evento.event === "numero.qualidade") {
  const { numero, mudanca } = evento as unknown as EventoDeNumero;
  if (mudanca.para === "baixa") console.warn(`${numero.numero} caiu de ${mudanca.de} para baixa`);
}
if (evento.event === "modelo.qualidade") {
  const { modelo, mudanca } = evento as unknown as EventoDeQualidadeDeModelo;
  console.log(`${modelo.nome} (${modelo.idioma}): ${mudanca.de} -> ${mudanca.para}`);
}
```

O corpo de `numero.*` é `{ event, numero, mudanca: { campo, de, para } }`, com o número no
mesmo formato de `numeros()`; em `numero.limite`, `de` e `para` são o `nivel`. O de
`modelo.qualidade` é `{ event, modelo: { id, nome, idioma, qualidade }, numero: { id }, mudanca }`.

### Messenger e Instagram

O mesmo método, com `canal: "messenger"` ou `canal: "instagram"`. A página do Facebook
e o perfil profissional do Instagram são conectados no painel, pelo login da Meta.
Aqui só se **responde**: a conversa começa quando a pessoa escreve para a página ou
para o perfil, e a mensagem dela chega no webhook `mensagem.recebida`.

Para responder, o `de` da mensagem recebida (o id da pessoa naquele canal) vai no
`para`, e o `conexao` (a página ou o perfil que recebeu) vai no `de`:

```ts
import express from "express";
import { type CanalDeMensagem, exigirAssinatura } from "@radardata/sdk";

app.post("/radardata/webhook", express.raw({ type: "application/json" }), async (req, res) => {
  const evento = exigirAssinatura(req.body, req.header("X-RadarData-Signature"), process.env.RADARDATA_WEBHOOK_SECRET!);
  res.status(204).end();

  if (evento.event !== "mensagem.recebida") return;
  const recebida = evento.mensagem as { id: string; canal: CanalDeMensagem; de: string; conexao: string; texto: string | null };
  if (recebida.canal !== "messenger" && recebida.canal !== "instagram") return;

  await radar.mensagens.enviar(recebida.de, "Oi! Já vamos te atender.", {
    canal: recebida.canal,
    de: recebida.conexao,
    chave: `resposta-${recebida.id}`,   // reenvio do webhook não responde duas vezes
  });
});
```

- **Janela de 24 horas**: só dá para responder até 24 horas depois da última
  mensagem da pessoa. Fora dela, `EntradaInvalida` com `codigo` = `fora_da_janela`.
  Não há modelo como no WhatsApp: quem precisa voltar a falar é a pessoa.
- **Atendimento humano, até 7 dias**: quando quem responde é uma pessoa da sua
  equipe, passe `etiqueta: "atendimento_humano"` e a janela vai a 7 dias. É regra da
  Meta: não use para mensagem automática.

```ts
await radar.mensagens.enviar(recebida.de, "Conferi o seu pedido: sai amanhã.", {
  canal: "messenger",
  de: recebida.conexao,
  etiqueta: "atendimento_humano",
});
```

- Texto até 2.000 caracteres no Messenger e 1.000 no Instagram. Não há `modelo`.
- **Cobrança**: mensalidade por página ou perfil conectado, a cada 30 dias, debitada
  do saldo. A mensagem não é cobrada (`preco` = 0).
- Mensalidade que não renovou por falta de saldo: `SaldoInsuficiente` com `codigo` =
  `mensalidade_em_aberto`, e o webhook `canal.suspenso` avisa na hora (com a
  `conexao`). A cobrança é refeita sozinha depois da recarga.
- Sem página ou perfil conectado: `Conflito` com `canal_nao_conectado`; acesso
  revogado na Meta: `Conflito` com `canal_sem_acesso`.
- Na mensagem recebida, `de` é o id da pessoa e `nome` vem `null`. Nas enviadas, `para`
  vem mascarado (`***1234`) e `conexao` diz por qual página ou perfil saiu.
- Eventos: `mensagem.recebida`, `mensagem.entregue` (só Messenger), `mensagem.lida`,
  `mensagem.falhou` e `canal.suspenso`.

### Links curtos

Com os links curtos ligados na conta, os endereços das mensagens já saem como
`https://encurt.cc/...` sozinhos. Para encurtar um endereço **fora** de uma
mensagem (num e-mail, num QR code, no seu próprio SMS), peça o link avulso:

```ts
const r = await radar.links.encurtar("https://loja.exemplo.com.br/pedido/48213/rastreio", {
  chave: "pedido-48213-rastreio", // repetir com a mesma chave devolve o mesmo link
});

r.link.url_curta;        // "https://encurt.cc/Hk3m9QaZ2p"
r.link.id;               // o id do link, o mesmo do painel
r.meta.preco_milesimos;  // 20: R$ 0,02 por link
r.meta.saldo;            // em centavos

// Com prazo: depois dele o link para de redirecionar.
await radar.links.encurtar(url, { expiraEm: new Date(Date.now() + 30 * 86_400_000) });
```

- Escopo `mensagens` (não vem ligado por padrão) e o serviço de links curtos
  liberado na conta: sem ele, `NaoEncontrado` com `codigo` = `servico_indisponivel`.
  Fale com o comercial.
- **Cobra por link criado** (R$ 0,02 de tabela). O mesmo endereço pedido de novo
  gera outro link e cobra de novo; a mesma chave com o mesmo pedido devolve o
  mesmo link, sem cobrar. A mesma chave com outro endereço: `Conflito`
  (`idempotency_conflito`).
- Endereço que não pode ser encurtado (sem `http://` ou `https://`, IP, rede
  interna, usuário no endereço, domínio com acento ou punycode, o próprio
  `encurt.cc`): `EntradaInvalida` com `codigo` = `url_invalida`, sem cobrar.
  Prazo no passado ou fora do ISO 8601: `expira_em_invalida`.
- Sem saldo: `SaldoInsuficiente` (`sem_saldo`).
- Com token de teste, o link é criado sem cobrar e abre uma página de teste, sem
  redirecionar.
- Os cliques aparecem no painel, em **Mensagens > Links**.

## Eventos

O seu sistema conta o que aconteceu e a configuração do lado da RadarData
decide que análises acordam. Evento sem gatilho configurado não é erro.

```ts
const r = await radar.eventos.enviar("pedido.criado", `pedido-${pedido.id}`, { valor: 15000 }, {
  segredo: process.env.RADARDATA_EVENTOS_SECRET,  // quando a origem exige assinatura
});
```

## Operações (COAF)

Para factoring: cada operação registrada é conferida, e a que precisa de olhar
humano volta com `revisar`.

```ts
const op = await radar.operacoes.registrar(
  { cliente_documento: "11222333000181", sacado_documento: "52998224725", valor: 150000 },
  `operacao-${titulo}`,   // repetir não cobra de novo
);
const pendentes = await radar.operacoes.listar({ revisar: true });
await radar.operacoes.decidir(String(op.id), "ARQUIVAR", "Operação conferida com o cliente.");
```

## Monitoramentos judiciais

Cobrança adiantada a cada 30 dias. A novidade chega pelo webhook
`monitoramento_judicial.evento`, com o conteúdo, que some da RadarData em 30 dias.

```ts
const m = await radar.monitoramentosJudiciais.criar("monitoramento-documento", { documento: "12345678909", nome: "Fornecedor principal" });
const { data: eventos, meta } = await radar.monitoramentosJudiciais.eventos(String(m.id)); // meta.paginas
await radar.monitoramentosJudiciais.cancelar(String(m.id)); // vale até o fim do período pago
```

O aviso de diário oficial traz `conteudo.pagina_pdf` quando o diário informa a
página:

```ts
if (evento.conteudo.pagina_pdf) {
  const pdf = await radar.monitoramentosJudiciais.paginaDoDiario(evento.conteudo.pagina_pdf);
}
```

No catálogo, `servico.monitoramento` diz quais serviços se usam assim, e
`servico.rota`, onde.

## Webhooks: conferir que o aviso é nosso

```ts
import express from "express";
import { exigirAssinatura } from "@radardata/sdk";

const app = express();

// `express.raw`, NÃO `express.json`: a assinatura é do corpo cru.
app.post("/radardata/webhook", express.raw({ type: "application/json" }), (req, res) => {
  const evento = exigirAssinatura(
    req.body,                                   // Buffer, o corpo CRU
    req.header("X-RadarData-Signature"),
    process.env.RADARDATA_WEBHOOK_SECRET!,
  );

  // Deduplique: reenviamos em caso de falha.
  const entrega = req.header("X-RadarData-Delivery");

  res.status(204).end();
});
```

Três coisas que costumam dar errado aqui, e valem a leitura:

**Use o corpo cru.** `express.raw()`, não `express.json()`. Reserializar muda
espaços e ordem das chaves, o HMAC muda junto e a conferência falha sem motivo
aparente. É o erro mais comum de qualquer integração deste tipo, e há um teste
neste repositório que o demonstra.

**Deduplique pelo `X-RadarData-Delivery`.** Reenviamos quando a entrega falha,
então o mesmo evento pode chegar duas vezes.

**A assinatura prova origem e conteúdo, não a hora.** O timestamp e o id de
entrega viajam em cabeçalho, fora do corpo assinado, então ela não protege
contra o reenvio de um aviso antigo e autêntico por quem o tenha interceptado.
A dedup acima é a defesa prática.

## Erros

Cada situação tem a sua classe, para você não comparar strings:

| Classe | Quando |
|---|---|
| `NaoAutenticado` | 401, token ausente, inválido ou revogado |
| `SaldoInsuficiente` | 402, a conta não tem saldo para a operação, ou a mensalidade da página ou do perfil está em aberto (`mensalidade_em_aberto`) |
| `SemEscopo` | 403, o token não tem o escopo daquela rota |
| `NaoEncontrado` | 404 |
| `Conflito` | 409, a mesma chave ainda em andamento ou usada em outro pedido |
| `EntradaInvalida` | 422, veja `.corpo` para os campos |
| `MuitasTentativas` | 429, teto de chamadas |
| `ErroDoServidor` | 5xx, falha nossa |
| `FalhaDeRede` | **sem resposta**: timeout, DNS, conexão recusada |

Todas estendem `ErroRadarData`, que traz `.codigo`, `.status` e `.corpo`. O
`.codigo` é o que vale para decidir no código; a mensagem é escrita para pessoa
e muda.

`FalhaDeRede` é separado de propósito: ali o SDK **não sabe** se a operação
aconteceu. Numa chamada que gasta saldo isso importa, e o caminho é consultar
pela mesma chave de idempotência, não repetir às cegas.

## Teto de chamadas

A API limita por token, **5 requisições por segundo** no plano padrão, e o
grupo de webhooks tem teto próprio. Ao passar do teto vem `MuitasTentativas`
(429); o SDK já respeita o `Retry-After` quando ele aparece.

## Repetição automática, e por que ela não é global

O SDK repete em 429 e 5xx **somente** nas chamadas em que manda
`Idempotency-Key`: consultas, análises, mensagens, links curtos, eventos e operações. A mesma
chave faz a API devolver a resposta anterior em vez de cobrar de novo. Não
repete o que a mesma chave devolveria igual (`limite_destino`, `limite_diario`,
`teto_excedido`, `envio_incerto`, `envio_recusado`), e todo erro traz a chave
usada em `erro.chaveIdempotencia`.

Criar sessão de Verify **não** tem idempotência na API, então o SDK **não
repete** ali, qualquer que seja a configuração. Repetir criaria uma segunda
sessão faturável, e um SDK que cobra duas vezes do seu cliente é pior do que
um SDK que devolve erro.

A chave é gerada automaticamente quando você não passa uma. Guarde a sua se
quiser poder reconsultar o resultado depois de um timeout:

```ts
import { chaveIdempotencia } from "@radardata/sdk";

const chave = chaveIdempotencia();
await radar.consultas.executar("cpf", "12345678909", {}, chave);
```

## Apontando para outro ambiente

```ts
const radar = new RadarData({
  token: process.env.RADARDATA_TOKEN!,
  base: "https://api.radardata.dev.local/api/v2",
  timeoutMs: 10_000,
});
```

## Desenvolvimento

```bash
npm install
npm test
npm run typecheck
npm run build

# contrato contra uma api de verdade, com token de SANDBOX
RADARDATA_CONTRATO_BASE=http://127.0.0.1:8000/api/v2 RADARDATA_CONTRATO_TOKEN=... npm run contrato
```

## Licença

MIT.
