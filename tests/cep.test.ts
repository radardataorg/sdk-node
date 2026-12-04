import { describe, expect, it } from "vitest";
import {
  EntradaInvalida,
  ErroDoServidor,
  FalhaDeRede,
  MuitasTentativas,
  NaoAutenticado,
  RadarData,
} from "../src/index.js";

/** CEP gratuito: sem token, fora da `/api/v2`, e 404 e resposta, nao erro. */

const SE = {
  cep: "01001-000",
  logradouro: "Praça da Sé",
  complemento: "lado ímpar",
  bairro: "Sé",
  localidade: "São Paulo",
  uf: "SP",
  ibge: "3550308",
};

interface Chamada {
  url: string;
  cabecalhos: Record<string, string>;
}

function falso(resposta: () => Response | Error, config: { token?: string; base?: string } = {}) {
  const chamadas: Chamada[] = [];
  const radar = new RadarData({
    base: "https://api.exemplo/api/v2",
    ...config,
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      chamadas.push({ url: String(url), cabecalhos: { ...((init?.headers ?? {}) as Record<string, string>) } });
      const r = resposta();
      if (r instanceof Error) throw r;
      return r;
    }) as typeof fetch,
  });
  return { radar, chamadas };
}

const json = (corpo: unknown, status = 200, cabecalhos: Record<string, string> = {}) =>
  new Response(JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json", ...cabecalhos } });

describe("cep", () => {
  it("busca na rota publica sem mandar o token", async () => {
    const { radar, chamadas } = falso(() => json(SE), { token: "tok-de-teste" });

    const e = await radar.cep.buscar("01001-000");

    expect(e).toEqual(SE);
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0]!.url).toBe("https://api.exemplo/api/cep/v1/01001000");
    expect(chamadas[0]!.cabecalhos.Authorization).toBeUndefined();
    expect(chamadas[0]!.cabecalhos["User-Agent"]).toMatch(/^radardata-sdk-node\//);
  });

  it("funciona sem conta", () => {
    expect(() => new RadarData().cep).not.toThrow();
  });

  it("respeita outra base", async () => {
    const { radar, chamadas } = falso(() => json(SE), { base: "https://minha.api/api/v2/" });
    await radar.cep.buscar("01001000");
    expect(chamadas[0]!.url).toBe("https://minha.api/api/cep/v1/01001000");
  });

  it("cep que nao existe volta null", async () => {
    const { radar } = falso(() => json({ error: true }, 404));
    expect(await radar.cep.buscar("99999999")).toBeNull();
  });

  it("formato invalido nao sai para a rede", async () => {
    const { radar, chamadas } = falso(() => json(SE));
    for (const cep of ["1234", "0100a1000", "00000-000", ""]) {
      await expect(radar.cep.buscar(cep)).rejects.toMatchObject({ codigo: "cep_invalido" });
      await expect(radar.cep.buscar(cep)).rejects.toBeInstanceOf(EntradaInvalida);
    }
    expect(chamadas).toHaveLength(0);
  });

  it("fontes fora do ar e erro do servidor, e nao null", async () => {
    const { radar } = falso(() => json({ error: true }, 503, { "Retry-After": "60" }));
    await expect(radar.cep.buscar("01001000")).rejects.toBeInstanceOf(ErroDoServidor);
  });

  it("limite por ip vira MuitasTentativas sem repetir", async () => {
    const { radar, chamadas } = falso(() => json({ error: true }, 429, { "Retry-After": "30" }));
    await expect(radar.cep.buscar("01001000")).rejects.toBeInstanceOf(MuitasTentativas);
    expect(chamadas).toHaveLength(1);
  });

  it("sem rede e FalhaDeRede", async () => {
    const { radar } = falso(() => new TypeError("fetch failed"));
    await expect(radar.cep.buscar("01001000")).rejects.toBeInstanceOf(FalhaDeRede);
  });

  it("sem token, o que nao e gratuito falha antes da rede", async () => {
    const { radar, chamadas } = falso(() => json({ data: {} }));
    await expect(radar.catalogo.saldo()).rejects.toBeInstanceOf(NaoAutenticado);
    expect(chamadas).toHaveLength(0);
  });
});
