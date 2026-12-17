import { type Transporte, chaveIdempotencia } from "../transporte.js";
import type { Pagina } from "./monitoramentos-judiciais.js";

/**
 * Uma mensagem como a api devolve (no envio, no `obter` e nos webhooks `mensagem.*`).
 * No SMS tambem `entregue_em`. No WhatsApp, Messenger e Instagram tambem `direcao`, `conexao` (o `id` do numero, da pagina
 * ou do perfil por onde saiu ou chegou, que e o `de` da resposta), `entregue_em` e `lida_em`.
 * No WhatsApp ainda `janela` (veja `JanelaDeAtendimento`) e `modelo_categoria` (veja
 * `CategoriaDeModelo`, `null` em texto livre).
 */
export interface Mensagem {
  id: string;
  canal: CanalDeMensagem;
  /** Mascarado. */
  para: string;
  status: StatusDeMensagem;
  erro: string | null;
  /**
   * O que saiu do saldo NESTA mensagem, em centavos inteiros. No SMS, que custa R$ 0,099,
   * vale 9 ou 10: a fracao de centavo se acumula. A referencia do total e o extrato: num
   * estorno a devolucao e recalculada e pode diferir em 1 centavo deste valor.
   */
  preco: number;
  /** O preco unitario em milesimos de real: 99 e R$ 0,099. */
  preco_milesimos: number;
  [campo: string]: unknown;
}

/** O resultado do envio: a mensagem e o saldo depois dela. */
export interface EnvioDeMensagem {
  readonly mensagem: Mensagem;
  /**
   * `saldo` e `preco` em centavos (o `preco` e o que saiu do saldo nesta mensagem),
   * `preco_milesimos` (o preco unitario em milesimos de real, 99 = R$ 0,099) e `sandbox`.
   * No WhatsApp, `preco` vale tambem para texto livre.
   */
  readonly meta: { saldo?: number; preco?: number; preco_milesimos?: number; sandbox?: boolean };
}

/**
 * A janela de atendimento do WhatsApp: 24 horas a partir da ULTIMA mensagem da pessoa,
 * renovada a cada mensagem dela. A recebida abre ou renova; a enviada herda a da ultima
 * recebida. Modelo mandado fora da janela vem com `janela: null`.
 */
export interface JanelaDeAtendimento {
  /** Hoje sempre `cliente`: so a mensagem da pessoa abre janela. */
  aberta_por: "cliente";
  inicio: string;
  fim: string;
}

/** O cabecalho de um modelo no envio: o valor da variavel do texto, ou o link da midia. */
export type CabecalhoDoEnvio =
  | { texto: string }
  | {
      /** https. */
      link: string;
      /** Deduzido pela extensao do link quando nao vem. */
      tipo?: "imagem" | "video" | "documento";
    };

/** O valor de um botao do modelo no envio: o final do link, ou o codigo a copiar. */
export interface BotaoDoEnvio {
  /** A posicao do botao no modelo, de 0 a 9. */
  indice: number;
  valor: string;
  /** `url` quando nao vem. */
  tipo?: "url" | "copiar_codigo";
}

/** Um modelo de WhatsApp aprovado na Meta: obrigatorio fora da janela de 24 horas. */
export interface ModeloDeMensagem {
  nome: string;
  /** `pt_BR` quando nao vem. */
  idioma?: string;
  /** Os `{{1}}`, `{{2}}`... do corpo, em ordem. */
  parametros?: string[];
  /** So quando o modelo tem cabecalho com variavel ou de midia. */
  cabecalho?: CabecalhoDoEnvio;
  /** So os botoes com valor: link com `{{1}}` no fim e copiar codigo. */
  botoes?: BotaoDoEnvio[];
}

/** A categoria do modelo, que define o preco da Meta. */
export type CategoriaDeModelo = "marketing" | "utilidade" | "autenticacao";

/** A situacao do modelo na analise da Meta. So `aprovado` pode ser enviado. */
export type StatusDeModelo =
  | "aprovado"
  | "pendente"
  | "rejeitado"
  | "pausado"
  | "desativado"
  | "em_recurso"
  | "excluindo"
  | "excluido"
  | "arquivado"
  | "desarquivado"
  | "limite_excedido"
  | "bloqueado"
  | "sinalizado";

/** Por que a Meta rejeitou o modelo. */
export type MotivoDeRejeicao =
  | "conteudo_abusivo"
  | "categoria_incorreta"
  | "formato_invalido"
  | "promocional"
  | "golpe"
  | "conteudo_divergente"
  | "categoria_indisponivel";

/**
 * O cabecalho na criacao: texto de ate 60 caracteres com no maximo uma variavel (e o
 * `exemplo` dela), ou midia com o `arquivo_id` de `subirArquivoDeModelo`.
 */
export type CabecalhoDeModelo =
  | { tipo: "texto"; texto: string; exemplo?: string[] }
  | { tipo: "imagem" | "video" | "documento"; arquivo_id: string };

/**
 * Os botoes, ate 10: no maximo 2 `url` (https, `{{1}}` so no fim, com `exemplo`),
 * 1 `telefone` (`+` e digitos) e 1 `copiar_codigo`. As `resposta_rapida` ficam juntas.
 * Texto do botao ate 25 caracteres.
 */
export type BotaoDeModelo =
  | { tipo: "resposta_rapida"; texto: string }
  | { tipo: "url"; texto: string; url: string; exemplo?: string }
  | { tipo: "telefone"; texto: string; telefone: string }
  | { tipo: "copiar_codigo"; exemplo: string };

/** So na categoria `autenticacao`: o texto e fixo da Meta. */
export interface AutenticacaoDeModelo {
  botao?: "copiar_codigo";
  /** A Meta acrescenta o aviso para nao compartilhar o codigo. */
  recomendacao_seguranca?: boolean;
  /** De 1 a 90. */
  expira_minutos?: number;
}

/** O conteudo de um modelo: o que se cria e o que se edita. */
export interface ConteudoDeModelo {
  categoria: CategoriaDeModelo;
  cabecalho?: CabecalhoDeModelo | null;
  /** Obrigatorio fora de `autenticacao`. Ate 1024 caracteres; nao comeca nem termina com variavel. */
  corpo?: { texto: string; exemplos?: string[] } | null;
  /** Ate 60 caracteres, sem variavel. */
  rodape?: { texto: string } | null;
  botoes?: BotaoDeModelo[] | null;
  /** So na categoria `autenticacao`, sem cabecalho, corpo, rodape nem botoes. */
  autenticacao?: AutenticacaoDeModelo | null;
}

/** Um modelo novo. */
export interface NovoModelo extends ConteudoDeModelo {
  /** Letras minusculas, numeros e `_`. */
  nome: string;
  /** `pt_BR` quando nao vem. */
  idioma?: string;
}

/** O modelo como a api devolve. */
export interface ModeloWhatsapp {
  /** O nosso id, de 24 caracteres. */
  id: string;
  nome: string;
  idioma: string;
  categoria: CategoriaDeModelo | null;
  status: StatusDeModelo;
  motivo_rejeicao: MotivoDeRejeicao | null;
  qualidade: QualidadeNumero | null;
  /** O de midia volta sem `arquivo_id`: para editar, suba o arquivo de novo. */
  cabecalho:
    | { tipo: "texto"; texto: string; exemplo?: string[] }
    | { tipo: "imagem" | "video" | "documento" | "localizacao" }
    | null;
  corpo: { texto: string; exemplos?: string[] } | null;
  rodape: { texto: string } | null;
  /** Na leitura, o `exemplo` pode vir `null`. */
  botoes: Array<{ tipo: BotaoDeModelo["tipo"]; texto?: string | null; url?: string | null; telefone?: string | null; exemplo?: string | null }>;
  autenticacao: { botao: "copiar_codigo" | null; recomendacao_seguranca: boolean; expira_minutos: number | null } | null;
  /** Quantas variaveis o corpo tem. */
  parametros: number;
  /** O texto do corpo, por compatibilidade. */
  texto: string | null;
  [campo: string]: unknown;
}

/** A nota de qualidade que a Meta da ao numero ou ao modelo, pelo que as pessoas fazem com as mensagens. */
export type QualidadeNumero = "alta" | "media" | "baixa";

/**
 * O limite de envio, em contatos unicos por 24 horas. E do portfolio da conta de WhatsApp:
 * dois numeros da mesma conta mostram o mesmo limite.
 */
export type NivelDeLimite = "250" | "1k" | "2k" | "10k" | "100k" | "ilimitado";

/** O limite do numero. `contatos_24h` vem `null` em `ilimitado` ou quando a Meta nao informou. */
export interface LimiteNumero {
  nivel: NivelDeLimite | null;
  contatos_24h: number | null;
}

/** A vazao, quantas mensagens por segundo o numero aguenta: `padrao` ou `alta`. */
export type VazaoNumero = "padrao" | "alta";

/** A situacao do nome de exibicao na analise da Meta. */
export type StatusDoNome = "aprovado" | "pendente" | "recusado" | "sem_nome";

/** Se a conta de WhatsApp pode mandar mensagem. */
export type SituacaoDaConta = "disponivel" | "limitada" | "bloqueada";

/** A situacao do numero na Radar Data. */
export type StatusDoNumero = "ativo" | "pendente" | "erro";

/**
 * Um numero de WhatsApp conectado, com o que a Meta mede dele. Os campos de saude vem `null`
 * enquanto a Meta nao informou. Leitura do que a Radar Data ja guardou, sem chamar a Meta.
 */
export interface Numero {
  /** O nosso id: e o que vai em `de` no envio e nos modelos. */
  id: string;
  canal: "whatsapp";
  /** Mascarado. */
  numero: string | null;
  nome: string | null;
  status: StatusDoNumero;
  /** Se e o numero por onde sai o envio sem `de`. */
  principal: boolean;
  qualidade: QualidadeNumero | null;
  /** `null` quando a Meta ainda nao informou nada. */
  limite: LimiteNumero | null;
  vazao: VazaoNumero | null;
  nome_status: StatusDoNome | null;
  situacao_conta: SituacaoDaConta | null;
  /** ISO 8601. */
  atualizado_em: string | null;
  [campo: string]: unknown;
}

/** O que mudou, nos eventos `numero.*` e `modelo.qualidade`. Em `limite`, `de` e `para` sao o `nivel`. */
export interface MudancaDeNumero {
  campo: "qualidade" | "limite" | "vazao" | "nome_status" | "situacao_conta";
  de: string | null;
  para: string | null;
}

/** O corpo dos eventos `numero.qualidade`, `numero.limite` e `numero.situacao`. */
export interface EventoDeNumero {
  numero: Numero;
  mudanca: MudancaDeNumero;
}

/** O corpo do evento `modelo.qualidade`. */
export interface EventoDeQualidadeDeModelo {
  modelo: { id: string; nome: string; idioma: string; qualidade: QualidadeNumero | null };
  numero: { id: string };
  mudanca: MudancaDeNumero;
}

/** O arquivo de exemplo do cabecalho de midia, ja na Meta. */
export interface ArquivoDeModelo {
  /** Vai em `cabecalho.arquivo_id` na criacao ou na edicao. */
  arquivo_id: string;
  tipo: "imagem" | "video" | "documento";
}

/**
 * O status de uma mensagem. `nao_entregue` (so no SMS) saiu e foi cobrada, mas a operadora
 * avisou que nao chegou; `falhou` nao saiu e foi devolvida.
 */
export type StatusDeMensagem =
  | "processando"
  | "aceita"
  | "enviada"
  | "entregue"
  | "nao_entregue"
  | "lida"
  | "recebida"
  | "falhou";

/** Os canais de mensagem. */
export type CanalDeMensagem = "sms" | "whatsapp" | "messenger" | "instagram";

/**
 * Messenger e Instagram: `atendimento_humano` deixa responder ate 7 dias depois da ultima
 * mensagem da pessoa, em vez de 24 horas. So para resposta de uma pessoa da sua equipe.
 */
export type EtiquetaDeMensagem = "atendimento_humano";

/** Um numero do lote: o celular, ou o celular com os parametros do modelo so dele (WhatsApp). */
export type DestinatarioDoLote = string | { para: string; parametros?: string[] };

/**
 * O ritmo pedido para o lote, mais devagar que o maximo da conta (10 por minuto, se a conta
 * nao tiver outro). Pedir mais rapido que o maximo volta `EntradaInvalida` com `ritmo_invalido`.
 */
export type RitmoDoLote = { por_minuto: number } | { intervalo_segundos: number };

/**
 * O status do lote. `pausado` espera saldo ou a virada do dia (`motivo`: `sem_saldo` ou
 * `limite_diario`); `parcial` terminou com numeros que nao sairam; `interrompido` parou por
 * um erro da conta inteira (`erro`).
 */
export type StatusDoLote = "processando" | "pausado" | "concluido" | "parcial" | "cancelado" | "interrompido";

/** O que aconteceu com cada numero do lote. `ignorado` e numero invalido ou repetido na lista. */
export type StatusDoNumeroDoLote =
  | "pendente"
  | "processando"
  | "aceita"
  | "falhou"
  | "ignorado"
  | "sem_saldo"
  | "envio_incerto"
  | "limite_destino"
  | "limite_diario"
  | "cancelado";

/** Um lote como a api devolve. */
export interface Lote {
  id: string;
  canal: "sms" | "whatsapp";
  status: StatusDoLote;
  motivo: "sem_saldo" | "limite_diario" | null;
  erro: string | null;
  /** Quantos numeros vieram na lista, inclusive os ignorados. */
  total: number;
  /** Quantos numeros em cada situacao. */
  contagem: Record<StatusDoNumeroDoLote, number>;
  /** O intervalo pedido entre dois envios, ou `null` no maximo da conta. */
  intervalo_segundos: number | null;
  pausado_em: string | null;
  /** Se o lote pausado nao voltar ate aqui, fecha como `parcial`. */
  pausa_expira_em: string | null;
  /** No `limite_diario`: quando o envio volta. */
  retido_ate: string | null;
  criado_em: string;
  finalizado_em: string | null;
  sandbox: boolean;
  [campo: string]: unknown;
}

/** Um numero do lote: `mensagem_id` e o `id` da mensagem, que chega tambem nos webhooks `mensagem.*`. */
export interface NumeroDoLote {
  ordem: number;
  /** Mascarado. */
  para: string | null;
  status: StatusDoNumeroDoLote;
  erro: string | null;
  mensagem_id: string | null;
  processado_em: string | null;
}

/** Uma pagina dos numeros de um lote. */
export interface PaginaDoLote {
  readonly data: NumeroDoLote[];
  readonly meta: { pagina?: number; paginas?: number; total?: number };
}

/**
 * Mensagens: SMS, WhatsApp, Messenger e Instagram no mesmo metodo, mudando so o `canal`.
 * Escopo `mensagens`, que NAO vem ligado por padrao no token. O SMS GASTA SALDO por
 * mensagem aceita, R$ 0,099 cada (`preco_milesimos` = 99); o saldo segue em centavos, entao
 * cada SMS debita 9 ou 10 centavos (`preco`). O que falha volta para o saldo. O WhatsApp cobra R$ 0,03 por mensagem
 * enviada ou recebida, e a tarifa da Meta vai direto na conta de WhatsApp do cliente.
 * Messenger e Instagram nao cobram por mensagem: cada pagina ou perfil conectado paga uma
 * mensalidade.
 *
 * No SMS o texto sai no alfabeto padrao das operadoras: acento sai antes do envio, e
 * emoji recusa a mensagem (`EntradaInvalida`, codigo `texto_invalido`), sem cobrar.
 *
 * `aceita` quer dizer que saiu para a operadora, nao que chegou no aparelho. No SMS a
 * operadora confirma depois: `entregue` (webhook `mensagem.entregue`, com `entregue_em`) ou
 * `nao_entregue` (webhook `mensagem.nao_entregue`), que CONTINUA COBRADA porque o envio
 * aconteceu. `falhou` (webhook `mensagem.falhou`) e sempre o que nao saiu, com o valor
 * devolvido.
 */
export class Mensagens {
  constructor(private readonly t: Transporte) {}

  /**
   * Manda uma mensagem. No SMS e no WhatsApp, `para` e um celular brasileiro
   * (`+5511999999999`, `11999999999` ou `(11) 99999-9999`); no SMS `texto` tem ate 160
   * caracteres. No Messenger e no Instagram, `para` e o id da pessoa, o `de` da mensagem
   * recebida, e `texto` tem ate 2000 (Messenger) ou 1000 (Instagram) caracteres. So da para
   * responder ate 24 horas depois da ultima mensagem da pessoa (`fora_da_janela`), ou ate 7
   * dias com `etiqueta: "atendimento_humano"`.
   *
   * A chave de idempotencia e GERADA quando voce nao passa uma, e e ela que torna seguro
   * repetir: a mesma chave devolve a primeira mensagem, sem mandar nem cobrar de novo, e
   * a de um envio que falhou devolve o mesmo erro. Para codigo de acesso, passe uma chave
   * sua ligada ao pedido (`pedido-48213-codigo`), de 1 a 80 caracteres.
   *
   * Erro `envio_incerto` (`ErroDoServidor`, 504): nao confirmamos se saiu, e nao foi
   * cobrado. Reenviar com chave nova pode fazer a pessoa receber duas.
   */
  async enviar(
    para: string,
    texto: string | null,
    opcoes: {
      canal?: CanalDeMensagem;
      chave?: string;
      /**
       * WhatsApp, Messenger e Instagram: o `id` do numero, da pagina ou do perfil conectado por
       * onde sai (o `conexao` da mensagem recebida). Sem ele, sai pelo principal do canal.
       */
      de?: string;
      /** WhatsApp: modelo aprovado, no lugar do texto. Obrigatorio fora da janela de atendimento. */
      modelo?: ModeloDeMensagem;
      /** Messenger e Instagram: `atendimento_humano` estende a janela de 24 horas para 7 dias. */
      etiqueta?: EtiquetaDeMensagem;
    } = {},
  ): Promise<EnvioDeMensagem> {
    const corpo: Record<string, unknown> = { canal: opcoes.canal ?? "sms", para };
    if (opcoes.modelo) corpo.modelo = { idioma: "pt_BR", parametros: [], ...opcoes.modelo };
    else corpo.texto = texto ?? "";
    if (opcoes.de) corpo.de = opcoes.de;
    if (opcoes.etiqueta) corpo.etiqueta = opcoes.etiqueta;

    const r = await this.t.pedir<{ data: Mensagem; meta: EnvioDeMensagem["meta"] }>("POST", "mensagens", {
      corpo,
      chaveIdempotencia: opcoes.chave || chaveIdempotencia(),
      envelope: true,
    });
    return { mensagem: r.data, meta: r.meta ?? {} };
  }

  /**
   * Manda SMS ou WhatsApp para uma lista de numeros numa chamada so. A api so valida e
   * enfileira: os numeros saem depois, um por vez, no ritmo da conta (10 por minuto se ela nao
   * tiver outro), e cada um chega no webhook `mensagem.*` como no `enviar`. Volta o lote com
   * `status: "processando"`; acompanhe por `lote` ou `numerosDoLote`.
   *
   * Cada numero e cobrado so quando sai, como no `enviar`. Sem saldo, o numero nao sai e nao
   * paga, e o lote fecha `parcial` ou pausa ate o saldo entrar, conforme a conta. Numero
   * invalido ou repetido fica `ignorado`, e o resto segue. No WhatsApp o lote e so com modelo
   * aprovado, e cada numero pode trazer os `parametros` dele.
   *
   * A chave de idempotencia e GERADA quando voce nao passa uma: repetir com a mesma chave
   * devolve o mesmo lote, sem mandar nada de novo. Passe uma chave sua ligada a campanha.
   */
  async enviarLote(
    destinatarios: DestinatarioDoLote[],
    conteudo: {
      canal?: "sms" | "whatsapp";
      /** SMS: o texto, ate 160 caracteres. */
      texto?: string;
      /** WhatsApp: o modelo aprovado. Os `parametros` dele valem para quem nao trouxer os seus. */
      modelo?: ModeloDeMensagem;
      /** WhatsApp: o `id` do numero conectado por onde sai. */
      de?: string;
      ritmo?: RitmoDoLote;
      chave?: string;
    },
  ): Promise<Lote> {
    const corpo: Record<string, unknown> = { canal: conteudo.canal ?? "sms", destinatarios };
    if (conteudo.modelo) corpo.modelo = { idioma: "pt_BR", parametros: [], ...conteudo.modelo };
    else corpo.texto = conteudo.texto ?? "";
    if (conteudo.de) corpo.de = conteudo.de;
    if (conteudo.ritmo) corpo.ritmo = conteudo.ritmo;

    return this.t.pedir<Lote>("POST", "mensagens/lotes", {
      corpo,
      chaveIdempotencia: conteudo.chave || chaveIdempotencia(),
    });
  }

  /** Um lote, com quantos numeros em cada situacao. */
  async lote(id: string): Promise<Lote> {
    return this.t.pedir<Lote>("GET", `mensagens/lotes/${encodeURIComponent(id)}`);
  }

  /** Os lotes da conta, do mais novo para o mais antigo. */
  async lotes(pagina = 1, porPagina = 25): Promise<Pagina> {
    return this.t.pedir<Pagina>("GET", "mensagens/lotes", { query: { page: pagina, per_page: porPagina }, envelope: true });
  }

  /** Os numeros de um lote, na ordem da lista, com o status e o erro de cada um. */
  async numerosDoLote(
    id: string,
    opcoes: { status?: StatusDoNumeroDoLote; pagina?: number; porPagina?: number } = {},
  ): Promise<PaginaDoLote> {
    return this.t.pedir<PaginaDoLote>("GET", `mensagens/lotes/${encodeURIComponent(id)}/itens`, {
      query: { status: opcoes.status, page: opcoes.pagina ?? 1, per_page: opcoes.porPagina ?? 100 },
      envelope: true,
    });
  }

  /**
   * Para o lote: o numero que ja esta saindo termina, e os que faltam ficam `cancelado`, sem
   * cobrar. Lote que ja terminou volta `Conflito` com `lote_finalizado`.
   */
  async cancelarLote(id: string): Promise<Lote> {
    return this.t.pedir<Lote>("POST", `mensagens/lotes/${encodeURIComponent(id)}/cancelar`);
  }

  /**
   * Os numeros de WhatsApp conectados (ativos, pendentes e com erro), com a qualidade, o
   * limite de contatos por 24 horas, a vazao e a situacao do nome e da conta. O `id` e o
   * que vai em `de`. Mudanca chega nos webhooks `numero.qualidade`, `numero.limite` e
   * `numero.situacao`.
   */
  async numeros(): Promise<Numero[]> {
    return this.t.pedir<Numero[]>("GET", "mensagens/numeros");
  }

  /** Um numero pelo `id`. `NaoEncontrado` com `nao_encontrado` quando nao e da sua conta. */
  async numero(id: string): Promise<Numero> {
    return this.t.pedir<Numero>("GET", `mensagens/numeros/${encodeURIComponent(id)}`);
  }

  /**
   * Os modelos de WhatsApp de um numero conectado (o principal, sem `de`), com o `status` em
   * portugues: so `aprovado` pode ser enviado.
   */
  async modelos(de?: string): Promise<ModeloWhatsapp[]> {
    return this.t.pedir<ModeloWhatsapp[]>("GET", "mensagens/modelos", { query: { de } });
  }

  /** Um modelo pelo `id`. `NaoEncontrado` com `modelo_nao_encontrado` quando nao existe no numero. */
  async modelo(id: string, de?: string): Promise<ModeloWhatsapp> {
    return this.t.pedir<ModeloWhatsapp>("GET", `mensagens/modelos/${encodeURIComponent(id)}`, { query: { de } });
  }

  /**
   * Cria um modelo e manda para a analise da Meta: volta com `status: "pendente"`, e o
   * resultado chega no webhook `modelo.status`. Campo errado volta `EntradaInvalida` com
   * `modelo_invalido` e o motivo por campo em `erro.corpo.error.campos`, sem chamar a Meta;
   * a Meta recusando volta `meta_recusou`. So com token de producao (`somente_producao`).
   *
   * Nao repete sozinho: criar nao tem idempotencia.
   */
  async criarModelo(modelo: NovoModelo, de?: string): Promise<ModeloWhatsapp> {
    const corpo: Record<string, unknown> = { idioma: "pt_BR", ...modelo };
    if (de) corpo.de = de;
    return this.t.pedir<ModeloWhatsapp>("POST", "mensagens/modelos", { corpo });
  }

  /**
   * Troca o conteudo de um modelo; nome e idioma nao mudam. So aprovado, rejeitado ou pausado
   * (`Conflito` com `modelo_nao_editavel`), e o aprovado so uma vez por dia e dez por mes,
   * regra da Meta. Volta para a analise (`pendente`). Sem `categoria`, fica a atual.
   */
  async editarModelo(id: string, conteudo: Partial<ConteudoDeModelo>, de?: string): Promise<ModeloWhatsapp> {
    const corpo: Record<string, unknown> = { ...conteudo };
    if (de) corpo.de = de;
    return this.t.pedir<ModeloWhatsapp>("PUT", `mensagens/modelos/${encodeURIComponent(id)}`, { corpo });
  }

  /** Exclui o modelo so naquele idioma. */
  async excluirModelo(
    id: string,
    de?: string,
  ): Promise<{ id: string; nome: string; idioma: string | null; status: "excluido" }> {
    return this.t.pedir("DELETE", `mensagens/modelos/${encodeURIComponent(id)}`, { query: { de } });
  }

  /**
   * Sobe o arquivo de exemplo do cabecalho de midia: JPEG ou PNG ate 5 MB, MP4 ou PDF
   * ate 10 MB. O `arquivo_id` vai em `cabecalho.arquivo_id`. Fora disso,
   * `EntradaInvalida` com `arquivo_invalido`.
   *
   * @param arquivo caminho do arquivo (so no Node), `Blob` ou bytes
   * @param nomeArquivo recomendado quando `arquivo` sao bytes
   */
  async subirArquivoDeModelo(
    arquivo: string | Blob | Uint8Array | ArrayBuffer,
    nomeArquivo?: string,
    de?: string,
  ): Promise<ArquivoDeModelo> {
    let conteudo: Blob;
    let nome = nomeArquivo;

    if (typeof arquivo === "string") {
      const { readFile } = await import("node:fs/promises");
      const { basename } = await import("node:path");
      conteudo = new Blob([await readFile(arquivo)]);
      nome ??= basename(arquivo);
    } else if (arquivo instanceof Blob) {
      conteudo = arquivo;
    } else {
      conteudo = new Blob([arquivo]);
    }

    const formulario = new FormData();
    formulario.append("arquivo", conteudo, nome ?? "arquivo");

    return this.t.pedir<ArquivoDeModelo>("POST", "mensagens/modelos/arquivo", { formulario, query: { de } });
  }

  /** As mensagens da conta, da mais nova para a mais antiga, sem o texto. */
  async listar(pagina = 1, porPagina = 25): Promise<Pagina> {
    return this.t.pedir<Pagina>("GET", "mensagens", { query: { page: pagina, per_page: porPagina }, envelope: true });
  }

  /** Uma mensagem, com o `texto` enviado. Depois de 30 dias o texto vem `null`. */
  async obter(id: string): Promise<Mensagem> {
    return this.t.pedir<Mensagem>("GET", `mensagens/${encodeURIComponent(id)}`);
  }
}
