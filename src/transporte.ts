import { type ConfigResolvida, userAgent } from "./configuracao.js";
import { ErroRadarData, FalhaDeRede, NaoAutenticado, erroDoStatus } from "./erros.js";

/**
 * O transporte: fala HTTP com a `/api/v2` e traduz resposta em dado ou erro.
 *
 * Tres decisoes que valem o comentario, porque sao as que diferenciam um SDK
 * de um `fetch` embrulhado:
 *
 * 1. RETRY SO ONDE E SEGURO. A api aceita `Idempotency-Key` em consulta,
 *    analise e operacao, e e so nessas que repetir e seguro: a mesma chave
 *    devolve a mesma resposta em vez de cobrar de novo. Criar sessao de
 *    Verify NAO tem idempotencia, entao repetir ali criaria uma segunda
 *    sessao faturavel. Por isso o retry nao e uma opcao global: ele e ligado
 *    por chamada, e so quando o SDK manda a chave.
 * 2. A CHAVE E GERADA PELO SDK quando quem chama nao passa uma. Deixar isso
 *    para o integrador significa, na pratica, ninguem usar, e e justamente o
 *    caso em que a falha doi: timeout numa consulta paga.
 * 3. FALHA SEM RESPOSTA NAO E ERRO DE SERVIDOR. `FalhaDeRede` existe porque
 *    nesse caso nao se sabe se a operacao aconteceu, e a acao correta e
 *    consultar pela chave, nao repetir as cegas.
 */
/** Recusas que a mesma chave devolve iguais: limite atingido, ou envio que ja terminou mal. */
const CODIGOS_FINAIS = new Set(["limite_destino", "limite_diario", "teto_excedido", "envio_incerto", "envio_recusado"]);

export class Transporte {
  constructor(private readonly config: ConfigResolvida) {}

  async pedir<T = Record<string, unknown>>(
    metodo: string,
    caminho: string,
    opcoes: {
      corpo?: Record<string, unknown> | null;
      query?: Record<string, string | number | undefined>;
      chaveIdempotencia?: string;
      /** O corpo inteiro, com `meta`, em vez de so o `data`: listas paginadas. */
      envelope?: boolean;
      /** Envio de arquivo. Exclui `corpo`; o `fetch` monta o `Content-Type` com o boundary. */
      formulario?: FormData;
      /** Cabecalhos a mais, como a assinatura do corpo em `eventos.enviar`. */
      cabecalhos?: Record<string, string>;
      /** Download: a resposta de sucesso sao bytes, e vem como `Arquivo`. Erro continua JSON. */
      binario?: boolean;
    } = {},
  ): Promise<T> {
    const { corpo, query, chaveIdempotencia, envelope, formulario } = opcoes;

    // Sem token, falha aqui, antes da rede: token esquecido no ambiente aparece na hora.
    if (!this.config.token) {
      throw new NaoAutenticado("RadarData: esta chamada precisa do token de API.", "sem_token", null, {});
    }

    const cabecalhos: Record<string, string> = {
      ...opcoes.cabecalhos,
      Authorization: `Bearer ${this.config.token}`,
      Accept: "application/json",
      "User-Agent": userAgent(),
    };

    // Repetir so e seguro com a chave: sem ela, uma consulta cobrada duas
    // vezes seria dinheiro do cliente.
    const podeRepetir = typeof chaveIdempotencia === "string" && chaveIdempotencia !== "";
    if (podeRepetir) cabecalhos["Idempotency-Key"] = chaveIdempotencia;
    if (corpo != null) cabecalhos["Content-Type"] = "application/json";

    let url = `${this.config.base}/${caminho.replace(/^\/+/, "")}`;
    if (query) {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(query)) if (v !== undefined) q.set(k, String(v));
      if ([...q].length > 0) url += `?${q.toString()}`;
    }

    const tentativas = podeRepetir ? this.config.tentativas : 1;
    let ultimo: ErroRadarData | null = null;

    for (let i = 1; i <= tentativas; i++) {
      const abortar = new AbortController();
      const relogio = setTimeout(() => abortar.abort(), this.config.timeoutMs);

      let resposta: Response;
      try {
        resposta = await this.config.fetch(url, {
          method: metodo,
          headers: cabecalhos,
          body: formulario ?? (corpo != null ? JSON.stringify(corpo) : undefined),
          signal: abortar.signal,
        });
      } catch (e) {
        ultimo = new FalhaDeRede(
          `Não foi possível falar com o RadarData: ${e instanceof Error ? e.message : String(e)}`,
          "falha_de_rede",
          null,
          {},
          { cause: e },
        );
        if (i < tentativas) {
          await this.esperar(i);
          continue;
        }
        throw this.comChave(ultimo, podeRepetir ? chaveIdempotencia : null);
      } finally {
        clearTimeout(relogio);
      }

      // 429 e 5xx valem nova tentativa; o resto e resposta final. Menos os codigos que a
      // mesma chave devolve iguais: repetir so faria esperar o `Retry-After` a toa.
      if ((resposta.status === 429 || resposta.status >= 500) && i < tentativas && !(await this.final(resposta))) {
        await this.esperar(i, resposta);
        continue;
      }

      if (opcoes.binario && resposta.ok) {
        return (await paraArquivo(resposta)) as T;
      }

      try {
        return (await this.interpretar(resposta, envelope)) as T;
      } catch (e) {
        throw this.comChave(e, podeRepetir ? chaveIdempotencia : null);
      }
    }

    throw ultimo ?? new ErroRadarData("Falha desconhecida no transporte.");
  }

  /**
   * Rota publica, fora da `/api/v2` (o CEP gratuito): sem token, sem repeticao. O caminho e
   * relativo a `/api`, que sai da `base` configurada sem o `/v2` do fim. 404 volta `null`,
   * porque ali "nao existe" e resposta, e nao erro.
   */
  async publico<T = Record<string, unknown>>(caminho: string): Promise<T | null> {
    const url = `${this.config.base.replace(/\/v2$/, "")}/${caminho.replace(/^\/+/, "")}`;
    const abortar = new AbortController();
    const relogio = setTimeout(() => abortar.abort(), this.config.timeoutMs);

    let resposta: Response;
    try {
      resposta = await this.config.fetch(url, {
        method: "GET",
        headers: { Accept: "application/json", "User-Agent": userAgent() },
        signal: abortar.signal,
      });
    } catch (e) {
      throw new FalhaDeRede(
        `Não foi possível falar com o RadarData: ${e instanceof Error ? e.message : String(e)}`,
        "falha_de_rede",
        null,
        {},
        { cause: e },
      );
    } finally {
      clearTimeout(relogio);
    }

    if (resposta.status === 404) return null;

    return (await this.interpretar(resposta)) as T;
  }

  /**
   * A chave vai no erro: sem ela, quem nao passou uma propria nao tem como repetir com a
   * mesma, e gerar outra mandaria de novo o que talvez ja tenha saido.
   */
  private comChave(e: unknown, chave: string | null | undefined): unknown {
    if (e instanceof ErroRadarData && chave) e.chaveIdempotencia = chave;
    return e;
  }

  private async final(resposta: Response): Promise<boolean> {
    try {
      const corpo = (await resposta.clone().json()) as { error?: { code?: string } };
      return CODIGOS_FINAIS.has(corpo?.error?.code ?? "");
    } catch {
      return false;
    }
  }

  private async interpretar(resposta: Response, envelope = false): Promise<unknown> {
    const cru = await resposta.text();
    let json: unknown;
    try {
      json = cru === "" ? {} : JSON.parse(cru);
    } catch {
      json = {};
    }
    const corpo = (json ?? {}) as Record<string, unknown>;

    if (resposta.ok) {
      if (envelope) return corpo;
      // `data` quando a rota embrulha (catalogo, saldo, analises) e o corpo
      // inteiro quando nao (sessao de Verify). Devolver sempre o conteudo
      // util poupa quem chama de saber qual rota faz o que.
      return "data" in corpo && corpo.data !== null && typeof corpo.data === "object" ? corpo.data : corpo;
    }

    const erro = (corpo.error ?? {}) as { code?: string; message?: string };
    const mensagem =
      erro.message ?? (corpo.message as string | undefined) ?? `O RadarData respondeu ${resposta.status} sem detalhe.`;

    throw erroDoStatus(resposta.status, mensagem, erro.code ?? null, corpo);
  }

  /** Espera entre tentativas, respeitando `Retry-After` quando ele vem. */
  private async esperar(tentativa: number, resposta?: Response): Promise<void> {
    const cabecalho = Number(resposta?.headers.get("Retry-After") ?? 0);

    if (cabecalho > 0) {
      await new Promise((r) => setTimeout(r, Math.min(cabecalho, 30) * 1000));
      return;
    }

    // Recuo exponencial com um pouco de aleatorio, para muitos clientes
    // falhando juntos nao voltarem todos no mesmo instante.
    const base = Math.min(8, 2 ** (tentativa - 1));
    await new Promise((r) => setTimeout(r, base * 1000 + Math.random() * 250));
  }
}

/** Um arquivo baixado: os bytes, o tipo e o nome que a api sugere. */
export interface Arquivo {
  readonly conteudo: Uint8Array;
  readonly tipo: string;
  readonly nome: string;
}

async function paraArquivo(resposta: Response): Promise<Arquivo> {
  const disposicao = resposta.headers.get("content-disposition") ?? "";
  const nome = /filename="?([^";]+)"?/i.exec(disposicao)?.[1] ?? "documento";
  return {
    conteudo: new Uint8Array(await resposta.arrayBuffer()),
    tipo: (resposta.headers.get("content-type") ?? "application/octet-stream").split(";")[0]!.trim(),
    nome,
  };
}

/** Chave nova de idempotencia, no formato que a api aceita. */
export function chaveIdempotencia(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}
