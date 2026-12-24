import type { Store } from './store.ts';
import type { Body } from './solid.ts';
import type { Pixels } from './trace.ts';
import { $, h, type Kid } from './dom.ts';
import { compile, describe, report, type Built } from './recipe.ts';
import { AS_JSON, RULES, TOOL_SCHEMA, TOOL_TIP, WITH_TOOL, readReply, request } from './prompt.ts';
import { QUARTERS, isShot, pixels, readShots, titleOf, toBlob, type Shot } from './attach.ts';
import { MATERIALS } from './presets.ts';
import { useClaude } from './files.ts';
import { icon } from './icons.ts';

interface Tier { modelTier: 'default' | 'complex' }
interface Msg { role: 'user' | 'assistant'; content: string }
interface Opts extends Partial<Tier> { onText?(u: { text: string }): void; signal?: AbortSignal; images?: Blob[]; cache?: false; tools?: { name: string; description: string; inputSchema: object; execute(i: any): unknown }[] }
interface Limits { images?: { maxCount: number }; tools?: { maxCount: number } }
type Sample = ((input: Msg[], o: Opts) => Promise<{ text: string; truncated: boolean }>) & { limits(): Promise<Limits> };

export interface Host {
  st: Store;
  say(msg: string, bad?: boolean): void;
  /** Toglie l'avviso rimasto sullo schermo. */
  hush(): void;
  ready(): boolean;
  /** Mostra un pezzo di prova senza toccare il progetto; null rimette quello vero. */
  preview(b: Body | null): void;
  makeCode(): void;
  refresh(): void;
  num(key: string, label: string, val: number, set: (n: number) => void, o?: { min?: number; max?: number }): HTMLElement;
  featLabel(id: number): string;
}
interface Card { size: number[]; volume: number; parts: number; issues: string[]; print: string[]; replaced: boolean }
interface Entry { who: 'me' | 'it' | 'err'; text: string; soft?: boolean; files?: string[]; shots?: Shot[]; card?: Card }

const SAMPLES = [
  'Un gancio da parete per le cuffie, largo 30 mm, con due fori per viti da 4 mm.',
  'Una scatola da 80 × 50 × 30 mm con il coperchio a incastro e un foro da 6 mm per il cavo.',
  'Un portachiavi rotondo da 40 mm con la scritta CASA in rilievo.',
];
const MAXSHOTS = 8, DRAFT = 'v3d.richiesta';
const it = (n: number, d = 1) => (+n.toFixed(d)).toString().replace('.', ',');
const wait = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));

/** Che cosa dire alla persona per ogni motivo di errore, e se conviene passare alla richiesta da copiare. */
function explain(e: any): { text: string; manual?: boolean } {
  switch (e?.code) {
    case 'not_granted': case 'not_declared': case 'capability_disabled': case 'capability_removed': return { text: 'Questa pagina non ha il permesso di usare Claude. Ricaricala e accetta la richiesta, oppure copia la richiesta e portala tu in una chat.', manual: true };
    case 'sampling_disabled': return { text: 'Claude non è disponibile per questo account. Puoi copiare la richiesta e portarla in una chat.', manual: true };
    case 'rate_limited': return { text: e.reason === 'usage_limit' ? 'Hai raggiunto il limite di utilizzo di Claude. La richiesta resta scritta qui: riprova più tardi.' : 'Troppe richieste ravvicinate. Aspetta un minuto e riprova.' };
    case 'session_expired': return { text: 'La sessione è scaduta. Accedi di nuovo a Claude e riprova.' };
    case 'image_rejected': return { text: 'Uno degli allegati non è stato accettato. Prova con un altro file o con uno screenshot.' };
    case 'images_unavailable': return { text: 'Da qui Claude non può ricevere immagini. Togli gli allegati e descrivi il pezzo a parole, oppure usa «Ricalca la sagoma».' };
    case 'refused': return { text: 'Claude non ha accettato questa richiesta. Prova a descrivere il pezzo in un altro modo.' };
    case 'prompt_too_large': return { text: 'La richiesta è troppo grande. Usa meno pagine o un pezzo con meno parti.' };
    case 'empty_completion': return { text: 'Claude non ha risposto. Riprova con una richiesta più breve.' };
    case 'invalid_request': return { text: 'La richiesta non è stata accettata. Riprova, magari con meno allegati.' };
    default: return { text: 'Il collegamento con Claude si è interrotto. Riprova.' };
  }
}

export class Ask {
  private h: Host; private log: Entry[] = []; private shots: Shot[] = [];
  private sample: Sample | null | undefined = undefined; private lim: Limits = {}; private noTools = false;
  private run: { ctl: AbortController; msg: string; t0: number } | null = null;
  private loading = false; private smart = false; private pasted = false; private open = false; private link: Promise<void>;
  private tr = { id: 0, w: 60, h: 3, base: 2, how: 'plate' as 'solid' | 'plate' | 'relief', fill: false, invert: false };
  private text = h('textarea', { id: 'asktext', rows: '4', placeholder: 'Descrivi il pezzo: a cosa serve, quanto è grande, dove vanno i fori…', 'aria-label': 'Descrivi il pezzo da creare' });

  constructor(host: Host) {
    this.h = host;
    try { this.text.value = localStorage.getItem(DRAFT) ?? ''; } catch { /* archiviazione bloccata */ }
    this.text.oninput = () => { this.keep(); this.gate(); };
    this.text.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer:fine)').matches) { e.preventDefault(); this.send(); } };
    this.text.onpaste = (e) => { const f = [...(e.clipboardData?.files ?? [])].filter(isShot); if (f.length) { e.preventDefault(); this.attach(f); } };
    const pick = $('afile') as HTMLInputElement; pick.onchange = () => { const f = [...(pick.files ?? [])]; pick.value = ''; this.attach(f); };
    this.link = useClaude('sample').then(async (s) => { this.sample = (s as Sample | null) ?? null; if (this.sample) this.lim = await this.sample.limits().catch(() => ({})); this.h.refresh(); });
  }
  private keep() { try { localStorage.setItem(DRAFT, this.text.value); } catch { /* archiviazione bloccata */ } }
  private get room() { return Math.min(MAXSHOTS, this.lim.images?.maxCount || MAXSHOTS); }
  get working() { return !!this.run; }
  /** Un altro progetto comincia una conversazione nuova. */
  reset() { this.run?.ctl.abort(); this.log = []; }
  show() { this.end(); }

  async attach(files: File[]) {
    if (!files.length || this.run || this.loading) return;
    const ok = files.filter(isShot); if (ok.length < files.length) this.h.say('Qui si allegano foto, immagini e PDF.', true);
    if (!ok.length) return;
    this.loading = true; this.paint();
    try { const { shots, notes } = await readShots(ok, this.room - this.shots.length); this.shots.push(...shots); if (shots.length) this.tr.id = shots[shots.length - 1].id; if (notes.length) this.h.say(notes[0], true); } finally { this.loading = false; this.paint(); this.gate(); }
    if (matchMedia('(pointer:fine)').matches) this.text.focus();
  }

  // ------------------------------------------------------------ richiesta a Claude
  private prompt(text: string, zooms: string[]) {
    const d = this.h.st.doc, f = d.feats.find((x) => x.id === this.h.st.feat);
    return request(text, this.shots.map((s) => ({ name: s.name, mm: s.mm, text: s.text })), zooms, [d.print.bedX, d.print.bedY, d.print.bedZ], describe(d), f ? `ref ${f.ent}${f.name ? ` «${f.name}»` : ''}` : '');
  }
  private history(): Msg[] {
    return this.log.filter((m) => m.who !== 'err').slice(-6).map((m) => m.who === 'me' ? { role: 'user', content: (m.text || 'Costruisci il pezzo degli allegati.') + (m.files?.length ? `\n(con allegati: ${m.files.join(', ')})` : '') } : { role: 'assistant', content: m.text + (m.card ? `\n(pezzo costruito: ${m.card.size.map((x) => it(x)).join(' × ')} mm)` : '') });
  }

  async send(text = this.text.value.trim()) {
    if (this.run || this.loading) return;
    if (!text && !this.shots.length) { this.text.focus(); return; }
    if (!this.h.ready()) { this.h.say('Il motore 3D si sta ancora avviando. Riprova tra un attimo.', true); return; }
    if (this.sample === null) { this.copy(text); return; }
    const run = (this.run = { ctl: new AbortController(), msg: 'Mi collego a Claude…', t0: Date.now() }), past = this.history(), shots = this.shots, before = JSON.stringify(this.h.st.doc.ents);
    const step = (m: string) => { run.msg = m; this.tick(); };
    const said: Entry = { who: 'me', text, files: shots.map((s) => s.name), shots }; this.log.push(said); this.h.refresh(); this.end();
    const timer = setInterval(() => this.tick(), 1000);
    let best: Built | null = null; const take = (b: Built) => { best?.body.solid.delete(); best = b; this.h.preview(b.body); };
    let fail: Entry | null = null, answer = '';
    try {
      if (this.sample === undefined) await Promise.race([this.link, new Promise((_, no) => run.ctl.signal.addEventListener('abort', () => no({ code: 'cancelled' })))]);
      const ask = this.sample as Sample | null | undefined;
      if (!ask) { this.log.pop(); this.run = null; this.copy(text); return; }
      if (shots.length && !this.lim.images) throw { code: 'images_unavailable' };
      const { images, zooms } = await this.pictures(shots), base = structuredClone(this.h.st.doc), px: Pixels[] = shots.map(pixels), tools = !!this.lim.tools && !this.noTools;
      const input: Msg[] = [{ role: 'user', content: RULES + (tools ? WITH_TOOL : AS_JSON) }, ...past, { role: 'user', content: this.prompt(text, zooms) }];
      const o: Opts = { signal: run.ctl.signal, cache: false, modelTier: this.smart ? 'complex' : 'default', ...(images.length ? { images } : {}) };
      step('Claude sta pensando. La prima volta ti chiede il permesso.');
      if (tools) {
        let n = 0, mark = 0, all = '';
        const r = await ask(input, { ...o, onText: ({ text: t }) => { all = t; if (n && t.length > mark) step('Claude scrive la risposta…'); }, tools: [{ name: 'build_part', description: TOOL_TIP, inputSchema: TOOL_SCHEMA, execute: async (i) => {
          if (run.ctl.signal.aborted) throw new Error('interrotto');
          step(n++ ? `Costruisco il pezzo, prova ${n}…` : 'Costruisco il pezzo…'); await wait(30); mark = all.length;
          const b = compile(i, base, px); take(b); step(b.issues.length ? 'Claude sta correggendo il pezzo…' : 'Claude controlla il risultato…');
          return report(b);
        } }] });
        answer = (r.text.slice(mark).trim() || r.text.trim()).replace(/\*\*|^#+ /gm, '');
      } else {
        const r = await ask(input, { ...o, onText: ({ text: t }) => step(`Claude sta scrivendo il pezzo… ${it(t.length / 1000)} mila caratteri`) });
        const j = this.parse(r.text, r.truncated); answer = typeof j.message === 'string' ? j.message : '';
        if (Array.isArray(j.parts) ? j.parts.length : j.parts) { step('Costruisco il pezzo…'); await wait(30); take(compile(j, base, px)); }
      }
    } catch (e: any) {
      if (e?.code === 'tools_unavailable') this.noTools = true;
      if (e?.code === 'cancelled') fail = { who: 'err', soft: true, text: 'Interrotto. Il pezzo non è cambiato.' };
      else { const x = e?.code === 'tools_unavailable' ? { text: 'Il primo tentativo non è partito. Premi di nuovo il pulsante.' } : e?.code ? explain(e) : { text: e instanceof Error ? e.message : 'Qualcosa non ha funzionato. Riprova.' }; if (x.manual) this.sample = null; fail = { who: 'err', text: x.text }; }
      // se il pezzo era già pronto e si è persa solo la risposta finale, lo si tiene
      if (best && ['cancelled', 'refused'].includes(e?.code)) { (best as Built).body.solid.delete(); best = null; } else if (best) fail.text += ' Il pezzo costruito fino a quel punto è qui sotto: controllalo.';
    } finally { clearInterval(timer); }
    const gone = !this.log.includes(said); this.run = null;
    if (gone) { (best as Built | null)?.body.solid.delete(); this.h.preview(null); this.h.refresh(); return; }
    const card = best ? this.use(best, before !== JSON.stringify(this.h.st.doc.ents)) : undefined;
    if (!card) this.h.preview(null);
    if (fail) { this.log.push({ ...fail, card }); if (!card) { this.log.splice(this.log.indexOf(said), 1); if (!this.text.value) { this.text.value = text; this.keep(); } } } else {
      this.log.push({ who: 'it', text: answer || (card ? 'Ecco il pezzo.' : 'Non ho costruito niente: prova a dare qualche dettaglio in più.'), card });
    }
    if (card || !fail) { if (this.text.value.trim() === text) { this.text.value = ''; this.keep(); } this.shots = []; }
    this.h.refresh(); this.end();
    setTimeout(() => { if (document.activeElement === document.body && matchMedia('(pointer:fine)').matches) this.text.focus({ preventScroll: true }); }, 50);
  }
  private parse(t: string, cut: boolean) { try { return readReply(t); } catch (e) { if (cut) throw new Error('La risposta è stata tagliata perché troppo lunga. Chiedi un pezzo con meno dettagli.'); throw e; } }

  private async pictures(shots: Shot[]) {
    const images = await Promise.all(shots.map((s) => toBlob(s))), zooms: string[] = [], max = this.lim.images?.maxCount ?? 0;
    // le pagine fitte di quote si leggono male intere: se c'è posto si aggiungono quattro ingrandimenti
    for (const [i, s] of shots.entries()) {
      if (!(s.pdf || this.smart) || Math.max(s.canvas.width, s.canvas.height) < 1500 || images.length + 4 > max || zooms.length >= 8) continue;
      for (const q of QUARTERS) { images.push(await toBlob(s, q.z)); zooms.push(`ingrandimento dell'immagine ${i + 1}, ${q.name}`); }
    }
    return { images, zooms };
  }

  /** Fa diventare la prova il pezzo del progetto, con un solo passo di Annulla. */
  private use(b: Built, touched: boolean): Card {
    const st = this.h.st, d = b.doc, had = st.doc.feats.length > 0, fresh = !b.edits;
    st.edit(() => { st.doc.ents = d.ents; st.doc.feats = d.feats; st.doc.layers = d.layers; st.doc.cur = d.cur; st.doc.nextId = d.nextId; if (fresh || !had) st.doc.name = d.name; });
    const p = b.print, print: string[] = [];
    if (Object.keys(p).length) {
      if (p.supports !== undefined && p.supports !== st.doc.print.supports) print.push(p.supports ? 'supporti attivati' : 'supporti tolti');
      if (p.adhesion && p.adhesion !== st.doc.print.adhesion) print.push('bordo attaccato alla base (brim)');
      if (p.infill !== undefined && p.infill !== st.doc.print.infill) print.push(`riempimento ${p.infill}%`);
      if (p.material && p.material !== st.doc.print.material) print.push(`materiale ${MATERIALS[p.material].name}`);
      Object.assign(st.doc.print, p); st.emit('print');
    }
    const card: Card = { size: b.size, volume: b.body.volume / 1000, parts: b.body.parts, issues: b.issues, print, replaced: (had && fresh) || touched };
    b.body.solid.delete(); this.h.hush(); return card;
  }

  // ------------------------------------------------------------ senza collegamento: richiesta da copiare
  private async copy(text: string) {
    const all = `${RULES}${AS_JSON}\n# Richiesta\n${this.prompt(text, [])}`;
    this.pasted = true; this.h.refresh();
    try { await navigator.clipboard.writeText(all); this.h.say('Richiesta copiata. Incollala in una chat con Claude.'); } catch {
      const t = h('textarea', { readonly: true, class: 'copybox' }); t.value = all; document.body.append(t); t.select(); const ok = document.execCommand('copy'); t.remove();
      this.h.say(ok ? 'Richiesta copiata. Incollala in una chat con Claude.' : 'Il browser ha bloccato la copia.', !ok);
    }
  }
  private fromPaste(t: string) {
    if (!t.trim()) return;
    if (!this.h.ready()) { this.h.say('Il motore 3D si sta ancora avviando. Riprova tra un attimo.', true); return; }
    try {
      const j = readReply(t), say = typeof j.message === 'string' ? j.message : '', text = this.text.value.trim() || (this.shots.length ? '' : 'Risposta portata dalla chat');
      if (!Array.isArray(j.parts) || !j.parts.length) { this.log.push({ who: 'it', text: say || 'La risposta non contiene un pezzo.' }); this.h.refresh(); this.end(); return; }
      const card = this.use(compile(j, structuredClone(this.h.st.doc), this.shots.map(pixels)), false);
      this.log.push({ who: 'me', text, files: this.shots.map((s) => s.name), shots: this.shots }, { who: 'it', text: say || 'Ecco il pezzo.', card });
      this.text.value = ''; this.keep(); this.shots = []; this.pasted = false; this.h.refresh(); this.end();
    } catch (e) { this.h.say(e instanceof Error ? e.message : 'La risposta non si legge.', true); }
  }

  // ------------------------------------------------------------ ricalco diretto, senza Claude
  private get traced() { return this.shots.find((x) => x.id === this.tr.id) ?? this.shots[0]; }
  private traceNow() {
    const s = this.traced, o = this.tr; if (!s || this.run) return;
    if (!this.h.ready()) { this.h.say('Il motore 3D si sta ancora avviando. Riprova tra un attimo.', true); return; }
    const im = { type: 'trace', image: 1, w: o.w, ...(o.fill ? { fill: true } : {}), ...(o.invert ? { invert: true } : {}) }, ratio = s.canvas.height / s.canvas.width, top = Math.max(0.4, o.h / 5);
    const parts = o.how === 'solid' ? [{ name: 'Sagoma', shape: im, size: o.h }]
      : o.how === 'plate' ? [{ name: 'Targhetta', shape: { ...im, fill: true, invert: false, grow: 3 }, size: o.base }, { name: 'Rilievo', shape: im, from: +(o.base - 0.2).toFixed(2), size: +(o.h + 0.2).toFixed(2) }]
        : [{ name: 'Base', shape: { type: 'rect', w: o.w + 4, h: +(o.w * ratio + 4).toFixed(2), r: 2 }, size: o.base }, ...[20, 36, 52, 68, 84].map((dark, i) => ({ name: `Gradino ${i + 1}`, shape: { type: 'trace', image: 1, w: o.w, frame: true, dark: o.invert ? 100 - dark : dark, invert: o.invert }, from: +(o.base - 0.2).toFixed(2), size: +(0.2 + top * (o.invert ? 5 - i : i + 1)).toFixed(2) }))];
    try {
      const b = compile({ name: titleOf(s), parts }, structuredClone(this.h.st.doc), [pixels(s)]);
      // un gradino vuoto in una foto poco contrastata non è un difetto
      if (o.how === 'relief') b.issues = b.issues.filter((x) => !/Gradino/.test(x));
      const card = this.use(b, false);
      this.log.push({ who: 'me', text: 'Ricalca la sagoma', files: [s.name], shots: [s] }, { who: 'it', text: o.how === 'relief' ? 'Ho trasformato i toni della foto in cinque gradini: i più scuri sono i più alti.'.replace('scuri', o.invert ? 'chiari' : 'scuri') : 'Ho ricalcato la sagoma. Se prende anche lo sfondo, usa una foto più contrastata o prova «Scambia pieno e vuoto».', card });
      this.h.refresh(); this.end();
    } catch (e) { this.h.say(e instanceof Error ? e.message.replace(/^Nessuna parte è valida\. parte \d+[^:]*: /, 'Non riesco a ricalcare: ') : 'Non riesco a ricalcare questa immagine.', true); }
  }

  // ------------------------------------------------------------ pannello
  private tick() { const e = document.getElementById('askrun'), r = this.run; if (e && r) { const s = Math.round((Date.now() - r.t0) / 1000); e.firstChild!.textContent = r.msg; e.lastChild!.textContent = s > 3 ? `${s} s` : ''; } }
  private end() { if (this.log.length || this.run) setTimeout(() => { const p = $('panel'); p.scrollTop = p.scrollHeight; }, 60); }
  private card(c: Card, last: boolean): Kid {
    const bad = c.issues.length > 0;
    return h('div', { class: 'made' }, h('dl', {}, h('dt', {}, 'Misure'), h('dd', {}, c.size.map((x) => it(x)).join(' × ') + ' mm'), h('dt', {}, 'Volume'), h('dd', {}, it(c.volume, 2) + ' cm³'), ...(c.parts > 1 ? [h('dt', {}, 'Parti separate'), h('dd', {}, String(c.parts))] : []), ...(c.print.length ? [h('dt', {}, 'Stampa'), h('dd', {}, c.print.join(', '))] : [])),
      ...(bad ? [h('div', { class: 'warn' }, h('b', {}, 'Da controllare'), h('ul', {}, ...c.issues.slice(0, 5).map((x) => h('li', {}, x)), c.issues.length > 5 ? h('li', {}, `e altri ${c.issues.length - 5}`) : null))] : []),
      ...(last ? [h('div', { class: 'row' }, h('button', { type: 'button', class: 'go', id: 'f-askgo', disabled: !!this.run, onclick: () => this.h.makeCode() }, 'Crea il codice per la stampante'), bad && this.sample !== null ? h('button', { type: 'button', id: 'f-askfix', disabled: !!this.run, onclick: () => this.fix(c) }, 'Chiedi a Claude di correggere') : null),
        c.replaced ? h('p', { class: 'muted' }, 'Ho sostituito il pezzo che era aperto. Con Annulla, in alto, torna com\'era.') : h('p', { class: 'muted' }, 'Per cambiarlo scrivi qui sotto che cosa vuoi, oppure ritoccalo a mano in Disegna.')] : []));
  }
  private fix(c: Card) {
    const prev = [...this.log].reverse().find((m) => m.shots?.length); if (prev && !this.shots.length) this.shots = prev.shots!;
    this.send('Correggi questi difetti del pezzo:\n' + c.issues.map((x) => '- ' + x).join('\n'));
  }
  panel(): Kid[] {
    const last = this.log.findLastIndex((m) => m.card);
    if (!this.log.length && !this.run) return [h('section', {}, h('h2', {}, 'Dimmi che cosa ti serve'), h('p', {}, 'Scrivilo con parole tue, o allega una foto, uno schizzo o un PDF. Claude ne ricava un pezzo 3D, che poi diventa il codice per la stampante.'), h('p', { class: 'muted' }, 'Indica almeno una misura vera: da una foto non si capisce quanto è grande un oggetto.')),
      h('section', {}, h('h2', {}, 'Per esempio'), h('div', { class: 'exs' }, ...SAMPLES.map((s, i) => h('button', { type: 'button', id: 'f-ask' + i, onclick: () => { this.text.value = s; this.keep(); this.gate(); this.text.focus(); } }, s))))];
    return [h('ol', { class: 'talk', 'aria-label': 'Conversazione' }, ...this.log.map((m, i) => h('li', { class: m.who === 'me' ? 'me' : '' }, m.shots?.length ? h('div', { class: 'thumbs' }, ...m.shots.map((s) => this.thumb(s))) : m.files?.length ? h('small', {}, m.files.join(', ')) : null, m.text ? h('p', { class: m.who === 'err' && !m.soft ? 'err' : m.soft ? 'muted' : '' }, m.text) : null, m.card ? this.card(m.card, i === last) : null,
      m.shots?.length && !this.run && !this.shots.length && !this.log.slice(i + 1).some((x) => x.shots?.length) ? h('button', { type: 'button', class: 'plain', id: 'f-reatt', onclick: () => { this.shots = m.shots!; this.paint(); this.h.refresh(); } }, 'Allega di nuovo') : null)),
    this.run ? h('li', { class: 'it run', id: 'askrun', role: 'status' }, h('span', {}, this.run.msg), h('small', { 'aria-hidden': 'true' })) : null)];
  }
  private thumb(s: Shot) { const k = 112 / Math.max(s.canvas.width, s.canvas.height), c = h('canvas', { width: Math.max(1, Math.round(s.canvas.width * k)), height: Math.max(1, Math.round(s.canvas.height * k)), role: 'img', 'aria-label': s.name, title: s.name }), g = c.getContext('2d')!; g.imageSmoothingQuality = 'high'; g.drawImage(s.canvas, 0, 0, c.width, c.height); return c; }

  /** Abilita il pulsante principale senza ricostruire il resto. */
  private gate() { const b = document.getElementById('asksend') as HTMLButtonElement | null; if (b) b.disabled = this.loading || (!this.text.value.trim() && !this.shots.length); }

  /** Zona fissa in basso: allegati, testo e pulsanti. Il campo di testo resta sempre lo stesso elemento. */
  paint() {
    const box = $('composer'), off = this.sample === null, st = this.h.st, sel = st.feat, focus = document.activeElement === this.text, at = [this.text.selectionStart, this.text.selectionEnd];
    const id = document.activeElement?.id;
    this.text.disabled = !!this.run;
    const chips = this.shots.map((s) => h('li', {}, this.thumb(s), h('span', {}, s.name), h('button', { type: 'button', class: 'ico', title: 'Togli', 'aria-label': `Togli ${s.name}`, disabled: !!this.run, svg: icon('del', 16), onclick: () => { this.shots = this.shots.filter((x) => x !== s); this.paint(); } })));
    const tr = this.tr, rel = tr.how === 'relief', det = h('details', { open: this.open, ontoggle: () => (this.open = det.open) }, h('summary', {}, 'Ricalca la sagoma, senza Claude'), h('div', { class: 'grid2' },
      this.shots.length > 1 ? h('label', { class: 'f wide' }, h('span', {}, 'Allegato'), h('select', { id: 'f-trid', onchange: (e: Event) => { tr.id = +(e.target as HTMLSelectElement).value; } }, ...this.shots.map((s) => h('option', { value: String(s.id), selected: s === this.traced }, s.name)))) : null,
      h('label', { class: 'f wide' }, h('span', {}, 'Risultato'), (() => { const x = h('select', { id: 'f-trhow', onchange: () => { tr.how = x.value as typeof tr.how; this.paint(); } }, ...[['plate', 'In rilievo su una targhetta'], ['solid', 'Solo la sagoma'], ['relief', 'Foto in rilievo, a gradini']].map(([v, n]) => h('option', { value: v, selected: v === tr.how }, n))); return x; })()),
      this.h.num('trw', 'Larghezza', tr.w, (n) => (tr.w = n), { min: 5, max: 500 }), this.h.num('trh', tr.how === 'solid' ? 'Spessore' : 'Rilievo', tr.h, (n) => (tr.h = n), { min: 0.4, max: 100 }), tr.how === 'solid' ? null : this.h.num('trb', 'Base', tr.base, (n) => (tr.base = n), { min: 0.6, max: 50 }),
      rel ? null : this.check('trf', 'Solo il bordo esterno, senza buchi', tr.fill, (b) => (tr.fill = b)), this.check('tri', rel ? 'I toni chiari sono i più alti' : 'Scambia pieno e vuoto', tr.invert, (b) => (tr.invert = b)),
      h('button', { type: 'button', class: 'wide', id: 'f-trgo', onclick: () => this.traceNow() }, 'Ricalca')));
    const paste = h('textarea', { id: 'askpaste', rows: '3', placeholder: 'Incolla qui la risposta di Claude' });
    const kids: Kid[] = [
      sel !== null && st.doc.feats.length ? h('div', { class: 'picked' }, h('span', {}, 'Parte selezionata: ', h('b', {}, this.h.featLabel(sel))), h('button', { type: 'button', class: 'ico', title: 'Togli la selezione', 'aria-label': 'Togli la selezione', svg: icon('del', 16), onclick: () => { st.select([]); st.feat = null; st.emit('sel'); } })) : null,
      chips.length ? h('ul', { class: 'chips' }, ...chips) : null, this.loading ? h('p', { class: 'muted', role: 'status' }, 'Leggo il file…') : null, this.text,
      h('div', { class: 'row' }, h('button', { type: 'button', id: 'askfile', disabled: !!this.run || this.loading, onclick: () => $('afile').click() }, 'Allega foto o PDF'),
        this.run ? h('button', { type: 'button', id: 'askstop', onclick: () => this.run?.ctl.abort() }, 'Interrompi') : h('button', { type: 'button', class: 'go', id: 'asksend', onclick: () => this.send() }, off ? 'Copia la richiesta' : st.doc.feats.length ? 'Invia' : 'Crea il pezzo')),
      off || this.run ? null : this.check('smart', 'Più accurato, ma più lento', this.smart, (b) => (this.smart = b)),
      this.shots.length && !this.run ? det : null,
      off ? h('div', { class: 'manual' }, h('p', {}, 'Da qui il programma non può parlare con Claude da solo. ', h('a', { href: 'https://claude.ai/new', target: '_blank', rel: 'noopener' }, 'Apri una chat'), ', incolla la richiesta copiata' + (this.shots.length ? ', allega gli stessi file' : '') + ' e riporta qui la risposta.'), this.pasted ? paste : null, h('button', { type: 'button', id: 'askbuild', onclick: () => { if (!this.pasted) { this.pasted = true; this.paint(); $('askpaste').focus(); } else this.fromPaste(paste.value); } }, this.pasted ? 'Crea il pezzo dalla risposta' : 'Ho già una risposta'))
        : h('p', { class: 'muted small' }, 'Testo e allegati vanno a Claude quando premi il pulsante, e contano nel tuo limite di utilizzo.'),
    ];
    box.replaceChildren(...kids.filter((x): x is HTMLElement => !!x));
    this.gate(); this.tick();
    if (focus && !this.run) { this.text.focus({ preventScroll: true }); this.text.setSelectionRange(at[0], at[1]); } else if (id && id !== 'asktext' && box.querySelector('#' + CSS.escape(id))) (document.getElementById(id) as HTMLElement).focus({ preventScroll: true });
  }
  private check(k: string, label: string, val: boolean, set: (b: boolean) => void) { const i = h('input', { type: 'checkbox', id: 'f-' + k, checked: val, onchange: () => set(i.checked) }); return h('label', { class: 'chk wide' }, i, label); }
}
