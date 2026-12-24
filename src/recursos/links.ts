import { chaveIdempotencia, type Transporte } from "../transporte.js";

/** Um link curto criado por `links.encurtar`. */
export interface LinkCurto {
  /** O id do link, o mesmo do painel (Mensagens > Links). */
  id: string;
  codigo: string;
  /** `https://encurt.cc/<codigo>`. */
  url_curta: string;
  destino: string | null;
  /** ISO 8601, ou `null` quando o link nao expira. */
  expira_em: string | null;
  criado_em: string | null;
}

export interface LinkCriado {
  link: LinkCurto;
  meta: {
    consulta_id?: string;
    /** Saldo depois do link, em centavos. */
    saldo?: number;
    /** O que saiu do saldo neste link, em centavos. */
    preco?: number;
    /** Preco unitario em milesimos de real (20 = R$ 0,02). */
    preco_milesimos?: number;
    sandbox?: boolean;
  };
}

/**
 * Link curto avulso no encurt.cc, fora do envio de mensagem. Escopo `mensagens`, que NAO vem
 * ligado por padrao no token, e o servico de links curtos liberado na conta (fale com o
 * comercial). GASTA SALDO: cada link criado cobra o preco do link curto, R$ 0,02 de tabela.
 *
 * O mesmo endereco pedido de novo gera outro link e cobra de novo. A mesma chave de
 * idempotencia com o mesmo pedido devolve o mesmo link, sem cobrar: por isso o SDK manda uma
 * chave sempre (gera quando voce nao passa) e pode repetir em falha.
 *
 * Com token de teste o link e criado sem cobrar e abre uma pagina de teste, sem redirecionar.
 */
export class Links {
  constructor(private readonly t: Transporte) {}

  /**
   * Encurta `url` (http ou https, endereco publico). Recusa IP, rede interna, usuario no
   * endereco, dominio com acento ou punycode e o proprio encurt.cc com `EntradaInvalida`,
   * codigo `url_invalida`, sem cobrar. `expiraEm` e opcional e precisa estar no futuro.
   */
  async encurtar(url: string, opcoes: { expiraEm?: Date | string; chave?: string } = {}): Promise<LinkCriado> {
    const corpo: Record<string, unknown> = { url };
    if (opcoes.expiraEm instanceof Date) corpo.expira_em = opcoes.expiraEm.toISOString();
    else if (opcoes.expiraEm) corpo.expira_em = opcoes.expiraEm;

    const r = await this.t.pedir<{ data: LinkCurto; meta: LinkCriado["meta"] }>("POST", "links", {
      corpo,
      chaveIdempotencia: opcoes.chave || chaveIdempotencia(),
      envelope: true,
    });
    return { link: r.data, meta: r.meta ?? {} };
  }
}
