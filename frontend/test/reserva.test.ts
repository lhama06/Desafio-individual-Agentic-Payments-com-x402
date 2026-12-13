import { describe, expect, it } from 'vitest';
import { montarFichas, type FichaHospedagem } from '../src/lib/fichas';
import { corpoReserva, fraseDoEscopo, mensagemDeErro } from '../src/lib/reserva';

const disponibilidade = {
  rota: '/hospedagem/disponibilidade',
  dados: {
    destino: 'santos',
    hospedagens: [
      {
        id: 'h1',
        nome: 'Chalé Mar Azul',
        tipo: 'chale',
        encontrado: true,
        disponivel: true,
        datas: { checkin: '2027-01-15', checkout: '2027-01-17', noites: 2 },
        hospedes: 4,
        preco: { total: 812.4 },
      },
      {
        id: 'h2',
        nome: 'Hotel Orla',
        tipo: 'hotel',
        encontrado: true,
        disponivel: false,
        datas: { checkin: '2027-01-15', checkout: '2027-01-17', noites: 2 },
        hospedes: 4,
        preco: { total: 900 },
      },
    ],
  },
};

describe('reserva a partir das fichas', () => {
  const fichas = montarFichas([disponibilidade], 'https://seller') as FichaHospedagem[];

  it('só a opção completa e disponível é reservável', () => {
    expect(fichas.find((f) => f.nome === 'Chalé Mar Azul')?.reservavel).toEqual({
      id: 'h1',
      checkin: '2027-01-15',
      checkout: '2027-01-17',
      hospedes: 4,
    });
    expect(fichas.find((f) => f.nome === 'Hotel Orla')?.reservavel).toBeUndefined();
  });

  it('monta o corpo do POST /reservas com o escopo escolhido', () => {
    const f = fichas.find((x) => x.reservavel);
    if (!f) throw new Error('ficha');
    expect(corpoReserva('t', 'r', 'hospedagem', f)).toEqual({
      tarefaId: 't',
      reservaId: 'r',
      escopo: 'hospedagem',
      itens: [
        {
          tipo: 'hospedagem',
          id: 'h1',
          checkin: '2027-01-15',
          checkout: '2027-01-17',
          hospedes: 4,
        },
      ],
    });
    expect(fraseDoEscopo('hospedagem', f)).toContain('Chalé Mar Azul');
    expect(fraseDoEscopo('ambos', f)).toContain('próxima versão');
  });

  it('traduz os erros do backend', () => {
    expect(mensagemDeErro(409, { erro: 'preco_mudou' })).toContain('preço mudou');
    expect(mensagemDeErro(500, null)).toBe('Não foi possível reservar (500).');
  });
});
