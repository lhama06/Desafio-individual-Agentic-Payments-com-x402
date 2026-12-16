import { describe, expect, it } from 'vitest';
import { montarFichas, type FichaHospedagem } from '../src/lib/fichas';
import {
  corpoReserva,
  datasRepetidas,
  fraseDoEscopo,
  mensagemDeErro,
  textoDaReserva,
  textoDoCancelamento,
} from '../src/lib/reserva';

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

describe('cancelamento e datas repetidas', () => {
  const fichas = montarFichas([disponibilidade], 'https://seller') as FichaHospedagem[];
  const f = fichas.find((x) => x.reservavel);

  it('explica no chat se houve multa, o reembolso e que o x402 não volta', () => {
    const sem = textoDoCancelamento('SIM-1', 'Chalé', {
      horasAntesDoCheckin: 400,
      dentroDoPrazoGratis: true,
      multaBrl: 0,
      reembolsoBrl: 1500,
      politica: 'Chalé: Grátis até 7 dias antes do check-in; depois, multa de 50% do total',
    });
    expect(sem).toContain('Sem multa');
    expect(sem).toContain('16 dias antes');
    expect(sem).toMatch(/Reembolso: R\$\s?1\.500,00/);
    expect(sem).toContain('x402 não são reembolsadas');
    const com = textoDoCancelamento('SIM-1', 'Chalé', {
      horasAntesDoCheckin: 20,
      dentroDoPrazoGratis: false,
      multaBrl: 750,
      reembolsoBrl: 750,
      politica: 'x',
    });
    expect(com).toMatch(/Multa de R\$\s?750,00/);
    expect(com).toContain('20 h antes');
  });

  it('confirma a reserva no chat e reconhece o aviso de datas repetidas', () => {
    if (!f) throw new Error('ficha');
    expect(textoDaReserva('SIM-2', f, 980)).toContain('código SIM-2');
    expect(corpoReserva('t', 'r', 'hospedagem', f, true)).toHaveProperty(
      'confirmarDatasRepetidas',
      true,
    );
    const aviso = { codigo: 'SIM-1', nome: 'Pousada', checkin: 'a', checkout: 'b' };
    expect(datasRepetidas({ erro: 'datas_ja_reservadas', detalhes: [aviso] })).toEqual([aviso]);
    expect(datasRepetidas({ erro: 'outro' })).toBeUndefined();
    expect(mensagemDeErro(409, { erro: 'checkin_ja_passou' })).toContain('check-in já passou');
  });
});
