import { formatarResposta, type Trecho } from '../lib/texto';

function Linha({ trechos }: { trechos: Trecho[] }) {
  return (
    <>
      {trechos.map((t, i) =>
        t.negrito ? <strong key={i}>{t.texto}</strong> : <span key={i}>{t.texto}</span>,
      )}
    </>
  );
}

/** Resposta do agente com negrito e listas, sem HTML vindo do modelo. */
export function Resposta({ texto }: { texto: string }) {
  return (
    <div className="resposta">
      {formatarResposta(texto).map((b, i) =>
        b.tipo === 'paragrafo' ? (
          <p key={i}>
            <Linha trechos={b.trechos} />
          </p>
        ) : (
          <ul key={i}>
            {b.itens.map((item, j) => (
              <li key={j}>
                <Linha trechos={item} />
              </li>
            ))}
          </ul>
        ),
      )}
    </div>
  );
}
