import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';
import scriviExcel from 'write-excel-file/universal-single-thread';
import { aggiungiGiorni, dataBreve, giornoSettimana, GIORNI_BREVI, nomeMese, ore, oreDecimali } from '../shared/date.ts';
import { pranzoSuo } from '../shared/nomi.ts';
import { giornataIncompleta } from '../shared/ore.ts';
import { LUOGHI_PRANZO, TIPI_ASSENZA, TIPI_LAVORO, TIPI_ORA, nomeCompleto, type Bollettino, type Impostazioni, type LuogoPranzo, type Mensile, type MensileUtente, type Riga, type Settimana, type TipoAssenza, type Totali } from '../shared/tipi.ts';

type Cella = Record<string, unknown> | null;
const SCURO = '#17596b', CHIARO = '#edf2f3', GIALLO = '#fff3bf', GRIGIO = '#eeeeee';
const h = (min: number) => Math.round((min / 60) * 100) / 100;
const lettera = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : lettera(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)));

const testa = (t: string, extra = {}): Cella => ({ value: t, fontWeight: 'bold', textColor: '#ffffff', backgroundColor: SCURO, align: 'center', alignVertical: 'center', wrap: true, ...extra });
const testo = (t: string, extra = {}): Cella => ({ value: t, type: String, ...extra });
/** zero = cella vuota: un foglio presenze pieno di 0 non si legge */
const num = (min: number, extra = {}): Cella => (min ? { value: h(min), type: Number, format: '0.##', align: 'center', ...extra } : { value: null, ...extra });
const formula = (f: string, min: number, extra = {}): Cella => ({ formula: f, value: h(min), type: Number, format: '0.##', align: 'center', fontWeight: 'bold', backgroundColor: CHIARO, ...extra });

/** Excel non accetta []:*?/\ nei nomi dei fogli, né nomi doppi o più lunghi di 31 caratteri. */
function nomeFoglio(n: string, usati: Set<string>): string {
  const base = n.replace(/[[\]:*?/\\]/g, ' ').slice(0, 28).trim() || 'Foglio';
  let nome = base;
  for (let i = 2; usati.has(nome.toLowerCase()); i++) nome = `${base} ${i}`;
  usati.add(nome.toLowerCase());
  return nome;
}

/** Le sigle nella casella del giorno: "VA" se copre tutta la giornata, "CO4" se sono quattro ore. */
function sigle(g: Riga): string {
  return g.assenze.map((a) => `${TIPI_ASSENZA[a.tipo].codice}${a.minuti < g.previsti ? oreDecimali(a.minuti) : ''}`).join(' ') || (g.festivita ? 'FP' : '');
}

const nonLavorativo = (g: Riga) => g.festaPagata || giornoSettimana(g.data) >= 5;
const note = (g: Riga) => [g.festa ? `${g.festa}${g.festaPagata ? '' : ' (non pagata)'}` : '', giornataIncompleta(g) ? `mancano ${ore(g.scoperti)}` : '', g.picchetto ? 'picchetto' : '', g.pranzo ? `pranzo ${LUOGHI_PRANZO[g.pranzo].toLowerCase()}${g.pagatoDa ? `, pagato da ${g.pagatoDa}` : ''}` : ''].filter(Boolean).join(', ');
const LUOGHI = Object.keys(LUOGHI_PRANZO) as LuogoPranzo[];
const rimborsoGiorno = (u: MensileUtente['utente'], g: Riga, imp: Impostazioni) => (g.pranzo && pranzoSuo(g.pranzo, g.pagatoDa, u) ? imp.pranzi[g.pranzo] : 0);
const rimborso = (u: MensileUtente, imp: Impostazioni) => u.giorni.reduce((s, g) => s + rimborsoGiorno(u.utente, g, imp), 0);
type Colonna = { nome: string; v: (t: Totali) => number };

/** Le stesse colonne servono al foglio Riepilogo e alla schermata: prima le ore da pagare, poi i supplementi. */
function colonneSupplementi(imp: Impostazioni): Colonna[] {
  const p = imp.supplementi;
  return [
    { nome: 'Contatore A, 41a–45a ora', v: (t) => t.contatoreA }, { nome: `Contatore B, oltre la 45a (+${p.contatoreB}%)`, v: (t) => t.contatoreB },
    { nome: `Ore serali 20–23 (+${p.serale}%)`, v: (t) => t.serali }, { nome: `Ore notturne 23–6 (+${p.notturno}%)`, v: (t) => t.notturni }, { nome: `Domenica e feste (+${p.festivo}%)`, v: (t) => t.festivi },
  ];
}

export async function excelMensile(m: Mensile, imp: Impostazioni, clienti: (ids: number[]) => string): Promise<Uint8Array> {
  const usati = new Set<string>();
  const usate = (Object.keys(TIPI_ASSENZA) as TipoAssenza[]).filter((t) => m.utenti.some((u) => u.totali.assenze[t]));
  const pagate = usate.filter((t) => TIPI_ASSENZA[t].pagata), nonPagate = usate.filter((t) => !TIPI_ASSENZA[t].pagata);
  const titolo = (t: string, colonne: number) => [[{ value: `${imp.azienda.nome || 'Ore'}: ${t}`, fontWeight: 'bold', fontSize: 14, columnSpan: colonne }, ...Array(colonne - 1).fill(null)], [{ value: m.chiuso ? `Mese chiuso il ${dataBreve(m.chiuso.il)}` : 'Mese ancora aperto: i dati possono cambiare', columnSpan: colonne, textColor: '#666666' }, ...Array(colonne - 1).fill(null)]];

  // Foglio 1: una riga per persona, quello che serve a chi fa le paghe.
  const daPagare: Colonna[] = [{ nome: 'Ore lavorate', v: (t) => t.lavorati }, { nome: 'Feste pagate', v: (t) => t.festivita }, ...pagate.map((x) => ({ nome: TIPI_ASSENZA[x].nome, v: (t: Totali) => t.assenze[x] ?? 0 }))];
  const altre: Colonna[] = [...nonPagate.map((x) => ({ nome: TIPI_ASSENZA[x].nome, v: (t: Totali) => t.assenze[x] ?? 0 })), ...colonneSupplementi(imp), { nome: 'di cui viaggio', v: (t) => t.viaggio }, { nome: 'Ore mancanti', v: (t) => t.mancanti }];
  const conta = (n: number): Cella => (n ? { value: n, type: Number, align: 'center' } : { value: null });
  const primaColonna = 3, colonnaTotale = primaColonna + daPagare.length, n = m.utenti.length;
  const conRimborso = LUOGHI.some((l) => imp.pranzi[l] > 0);
  const testate = ['Matricola', 'Nome', 'Giorni lavorati', ...daPagare.map((c) => c.nome), 'Totale ore da pagare', ...altre.map((c) => c.nome), 'Giorni di picchetto', ...LUOGHI.map((l) => `Pranzi ${LUOGHI_PRANZO[l].toLowerCase()}`), ...(conRimborso ? ['Rimborso pranzi CHF'] : [])];
  const righe: Cella[][] = m.utenti.map((mu, i) => { const { utente: u, totali: t } = mu; return [
    testo(u.matricola), testo(nomeCompleto(u), { fontWeight: 'bold' }), conta(t.giorniLavorati), ...daPagare.map((c) => num(c.v(t))),
    formula(`SUM(${lettera(primaColonna)}${i + 4}:${lettera(colonnaTotale - 1)}${i + 4})`, t.lavorati + t.accreditati),
    ...altre.map((c) => num(c.v(t), c.nome === 'Ore mancanti' && t.mancanti ? { backgroundColor: GIALLO } : {})), conta(t.giorniPicchetto), ...LUOGHI.map((l) => conta(t.pranzi[l])), ...(conRimborso ? [{ value: rimborso(mu, imp), type: Number, format: '0.00', align: 'center' }] : []),
  ]; });
  const sommaCol = (i: number, f: (t: Totali) => number) => formula(`SUM(${lettera(i)}4:${lettera(i)}${3 + n})`, m.utenti.reduce((s, u) => s + f(u.totali), 0));
  const sommaPranzi = (i: number, f: (u: MensileUtente) => number, format: string): Cella => ({ ...sommaCol(i, () => 0), value: m.utenti.reduce((s, u) => s + f(u), 0), format });
  const vuota = { value: null, backgroundColor: CHIARO };
  const totale: Cella[] = !n ? [] : [vuota, testo('Totale', { fontWeight: 'bold', backgroundColor: CHIARO }), vuota, ...daPagare.map((c, i) => sommaCol(primaColonna + i, c.v)), sommaCol(colonnaTotale, (t) => t.lavorati + t.accreditati), ...altre.map((c, i) => sommaCol(colonnaTotale + 1 + i, c.v)), vuota, ...LUOGHI.map((l, i) => sommaPranzi(colonnaTotale + altre.length + 2 + i, (u) => u.totali.pranzi[l], '0')), ...(conRimborso ? [sommaPranzi(colonnaTotale + altre.length + 2 + LUOGHI.length, (u) => rimborso(u, imp), '0.00')] : [])];
  const fogli: any[] = [{
    sheet: nomeFoglio('Riepilogo', usati), data: [...titolo(nomeMese(m.mese), testate.length), testate.map((c) => testa(c)), ...righe, ...(n ? [totale] : [])],
    columns: testate.map((_, i) => ({ width: i === 1 ? 26 : 13 })), stickyRowsCount: 3, stickyColumnsCount: 2, orientation: 'landscape',
  }];

  // Foglio 2: il conteggio settimanale degli straordinari chiesto dal CCL.
  const cs = ['Nome', 'Settimana', 'Dal', 'Al', 'Ore dovute', 'Ore lavorate', 'Feste e assenze pagate', 'Contatore A', 'Contatore B', 'Mancanti'];
  fogli.push({
    sheet: nomeFoglio('Settimane', usati), data: [...titolo(`settimane finite in ${nomeMese(m.mese)}`, cs.length), cs.map((c) => testa(c)), ...m.utenti.flatMap((u) => u.settimane.map((w): Cella[] => [
      testo(nomeCompleto(u.utente)), { value: w.numero, type: Number, align: 'center' }, testo(dataBreve(w.lunedi)), testo(dataBreve(aggiungiGiorni(w.lunedi, 6))), num(w.previsti), num(w.lavorati), num(w.accreditati), num(w.contatoreA), num(w.contatoreB), num(w.mancanti, w.mancanti ? { backgroundColor: GIALLO } : {}),
    ]))], columns: [26, 11, 12, 12, 11, 12, 14, 12, 12, 11].map((width) => ({ width })), stickyRowsCount: 3,
  });

  // Foglio 3: la griglia giorno per giorno.
  const giorni = m.utenti[0]?.giorni ?? [];
  const griglia: Cella[][] = [];
  for (const { utente: u, giorni: gg, totali: t } of m.utenti) {
    const riga = (nome: string, f: (g: Riga) => number, tot: number, primo = false): Cella[] => {
      const k = griglia.length + 4, bordo = primo ? { topBorderStyle: 'thin' } : {};
      return [testo(primo ? nomeCompleto(u) : '', { fontWeight: 'bold', ...bordo }), testo(nome, bordo), ...gg.map((g) => num(f(g), { ...(nonLavorativo(g) ? { backgroundColor: GRIGIO } : {}), ...bordo })), formula(`SUM(C${k}:${lettera(gg.length + 1)}${k})`, tot)];
    };
    griglia.push(riga('Lavorate', (g) => g.lavorati, t.lavorati, true));
    if (t.serali) griglia.push(riga('di cui serali', (g) => g.serali, t.serali));
    if (t.notturni) griglia.push(riga('di cui notturne', (g) => g.notturni, t.notturni));
    if (t.festivi) griglia.push(riga('di cui dom. e feste', (g) => g.festivi, t.festivi));
    griglia.push([testo(''), testo('Assenze e feste'), ...gg.map((g) => testo(sigle(g), { align: 'center', ...(nonLavorativo(g) ? { backgroundColor: GRIGIO } : {}) })), num(t.accreditati)]);
  }
  const legenda = [...(m.utenti.some((u) => u.totali.festivita) ? ['FP festa pagata'] : []), ...usate.map((t) => `${TIPI_ASSENZA[t].codice} ${TIPI_ASSENZA[t].nome.toLowerCase()}`)].join(', ');
  fogli.push({
    sheet: nomeFoglio('Griglia', usati), data: [...titolo(nomeMese(m.mese), giorni.length + 3), [testa('Nome'), testa('Voce'), ...giorni.map((g) => testa(`${GIORNI_BREVI[giornoSettimana(g.data)]} ${+g.data.slice(8)}`)), testa('Totale')], ...griglia, ...(legenda ? [[testo(`Sigle: ${legenda}`, { textColor: '#666666' })]] : [])],
    columns: [{ width: 24 }, { width: 18 }, ...giorni.map(() => ({ width: 5.5 })), { width: 9 }], stickyRowsCount: 3, stickyColumnsCount: 2, orientation: 'landscape',
  });

  // I pranzi con il luogo e chi ha pagato: serve a chi fa i rimborsi.
  const pranzi = m.utenti.flatMap((u) => u.giorni.filter((g) => g.pranzo).map((g): Cella[] => [testo(nomeCompleto(u.utente)), testo(dataBreve(g.data)), testo(GIORNI_BREVI[giornoSettimana(g.data)]), testo(LUOGHI_PRANZO[g.pranzo!]), testo(g.pagatoDa ?? ''), ...(conRimborso ? [{ value: rimborsoGiorno(u.utente, g, imp), type: Number, format: '0.00', align: 'center' }] : [])]));
  if (pranzi.length) fogli.push({ sheet: nomeFoglio('Pranzi', usati), data: [...titolo(`pranzi di ${nomeMese(m.mese)}`, conRimborso ? 6 : 5), ['Nome', 'Data', 'Giorno', 'Dove', 'Pagato da', ...(conRimborso ? ['Rimborso CHF'] : [])].map((x) => testa(x)), ...pranzi], columns: [26, 12, 9, 16, 28, ...(conRimborso ? [14] : [])].map((width) => ({ width })), stickyRowsCount: 3 });

  // Un foglio per persona: inizio, fine e pause, come chiede l'art. 73 OLL 1.
  for (const u of m.utenti) {
    const c = ['Data', 'Giorno', 'Inizio', 'Fine', 'Pause (min)', 'Lavori', 'Ore', 'Serali', 'Notturne', 'Dom. e feste', 'Assenza', 'Note'];
    const rr: Cella[][] = u.giorni.map((g) => {
      const sfondo = nonLavorativo(g) ? { backgroundColor: GRIGIO } : giornataIncompleta(g) ? { backgroundColor: GIALLO } : {}, centro = { ...sfondo, align: 'center' };
      return [testo(dataBreve(g.data), sfondo), testo(GIORNI_BREVI[giornoSettimana(g.data)], sfondo), testo(g.inizio ?? '', centro), testo(g.fine ?? '', centro), g.pause ? { value: g.pause, type: Number, ...centro } : { value: null, ...sfondo }, testo(clienti(g.bollettini), { ...sfondo, wrap: true }), num(g.lavorati, sfondo), num(g.serali, sfondo), num(g.notturni, sfondo), num(g.festivi, sfondo), testo(sigle(g), centro), testo(note(g), sfondo)];
    });
    const fine = 3 + rr.length, t = u.totali;
    rr.push([testo('Totale', { fontWeight: 'bold', backgroundColor: CHIARO }), ...Array(5).fill(vuota), ...([['G', t.lavorati], ['H', t.serali], ['I', t.notturni], ['J', t.festivi]] as const).map(([l, v]) => formula(`SUM(${l}4:${l}${fine})`, v)), vuota, vuota]);
    fogli.push({ sheet: nomeFoglio(nomeCompleto(u.utente), usati), data: [...titolo(`${nomeCompleto(u.utente)}, ${nomeMese(m.mese)}`, c.length), c.map((x) => testa(x)), ...rr], columns: [12, 8, 8, 8, 9, 44, 8, 8, 10, 10, 10, 32].map((width) => ({ width })), stickyRowsCount: 3 });
  }
  const blob: Blob = await (scriviExcel as any)(fogli, { fontFamily: 'Calibri', fontSize: 11 }).toBlob();
  return new Uint8Array(await blob.arrayBuffer());
}

// ---- PDF ----

const byte = (d: jsPDF) => new Uint8Array(d.output('arraybuffer'));
/** I font di base dei PDF coprono solo Latin-1: si sostituisce quello che uscirebbe illeggibile. */
const pulisci = (s: string) => s.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[–—−]/g, '-').replace(/…/g, '...').replace(/[^\n\x20-\x7e\xa0-\xff]/g, '');

export function pdfMensile(m: Mensile, imp: Impostazioni, clienti: (ids: number[]) => string): Uint8Array {
  const d = new jsPDF();
  m.utenti.forEach((u, i) => {
    if (i) d.addPage();
    const t = u.totali;
    d.setFont('helvetica', 'bold').setFontSize(15).text(pulisci(nomeCompleto(u.utente)), 14, 15);
    d.setFont('helvetica', 'normal').setFontSize(10).text(pulisci(`${imp.azienda.nome ? imp.azienda.nome + ' - ' : ''}Ore di ${nomeMese(m.mese)}${u.utente.matricola ? ` - matricola ${u.utente.matricola}` : ''}`), 14, 20.5);
    // Dopo ogni domenica una riga con il conto della settimana.
    const righe: { g?: Riga; w?: Settimana }[] = u.giorni.flatMap((g) => { const w = giornoSettimana(g.data) === 6 ? u.settimane.find((x) => aggiungiGiorni(x.lunedi, 6) === g.data) : undefined; return w ? [{ g }, { w }] : [{ g }]; });
    const h2 = (x: number) => (x ? oreDecimali(x) : '');
    autoTable(d, {
      startY: 24, theme: 'grid', margin: { left: 14, right: 14 }, styles: { fontSize: 7.3, cellPadding: 0.8, lineColor: [205, 205, 205], halign: 'center' }, headStyles: { fillColor: [23, 89, 107] },
      columnStyles: { 0: { cellWidth: 14, halign: 'left' }, 1: { cellWidth: 11 }, 2: { cellWidth: 11 }, 3: { cellWidth: 11 }, 4: { halign: 'left' }, 5: { cellWidth: 11 }, 6: { cellWidth: 12 }, 7: { cellWidth: 12 }, 8: { cellWidth: 13 }, 9: { cellWidth: 14 }, 10: { cellWidth: 33, halign: 'left' } },
      head: [['Giorno', 'Inizio', 'Fine', 'Pause', 'Lavori', 'Ore', 'Serali', 'Notte', 'Festive', 'Assenza', 'Note']],
      body: righe.map(({ g, w }): any[] => {
        if (w) return [{ content: pulisci(`Settimana ${w.numero}: lavorate ${oreDecimali(w.lavorati)}${w.accreditati ? `, feste e assenze ${oreDecimali(w.accreditati)}` : ''}, dovute ${oreDecimali(w.previsti)}${w.contatoreA ? `, contatore A +${oreDecimali(w.contatoreA)}` : ''}${w.contatoreB ? `, contatore B +${oreDecimali(w.contatoreB)}` : ''}${w.mancanti ? `, mancano ${oreDecimali(w.mancanti)}` : ''}`), colSpan: 11, styles: { halign: 'left', fontStyle: 'bold', fillColor: [237, 242, 243] } }];
        const l = pulisci(clienti(g!.bollettini));
        return [`${GIORNI_BREVI[giornoSettimana(g!.data)]} ${+g!.data.slice(8)}`, g!.inizio ?? '', g!.fine ?? '', g!.pause || '', l.length > 40 ? `${l.slice(0, 38)}...` : l, h2(g!.lavorati), h2(g!.serali), h2(g!.notturni), h2(g!.festivi), sigle(g!), pulisci(note(g!))];
      }),
      foot: [['Totale', '', '', '', '', ...[t.lavorati, t.serali, t.notturni, t.festivi].map((x) => oreDecimali(x)), '', '']], footStyles: { fillColor: [237, 242, 243], textColor: 20 },
      didParseCell: (c) => { const g = righe[c.row.index]?.g; if (c.section === 'body' && g && nonLavorativo(g)) c.cell.styles.fillColor = [238, 238, 238]; },
    });
    let y = (d as any).lastAutoTable.finalY + 6;
    const riassunto = [`Ore lavorate ${oreDecimali(t.lavorati)} in ${t.giorniLavorati} giorni`, t.festivita ? `Feste pagate ${oreDecimali(t.festivita)}` : '', ...(Object.entries(t.assenze) as [TipoAssenza, number][]).map(([k, v]) => `${TIPI_ASSENZA[k].codice} ${TIPI_ASSENZA[k].nome} ${oreDecimali(v)}`), ...colonneSupplementi(imp).filter((c) => c.v(t)).map((c) => `${c.nome}: ${oreDecimali(c.v(t))}`), t.mancanti ? `Ore mancanti ${oreDecimali(t.mancanti)}` : '', t.giorniPicchetto ? `Picchetto ${t.giorniPicchetto} giorni` : '', ...LUOGHI.filter((l) => t.pranzi[l]).map((l) => `Pranzi ${LUOGHI_PRANZO[l].toLowerCase()} ${t.pranzi[l]}`), rimborso(u, imp) ? `Rimborso pranzi CHF ${rimborso(u, imp).toFixed(2)}` : ''].filter(Boolean);
    const testoRiassunto = d.setFontSize(8.5).splitTextToSize(pulisci(riassunto.join('   |   ')), 182);
    d.text(testoRiassunto, 14, y);
    y = Math.min(y + testoRiassunto.length * 4 + 12, 286);
    d.line(14, y, 84, y).line(112, y, 196, y);
    d.setFontSize(8).text(u.confermato_il ? `Confermato nell'app il ${dataBreve(u.confermato_il)}` : 'Firma del dipendente', 14, y + 4).text('Firma del datore di lavoro', 112, y + 4);
  });
  if (!m.utenti.length) d.text('Nessuna ora in questo mese.', 14, 20);
  return byte(d);
}

export function pdfBollettino(b: Bollettino, imp: Impostazioni, persona: (id: number) => string, firma: Uint8Array | null): Uint8Array {
  const d = new jsPDF();
  const a = imp.azienda;
  d.setFont('helvetica', 'bold').setFontSize(15).text(pulisci(a.nome || 'Bollettino di lavoro'), 14, 18);
  d.setFont('helvetica', 'normal').setFontSize(9).setTextColor(90).text(pulisci([a.indirizzo, a.telefono, a.email, a.idi].filter(Boolean).join('  |  ')), 14, 24);
  d.setTextColor(196, 40, 40).setFont('helvetica', 'bold').setFontSize(15).text(`N. ${b.numero}`, 196, 18, { align: 'right' });
  d.setTextColor(20).setFont('helvetica', 'normal').setFontSize(10).text(b.data ? dataBreve(b.data) : '', 196, 24, { align: 'right' });
  const tab = (o: Parameters<typeof autoTable>[1]) => autoTable(d, { startY: ((d as any).lastAutoTable?.finalY ?? 26) + 4, theme: 'grid', styles: { fontSize: 9.5, cellPadding: 2, lineColor: [200, 200, 200] }, headStyles: { fillColor: [23, 89, 107] }, ...o });
  tab({ body: [['Cliente', pulisci(b.cliente)], ['Indirizzo', pulisci(b.indirizzo)], ['Tipo di lavoro', TIPI_LAVORO[b.tipo_lavoro]], ['Lavoro eseguito', pulisci(b.descrizione)], ...(b.note ? [['Note', pulisci(b.note)]] : [])], columnStyles: { 0: { cellWidth: 36, fontStyle: 'bold' } } });
  tab({ head: [['Tecnico', 'Voce', 'Orario', 'Ore']], body: b.voci.map((v) => [pulisci(persona(v.utente_id)), TIPI_ORA[v.tipo], v.inizio ? `${v.inizio}-${v.fine}${v.pausa_min ? ` (pausa ${v.pausa_min} min)` : ''}` : '', oreDecimali(v.minuti)]), foot: [['Totale', '', '', oreDecimali(b.minuti)]], footStyles: { fillColor: [237, 242, 243], textColor: 20 } });
  if (b.materiali.length) tab({ head: [['Materiale', 'Quantità']], body: b.materiali.map((m) => [pulisci(m.descrizione), `${m.quantita.toLocaleString('it-CH')} ${pulisci(m.um)}`]), columnStyles: { 1: { cellWidth: 36 } } });
  let y = (d as any).lastAutoTable.finalY + 12;
  if (y > 245) { d.addPage(); y = 24; }
  d.setFontSize(9).text('Firma del cliente per accettazione', 112, y);
  if (firma) d.addImage(firma, 'PNG', 112, y + 2, 70, 26);
  d.line(112, y + 30, 196, y + 30);
  if (b.firmatario) d.text(pulisci(b.firmatario), 112, y + 35);
  return byte(d);
}
