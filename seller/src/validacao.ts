import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { findDestino, type Destino } from './data/destinos.js';
import { MODOS } from './data/servicos.js';

const data = z.iso.date();
const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'use HH:MM');

const destinoId = z.string().transform((id, ctx): Destino => {
  const d = findDestino(id);
  if (!d) {
    ctx.addIssue({ code: 'custom', message: `destino desconhecido: ${id}` });
    return z.NEVER;
  }
  return d;
});

function withAtracao<T extends { destino: Destino; atracao: string }>(v: T, ctx: z.RefinementCtx) {
  const atracao = v.destino.atracoes.find((a) => a.id === v.atracao);
  if (!atracao) {
    ctx.addIssue({
      code: 'custom',
      path: ['atracao'],
      message: `atração desconhecida: ${v.atracao}`,
    });
    return z.NEVER;
  }
  return { ...v, atracao };
}

function withObjetivo<T extends { destino: Destino; objetivo?: string | undefined }>(
  v: T,
  ctx: z.RefinementCtx,
) {
  if (v.objetivo === undefined) return { ...v, objetivo: undefined };
  const objetivo = v.destino.pontos.find((p) => p.id === v.objetivo);
  if (!objetivo) {
    ctx.addIssue({
      code: 'custom',
      path: ['objetivo'],
      message: `ponto desconhecido: ${v.objetivo}`,
    });
    return z.NEVER;
  }
  return { ...v, objetivo };
}

const DIA_MS = 86_400_000;

export const schemas = {
  '/agenda/cotacoes': z
    .object({
      destino: destinoId,
      atracao: z.string(),
      data_inicio: data,
      dias: z.coerce.number().int().min(1).max(14).default(7),
    })
    .transform(withAtracao),
  '/bilheteria/cotacoes': z
    .object({
      destino: destinoId,
      atracao: z.string(),
      data,
      pessoas: z.coerce.number().int().min(1).max(20),
    })
    .transform(withAtracao),
  '/mobilidade/tempo-de-trajeto': z
    .object({
      destino: destinoId,
      origem: z.string(),
      para: z.string(),
      horario: hora,
      modo: z.enum(MODOS),
    })
    .transform((v, ctx) => {
      const origem = v.destino.pontos.find((p) => p.id === v.origem);
      const para = v.destino.pontos.find((p) => p.id === v.para);
      if (!origem || !para) {
        ctx.addIssue({ code: 'custom', message: 'ponto de origem ou chegada desconhecido' });
        return z.NEVER;
      }
      return { ...v, origem, para };
    }),
  '/hospedagem/catalogo': z
    .object({
      destino: destinoId,
      objetivo: z.string().optional(),
      hospedes: z.coerce.number().int().min(1).max(20).optional(),
    })
    .transform(withObjetivo),
  '/hospedagem/disponibilidade': z
    .object({
      destino: destinoId,
      ids: z
        .string()
        .transform((s) =>
          s
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean),
        )
        .pipe(z.array(z.string()).min(1).max(3)),
      checkin: data,
      checkout: data,
      hospedes: z.coerce.number().int().min(1).max(20),
      objetivo: z.string().optional(),
    })
    .refine(
      (v) => {
        const n = (Date.parse(v.checkout) - Date.parse(v.checkin)) / DIA_MS;
        return n >= 1 && n <= 14;
      },
      { error: 'checkout deve ser de 1 a 14 noites depois do checkin', path: ['checkout'] },
    )
    .transform(withObjetivo),
} as const;

export type PaidPath = keyof typeof schemas;

/**
 * Valida a query ANTES do middleware de pagamento: um pedido inválido recebe 400
 * e o comprador não chega a assinar um pagamento por ele.
 */
export function validarAntesDoPagamento(req: Request, res: Response, next: NextFunction): void {
  const schema = (schemas as Record<string, z.ZodType | undefined>)[req.path];
  if (req.method !== 'GET' || !schema) {
    next();
    return;
  }
  const parsed = schema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({
      erro: 'parametros_invalidos',
      detalhes: parsed.error.issues.map((i) => ({ campo: i.path.join('.'), mensagem: i.message })),
    });
    return;
  }
  res.locals.params = parsed.data;
  next();
}
