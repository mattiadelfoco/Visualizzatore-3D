import { describe, expect, it } from 'vitest';
import { aggiungiGiorni, aggiungiMesi, dataBreve, durata, giorniDelMese, giornoSettimana, leggiOre, oggiInSvizzera, oreDecimali, settimanaIso } from '../shared/date.ts';
import { festa, FESTE_PARIFICATE, festeDellAnno, pasqua } from '../shared/festivita.ts';
import { avsValido, calcolaGiorno, calcolaSettimana, controlliMese, formattaAvs, pausaImplicita, pausaMinima, pranzoAtteso, totalizza, vacanzeCcl, type DatiGiorno } from '../shared/ore.ts';
import { pranzoSuo, trovaCliente, trovaPersona } from '../shared/nomi.ts';
import { IMPOSTAZIONI_BASE as IMP, raccogliAvvisi } from '../shared/tipi.ts';

const v = (inizio: string | null, fine: string | null, pausa_min = 0, minuti = 0, tipo = 'lavoro' as const, bollettino_id: number | null = 1) => ({ tipo, inizio, fine, pausa_min, minuti, bollettino_id });
const g = (data: string, extra: Partial<DatiGiorno> = {}) => calcolaGiorno({ data, oggi: '2027-12-31', voci: [], assenze: [], orario: null, ...extra }, IMP);

describe('date e feste', () => {
  it('conosce i giorni', () => {
    expect(giornoSettimana('2026-12-23')).toBe(2);
    expect(giorniDelMese('2028-02')).toHaveLength(29);
    expect(aggiungiMesi('2027-01-31', 1)).toBe('2027-02-28');
    expect(aggiungiMesi('2026-12-15', 12)).toBe('2027-12-15');
    expect(durata('22:00', '02:00')).toBe(240);
  });
  it.each([['7,5', 450], ['7.5', 450], ['7:30', 450], ['7h30', 450], ['7½', 450], ['8', 480], ['8h', 480], [',5', 30], ['7,25', 435], ['25', null], ['7:75', null], ['abc', null], ['', null]])('legge le ore scritte "%s"', (t, m) => expect(leggiOre(t)).toBe(m));
  it('legge le ore di una settimana o di un saldo', () => { expect(leggiOre('40', 7 * 1440)).toBe(2400); expect(leggiOre('37.5', 7 * 1440)).toBe(2250); expect(leggiOre('120', 9999 * 60)).toBe(7200); expect(leggiOre('200', 7 * 1440)).toBeNull(); });
  it('usa il giorno svizzero anche con il server in UTC', () => {
    expect(oggiInSvizzera(new Date('2026-12-23T23:30:00Z'))).toBe('2026-12-24');
    expect(oggiInSvizzera(new Date('2026-07-01T22:30:00Z'))).toBe('2026-07-02');
  });
  it('scrive date, numeri e settimane alla svizzera', () => {
    expect(dataBreve('2026-12-23')).toBe('23.12.2026');
    expect(oreDecimali(450)).toBe('7.5');
    expect(['2026-12-23', '2026-12-31', '2027-01-03', '2027-01-04'].map(settimanaIso)).toEqual([52, 53, 53, 1]);
  });
  it('conosce le 15 feste del Ticino', () => {
    expect(pasqua(2026)).toBe('2026-04-05');
    expect(pasqua(2027)).toBe('2027-03-28');
    // Date 2027 del calendario ufficiale ticinese.
    expect([...festeDellAnno(2027).keys()].sort()).toEqual(['2027-01-01', '2027-01-06', '2027-03-19', '2027-03-29', '2027-05-01', '2027-05-06', '2027-05-17', '2027-05-27', '2027-06-29', '2027-08-01', '2027-08-15', '2027-11-01', '2027-12-08', '2027-12-25', '2027-12-26']);
    expect(festa('2027-03-26')).toBeNull(); // il Venerdì Santo in Ticino è feriale
    expect(FESTE_PARIFICATE).toHaveLength(9);
  });
  it('i giorni di vacanza seguono l’età', () => expect([2007, 2006, 2005, 1978, 1977, 1972, 1971, 1966, 1965].map((n) => vacanzeCcl(`${n}-06-01`, 2026))).toEqual([27, 27, 25, 25, 25, 27, 28, 28, 30]));
  it('controlla il numero AVS', () => {
    expect(avsValido('756.9217.0769.85')).toBe(true);
    expect(avsValido('756.9217.0769.84')).toBe(false);
    expect(formattaAvs('7569217076985')).toBe('756.9217.0769.85');
  });
});

describe('giornata', () => {
  it('otto ore in due bollettini', () => {
    const r = g('2026-12-21', { voci: [v('08:00', '12:00'), v('13:00', '17:00', 0, 0, 'lavoro', 2)] });
    expect(r).toMatchObject({ lavorati: 480, scoperti: 0, bollettini: [1, 2], inizio: '08:00', fine: '17:00', pause: 60 });
  });
  it('domenica e feste pagate danno il supplemento', () => {
    expect(g('2026-12-20', { voci: [v('08:00', '10:00')] })).toMatchObject({ festivi: 120, accreditati: 0 });
    expect(g('2026-12-25', { voci: [v('08:00', '10:00')] })).toMatchObject({ festivi: 120, lavorati: 120, festivita: 480, accreditati: 480 });
  });
  it('la festa pagata in un giorno lavorativo vale otto ore, di sabato niente', () => {
    expect(g('2026-12-25')).toMatchObject({ festivita: 480, accreditati: 480, scoperti: 0 });
    expect(g('2026-12-26').festivita).toBe(0);
  });
  it('una festa non pagata è un giorno di lavoro normale', () => expect(g('2026-12-08')).toMatchObject({ festa: 'Immacolata', festaPagata: false, scoperti: 480, festivita: 0 }));
  it('conta le notturne dalle 23 alle 6, anche dopo mezzanotte', () => {
    expect(g('2026-12-21', { voci: [v('21:00', '02:00')] })).toMatchObject({ lavorati: 300, notturni: 180, serali: 0 });
    expect(g('2026-12-21', { voci: [v('05:00', '08:00')] }).notturni).toBe(60);
  });
  it('dà il supplemento serale solo dopo otto ore di lavoro', () => {
    expect(g('2026-12-21', { voci: [v('08:00', '12:00'), v('13:00', '17:00'), v('19:00', '22:00')] }).serali).toBe(120);
    expect(g('2026-12-21', { voci: [v('18:00', '22:00')] }).serali).toBe(0);
  });
  it('non somma i supplementi: la notte di domenica conta come domenica', () => {
    expect(g('2026-12-20', { voci: [v('22:00', '02:00')] })).toMatchObject({ festivi: 120, notturni: 120 });
    expect(g('2026-12-19', { voci: [v('22:00', '02:00')] })).toMatchObject({ festivi: 120, notturni: 60 });
  });
  it('non paga due volte gli orari sovrapposti', () => expect(g('2026-12-21', { voci: [v('08:00', '11:00'), v('10:00', '12:00')] })).toMatchObject({ lavorati: 240, sovrapposti: 60 }));
  it('somma le ore scritte senza orario', () => expect(g('2026-12-21', { voci: [v(null, null, 0, 180), v('14:00', '16:00')] }).lavorati).toBe(300));
  it('due ore di compensazione completano la giornata', () => {
    const r = g('2026-12-21', { voci: [v('08:00', '14:00')], assenze: [{ tipo: 'compensazione', dal: '2026-12-21', al: '2026-12-21', minuti: 120 }] });
    expect(r).toMatchObject({ lavorati: 360, accreditati: 120, scoperti: 0 });
  });
  it('le vacanze saltano sabati, domeniche e feste pagate', () => {
    const f = [{ tipo: 'vacanze' as const, dal: '2026-12-24', al: '2026-12-31', minuti: null }];
    expect(totalizza(giorniDelMese('2026-12').map((d) => g(d, { assenze: f })), []).assenze.vacanze).toBe(5 * 480); // 24, 28, 29, 30, 31
  });
  it('non segnala ore mancanti oggi o in futuro', () => {
    expect(g('2026-12-21', { oggi: '2026-12-21' }).scoperti).toBe(0);
    expect(g('2026-12-21', { oggi: '2026-12-22' }).scoperti).toBe(480);
  });
  it('arrotonda il totale se richiesto', () => {
    const r = calcolaGiorno({ data: '2026-12-21', oggi: '2026-12-31', voci: [v('08:00', '11:50')], assenze: [], orario: null }, { ...IMP, orario: { ...IMP.orario, arrotondamento: 15 } });
    expect(r.lavorati).toBe(225);
  });
  it('toglie la pausa solo agli orari che attraversano il pranzo', () => {
    expect(pausaImplicita('08:00', '17:00', IMP)).toBe(60);
    expect(pausaImplicita('08:00', '13:00', IMP)).toBe(0);
    expect(pausaImplicita('13:30', '18:00', IMP)).toBe(0);
  });
  it('aspetta un pranzo da chi lavora a cavallo di mezzogiorno', () => {
    expect(pranzoAtteso(g('2026-12-21', { voci: [v('08:00', '12:00'), v('13:00', '15:00')] }))).toBe(true);
    expect(pranzoAtteso(g('2026-12-21', { voci: [v('08:00', '11:30')] }))).toBe(false);
    expect(pranzoAtteso(g('2026-12-21'))).toBe(false);
  });
});

describe('settimana del CCL', () => {
  // 14–20 dicembre 2026: nessuna festa.
  const settimana = (ore: number[], extra: (d: string) => Partial<DatiGiorno> = () => ({}), oggi = '2027-12-31', lunedi = '2026-12-14') =>
    calcolaSettimana(ore.map((h, i) => { const d = aggiungiGiorni(lunedi, i); return g(d, { oggi, voci: h ? [v(null, null, 0, h * 60)] : [], ...extra(d) }); }), oggi, IMP);
  it('le prime 40 ore non fanno straordinario', () => expect(settimana([8, 8, 8, 8, 8, 0, 0])).toMatchObject({ numero: 51, contatoreA: 0, contatoreB: 0, mancanti: 0 }));
  it('un giorno lungo si pareggia con uno corto', () => expect(settimana([10, 6, 8, 8, 8, 0, 0])).toMatchObject({ contatoreA: 0, contatoreB: 0, mancanti: 0 }));
  it('dalla 41a alla 45a ora nel contatore A, oltre nel B', () => {
    expect(settimana([9, 9, 9, 9, 8, 0, 0])).toMatchObject({ contatoreA: 240, contatoreB: 0 });
    expect(settimana([9, 9, 9, 9, 9, 3, 0])).toMatchObject({ contatoreA: 300, contatoreB: 180, oltreMassimo: 0 });
    expect(settimana([10, 10, 10, 10, 10, 2, 0])).toMatchObject({ contatoreA: 300, contatoreB: 420, oltreMassimo: 120 });
  });
  it('le ore mancanti si contano solo a settimana finita', () => {
    expect(settimana([8, 8, 8, 8, 5, 0, 0]).mancanti).toBe(180);
    expect(settimana([8, 8, 0, 0, 0, 0, 0], undefined, '2026-12-16')).toMatchObject({ mancanti: 0, contatoreA: 0, conclusa: false });
  });
  it('festa pagata e vacanze valgono come lavoro', () => {
    expect(settimana([8, 8, 8, 8, 0, 0, 0], undefined, undefined, '2026-12-21')).toMatchObject({ lavorati: 1920, accreditati: 480, contatoreA: 0, mancanti: 0 });
    const a = (d: string) => ({ assenze: [{ tipo: 'vacanze' as const, dal: '2026-12-18', al: '2026-12-18', minuti: null }] , data: d });
    expect(settimana([9, 9, 9, 9, 0, 0, 0], a)).toMatchObject({ contatoreA: 240, mancanti: 0 });
  });
  it('un congedo non pagato non fa né debito né straordinario', () => {
    const a = () => ({ assenze: [{ tipo: 'non_pagato' as const, dal: '2026-12-18', al: '2026-12-18', minuti: null }] });
    expect(settimana([8, 8, 8, 8, 0, 0, 0], a)).toMatchObject({ accreditati: 0, contatoreA: 0, contatoreB: 0, mancanti: 0 });
    expect(settimana([9, 8, 8, 8, 0, 0, 0], a)).toMatchObject({ contatoreA: 60, contatoreB: 0 });
  });
  it('chi lavora a tempo parziale entra nel B solo oltre la 45a ora', () => {
    const orario = [480, 480, 480, 0, 0, 0, 0];
    expect(settimana([8, 8, 8, 8, 0, 0, 0], () => ({ orario }))).toMatchObject({ previsti: 1440, contatoreA: 480, contatoreB: 0 });
    expect(settimana([10, 10, 10, 10, 8, 0, 0], () => ({ orario }))).toMatchObject({ contatoreA: 21 * 60, contatoreB: 180 });
  });
  it('controlla riposo, pause e limiti di legge', () => {
    const voci = new Map([['2026-12-14', [v('08:00', '23:30')]], ['2026-12-15', [v('07:00', '16:00')]]]);
    const giorni = [...voci].map(([d, x]) => g(d, { voci: x }));
    const testi = controlliMese(giorni, [], voci).map((x) => x.testo).join('|');
    expect(testi).toContain('il massimo è 14 (art. 10 LL)');
    expect(testi).toContain('Solo 7h 30 di riposo');
    expect(testi).toContain('ne servono almeno 60 (art. 15 LL)');
    expect(controlliMese([], [settimana([11, 11, 11, 11, 8, 0, 0])], new Map())[0].testo).toContain('Settimana 51 (dal 14.12): 52h, oltre il massimo legale');
    expect([330, 331, 420, 421, 540, 541].map(pausaMinima)).toEqual([0, 15, 15, 30, 30, 60]);
  });
});

describe('rimborso del pranzo', () => {
  const mario = { nome: 'Mario', cognome: 'De Luca' };
  it('spetta a chi ha pagato', () => {
    for (const chi of ['', undefined, 'Mario', 'M. de Luca', 'io']) expect(pranzoSuo('ristorante', chi, mario), String(chi)).toBe(true);
    for (const chi of ['Ditta', 'Cliente', 'Rossi Paolo']) expect(pranzoSuo('ristorante', chi, mario), chi).toBe(false);
    expect(pranzoSuo('cantiere', '', mario)).toBe(true);
  });
});

describe('nomi scritti a mano', () => {
  const P = [
    { id: 1, nome: 'Mario', cognome: 'Rossi' }, { id: 2, nome: 'Luca', cognome: 'Rossi' },
    { id: 3, nome: 'Andrea', cognome: 'De Luca', alias: 'Andre' }, { id: 4, nome: 'Paolo', cognome: 'Bianchi' },
  ];
  it.each([['Mario Rossi', 1], ['ROSSI M.', 1], ['L. Rossi', 2], ['Rosi Mario', 1], ['Bianchi', 4], ['bianchj p', 4], ['De Luca', 3], ['Deluca A.', 3], ['Andre', 3], ['Paolo', 4], ['Mario', 1]])('%s', (s, id) => expect(trovaPersona(s, P)).toBe(id));
  it.each(['Rossi', 'Verdi Carlo', '', 'G. Bianchi'])('nel dubbio non sceglie: "%s"', (s) => expect(trovaPersona(s, P)).toBeNull());
  it('clienti', () => {
    const C = [{ id: 1, nome: 'Condominio Via Verdi 12' }, { id: 2, nome: 'Trattoria Da Gino Sagl' }, { id: 3, nome: 'Ferrari Anna' }];
    expect(trovaCliente('Sig.ra Anna Ferrari', C)).toBe(3);
    expect(trovaCliente('Trattoria da Gino', C)).toBe(2);
    expect(trovaCliente('Cond. via Verdi 12', C)).toBe(1);
    expect(trovaCliente('Officina Neri', C)).toBeNull();
  });
});

describe('avvisi ripetuti', () => {
  it('lo stesso avviso in tre giorni diventa una riga sola, gli altri restano', () => {
    const a = ['2026-12-01', '2026-12-02', '2026-12-03'].map((data) => ({ data, testo: 'Ore senza inizio e fine' }));
    expect(raccogliAvvisi([...a, { data: '2026-12-02', testo: 'Mancano 2h' }])).toEqual([{ data: '', testo: 'In 3 giorni: ore senza inizio e fine' }, { data: '2026-12-02', testo: 'Mancano 2h' }]);
    expect(raccogliAvvisi(a.slice(1))).toEqual(a.slice(1));
  });
});
