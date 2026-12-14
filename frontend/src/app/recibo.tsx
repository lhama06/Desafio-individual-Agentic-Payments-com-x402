import { saldoNaoUsado, type Evento } from '../lib/eventos';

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

export function Recibo({ teto, recibo }: { teto: Teto; recibo: ReciboEvento | undefined }) {
  if (!teto && !recibo) return null;
  const gasto =
    recibo?.lancamentos
      .filter((l) => l.status === 'confirmado')
      .reduce((t, l) => t + Number(l.valorUsdc), 0)
      .toFixed(2) ?? '0.00';
  return (
    <section className="recibo" aria-label="Recibo da tarefa">
      <h2>Recibo</h2>
      {teto && (
        <p>
          Teto: <strong>{teto.usdc} USDC</strong> ({ORIGEM_DO_TETO[teto.origem] ?? teto.origem}:{' '}
          {teto.itens.map((i) => `${i.item} ${i.usdc}`).join(' + ')})
        </p>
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
