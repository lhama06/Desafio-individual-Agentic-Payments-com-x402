'use client';

import { fetchAuthSession } from 'aws-amplify/auth';
import { useState } from 'react';
import type { AppConfig } from '../lib/config';
import { brl, type FichaHospedagem } from '../lib/fichas';
import {
  corpoReserva,
  type DataRepetida,
  datasRepetidas,
  ESCOPOS,
  type Escopo,
  fraseDoEscopo,
  mensagemDeErro,
} from '../lib/reserva';

interface Props {
  config: AppConfig;
  tarefaId: string;
  ficha: FichaHospedagem;
  onFechar: () => void;
  onReservado: (codigo: string, totalBrl?: number) => void;
}

/** Cartão de confirmação: a reserva (simulada) só acontece pelo botão, nunca pelo chat. */
export function CartaoReserva({ config, tarefaId, ficha, onFechar, onReservado }: Props) {
  const [escopo, setEscopo] = useState<Escopo>('hospedagem');
  const [reservaId] = useState(() => crypto.randomUUID());
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const [codigo, setCodigo] = useState('');
  const [repetidas, setRepetidas] = useState<DataRepetida[]>();
  const r = ficha.reservavel;

  async function confirmar(mesmoComDatasRepetidas = false) {
    setEnviando(true);
    setErro('');
    setRepetidas(undefined);
    try {
      const token = (await fetchAuthSession()).tokens?.idToken?.toString();
      if (!token) throw new Error('Sessão expirada. Entre de novo.');
      const res = await fetch(`${config.apiUrl}/reservas`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(
          corpoReserva(tarefaId, reservaId, escopo, ficha, mesmoComDatasRepetidas),
        ),
      });
      const corpo: unknown = await res.json().catch(() => null);
      const aviso = datasRepetidas(corpo);
      if (aviso) {
        setRepetidas(aviso);
        return;
      }
      if (!res.ok) throw new Error(mensagemDeErro(res.status, corpo));
      const { reserva } = corpo as { reserva: { codigo: string; totalBrl?: number } };
      setCodigo(reserva.codigo);
      onReservado(reserva.codigo, reserva.totalBrl);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível reservar.');
    } finally {
      setEnviando(false);
    }
  }

  if (!r) return null;
  const podeConfirmar = escopo === 'hospedagem' && !codigo && !enviando;
  return (
    <section className="cartao-reserva" aria-label="Confirmar reserva">
      <h2>Confirmar reserva</h2>
      <p>
        <strong>{fraseDoEscopo(escopo, ficha)}</strong>
      </p>
      <fieldset disabled={Boolean(codigo) || enviando}>
        <legend>O que reservar</legend>
        {ESCOPOS.map((e) => (
          <label key={e.valor}>
            <input
              type="radio"
              name="escopo"
              value={e.valor}
              checked={escopo === e.valor}
              disabled={!e.disponivel}
              onChange={() => {
                setEscopo(e.valor);
              }}
            />
            {e.rotulo}
            {!e.disponivel && ' (próxima versão)'}
          </label>
        ))}
      </fieldset>
      <ul>
        <li>
          {ficha.nome} ({ficha.categoria})
        </li>
        <li>
          {r.checkin} a {r.checkout}
          {ficha.noites ? `, ${String(ficha.noites)} noites` : ''}, {r.hospedes} hóspede(s)
        </li>
        {ficha.condicoes && <li>Cancelamento: {ficha.condicoes.cancelamento}</li>}
        {ficha.fonteUrl && (
          <li>
            <a href={ficha.fonteUrl} target="_blank" rel="noreferrer noopener">
              Ver na fonte ↗
            </a>
          </li>
        )}
      </ul>
      {ficha.precoTotal !== undefined && (
        <p className="preco">Total: {brl(ficha.precoTotal)} (com taxas)</p>
      )}
      <p className="dica">Reserva simulada: nada é cobrado. O x402 pagou só as consultas.</p>
      {erro && (
        <p role="alert" className="erro">
          {erro}
        </p>
      )}
      {repetidas && (
        <div role="alert" className="aviso">
          <p>Você já tem reserva ativa nessas datas:</p>
          <ul>
            {repetidas.map((d) => (
              <li key={`${d.codigo}-${d.nome}`}>
                {d.nome}, {d.checkin} a {d.checkout} (código {d.codigo})
              </li>
            ))}
          </ul>
          <p>Quer reservar mesmo assim (por exemplo, uma segunda unidade para o grupo)?</p>
          <button onClick={() => void confirmar(true)} disabled={enviando}>
            Reservar mesmo assim
          </button>
        </div>
      )}
      {codigo ? (
        <p role="status" className="sucesso">
          Reserva simulada confirmada. Código {codigo}.
        </p>
      ) : null}
      <div className="acoes">
        <button onClick={() => void confirmar()} disabled={!podeConfirmar || Boolean(repetidas)}>
          {enviando ? 'Confirmando…' : 'Confirmar reserva'}
        </button>
        <button className="secundario" onClick={onFechar} disabled={enviando}>
          {codigo ? 'Fechar' : 'Voltar e ajustar'}
        </button>
      </div>
    </section>
  );
}
