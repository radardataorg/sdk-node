import { type Transporte, chaveIdempotencia } from "../transporte.js";

/**
 * Motor de Analises. Escopo `analises`. GASTA SALDO.
 *
 * E ASSINCRONO: criar devolve o id e o resultado chega por webhook. Consultar
 * em laco funciona, mas o webhook e o caminho previsto; veja
 * `confereAssinatura` para conferir que o aviso e nosso.
 *
 * Um 404 aqui pode querer dizer "o Motor nao esta liberado para a sua conta",
 * e nao "caminho errado": enquanto ele nao esta liberado, nada dele aparece
 * para o cliente, de proposito.
 *
 * COBRANCA (o contrato nao mudou, so o significado de `preco`): a analise nao
 * tem preco fixo. Ela cobra a soma das consultas que usou, cada uma pelo preco
 * que a sua conta paga nela avulsa, mais R$ 0,05 de taxa de uso. Consulta
 * reaproveitada, sem consultar de novo, nao entra na conta. Ao criar, reserva
 * o teto (todas as consultas que o produto pode fazer mais a taxa); ao fechar,
 * cobra so o que usou e devolve o resto ao saldo, num lancamento de origem
 * `ACERTO` no extrato. O campo `preco`, inteiro em centavos, e o valor
 * reservado enquanto a analise esta aberta e o valor final depois de
 * decidida, expirada ou com erro. Analise que fecha sem entregar nenhuma
 * consulta devolve tudo, taxa inclusive.
 */
export class Analises {
  constructor(private readonly t: Transporte) {}

  /**
   * Produtos liberados para esta conta. O `preco` de cada um e o teto, em
   * centavos: o que a analise reserva ao ser criada. A cobranca final e a soma
   * do que ela usar, mais a taxa de uso.
   */
  async produtos(): Promise<Record<string, unknown>[]> {
    return this.t.pedir<Record<string, unknown>[]>("GET", "analises/produtos");
  }

  async criar(
    slug: string,
    campos: Record<string, unknown>,
    opcoes: Record<string, unknown> = {},
    chave?: string,
  ): Promise<Record<string, unknown>> {
    return this.t.pedir("POST", `analises/${encodeURIComponent(slug)}`, {
      corpo: { campos, ...opcoes },
      chaveIdempotencia: chave || chaveIdempotencia(),
    });
  }

  /** A analise. `preco` (centavos) e o reservado enquanto ela esta aberta e o valor final depois que fecha. */
  async mostrar(id: string): Promise<Record<string, unknown>> {
    return this.t.pedir("GET", `analises/${encodeURIComponent(id)}`);
  }

  /**
   * Responde a analise que parou esperando voce (`pendencia.tipo` = `manual`).
   *
   * O corpo e `acao`, e nao os campos de `pendencia.campos`: aqueles
   * descrevem o formulario que voce mostra para uma pessoa. Ate a 0.2.0 este
   * metodo mandava `decisao`, e a api recusava toda chamada com 422.
   *
   * Ao aprovar, a resposta ja traz o proximo passo: quando e a prova de vida,
   * `pendencia.url` vem aqui, e nao num webhook separado.
   *
   * @param acao `aprovar` ou `recusar`
   * @param opcoes `motivo` (obrigatorio ao recusar) e `responsavel` (alguns produtos exigem)
   */
  async decidir(
    id: string,
    acao: "aprovar" | "recusar",
    opcoes: { motivo?: string; responsavel?: string } = {},
  ): Promise<Record<string, unknown>> {
    const corpo: Record<string, unknown> = { acao: acao.toLowerCase() };
    if (opcoes.motivo !== undefined) corpo.motivo = opcoes.motivo;
    if (opcoes.responsavel !== undefined) corpo.responsavel = opcoes.responsavel;
    return this.t.pedir("POST", `analises/${encodeURIComponent(id)}/decisao`, { corpo });
  }

  /**
   * Renova o link de verificacao da analise que espera o titular
   * (`pendencia.tipo` = `verify`): o mesmo link, com prazo novo contado de
   * agora. Sem `minutos`, vale a validade do fluxo; entre 5 e 1440. Nao
   * cobra nada. O prazo novo vem em `pendencia.expires_at`.
   */
  async renovarVerify(id: string, minutos?: number): Promise<Record<string, unknown>> {
    const corpo = minutos !== undefined ? { expires_in_minutes: minutos } : null;
    return this.t.pedir("POST", `analises/${encodeURIComponent(id)}/verify/renovar`, { corpo });
  }

  /**
   * Link novo de verificacao para a analise que fechou porque o titular
   * deixou o link vencer, cancelou ou nao passou. A analise volta para a
   * verificacao sem refazer o que veio antes e sem cobrar o produto de novo;
   * a sessao nova cobra so o que o titular fizer nela. O link vem em
   * `pendencia.url` nesta resposta.
   *
   * Vale para analise REPROVADA, ate 7 dias depois de criada e ate 3 links
   * novos por analise. Verificacao aprovada ou em revisao manual, e analise
   * em REVISAO, respondem `Conflito`.
   */
  async novoLinkVerify(id: string): Promise<Record<string, unknown>> {
    return this.t.pedir("POST", `analises/${encodeURIComponent(id)}/verify/novo`);
  }

  async monitorar(
    slug: string,
    campos: Record<string, unknown>,
    opcoes: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> {
    return this.t.pedir("POST", `analises/monitorar/${encodeURIComponent(slug)}`, {
      corpo: { campos, ...opcoes },
    });
  }

  async monitoramentos(): Promise<Record<string, unknown>[]> {
    return this.t.pedir<Record<string, unknown>[]>("GET", "analises/monitoramentos");
  }

  async cancelarMonitoramento(id: string): Promise<Record<string, unknown>> {
    return this.t.pedir("DELETE", `analises/monitoramentos/${encodeURIComponent(id)}`);
  }
}
