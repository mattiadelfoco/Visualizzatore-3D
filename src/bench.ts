// Il banco di lavoro su tablet e telefono: foglio al centro, attrezzi, tastierino e pannelli a portata di pollice.
import type { Editor } from './editor2d.ts';
import type { Store } from './store.ts';
import { COMMANDS, type Command } from './commands.ts';
import { isClosed, isOpen } from './entities.ts';
import { hosted } from './files.ts';
import { icon } from './icons.ts';
import { $, h, type Kid } from './dom.ts';

export interface BenchHost { ed: Editor; st: Store; say: (m: string, bad?: boolean) => void; mode: () => string; run: (c: Command) => void; enter: () => void; undo: () => void; examples: () => void }
/** Attrezzi del vassoio, dal più usato. Gli altri stanno nel cassetto. */
const HAND = ['sketch', 'line', 'rect', 'circle', 'extrude', 'hole', 'trim', 'fillet', 'arc', 'slot', 'text', 'dim'], ON_SEL = ['move', 'copy', 'rotate', 'mirror', 'scale', 'offset', 'array'];
const SHORT: Record<string, string> = { rect: 'Rettang.', revolve: 'Rivoluz.' };
const COARSE = matchMedia('(pointer:coarse)'), SMALL = matchMedia('(max-width:820px),(pointer:coarse) and (max-width:900px),(pointer:coarse) and (max-height:520px)');
type Sheet = 'off' | 'min' | 'half' | 'max';

export class Bench {
  touch = false; phone = false;
  private h: BenchHost; private body = document.body; private pad = false; private sheets: Record<string, Sheet> = {}; private side: boolean | null = null;

  constructor(host: BenchHost) {
    this.h = host;
    const cmd = $('cmd') as HTMLInputElement;
    for (const b of document.querySelectorAll<HTMLElement>('.modes button')) b.insertAdjacentHTML('afterbegin', icon(b.dataset.mode!, 22));
    $('more').innerHTML = icon('menu'); $('pull').innerHTML = icon('side', 20);
    $('more').onclick = (e) => { e.stopPropagation(); this.menu(!this.body.classList.contains('filing')); };
    addEventListener('click', () => this.menu(false));
    $('pull').onclick = () => { this.side = this.body.classList.contains('noside'); this.layout(); };
    $('hgo').onclick = () => this.start('sketch'); $('hex').onclick = () => host.examples();
    // si chiude il cassetto toccando il foglio, senza disegnare per sbaglio
    $('stage').addEventListener('pointerdown', (e) => { if (this.body.classList.contains('drawer')) { e.stopPropagation(); e.preventDefault(); this.drawer(false); } }, true);
    $('rail').addEventListener('click', (e) => { if ((e.target as HTMLElement).closest('[data-cmd]')) this.drawer(false); });
    this.keypad(cmd); this.handle();
    cmd.addEventListener('focus', () => { if (this.touch && cmd.inputMode === 'none' && !this.pad) { this.pad = true; this.strip(); } });
    cmd.addEventListener('input', () => this.strip());
    // la barra delle fasi torna con un attimo di ritardo: se si spostasse subito, il tocco su un pulsante andrebbe a vuoto
    let late = 0; const typing = () => { const a = document.activeElement as HTMLInputElement | null; this.body.classList.toggle('typing', this.touch && !!a && a.inputMode !== 'none' && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && a.type === 'text'))); };
    addEventListener('focusin', () => { clearTimeout(late); late = setTimeout(typing, this.body.classList.contains('typing') ? 350 : 0) as unknown as number; }); addEventListener('focusout', () => { clearTimeout(late); late = setTimeout(typing, 350) as unknown as number; });
    // su iPhone la tastiera copre la pagina senza rimpicciolirla: si accorcia il banco
    const vv = window.visualViewport, fit = () => { if (!vv) return; const k = this.touch && vv.scale < 1.02 && innerHeight - vv.height > 90; this.body.style.height = k ? vv.height + 'px' : ''; if (k) scrollTo(0, 0); };
    vv?.addEventListener('resize', fit);
    COARSE.addEventListener('change', () => this.layout()); SMALL.addEventListener('change', () => { this.layout(); this.recenter(); });
    let wide = innerWidth > innerHeight; addEventListener('resize', () => { const w = innerWidth > innerHeight; if (w !== wide && Math.abs(innerWidth - innerHeight) > 60) { wide = w; if (this.touch) this.recenter(); } });
    this.layout();
  }
  private recenter() { setTimeout(() => { if (this.h.mode() === 'draw') this.h.ed.fit(!this.h.st.doc.ents.length); }, 120); }
  private start(id: string) { this.h.run(COMMANDS.find((c) => c.id === id)!); }
  private menu(on: boolean) { this.body.classList.toggle('filing', on); $('more').setAttribute('aria-expanded', String(on)); }
  drawer(on: boolean) { this.body.classList.toggle('drawer', on && this.phone); if (on) this.sheet('off'); this.paint(); }

  layout() {
    this.touch = COARSE.matches; this.phone = SMALL.matches;
    const c = this.body.classList; c.toggle('touch', this.touch); c.toggle('phone', this.phone);
    c.toggle('noside', this.touch && !this.phone && !(this.side ?? innerWidth >= 1080));
    (this.phone ? $('rail') : $('foot')).append($('status')); $('rail').setAttribute('aria-orientation', this.phone ? 'horizontal' : 'vertical');
    if (!this.phone) c.remove('drawer', 'filing');
    this.apply(); this.strip();
  }

  // ------------------------------------------------------------ pannello a scorrimento
  private get state(): Sheet { const m = this.h.mode(); return this.sheets[m] ?? (m === 'draw' ? 'off' : 'half'); }
  sheet(s: Sheet) { this.sheets[this.h.mode()] = s; if (s !== 'off') this.body.classList.remove('drawer'); this.apply(); this.paint(); }
  private apply() { this.body.dataset.sheet = this.state; }
  private handle() {
    const g = $('grab'); let from: { y: number; t: number; h: number; moved: boolean } | null = null;
    g.addEventListener('pointerdown', (e) => { g.setPointerCapture(e.pointerId); from = { y: e.clientY, t: performance.now(), h: $('side').offsetHeight, moved: false }; });
    g.addEventListener('pointermove', (e) => { if (!from) return; const d = from.y - e.clientY; if (Math.abs(d) > 6) from.moved = true; if (from.moved) { this.body.classList.add('drag'); this.body.style.setProperty('--sh', Math.max(30, Math.min($('main').clientHeight * 0.9, from.h + d)) + 'px'); } });
    const end = (e: PointerEvent) => {
      if (!from) return; const draw = this.h.mode() === 'draw', f = $('side').offsetHeight / $('main').clientHeight, fast = (from.y - e.clientY) / Math.max(1, performance.now() - from.t), m = from.moved; from = null;
      this.body.classList.remove('drag'); this.body.style.removeProperty('--sh');
      const low: Sheet = draw ? 'off' : 'min';
      if (!m) this.sheet(this.state === 'half' ? low : 'half'); else this.sheet(fast < -0.5 ? (f > 0.55 ? 'half' : low) : fast > 0.5 ? (f < 0.4 ? 'half' : 'max') : f < 0.24 ? low : f < 0.7 ? 'half' : 'max');
    };
    g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
    g.addEventListener('keydown', (e) => { if (e.key === 'ArrowUp') this.sheet('max'); if (e.key === 'ArrowDown') this.sheet(this.state === 'max' ? 'half' : this.h.mode() === 'draw' ? 'off' : 'min'); if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.sheet(this.state === 'half' ? 'max' : 'half'); } });
  }

  // ------------------------------------------------------------ vassoio
  private tool(k: string, name: string, go: () => void, cls = '') { return h('button', { type: 'button', class: cls, 'data-tray': k, onclick: go }, h('span', { svg: icon(k) }), name); }
  /** Ricostruisce il vassoio: attrezzi quando non c'è niente di selezionato, azioni sull'oggetto altrimenti. */
  paint() {
    const { st, ed } = this.h, draw = this.h.mode() === 'draw', busy = !!ed.req;
    this.body.classList.toggle('asking', busy); $('hint').hidden = !((this.touch || this.phone) && draw && !busy && !st.doc.ents.length) || this.body.classList.contains('drawer');
    $('tfinger').setAttribute('aria-pressed', String(ed.finger));
    if (!this.phone || !draw || busy) return;
    const s = st.selected(), t = $('tray'), cmd = (id: string) => { const c = COMMANDS.find((x) => x.id === id)!; return this.tool(id, SHORT[id] ?? c.name, () => this.h.run(c), c.group === 'solid' ? 'solid' : ''); }, open = this.state !== 'off', key = [s.map((e) => e.id + e.t).join(), open, this.body.classList.contains('drawer')].join('|');
    if (t.dataset.key === key) return;
    const same = t.dataset.key?.split('|')[0] === key.split('|')[0], at = [t.scrollLeft, t.scrollTop]; t.dataset.key = key;
    const sheet = (n: string) => { const b = this.tool('sheet', n, () => this.sheet(open ? 'off' : 'half')); b.setAttribute('aria-pressed', String(open)); return b; };
    const kids: Kid[] = s.length ? [this.tool('del', 'Lascia', () => st.select([])), sheet('Misure'), ...(s.some(isClosed) ? [cmd('extrude'), cmd('hole')] : []), ...(s.filter(isOpen).length > 1 ? [cmd('join')] : []), ...ON_SEL.map(cmd), this.tool('erase', 'Cancella', () => st.edit(() => st.remove([...st.sel])))]
      : [(() => { const on = this.body.classList.contains('drawer'), b = this.tool('drawer', 'Cassetto', () => this.drawer(!on)); b.setAttribute('aria-pressed', String(on)); return b; })(), ...HAND.map(cmd), sheet('Volumi')];
    t.replaceChildren(...kids.filter((x): x is HTMLElement => !!x));
    if (same) { t.scrollLeft = at[0]; t.scrollTop = at[1]; } else { t.scrollLeft = 0; t.scrollTop = 0; }
  }

  // ------------------------------------------------------------ striscia del comando e tastierino
  /** Da chiamare quando cambia la richiesta del comando attivo. */
  ask() { const r = this.h.ed.req; this.pad = r?.kind === 'value'; if (r) { this.body.classList.remove('drawer'); if (this.phone && this.state !== 'off' && this.h.mode() === 'draw') this.sheet('off'); } this.strip(); if (this.touch && r?.kind === 'text') $('cmd').focus({ preventScroll: true }); }
  private strip() {
    const r = this.h.ed.req, c = $('cmd') as HTMLInputElement, no = !!r && ['stroke', 'pick', 'select'].includes(r.kind), text = !r || r.kind === 'text';
    if (this.touch) {
      c.inputMode = text ? 'text' : 'none';
      c.hidden = no; if (r && r.kind !== 'text') c.placeholder = r.rel ? '60×40' : r.kind === 'value' ? (r.def ?? 'mm') : r.num ? 'mm' : 'x;y';
      $('enter').textContent = c.value || r?.kind === 'value' || r?.kind === 'text' ? 'OK' : r?.kind === 'select' ? 'Fatto' : 'Fine';
      $('enter').hidden = !!r && !(c.value || r.enter || r.kind === 'select' || r.kind === 'value' || r.kind === 'text' || r.def !== undefined);
      $('esc').textContent = 'Annulla'; $('sep').textContent = r?.rel ? '×' : ';'; ($('sep') as HTMLButtonElement).disabled = r?.kind !== 'point' || (!!r.num && !r.rel); ($('rel') as HTMLButtonElement).disabled = r?.kind !== 'point' || !r.base || !!r.rel;
    } else { c.hidden = false; c.inputMode = 'text'; $('enter').hidden = false; $('enter').textContent = 'Invio'; $('esc').textContent = 'Esc'; }
    $('pad').hidden = !(this.touch && this.pad && !!r && !no && !text);
    this.paint();
  }
  private keypad(cmd: HTMLInputElement) {
    const put = (s: string) => { const a = cmd.selectionStart ?? cmd.value.length, b = cmd.selectionEnd ?? a, foc = document.activeElement === cmd; if (foc) { cmd.setRangeText(s, a, b, 'end'); } else cmd.value += s; this.strip(); };
    const key = (t: string, name = '', go: () => void = () => put(t), id = '') => h('button', { type: 'button', ...(id ? { id } : {}), ...(name ? { 'aria-label': name } : {}), onclick: go }, t);
    const back = key('', 'Cancella una cifra', () => { const a = cmd.selectionStart ?? 0, b = cmd.selectionEnd ?? 0; if (document.activeElement === cmd && (a || b)) cmd.setRangeText('', a === b ? a - 1 : a, b, 'end'); else cmd.value = cmd.value.slice(0, -1); this.strip(); }); back.innerHTML = icon('back');
    const ok = key('', 'Conferma', () => { this.h.enter(); this.strip(); }); ok.innerHTML = icon('ok'); ok.className = 'go';
    $('pad').append(key('7'), key('8'), key('9'), back, key('4'), key('5'), key('6'), key(';', 'Separa X e Y', () => put($('sep').textContent!), 'sep'), key('1'), key('2'), key('3'), key('@', 'Relativo al punto precedente', undefined, 'rel'), key('−', 'Meno', () => put('-')), key('0'), key(',', 'Virgola'), ok);
    // i tasti non tolgono il cursore dal campo
    $('pad').addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') e.preventDefault(); });
  }
}

/** Fuori da claude.ai, se la pagina arriva da un sito, si può installare e usare anche senza internet. */
export function installable(say: BenchHost['say']) {
  if (hosted || !/^https?:$/.test(location.protocol) || self !== top) return;
  document.head.append(h('link', { rel: 'manifest', href: 'app/manifest.webmanifest' }), h('link', { rel: 'apple-touch-icon', href: 'app/icona-180.png' }));
  navigator.serviceWorker?.register('sw.js').catch(() => { /* il sito non offre la versione installabile */ });
  const b = $('inst'), solo = matchMedia('(display-mode:standalone)').matches || (navigator as any).standalone === true; let ev: any = null;
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); ev = e; b.hidden = false; });
  addEventListener('appinstalled', () => { b.hidden = true; });
  // iPhone e iPad non hanno una finestra di installazione: si passa dal menu Condividi
  if (!solo && /iPhone|iPad|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) b.hidden = false;
  b.onclick = () => { if (ev) { ev.prompt(); ev = null; b.hidden = true; } else say('Tocca Condividi nel browser, poi «Aggiungi alla schermata Home».'); };
}
