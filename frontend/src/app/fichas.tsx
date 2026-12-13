import { brl, type Ficha, type FichaHospedagem } from '../lib/fichas';

const metros = (m: number) => (m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1)} km`);

function Hospedagem({
  f,
  onReservar,
  reservada,
}: {
  f: FichaHospedagem;
  onReservar?: ((f: FichaHospedagem) => void) | undefined;
  reservada?: string | undefined;
}) {
  return (
    <article className={`ficha ${f.disponivel === false ? 'indisponivel' : ''}`}>
      {f.fotos.length > 0 && (
        <div className="fotos">
          {f.fotos.map((foto) => (
            <img key={foto.url} src={foto.url} alt={`${f.nome}: ${foto.legenda}`} loading="lazy" />
          ))}
        </div>
      )}
      <h3>{f.nome}</h3>
      <p className="categoria">
        {f.categoria}
        {f.nota !== undefined && (
          <>
            {' '}
            · ★ {f.nota.toFixed(1)} ({f.totalAvaliacoes ?? 0} avaliações)
          </>
        )}
      </p>
      {f.disponivel === false && <p className="erro">Indisponível: {f.motivoIndisponivel}</p>}
      {f.precoTotal !== undefined ? (
        <p className="preco">
          {brl(f.precoTotal)} no total{f.noites ? ` (${f.noites} noites, com taxas)` : ''}
        </p>
      ) : (
        f.diaria !== undefined && <p className="preco">Diária de referência: {brl(f.diaria)}</p>
      )}
      {f.distancia && (
        <p>
          {metros(f.distancia.metros)} até {f.distancia.objetivo}
          {f.distancia.linhaReta ? ' (em linha reta)' : ''}
        </p>
      )}
      {f.estrutura && (
        <ul className="estrutura">
          <li>
            {f.estrutura.unidade ? `${f.estrutura.unidade}: ` : ''}
            {f.estrutura.quartos} quarto(s), {f.estrutura.banheiros} banheiro(s)
          </li>
          <li>Camas: {f.estrutura.camas.join(', ')}</li>
          <li>Cozinha: {f.estrutura.cozinha}</li>
          <li>{f.estrutura.comodidades.join(', ')}</li>
        </ul>
      )}
      {f.destaques.length > 0 && <p className="destaques">“{f.destaques.join('” · “')}”</p>}
      {f.condicoes && (
        <p className="dica">
          Check-in {f.condicoes.checkin}, check-out {f.condicoes.checkout}.{' '}
          {f.condicoes.cancelamento}.
        </p>
      )}
      {!f.completa && (
        <p className="dica">Resumo do catálogo: disponibilidade e estrutura não confirmadas.</p>
      )}
      {f.fotos.length > 0 && <p className="dica">Fotos ilustrativas.</p>}
      <div className="acoes-ficha">
        {f.fonteUrl && (
          <a href={f.fonteUrl} target="_blank" rel="noreferrer noopener">
            Ver na fonte ↗
          </a>
        )}
        {reservada ? (
          <span className="sucesso">Reservado · {reservada}</span>
        ) : (
          f.reservavel &&
          onReservar && (
            <button
              onClick={() => {
                onReservar(f);
              }}
            >
              Reservar
            </button>
          )
        )}
      </div>
    </article>
  );
}

export function Fichas({
  fichas,
  onReservar,
  reservadas = {},
}: {
  fichas: Ficha[];
  onReservar?: (f: FichaHospedagem) => void;
  /** Chave da ficha → código da reserva simulada já confirmada. */
  reservadas?: Record<string, string>;
}) {
  if (fichas.length === 0) return null;
  return (
    <section aria-label="Opções encontradas">
      <h2>Opções</h2>
      {fichas.map((f) =>
        f.tipo === 'hospedagem' ? (
          <Hospedagem key={f.chave} f={f} onReservar={onReservar} reservada={reservadas[f.chave]} />
        ) : (
          <article key={f.chave} className="ficha">
            <h3>{f.titulo}</h3>
            <ul>
              {f.linhas.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
            <p className="dica">Dados simulados (demo).</p>
          </article>
        ),
      )}
    </section>
  );
}
