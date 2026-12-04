import { type Endereco, paraEndereco } from "../dados.js";
import { EntradaInvalida } from "../erros.js";
import type { Transporte } from "../transporte.js";

/**
 * Consulta de CEP gratuita, sem token e sem gastar saldo. Funciona ate sem conta:
 *
 * ```ts
 * const endereco = await new RadarData().cep.buscar("01001-000");
 * ```
 *
 * Limite de 60 consultas por minuto por IP; acima disso vem `MuitasTentativas`.
 */
export class Cep {
  constructor(private readonly t: Transporte) {}

  /**
   * O endereco do CEP, ou `null` quando o CEP nao existe.
   *
   * Aceita `01001000` e `01001-000`. Formato diferente volta `EntradaInvalida` sem sair para a
   * rede. Quando nenhuma das fontes do RadarData responde, vem `ErroDoServidor` (503): nao e o
   * mesmo que "nao existe", e vale tentar de novo depois.
   */
  async buscar(cep: string): Promise<Endereco | null> {
    const limpo = cep.trim();
    if (!/^\d{5}-?\d{3}$/.test(limpo) || limpo.replace("-", "") === "00000000") {
      throw new EntradaInvalida("CEP inválido: use 8 dígitos, com ou sem hífen.", "cep_invalido", null, {});
    }

    const corpo = await this.t.publico(`cep/v1/${limpo.replace("-", "")}`);
    return corpo === null ? null : paraEndereco(corpo);
  }
}
