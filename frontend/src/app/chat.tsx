'use client';

import { fetchAuthSession } from 'aws-amplify/auth';
import { useRef, useState } from 'react';
import type { AppConfig } from '../lib/config';
import { lerEventos, type Evento } from '../lib/eventos';
import {
  mensagemDeErroFundos,
  type RespostaFundos,
  textoDosFundos,
  type ValorFundos,
} from '../lib/fundos';
import { montarFichas, ordenarPelaResposta, type Ficha, type FichaHospedagem } from '../lib/fichas';
import {
  type Cancelamento,
  mensagemDeErro,
  textoDaReserva,
  textoDoCancelamento,
} from '../lib/reserva';
import { CartaoReserva } from './cartao-reserva';
import { type EstadoReserva, Fichas } from './fichas';
import { Recibo } from './recibo';
import { Resposta } from './resposta';

interface Mensagem {
  role: 'user' | 'assistant';
  text: string;
  /** Fichas das opções compradas nesta resposta, mostradas logo abaixo do texto. */
  fichas?: Ficha[];
}

type Resposta = Extract<Evento, { type: 'resposta' }>;
type ReciboEvento = Extract<Evento, { type: 'recibo' }>;

const novaTarefa = () => crypto.randomUUID();

export function Chat({ config }: { config: AppConfig }) {
  const [tarefaId, setTarefaId] = useState(novaTarefa);
  const [mensagens, setMensagens] = useState<Mensagem[]>([]);
  const [texto, setTexto] = useState('');
  const [status, setStatus] = useState('');
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [teto, setTeto] = useState<Resposta['teto']>();
  const [recibo, setRecibo] = useState<ReciboEvento>();
  const [tetoManual, setTetoManual] = useState('');
  const [reservando, setReservando] = useState<FichaHospedagem>();
  const [reservadas, setReservadas] = useState<Record<string, EstadoReserva>>({});
  const [adicionando, setAdicionando] = useState(false);
  /** Lançamentos do recibo já cobertos por fundos adicionados: o aviso de bloqueio some. */
  const [avisoDesde, setAvisoDesde] = useState(0);
  const [cenario, setCenario] = useState<Resposta['cenario']>();
  const fim = useRef<HTMLDivElement>(null);

  function reiniciar() {
    setTarefaId(novaTarefa());
    setMensagens([]);
    setTeto(undefined);
    setCenario(undefined);
    setRecibo(undefined);
    setAvisoDesde(0);
    setReservando(undefined);
    setReservadas({});
    setErro('');
  }

  /**
   * Adicionar fundos: clique autenticado (token Cognito) com valor fixo. Cada clique tem um
   * pedidoId próprio, então um reenvio do mesmo pedido não soma duas vezes.
   */
  async function adicionarFundos(valorUsdc: ValorFundos) {
    setErro('');
    setAdicionando(true);
    try {
      const token = (await fetchAuthSession()).tokens?.idToken?.toString();
      if (!token) throw new Error('Sessão expirada. Entre de novo.');
      const res = await fetch(`${config.apiUrl}/fundos`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ tarefaId, pedidoId: crypto.randomUUID(), valorUsdc }),
      });
      const corpo: unknown = await res.json().catch(() => null);
      if (!res.ok) throw new Error(mensagemDeErroFundos(res.status, corpo));
      const r = corpo as RespostaFundos;
      setTeto((t) =>
        t
          ? {
              ...t,
              usdc: r.tetoUsdc,
              fundosUsdc: r.fundosAdicionadosUsdc,
              disponivelUsdc: r.disponivelUsdc,
              limiteMaximoUsdc: r.limiteMaximoUsdc,
            }
          : t,
      );
      setAvisoDesde(recibo?.lancamentos.length ?? 0);
      if (!r.repetido) setMensagens((m) => [...m, { role: 'assistant', text: textoDosFundos(r) }]);
      fim.current?.scrollIntoView({ behavior: 'smooth' });
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível adicionar fundos.');
    } finally {
      setAdicionando(false);
    }
  }

  /** Cancela pela API (só o dono) e conta no chat a multa, o reembolso e o que não volta. */
  async function cancelar(ficha: FichaHospedagem, codigo: string) {
    setErro('');
    try {
      const token = (await fetchAuthSession()).tokens?.idToken?.toString();
      if (!token) throw new Error('Sessão expirada. Entre de novo.');
      const res = await fetch(`${config.apiUrl}/reservas/cancelar`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ tarefaId, codigo }),
      });
      const corpo: unknown = await res.json().catch(() => null);
      if (!res.ok) throw new Error(mensagemDeErro(res.status, corpo));
      const { cancelamento } = corpo as { cancelamento: Cancelamento };
      setReservadas((r) => ({ ...r, [ficha.chave]: { codigo, cancelada: true } }));
      setMensagens((m) => [
        ...m,
        { role: 'assistant', text: textoDoCancelamento(codigo, ficha.nome, cancelamento) },
      ]);
      fim.current?.scrollIntoView({ behavior: 'smooth' });
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível cancelar.');
    }
  }

  async function enviar() {
    const pergunta = texto.trim();
    if (!pergunta || ocupado) return;
    const historico: Mensagem[] = [...mensagens, { role: 'user', text: pergunta }];
    setMensagens(historico);
    setTexto('');
    setErro('');
    setOcupado(true);
    setStatus('Enviando…');
    try {
      const token = (await fetchAuthSession()).tokens?.idToken?.toString();
      if (!token) throw new Error('Sessão expirada. Entre de novo.');
      const res = await fetch(`${config.apiUrl}/chat`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tarefaId,
          messages: historico.slice(-40),
          ...(tetoManual.trim() ? { tetoManualUsdc: tetoManual.trim() } : {}),
        }),
      });
      if (!res.body) throw new Error(`Falha na API (${res.status}).`);
      for await (const e of lerEventos(res.body)) {
        if (e.type === 'status') setStatus(e.message);
        else if (e.type === 'resposta') {
          setMensagens((m) => [...m, { role: 'assistant', text: e.text }]);
          if (e.teto) setTeto(e.teto);
          if (e.cenario) setCenario(e.cenario);
        } else if (e.type === 'dados') {
          const novas = montarFichas(e.compras, config.sellerUrl);
          setMensagens((m) => {
            const ultima = m.at(-1);
            if (ultima?.role !== 'assistant') return m;
            const todas = ordenarPelaResposta([...(ultima.fichas ?? []), ...novas], ultima.text);
            return [...m.slice(0, -1), { ...ultima, fichas: todas }];
          });
        } else if (e.type === 'recibo') {
          setRecibo((r) => ({
            ...e,
            lancamentos: [...(r?.lancamentos ?? []), ...e.lancamentos],
          }));
        } else setErro(e.message);
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível concluir.');
    } finally {
      setOcupado(false);
      setStatus('');
      fim.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }

  return (
    <section className="chat">
      <div className="painel">
        <div className="titulo-painel">
          <h2>Conversa</h2>
          <button className="secundario" onClick={reiniciar} disabled={ocupado}>
            Nova tarefa
          </button>
        </div>
        {mensagens.length === 0 && (
          <p className="dica">
            Exemplos: “Dicas para um fim de semana em Santos”, “Quero planejar 3 noites em Santos
            para 4 pessoas perto da praia do Gonzaga” ou “Estou no Aquário de Santos, o que faço
            agora?”.
          </p>
        )}
        <ol className="mensagens">
          {mensagens.map((m, i) => (
            <li key={i} className={m.role}>
              {m.role === 'assistant' ? <Resposta texto={m.text} /> : m.text}
              {m.fichas && m.fichas.length > 0 && (
                <Fichas
                  fichas={m.fichas}
                  onReservar={setReservando}
                  onCancelar={cancelar}
                  reservadas={reservadas}
                  cenario={cenario}
                />
              )}
            </li>
          ))}
        </ol>
        {status && <p role="status">{status}</p>}
        {erro && (
          <p role="alert" className="erro">
            {erro}
          </p>
        )}
        <form
          onSubmit={(ev) => {
            ev.preventDefault();
            void enviar();
          }}
        >
          <textarea
            value={texto}
            onChange={(ev) => {
              setTexto(ev.target.value);
            }}
            onKeyDown={(ev) => {
              if (ev.key === 'Enter' && !ev.shiftKey && !ev.nativeEvent.isComposing) {
                ev.preventDefault();
                void enviar();
              }
            }}
            maxLength={4000}
            rows={3}
            placeholder="Para onde você quer ir? (Enter envia, Shift+Enter quebra a linha)"
            disabled={ocupado}
          />
          <button type="submit" disabled={ocupado || !texto.trim()}>
            Enviar
          </button>
        </form>
        <details className="avancado">
          <summary>Opções avançadas</summary>
          <label>
            Teto manual desta tarefa (USDC, de 0 a 0,50; vazio = padrão do sistema, 0,30; 0 desativa
            compras)
            <input
              inputMode="decimal"
              pattern="0(\.\d{1,6})?"
              value={tetoManual}
              onChange={(ev) => {
                setTetoManual(ev.target.value.replace(',', '.'));
              }}
              disabled={ocupado || mensagens.length > 0}
            />
          </label>
          <p className="dica">
            O teto é fixado na primeira mensagem e vale para a tarefa inteira. Para aumentar depois,
            use Adicionar fundos no recibo (até 0,50 USDC por tarefa).
          </p>
        </details>
        <div ref={fim} />
      </div>
      <aside className="lateral">
        <Recibo
          teto={teto}
          recibo={recibo}
          onAdicionarFundos={(v) => void adicionarFundos(v)}
          adicionando={adicionando || ocupado}
          avisoDesde={avisoDesde}
        />
        {reservando && (
          <CartaoReserva
            key={reservando.chave}
            config={config}
            tarefaId={tarefaId}
            ficha={reservando}
            onFechar={() => {
              setReservando(undefined);
            }}
            onReservado={(codigo, totalBrl) => {
              setReservadas((r) => ({ ...r, [reservando.chave]: { codigo } }));
              setMensagens((m) => [
                ...m,
                { role: 'assistant', text: textoDaReserva(codigo, reservando, totalBrl) },
              ]);
            }}
          />
        )}
      </aside>
    </section>
  );
}
