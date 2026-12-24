// Disegna i bollettini di prova come foto: fogli compilati a mano, con le date di questi giorni.
export interface Foglio { numero: string; data: string; cliente: string; luogo: string; righe: [string, string, string][]; lavoro: string; materiale: [string, string][]; pranzo: 'cantiere' | 'ufficio' | 'ristorante' | null; pagatoDa?: string; firma: string; gira: number }

const L = 1100, A = 1450, BIRO = '#1d2f8f', GRIGIO = '#5d6480', RIGA = '#8c93ad';

export async function disegna(f: Foglio): Promise<Blob> {
  await Promise.all(['500 44px Caveat', '600 34px "Barlow Semi Condensed"', '500 18px Barlow'].map((x) => document.fonts.load(x)));
  const c = document.createElement('canvas'); c.width = L; c.height = A;
  const g = c.getContext('2d')!;
  const scrivi = (t: string, x: number, y: number, font: string, colore: string, largo?: number) => { g.font = font; g.fillStyle = colore; g.fillText(t, x, y, largo); };
  const stampa = (t: string, x: number, y: number, corpo = 18) => scrivi(t, x, y, `500 ${corpo}px Barlow, sans-serif`, GRIGIO);
  const mano = (t: string, x: number, y: number, largo?: number, corpo = 44) => { g.save(); g.translate(x, y); g.rotate(((t.length * 7 + y) % 5 - 2) * 0.004); scrivi(t, 0, 0, `500 ${corpo}px Caveat, cursive`, BIRO, largo); g.restore(); };
  const linea = (x: number, y: number, x2: number, y2: number) => { g.beginPath(); g.moveTo(x, y); g.lineTo(x2, y2); g.stroke(); };
  const riquadro = (x: number, y: number, l: number, a: number, fondo?: string) => { if (fondo) { g.fillStyle = fondo; g.fillRect(x, y, l, a); } g.strokeRect(x, y, l, a); };

  const banco = g.createRadialGradient(L * 0.3, A * 0.2, 80, L * 0.4, A * 0.4, A);
  banco.addColorStop(0, '#9a8f80'); banco.addColorStop(1, '#5f574c');
  g.fillStyle = banco; g.fillRect(0, 0, L, A);
  g.translate(L / 2, A / 2); g.rotate(f.gira * Math.PI / 180); g.translate(-465, -645);
  g.shadowColor = '#0007'; g.shadowBlur = 45; g.shadowOffsetX = 14; g.shadowOffsetY = 22;
  const carta = g.createLinearGradient(0, 0, 930, 300);
  carta.addColorStop(0, '#fdfdf9'); carta.addColorStop(0.7, '#f4f3ec'); carta.addColorStop(1, '#e9e7db');
  g.fillStyle = carta; g.fillRect(0, 0, 930, 1290);
  g.shadowColor = 'transparent'; g.strokeStyle = RIGA; g.lineWidth = 1.5;

  scrivi('Fontana Impianti Sagl', 44, 82, '600 36px "Barlow Semi Condensed", sans-serif', '#1c2e7a');
  stampa('Sanitari, riscaldamento, ventilazione. 6928 Manno', 44, 110, 17);
  scrivi(`N. ${f.numero}`, 760, 82, '600 32px "Barlow Semi Condensed", sans-serif', '#c42828');
  stampa('Data', 44, 190); mano(f.data, 98, 190); linea(44, 202, 440, 202);
  stampa('Luogo', 470, 190); mano(f.luogo, 535, 190, 345); linea(470, 202, 886, 202);
  stampa('Cliente', 44, 262); mano(f.cliente, 118, 262, 760); linea(44, 274, 886, 274);

  const colonne = [44, 344, 524, 704, 886], alto = 58;
  riquadro(44, 304, 842, 36, '#e4e8f4');
  ['Operaio', 'Inizio', 'Fine', 'Ore'].forEach((t, i) => stampa(t, colonne[i] + 10, 329));
  for (let r = 0; r < 3; r++) { riquadro(44, 340 + r * alto, 842, alto); f.righe[r]?.forEach((t, i) => mano(t, colonne[i] + 14, 384 + r * alto)); }
  for (const x of colonne.slice(1, 4)) linea(x, 304, x, 340 + 3 * alto);

  riquadro(44, 544, 842, 230); stampa('Lavoro eseguito', 56, 570);
  g.font = '500 44px Caveat, cursive';
  const righe: string[] = [''];
  for (const p of f.lavoro.split(' ')) { const prova = `${righe.at(-1)} ${p}`.trim(); if (g.measureText(prova).width > 800) righe.push(p); else righe[righe.length - 1] = prova; }
  righe.forEach((r, i) => mano(r, 60, 620 + i * 48));

  riquadro(44, 804, 842, 36, '#e4e8f4'); stampa('Quantità', 54, 829); stampa('Materiale', 194, 829);
  for (let r = 0; r < 2; r++) { riquadro(44, 840 + r * alto, 842, alto); if (f.materiale[r]) { mano(f.materiale[r][0], 58, 884 + r * alto); mano(f.materiale[r][1], 200, 884 + r * alto); } }
  linea(184, 804, 184, 840 + 2 * alto);

  stampa('Pranzo', 44, 1040, 20);
  (['cantiere', 'ufficio', 'ristorante'] as const).forEach((p, i) => { const x = 136 + i * 170; riquadro(x, 1022, 22, 22); stampa(p, x + 32, 1040, 20); if (f.pranzo === p) mano('x', x + 1, 1044, undefined, 54); });
  if (f.pagatoDa) { stampa('pagato da', 508, 1084, 20); mano(f.pagatoDa, 606, 1088, 220, 44); }
  stampa('Firma cliente', 44, 1180); linea(44, 1192, 420, 1192);
  if (f.firma) {
    mano(f.firma, 170, 1182, 240, 58);
    g.save(); g.strokeStyle = BIRO; g.lineWidth = 2.4; g.beginPath(); g.moveTo(165, 1190); g.bezierCurveTo(230, 1172, 300, 1206, 395, 1168); g.stroke(); g.restore();
  }
  stampa('Firma tecnico', 500, 1180); linea(500, 1192, 886, 1192); mano(f.righe[0][0].split(' ')[0], 640, 1182, 220, 54);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('foto non creata'))), 'image/jpeg', 0.85));
}
