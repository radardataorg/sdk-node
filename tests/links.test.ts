import { describe, expect, it } from "vitest";
import { EntradaInvalida, NaoEncontrado, RadarData, SaldoInsuficiente } from "../src/index.js";

/** Link curto avulso (`POST /v2/links`): manda a chave sempre, e repete com a mesma. */
function falso(respostas: Array<() => Response>) {
  const chamadas: { url: string; metodo: string; cabecalhos: Record<string, string>; corpo: unknown }[] = [];
  let i = 0;
  const radar = new RadarData({
    token: "tok",
    base: "https://api.exemplo/api/v2",
    tentativas: 3,
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      chamadas.push({
        url: String(url),
        metodo: init?.method ?? "GET",
        cabecalhos: (init?.headers ?? {}) as Record<string, string>,
        corpo: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return respostas[Math.min(i++, respostas.length - 1)]!();
    }) as typeof globalThis.fetch,
  });
  return { radar, chamadas };
}

const json = (corpo: unknown, status = 200) => () =>
  new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });

const LINK = { id: "k3j9x0q2m5n8b1v4c7z6l0p2", codigo: "Hk3m9QaZ2p", url_curta: "https://encurt.cc/Hk3m9QaZ2p", destino: "https://loja.exemplo.com.br/pedido/48213", expira_em: null, criado_em: "2026-12-24T10:00:00-03:00" };

describe("links", () => {
  it("encurta com a chave dada e devolve o link e o preco", async () => {
    const { radar, chamadas } = falso([json({ data: LINK, meta: { saldo: 9998, preco: 2, preco_milesimos: 20, sandbox: false } }, 201)]);

    const r = await radar.links.encurtar("https://loja.exemplo.com.br/pedido/48213", { chave: "pedido-48213-link" });

    expect(chamadas[0]!.metodo).toBe("POST");
    expect(chamadas[0]!.url).toBe("https://api.exemplo/api/v2/links");
    expect(chamadas[0]!.cabecalhos["Idempotency-Key"]).toBe("pedido-48213-link");
    expect(chamadas[0]!.corpo).toEqual({ url: "https://loja.exemplo.com.br/pedido/48213" });
    expect(r.link.url_curta).toBe("https://encurt.cc/Hk3m9QaZ2p");
    expect(r.meta.preco_milesimos).toBe(20);
  });

  it("manda expira_em em ISO 8601", async () => {
    const { radar, chamadas } = falso([json({ data: LINK, meta: {} }, 201)]);

    await radar.links.encurtar("https://exemplo.com.br/x", { expiraEm: new Date("2027-01-31T12:00:00Z") });

    expect(chamadas[0]!.corpo).toEqual({ url: "https://exemplo.com.br/x", expira_em: "2027-01-31T12:00:00.000Z" });
  });

  it("sem chave gera uma e repete com a mesma depois de 503", async () => {
    const { radar, chamadas } = falso([json({ error: { code: "erro_interno", message: "x" } }, 503), json({ data: LINK, meta: {} })]);

    const r = await radar.links.encurtar("https://exemplo.com.br/x");

    expect(chamadas).toHaveLength(2);
    const chave = chamadas[0]!.cabecalhos["Idempotency-Key"];
    expect(chave).toBeTruthy();
    expect(chamadas[1]!.cabecalhos["Idempotency-Key"]).toBe(chave);
    expect(r.link.codigo).toBe("Hk3m9QaZ2p");
  });

  it("erros viram as classes do SDK com o codigo da api", async () => {
    await expect(falso([json({ error: { code: "url_invalida", message: "x" } }, 422)]).radar.links.encurtar("http://127.0.0.1/")).rejects.toMatchObject({ codigo: "url_invalida" });
    await expect(falso([json({ error: { code: "url_invalida", message: "x" } }, 422)]).radar.links.encurtar("http://127.0.0.1/")).rejects.toBeInstanceOf(EntradaInvalida);
    await expect(falso([json({ error: { code: "servico_indisponivel", message: "x" } }, 404)]).radar.links.encurtar("https://exemplo.com.br/x")).rejects.toBeInstanceOf(NaoEncontrado);
    await expect(falso([json({ error: { code: "sem_saldo", message: "x" } }, 402)]).radar.links.encurtar("https://exemplo.com.br/x")).rejects.toBeInstanceOf(SaldoInsuficiente);
  });
});
