import { saldoNaoUsado, type Evento } from '../lib/eventos';
import { bloqueadoPeloLimite, opcoesDeFundos, tetoBase, type ValorFundos } from '../lib/fundos';

const ORIGEM_DO_TETO: Record<string, string> = {
  manual: 'manual',
  padrao: 'padrão do sistema',
  calculado: 'calculado',
};

type ReciboEvento = Extract<Evento, { type: 'recibo' }>;
type Teto = Extract<Evento, { type: 'resposta' }>['teto'];

const ROTULO: Record<string, string> = {
  confirmado: 'pago',
  bloqueado: 'bloqueado antes de assinar',
  liberado: 'não cobrado',
  reservado: 'em andamento',
  indeterminado: 'indeterminado (conferir)',
};

const LIMITE_MAXIMO = '0.50';

interface Props {
  teto: Teto;
  recibo: ReciboEvento | undefined;
  /** Clique autenticado: a única forma de aumentar o limite. */
  onAdicionarFundos?: (valor: ValorFundos) => void;
  adicionando?: boolean;
  /** Bloqueios antes deste índice já foram resolvidos com Adicionar fundos. */
  avisoDesde?: number;
}

export function Recibo({
  teto,
  recibo,
  onAdicionarFundos,
  adicionando = false,
  avisoDesde = 0,
}: Props) {
  if (!teto && !recibo) return null;
  const gasto =
    recibo?.lancamentos
      .filter((l) => l.status === 'confirmado')
      .reduce((t, l) => t + Number(l.valorUsdc), 0)
      .toFixed(2) ?? '0.00';
  const limiteMaximo = teto?.limiteMaximoUsdc ?? LIMITE_MAXIMO;
  const opcoes = teto ? opcoesDeFundos(teto.usdc, limiteMaximo) : [];
  const fundos = teto?.fundosUsdc && Number(teto.fundosUsdc) > 0 ? teto.fundosUsdc : undefined;
  const botoes = onAdicionarFundos && teto && (
    <div className="fundos-botoes">
      {opcoes.map((o) => (
        <button
          key={o.valor}
          className="secundario"
          disabled={!o.cabe || adicionando}
          title={o.cabe ? undefined : `Passaria do máximo de ${limiteMaximo} USDC por tarefa`}
          onClick={() => {
            onAdicionarFundos(o.valor);
          }}
        >
          Adicionar fundos +{o.valor}
        </button>
      ))}
    </div>
  );
  return (
    <section className="recibo" aria-label="Recibo da tarefa">
      <h2>Recibo</h2>
      {teto && bloqueadoPeloLimite(recibo?.lancamentos.slice(avisoDesde)) && (
        <div className="aviso" role="status">
          Uma consulta foi bloqueada porque o limite desta tarefa não cobria o preço.{' '}
          {opcoes.some((o) => o.cabe)
            ? 'Adicione fundos e peça ao agente para continuar.'
            : `O limite já está no máximo de ${limiteMaximo} USDC por tarefa.`}
        </div>
      )}
      {teto && (
        <div className="limite">
          <p>
            Limite desta tarefa: <strong>{teto.usdc} USDC</strong> (
            {ORIGEM_DO_TETO[teto.origem] ?? teto.origem} {tetoBase(teto.usdc, fundos)}
            {fundos && (
              <>
                {' '}
                + fundos adicionados {fundos}
                {teto.recebidosUsdc && Number(teto.recebidosUsdc) > 0
                  ? `, ${teto.recebidosUsdc} vindos da tarefa anterior`
                  : ''}
              </>
            )}
            ) · máximo por tarefa: <strong>{limiteMaximo} USDC</strong>
          </p>
          {botoes}
          <p className="dica">
            Crédito simulado nesta demonstração. Fundos adicionados e não usados passam para a
            próxima tarefa.
          </p>
        </div>
      )}
      <table>
        <thead>
          <tr>
            <th>Consulta</th>
            <th>Valor</th>
            <th>Situação</th>
          </tr>
        </thead>
        <tbody>
          {recibo?.lancamentos.map((l, i) => (
            <tr key={i}>
              <td>{new URL(l.recurso, 'https://x').pathname.replace(/^\/v1/, '')}</td>
              <td>{l.valorUsdc}</td>
              <td>
                {l.transacao ? (
                  <a
                    href={`https://sepolia.basescan.org/tx/${l.transacao}`}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    {ROTULO[l.status]} ↗
                  </a>
                ) : (
                  <span title={l.motivo}>{ROTULO[l.status] ?? l.status}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        Gasto: <strong>{gasto} USDC</strong>
        {teto && <> · Saldo não usado (não cobrado): {saldoNaoUsado(teto.usdc, gasto)} USDC</>}
      </p>
      {recibo?.bloqueiosDeModo.length ? (
        <p className="dica">
          Consultas fora do modo, recusadas pelo sistema:{' '}
          {recibo.bloqueiosDeModo.map((b) => b.rota).join(', ')}
        </p>
      ) : null}
    </section>
  );
}
