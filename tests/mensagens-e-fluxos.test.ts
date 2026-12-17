import { describe, expect, it } from "vitest";
import {
  Conflito,
  EntradaInvalida,
  ErroDoServidor,
  FalhaDeRede,
  NaoEncontrado,
  RadarData,
  SaldoInsuficiente,
  type StatusDeMensagem,
} from "../src/index.js";
import { createHmac } from "node:crypto";

/**
 * Mensagens, fluxos do Motor e o resultado de consulta demorada (D-0130): o que a v2 tinha
 * e o SDK nao cobria. O SMS repete com a mesma chave, porque a api devolve a primeira
 * mensagem em vez de mandar de novo.
 */
function falso(respostas: Array<() => Response>) {
  const chamadas: { url: string; metodo: string; cabecalhos: Record<string, string>; corpo: unknown; cru: string | null }[] = [];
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
        cru: init?.body ? String(init.body) : null,
      });
      return respostas[Math.min(i++, respostas.length - 1)]!();
    }) as typeof globalThis.fetch,
  });
  return { radar, chamadas };
}

const json = (corpo: unknown, status = 200) => () =>
  new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });

const ACEITA = { id: "k3x9q2m7v1w8z4t6r0p5n2bc", canal: "sms", para: "(11) *****-9999", status: "aceita", erro: null, preco: 10, preco_milesimos: 99 };

describe("mensagens", () => {
  it("envia SMS com a chave dada e devolve a mensagem e o saldo", async () => {
    const { radar, chamadas } = falso([json({ data: ACEITA, meta: { saldo: 9990, preco: 10, preco_milesimos: 99, sandbox: false } }, 201)]);

    const r = await radar.mensagens.enviar("+5511999999999", "Seu codigo e 482913.", { chave: "pedido-1-codigo" });

    expect(chamadas[0]).toMatchObject({ metodo: "POST", url: "https://api.exemplo/api/v2/mensagens" });
    expect(chamadas[0]!.corpo).toEqual({ canal: "sms", para: "+5511999999999", texto: "Seu codigo e 482913." });
    expect(chamadas[0]!.cabecalhos["Idempotency-Key"]).toBe("pedido-1-codigo");
    expect(r.meta.saldo).toBe(9990);
    expect(r.meta.preco).toBe(10);
    expect(r.meta.preco_milesimos).toBe(99);
    expect(r.mensagem.status).toBe("aceita");
    expect(r.mensagem.preco_milesimos).toBe(99);
  });

  it("sem chave gera uma, e repete com a mesma depois de 503", async () => {
    const { radar, chamadas } = falso([
      json({ error: { code: "fornecedor_offline", message: "fora" } }, 503),
      json({ data: ACEITA, meta: {} }, 201),
    ]);

    await radar.mensagens.enviar("11999999999", "oi");

    expect(chamadas).toHaveLength(2);
    expect(chamadas[0]!.cabecalhos["Idempotency-Key"]).toMatch(/^[0-9a-f]{32}$/);
    expect(chamadas[1]!.cabecalhos["Idempotency-Key"]).toBe(chamadas[0]!.cabecalhos["Idempotency-Key"]);
  });

  it("texto com emoji vira EntradaInvalida com o codigo da api, sem repetir", async () => {
    const { radar, chamadas } = falso([json({ error: { code: "texto_invalido", message: "x" } }, 422)]);

    await expect(radar.mensagens.enviar("11999999999", "oi \u{1F600}")).rejects.toMatchObject({
      constructor: EntradaInvalida,
      codigo: "texto_invalido",
    });
    expect(chamadas).toHaveLength(1);
  });

  it("lista paginada e mostra uma pelo id", async () => {
    const { radar, chamadas } = falso([
      json({ data: [ACEITA], meta: { pagina: 2, paginas: 3, total: 51 } }),
      json({ data: { ...ACEITA, texto: "oi" } }),
    ]);

    const pagina = await radar.mensagens.listar(2, 25);
    const uma = await radar.mensagens.obter(ACEITA.id);

    expect(chamadas[0]!.url).toBe("https://api.exemplo/api/v2/mensagens?page=2&per_page=25");
    expect(pagina.meta.total).toBe(51);
    expect(chamadas[1]!.url).toBe(`https://api.exemplo/api/v2/mensagens/${ACEITA.id}`);
    expect(uma.texto).toBe("oi");
  });

  it("SMS nao entregue vem com status proprio, sem erro: cobrada, nao devolvida (D-0133)", async () => {
    const naoEntregue = { ...ACEITA, status: "nao_entregue", entregue_em: null };
    const { radar } = falso([json({ data: naoEntregue })]);

    const uma = await radar.mensagens.obter(ACEITA.id);
    const status: StatusDeMensagem = uma.status as StatusDeMensagem;

    expect(status).toBe("nao_entregue");
    expect(uma.erro).toBeNull();
    expect(uma.preco).toBe(10);
    expect(uma.preco_milesimos).toBe(99);
  });
});

describe("whatsapp", () => {
  it("modelo vai no lugar do texto, com idioma padrao e o numero de saida", async () => {
    const { radar, chamadas } = falso([json({ data: { ...ACEITA, canal: "whatsapp" }, meta: { preco: 30 } }, 201)]);

    await radar.mensagens.enviar("+5519984250269", null, {
      canal: "whatsapp",
      de: "n".repeat(24),
      modelo: { nome: "pedido_enviado", parametros: ["Maria", "48213"] },
      chave: "pedido-1",
    });

    expect(chamadas[0]!.corpo).toEqual({
      canal: "whatsapp",
      para: "+5519984250269",
      de: "n".repeat(24),
      modelo: { idioma: "pt_BR", parametros: ["Maria", "48213"], nome: "pedido_enviado" },
    });
  });

  it("texto livre manda o texto e sem `de` deixa a api escolher o principal", async () => {
    const { radar, chamadas } = falso([json({ data: ACEITA, meta: {} }, 201)]);
    await radar.mensagens.enviar("19984250269", "Saiu para entrega", { canal: "whatsapp" });
    expect(chamadas[0]!.corpo).toEqual({ canal: "whatsapp", para: "19984250269", texto: "Saiu para entrega" });
  });

  it("lista os modelos do numero, com o status em portugues", async () => {
    const { radar, chamadas } = falso([json({ data: [{ nome: "pedido_enviado", status: "aprovado", parametros: 2 }] })]);
    const modelos = await radar.mensagens.modelos("n".repeat(24));
    expect(chamadas[0]!.url).toBe(`https://api.exemplo/api/v2/mensagens/modelos?de=${"n".repeat(24)}`);
    expect(modelos[0]!.nome).toBe("pedido_enviado");
    expect(modelos[0]!.status).toBe("aprovado");
  });

  it("modelo com cabecalho de imagem e botao de url no envio (D-0138)", async () => {
    const { radar, chamadas } = falso([
      json({ data: { ...ACEITA, canal: "whatsapp", janela: null, modelo_categoria: "utilidade" }, meta: { preco: 3 } }, 201),
    ]);

    const r = await radar.mensagens.enviar("+5511999999999", null, {
      canal: "whatsapp",
      modelo: {
        nome: "pedido_enviado",
        parametros: ["Maria"],
        cabecalho: { link: "https://loja.exemplo/caixa.jpg", tipo: "imagem" },
        botoes: [{ indice: 0, valor: "48213" }],
      },
    });

    expect(chamadas[0]!.corpo).toEqual({
      canal: "whatsapp",
      para: "+5511999999999",
      modelo: {
        nome: "pedido_enviado",
        idioma: "pt_BR",
        parametros: ["Maria"],
        cabecalho: { link: "https://loja.exemplo/caixa.jpg", tipo: "imagem" },
        botoes: [{ indice: 0, valor: "48213" }],
      },
    });
    expect(r.mensagem.janela).toBeNull();
    expect(r.mensagem.modelo_categoria).toBe("utilidade");
  });
});

describe("modelos de whatsapp (D-0138)", () => {
  const ID = "a".repeat(24);
  const DE = "n".repeat(24);
  const MODELO = {
    id: ID,
    nome: "pedido_enviado",
    idioma: "pt_BR",
    categoria: "utilidade",
    status: "pendente",
    motivo_rejeicao: null,
    qualidade: null,
    cabecalho: null,
    corpo: { texto: "Oi {{1}}, seu pedido saiu.", exemplos: ["Maria"] },
    rodape: null,
    botoes: [{ tipo: "url", texto: "Rastrear", url: "https://loja.exemplo/r/{{1}}", exemplo: "48213" }],
    autenticacao: null,
    parametros: 1,
    texto: "Oi {{1}}, seu pedido saiu.",
  };

  it("cria com idioma padrao e o numero no corpo, sem repetir nem chave", async () => {
    const { radar, chamadas } = falso([json({ data: MODELO }, 201)]);

    const m = await radar.mensagens.criarModelo(
      {
        nome: "pedido_enviado",
        categoria: "utilidade",
        corpo: { texto: "Oi {{1}}, seu pedido saiu.", exemplos: ["Maria"] },
        botoes: [{ tipo: "url", texto: "Rastrear", url: "https://loja.exemplo/r/{{1}}", exemplo: "48213" }],
      },
      DE,
    );

    expect(chamadas[0]).toMatchObject({ metodo: "POST", url: "https://api.exemplo/api/v2/mensagens/modelos" });
    expect(chamadas[0]!.corpo).toEqual({
      idioma: "pt_BR",
      nome: "pedido_enviado",
      categoria: "utilidade",
      corpo: { texto: "Oi {{1}}, seu pedido saiu.", exemplos: ["Maria"] },
      botoes: [{ tipo: "url", texto: "Rastrear", url: "https://loja.exemplo/r/{{1}}", exemplo: "48213" }],
      de: DE,
    });
    expect(chamadas[0]!.cabecalhos["Idempotency-Key"]).toBeUndefined();
    expect(m.status).toBe("pendente");
  });

  it("modelo invalido vira EntradaInvalida com os campos, sem repetir", async () => {
    const campos = { "corpo.texto": "O texto nao pode comecar nem terminar com uma variavel." };
    const { radar, chamadas } = falso([json({ error: { code: "modelo_invalido", message: "x", campos } }, 422)]);

    const erro = await radar.mensagens.criarModelo({ nome: "x", categoria: "marketing", corpo: { texto: "{{1}}" } }).catch((e) => e);

    expect(erro).toBeInstanceOf(EntradaInvalida);
    expect(erro.codigo).toBe("modelo_invalido");
    expect(erro.corpo.error.campos).toEqual(campos);
    expect(chamadas).toHaveLength(1);
  });

  it("mostra, edita e exclui pelo id, com o numero na query ou no corpo", async () => {
    const { radar, chamadas } = falso([
      json({ data: MODELO }),
      json({ data: { ...MODELO, status: "pendente" } }),
      json({ data: { id: ID, nome: "pedido_enviado", idioma: "pt_BR", status: "excluido" } }),
    ]);

    await radar.mensagens.modelo(ID, DE);
    await radar.mensagens.editarModelo(ID, { corpo: { texto: "Ola {{1}}, seu pedido saiu.", exemplos: ["Maria"] } }, DE);
    const excluido = await radar.mensagens.excluirModelo(ID);

    expect(chamadas.map((c) => `${c.metodo} ${c.url.replace("https://api.exemplo/api/v2/", "")}`)).toEqual([
      `GET mensagens/modelos/${ID}?de=${DE}`,
      `PUT mensagens/modelos/${ID}`,
      `DELETE mensagens/modelos/${ID}`,
    ]);
    expect(chamadas[1]!.corpo).toEqual({ corpo: { texto: "Ola {{1}}, seu pedido saiu.", exemplos: ["Maria"] }, de: DE });
    expect(excluido.status).toBe("excluido");
  });

  it("modelo em analise nao edita: Conflito com modelo_nao_editavel", async () => {
    const { radar } = falso([json({ error: { code: "modelo_nao_editavel", message: "x" } }, 409)]);
    await expect(radar.mensagens.editarModelo(ID, { categoria: "marketing" })).rejects.toMatchObject({
      constructor: Conflito,
      codigo: "modelo_nao_editavel",
    });
  });

  it("modelo de outro numero vira NaoEncontrado com modelo_nao_encontrado", async () => {
    const { radar } = falso([json({ error: { code: "modelo_nao_encontrado", message: "x" } }, 404)]);
    await expect(radar.mensagens.modelo(ID)).rejects.toMatchObject({ constructor: NaoEncontrado, codigo: "modelo_nao_encontrado" });
  });

  it("token de sandbox nao escreve modelo: somente_producao", async () => {
    const { radar } = falso([json({ error: { code: "somente_producao", message: "x" } }, 422)]);
    await expect(radar.mensagens.excluirModelo(ID)).rejects.toMatchObject({ constructor: EntradaInvalida, codigo: "somente_producao" });
  });

  it("sobe o arquivo do cabecalho por multipart, com o numero na query", async () => {
    const enviados: { url: string; corpo: unknown; cabecalhos: Record<string, string> }[] = [];
    const radar = new RadarData({
      token: "tok",
      base: "https://api.exemplo/api/v2",
      fetch: (async (url: string | URL | Request, init?: RequestInit) => {
        enviados.push({ url: String(url), corpo: init?.body, cabecalhos: (init?.headers ?? {}) as Record<string, string> });
        return json({ data: { arquivo_id: "4::aGFuZGxl", tipo: "imagem" } }, 201)();
      }) as typeof globalThis.fetch,
    });

    const r = await radar.mensagens.subirArquivoDeModelo(new Uint8Array([0xff, 0xd8, 0xff]), "caixa.jpg", DE);

    expect(enviados[0]!.url).toBe(`https://api.exemplo/api/v2/mensagens/modelos/arquivo?de=${DE}`);
    const form = enviados[0]!.corpo as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect((form.get("arquivo") as File).name).toBe("caixa.jpg");
    expect(enviados[0]!.cabecalhos["Content-Type"]).toBeUndefined();
    expect(r).toEqual({ arquivo_id: "4::aGFuZGxl", tipo: "imagem" });
  });
});

describe("numeros de whatsapp, qualidade e limites (D-0145)", () => {
  const NUMERO = {
    id: "n".repeat(24),
    canal: "whatsapp",
    numero: "+55 (19) *****-0269",
    nome: "Loja Exemplo",
    status: "ativo",
    principal: true,
    qualidade: "alta",
    limite: { nivel: "2k", contatos_24h: 2000 },
    vazao: "padrao",
    nome_status: "pendente",
    situacao_conta: "disponivel",
    atualizado_em: "2026-12-03T10:00:00-03:00",
  };

  it("lista os numeros com a qualidade e o limite ja traduzidos", async () => {
    const semNota = { ...NUMERO, id: "m".repeat(24), principal: false, qualidade: null, limite: null, vazao: null, nome_status: null, situacao_conta: null };
    const { radar, chamadas } = falso([json({ data: [NUMERO, semNota] })]);
    const numeros = await radar.mensagens.numeros();
    expect(chamadas[0]).toMatchObject({ metodo: "GET", url: "https://api.exemplo/api/v2/mensagens/numeros" });
    expect(numeros).toHaveLength(2);
    expect(numeros[0]!.qualidade).toBe("alta");
    expect(numeros[0]!.limite).toEqual({ nivel: "2k", contatos_24h: 2000 });
    expect(numeros[1]!.limite).toBeNull();
    expect(numeros[1]!.qualidade).toBeNull();
  });

  it("lista vazia volta array vazio", async () => {
    const { radar } = falso([json({ data: [] })]);
    expect(await radar.mensagens.numeros()).toEqual([]);
  });

  it("mostra um numero pelo id, com o id escapado na url", async () => {
    const { radar, chamadas } = falso([json({ data: { ...NUMERO, limite: { nivel: "ilimitado", contatos_24h: null } } })]);
    const numero = await radar.mensagens.numero("abc/../x");
    expect(chamadas[0]!.url).toBe("https://api.exemplo/api/v2/mensagens/numeros/abc%2F..%2Fx");
    expect(numero.limite).toEqual({ nivel: "ilimitado", contatos_24h: null });
  });

  it("numero de outra conta vira NaoEncontrado com nao_encontrado, sem repetir", async () => {
    const { radar, chamadas } = falso([json({ error: { code: "nao_encontrado", message: "x" } }, 404)]);
    await expect(radar.mensagens.numero("x".repeat(24))).rejects.toMatchObject({ constructor: NaoEncontrado, codigo: "nao_encontrado" });
    expect(chamadas).toHaveLength(1);
  });

  it("leitura sem chave nao repete sozinha: 503 vira ErroDoServidor na primeira", async () => {
    const { radar, chamadas } = falso([json({ error: { code: "indisponivel", message: "x" } }, 503), json({ data: [NUMERO] })]);
    await expect(radar.mensagens.numeros()).rejects.toBeInstanceOf(ErroDoServidor);
    expect(chamadas).toHaveLength(1);
  });
});

describe("messenger e instagram", () => {
  const PESSOA = "24718302957461803";
  const PAGINA = "p".repeat(24);

  it("responde a mensagem recebida: `de` vira `para` e `conexao` vira `de`", async () => {
    const recebida = { id: "m".repeat(24), canal: "messenger", direcao: "entrada", conexao: PAGINA, de: PESSOA, nome: null, texto: "oi" };
    const { radar, chamadas } = falso([json({ data: { ...ACEITA, canal: "messenger", para: "***1803", preco: 0, conexao: PAGINA }, meta: { preco: 0 } }, 201)]);

    const r = await radar.mensagens.enviar(recebida.de, "Ola, como posso ajudar?", { canal: "messenger", de: recebida.conexao });

    expect(chamadas[0]!.corpo).toEqual({ canal: "messenger", para: PESSOA, texto: "Ola, como posso ajudar?", de: PAGINA });
    expect(r.mensagem.conexao).toBe(PAGINA);
    expect(r.meta.preco).toBe(0);
  });

  it("etiqueta atendimento_humano vai no corpo, so quando passada", async () => {
    const { radar, chamadas } = falso([json({ data: { ...ACEITA, canal: "instagram" }, meta: {} }, 201)]);

    await radar.mensagens.enviar(PESSOA, "Seguimos com o seu caso.", { canal: "instagram", etiqueta: "atendimento_humano" });

    expect(chamadas[0]!.corpo).toEqual({ canal: "instagram", para: PESSOA, texto: "Seguimos com o seu caso.", etiqueta: "atendimento_humano" });
  });

  it("mensalidade da pagina em aberto vira SaldoInsuficiente com o codigo, sem repetir", async () => {
    const { radar, chamadas } = falso([json({ error: { code: "mensalidade_em_aberto", message: "x" } }, 402)]);

    await expect(radar.mensagens.enviar(PESSOA, "oi", { canal: "messenger" })).rejects.toMatchObject({
      constructor: SaldoInsuficiente,
      codigo: "mensalidade_em_aberto",
    });
    expect(chamadas).toHaveLength(1);
  });

  it("fora da janela vira EntradaInvalida com fora_da_janela", async () => {
    const { radar } = falso([json({ error: { code: "fora_da_janela", message: "x" } }, 422)]);
    await expect(radar.mensagens.enviar(PESSOA, "oi", { canal: "instagram" })).rejects.toMatchObject({
      constructor: EntradaInvalida,
      codigo: "fora_da_janela",
    });
  });
});

describe("mensagens: repetir com seguranca", () => {
  it("resposta perdida e depois 409: Conflito, com a chave no erro", async () => {
    const { radar, chamadas } = falso([
      () => {
        throw new TypeError("fetch failed");
      },
      json({ error: { code: "idempotency_em_processamento", message: "x" } }, 409),
    ]);

    const erro = await radar.mensagens.enviar("11999999999", "oi").catch((e) => e);

    expect(erro).toBeInstanceOf(Conflito);
    expect(erro.codigo).toBe("idempotency_em_processamento");
    expect(erro.chaveIdempotencia).toBe(chamadas[0]!.cabecalhos["Idempotency-Key"]);
    expect(chamadas[1]!.cabecalhos["Idempotency-Key"]).toBe(chamadas[0]!.cabecalhos["Idempotency-Key"]);
  });

  it("falha de rede em todas as tentativas tambem leva a chave", async () => {
    const { radar } = falso([
      () => {
        throw new TypeError("fetch failed");
      },
    ]);

    const erro = await radar.mensagens.enviar("11999999999", "oi", { chave: "minha" }).catch((e) => e);

    expect(erro).toBeInstanceOf(FalhaDeRede);
    expect(erro.chaveIdempotencia).toBe("minha");
  });

  it("chave vazia gera uma, em vez de mandar sem idempotencia", async () => {
    const { radar, chamadas } = falso([json({ data: ACEITA, meta: {} }, 201)]);

    await radar.mensagens.enviar("11999999999", "oi", { chave: "" });

    expect(chamadas[0]!.cabecalhos["Idempotency-Key"]).toMatch(/^[0-9a-f]{32}$/);
  });

  it("envio_incerto e limite_destino nao sao repetidos, porque voltam iguais", async () => {
    for (const [status, codigo] of [[504, "envio_incerto"], [429, "limite_destino"]] as const) {
      const { radar, chamadas } = falso([json({ error: { code: codigo, message: "x" } }, status)]);
      const erro = await radar.mensagens.enviar("11999999999", "oi").catch((e) => e);
      expect(erro.codigo).toBe(codigo);
      expect(chamadas).toHaveLength(1);
    }
    const { radar } = falso([json({ error: { code: "envio_incerto", message: "x" } }, 504)]);
    await expect(radar.mensagens.enviar("11999999999", "oi")).rejects.toBeInstanceOf(ErroDoServidor);
  });
});

describe("eventos e operacoes", () => {
  it("evento assinado com o segredo, sobre o corpo exato que sai", async () => {
    const { radar, chamadas } = falso([json({ data: { repetido: false, analises: [] }, avisos: [] }, 202)]);

    await radar.eventos.enviar("pedido.criado", "pedido-9", { valor: 100 }, { segredo: "s3gr3do" });

    const c = chamadas[0]!;
    expect(c.url).toBe("https://api.exemplo/api/v2/eventos");
    expect(c.corpo).toEqual({ evento: "pedido.criado", chave: "pedido-9", dados: { valor: 100 } });
    expect(c.cabecalhos["X-RadarData-Signature"]).toBe(`sha256=${createHmac("sha256", "s3gr3do").update(c.cru!).digest("hex")}`);
    expect(c.cabecalhos.Authorization).toBe("Bearer tok");
  });

  it("evento sem segredo vai sem assinatura", async () => {
    const { radar, chamadas } = falso([json({ data: {} }, 202)]);
    await radar.eventos.enviar("pedido.criado", "pedido-9");
    expect(chamadas[0]!.cabecalhos["X-RadarData-Signature"]).toBeUndefined();
  });

  it("operacoes: registra com chave, lista com filtros, mostra e decide", async () => {
    const { radar, chamadas } = falso([json({ data: { id: "o1" } }, 201)]);

    await radar.operacoes.registrar({ cliente_documento: "11222333000181", sacado_documento: "52998224725", valor: 150000 }, "op-1");
    await radar.operacoes.listar({ pagina: 2, revisar: true, de: "2026-11-01" });
    await radar.operacoes.mostrar("o1");
    await radar.operacoes.decidir("o1", "ARQUIVAR", "Operacao conferida com o cliente.");

    expect(chamadas[0]!.cabecalhos["Idempotency-Key"]).toBe("op-1");
    expect(chamadas[1]!.url).toBe("https://api.exemplo/api/v2/operacoes?page=2&revisar=1&de=2026-11-01");
    expect(chamadas[2]!.url).toBe("https://api.exemplo/api/v2/operacoes/o1");
    expect(chamadas[3]!.corpo).toEqual({ decisao: "ARQUIVAR", motivo: "Operacao conferida com o cliente." });
  });
});

describe("fluxos", () => {
  it("valida, publica, mostra, lista e remove pelas rotas da v2", async () => {
    const { radar, chamadas } = falso([json({ data: { valida: true, preco: 300 } })]);
    const definicao = { entrada: { cpf: { tipo: "cpf", obrigatorio: true } }, etapas: [] };

    await radar.fluxos.validar(definicao, "PF");
    await radar.fluxos.publicar("meu-kyc", "Meu KYC", "PF", definicao, { motivo: "primeira versao" });
    await radar.fluxos.mostrar("meu-kyc");
    await radar.fluxos.listar();
    await radar.fluxos.remover("meu-kyc");

    expect(chamadas.map((c) => `${c.metodo} ${c.url.replace("https://api.exemplo/api/v2/", "")}`)).toEqual([
      "POST analises/fluxos/validar",
      "PUT analises/fluxos/meu-kyc",
      "GET analises/fluxos/meu-kyc",
      "GET analises/fluxos",
      "DELETE analises/fluxos/meu-kyc",
    ]);
    expect(chamadas[0]!.corpo).toEqual({ definicao, alvo: "PF" });
    expect(chamadas[1]!.corpo).toEqual({ motivo: "primeira versao", nome: "Meu KYC", alvo: "PF", definicao });
  });
});

describe("resultado de consulta", () => {
  it("devolve o corpo inteiro, com o estado em meta.status", async () => {
    const { radar, chamadas } = falso([json({ data: null, meta: { consulta_id: "abc", status: "em_andamento" } })]);

    const r = await radar.consultas.resultado("abc");

    expect(chamadas[0]!.url).toBe("https://api.exemplo/api/v2/consultas/abc");
    expect((r.meta as { status: string }).status).toBe("em_andamento");
  });
});

const LOTE = {
  id: "a1b2c3d4e5f6g7h8i9j0k1l2", canal: "sms", status: "processando", motivo: null, erro: null, total: 2,
  contagem: { pendente: 2, processando: 0, aceita: 0, falhou: 0, ignorado: 0, sem_saldo: 0, envio_incerto: 0, limite_destino: 0, limite_diario: 0, cancelado: 0 },
  intervalo_segundos: null, pausado_em: null, pausa_expira_em: null, retido_ate: null, criado_em: "2026-12-16T10:00:00-03:00", finalizado_em: null, sandbox: false,
};

describe("lote de mensagens (D-0159)", () => {
  it("manda a lista com a chave dada e devolve o lote", async () => {
    const { radar, chamadas } = falso([json({ data: LOTE }, 202)]);

    const lote = await radar.mensagens.enviarLote(["+5511999999999", "+5521988887777"], { texto: "Sua fatura vence amanha", chave: "campanha-12", ritmo: { por_minuto: 5 } });

    expect(chamadas[0]).toMatchObject({ metodo: "POST", url: "https://api.exemplo/api/v2/mensagens/lotes" });
    expect(chamadas[0]!.corpo).toEqual({ canal: "sms", destinatarios: ["+5511999999999", "+5521988887777"], texto: "Sua fatura vence amanha", ritmo: { por_minuto: 5 } });
    expect(chamadas[0]!.cabecalhos["Idempotency-Key"]).toBe("campanha-12");
    expect(lote.status).toBe("processando");
    expect(lote.contagem.pendente).toBe(2);
  });

  it("no WhatsApp manda o modelo e os parametros de cada numero, e gera a chave quando nao vem", async () => {
    const { radar, chamadas } = falso([json({ data: { ...LOTE, canal: "whatsapp" } }, 202)]);

    await radar.mensagens.enviarLote([{ para: "+5511999999999", parametros: ["Ana"] }, "+5521988887777"], {
      canal: "whatsapp",
      modelo: { nome: "aviso_fatura", parametros: ["cliente"] },
    });

    expect(chamadas[0]!.corpo).toEqual({
      canal: "whatsapp",
      destinatarios: [{ para: "+5511999999999", parametros: ["Ana"] }, "+5521988887777"],
      modelo: { idioma: "pt_BR", nome: "aviso_fatura", parametros: ["cliente"] },
    });
    expect(chamadas[0]!.cabecalhos["Idempotency-Key"]).toMatch(/.+/);
  });

  it("repete a criacao com a mesma chave quando a rede falha", async () => {
    const { radar, chamadas } = falso([() => { throw new TypeError("fetch failed"); }, json({ data: LOTE }, 202)]);

    await radar.mensagens.enviarLote(["+5511999999999"], { texto: "oi", chave: "campanha-13" });

    expect(chamadas).toHaveLength(2);
    expect(chamadas[1]!.cabecalhos["Idempotency-Key"]).toBe("campanha-13");
  });

  it("le o lote, os numeros filtrados e cancela", async () => {
    const { radar, chamadas } = falso([
      json({ data: LOTE }),
      json({ data: [{ ordem: 1, para: "(11) *****-9999", status: "sem_saldo", erro: "sem_saldo", mensagem_id: null, processado_em: null }], meta: { pagina: 1, paginas: 1, total: 1 } }),
      json({ data: { ...LOTE, status: "cancelado" } }),
      json({ error: { code: "lote_finalizado", message: "Este lote já terminou e não pode ser cancelado." } }, 409),
    ]);

    expect((await radar.mensagens.lote(LOTE.id)).id).toBe(LOTE.id);
    const numeros = await radar.mensagens.numerosDoLote(LOTE.id, { status: "sem_saldo" });
    expect(numeros.data[0]!.status).toBe("sem_saldo");
    expect(chamadas[1]!.url).toBe(`https://api.exemplo/api/v2/mensagens/lotes/${LOTE.id}/itens?status=sem_saldo&page=1&per_page=100`);
    expect((await radar.mensagens.cancelarLote(LOTE.id)).status).toBe("cancelado");
    expect(chamadas[2]).toMatchObject({ metodo: "POST", url: `https://api.exemplo/api/v2/mensagens/lotes/${LOTE.id}/cancelar` });
    await expect(radar.mensagens.cancelarLote(LOTE.id)).rejects.toMatchObject({ constructor: Conflito, codigo: "lote_finalizado" });
  });
});
