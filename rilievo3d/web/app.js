// Interfaccia: progetti, scansione, controllo, metro laser, esportazione.
const $ = (s, d = document) => d.querySelector(s), $$ = (s, d = document) => [...d.querySelectorAll(s)];
const pagina = $("#pagina"), finestra = $("#finestra");
let info, catalogo, P = null, R = null, passo = null, visore = null, scelto = null, tempo = null;
let vista = "esterno", confronto = false;

// --- Utilità -----------------------------------------------------------------------------------
function el(nome, attributi = {}, ...figli) {
  const e = document.createElement(nome);
  for (const [k, v] of Object.entries(attributi)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (k === "class") e.className = v; else if (k === "html") e.innerHTML = v; else e.setAttribute(k, v === true ? "" : v);
  }
  e.append(...figli.flat(3).filter((f) => f !== null && f !== undefined && f !== false)); return e;
}
const riempi = (d, ...figli) => d.replaceChildren(...figli.flat(3).filter((f) => f !== null && f !== undefined && f !== false));
async function chiedi(url, metodo = "GET", dati) {
  const o = { method: metodo, headers: { "X-Rilievo": "1" } };
  if (dati instanceof FormData || dati instanceof Blob) o.body = dati; else if (dati !== undefined) { o.body = JSON.stringify(dati); o.headers["Content-Type"] = "application/json"; }
  let r; try { r = await fetch(url, o); } catch { throw new Error("Il programma non risponde: controlla che la finestra di Rilievo3D sia ancora aperta."); }
  const j = r.headers.get("content-type")?.includes("json") ? await r.json() : null;
  if (!r.ok) throw new Error(j?.errore || `Errore ${r.status}`); return j ?? r;
}
function avviso(testo, tipo = "") { const d = el("div", { class: tipo }, testo); $("#avvisi").append(d); setTimeout(() => d.remove(), tipo ? 9000 : 4500); }
const prova = (f) => async (...a) => { try { return await f(...a); } catch (e) { avviso(e.message, "errore"); } };
const occupato = (f) => async (e) => { const b = e.currentTarget; b.disabled = true; try { await f(e); } catch (x) { avviso(x.message, "errore"); } finally { b.disabled = false; } };
const api = (x = "") => `/api/progetti/${P.id}${x}`;
const data = (s) => (s ? new Date(s).toLocaleString("it-IT", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
const peso = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(1).replace(".", ",")} MB` : `${Math.max(1, Math.round(b / 1e3))} kB`);
function chiudiFinestra() { finestra.close(); finestra.replaceChildren(); }
function apriFinestra(titolo, ...corpo) { finestra.replaceChildren(el("div", { class: "corpo" }, el("div", { class: "fila" }, el("h2", {}, titolo), el("button", { class: "fine testo", onclick: chiudiFinestra }, "Chiudi")), ...corpo)); finestra.showModal(); }
function conferma(testo, si, fai) { apriFinestra(testo, el("div", { class: "fila spazio" }, el("button", { class: "primo", onclick: occupato(async () => { await fai(); chiudiFinestra(); }) }, si), el("button", { onclick: chiudiFinestra }, "No, lascia così"))); }

// --- Percorso ------------------------------------------------------------------------------------
let dove_sono = "";
window.addEventListener("hashchange", () => { const h = location.hash.slice(1) || "inizio"; if (h !== dove_sono) prova(vai)(h); });  // tasti avanti e indietro del browser
async function vai(dove) {
  dove_sono = dove;
  clearInterval(tempo); tempo = null; visore?.ferma(); location.hash = dove;
  const [a, id, p] = dove.split("/");
  if (a !== "progetto") { P = R = null; $("#passi").hidden = true; $("#titolo").textContent = ""; return inizio(); }
  P = await chiedi(`/api/progetti/${id}`); passo = p || (P.elaborato ? "controlla" : "scansione");
  if (passo !== "scansione" && !P.elaborato) passo = "scansione";
  $("#titolo").textContent = P.nome; $("#passi").hidden = false;
  $$("#passi button").forEach((b) => { b.toggleAttribute("aria-current", b.dataset.passo === passo); b.disabled = b.dataset.passo !== "scansione" && !P.elaborato; });
  if (passo !== "scansione") R = await chiedi(api("/rilievo"));
  await { scansione, controlla, laser, esporta }[passo]();
}
const passa = prova((p) => vai(`progetto/${P.id}/${p}`));

// --- Inizio ----------------------------------------------------------------------------------------
async function inizio() {
  const elenco = await chiedi("/api/progetti"), nome = el("input", { placeholder: "Es. Bagno padronale, via Roma 12", "aria-label": "Nome del progetto", style: "flex:1;min-width:220px", maxlength: 80 });
  const crea = async () => { const { id } = await chiedi("/api/progetti", "POST", { nome: nome.value }); await vai(`progetto/${id}/scansione`); };
  riempi(pagina, el("div", { class: "foglio" },
    el("h1", {}, "Nuovo rilievo"), el("p", { class: "tenue" }, "Dai un nome alla stanza: poi si passa alla scansione. Tutto resta su questo computer, Internet non serve."),
    el("form", { class: "scheda fila", onsubmit: (e) => { e.preventDefault(); prova(crea)(); } }, nome, el("button", { class: "primo" }, "Crea il progetto")),
    el("div", { class: "spazio" }, el("h2", {}, "I tuoi rilievi")),
    el("div", { class: "scheda" }, elenco.length ? el("ul", { class: "elenco" }, elenco.map((p) => el("li", {},
      el("button", { class: "nome", onclick: prova(() => vai(`progetto/${p.id}`)) }, p.nome), el("span", { class: "tenue piccolo" }, p.elaborato ? `Rilievo del ${data(p.elaborato)}` : p.scansioni ? `${p.scansioni} riprese, da elaborare` : "Vuoto"),
      el("button", { class: "fine testo rischio", onclick: () => conferma(`Eliminare «${p.nome}» con scansioni e disegni?`, "Sì, elimina", async () => { await chiedi(`/api/progetti/${p.id}`, "DELETE"); await inizio(); }) }, "Elimina")))) : el("p", { class: "tenue" }, "Ancora nessuno. Per vedere come funziona, crea un progetto e scegli «Prova senza scanner»."))));
  nome.focus();
}

// --- 1. Scansione --------------------------------------------------------------------------------------
const freccia = (g) => `<svg viewBox="0 0 80 80" aria-hidden="true"><rect x="6" y="6" width="68" height="68" rx="4" fill="#f3f5f7" stroke="#b9c4cd"/><g transform="rotate(${-g} 40 40)"><path d="M40 40 L74 12 L74 68 Z" fill="#14618f" opacity=".16"/><circle cx="40" cy="40" r="9" fill="#0b3954"/><path d="M40 31 a9 9 0 0 1 0 18z" fill="#d9480f"/><path d="M53 40h13m-5-5 5 5-5 5" stroke="#d9480f" stroke-width="2.5" fill="none"/></g></svg>`;
async function scansione() {
  if (P.lavoro.attivo) return attesa();
  const file = el("input", { type: "file", multiple: true, accept: info.formati.join(","), hidden: true, onchange: prova(async () => {
    if (!file.files.length) return; const f = new FormData(); for (const x of file.files) f.append("file", x); avviso("Leggo i file…"); await chiedi(api("/scansioni"), "POST", f); await vai(`progetto/${P.id}/scansione`); }) });
  const riquadro = el("div", { class: "scheda" }), senza = P.scansioni.some((s) => s.rotazione === null), pronte = senza || new Set(P.scansioni.map((s) => s.rotazione)).size >= 4;
  const crea = el("div", { class: "fila spazio" }, el("button", { class: pronte ? "primo" : "", onclick: occupato(creaRilievo) }, pronte ? "Crea il rilievo" : "Crea il rilievo con le riprese già fatte"), el("span", { class: "tenue" }, "Richiede uno o due minuti."));
  riempi(pagina, el("div", { class: "foglio" },
    el("h1", {}, "Scansione della stanza"), P.lavoro.errore ? el("p", { class: "nota errore" }, P.lavoro.errore) : null,
    riquadro,
    pronte ? crea : null,
    el("details", { class: "spazio", open: senza }, el("summary", {}, "File e riprese"), el("div", { class: "due spazio" },
      el("div", { class: "scheda" }, el("h2", {}, "Ho già un file di scansione"), el("p", { class: "tenue piccolo" }, `Da qualsiasi scanner 3D: ${info.formati.map((x) => x.slice(1).toUpperCase()).join(", ")}.`), el("button", { onclick: () => file.click() }, "Scegli i file"), file),
      el("div", { class: "scheda" }, el("h2", {}, "Riprese di questo progetto"),
        P.scansioni.length ? el("ul", { class: "elenco" }, P.scansioni.map((s) => el("li", {}, el("span", {}, s.nome), el("span", { class: "tenue piccolo" }, `${(s.punti / 1e6).toFixed(1).replace(".", ",")} milioni di punti`), el("button", { class: "fine testo rischio", onclick: occupato(async () => { await chiedi(api(`/scansioni/${s.file}`), "DELETE"); await vai(location.hash.slice(1)); }) }, "Togli")))) : el("p", { class: "tenue" }, "Nessuna."),
        senza && P.scansioni.length > 1 ? el("label", { class: "piccolo" }, el("input", { type: "checkbox", checked: P.unione === "automatica", onchange: (e) => prova(chiedi)(api(), "PATCH", { unione: e.target.checked ? "automatica" : "allineate" }) }), " I file non sono allineati fra loro: uniscili tu") : null)), P.scansioni.length && !pronte ? crea : null)));
  let prima = ""; const aggiorna = prova(async () => {
    const s = await chiedi("/api/scanner"), chiave = JSON.stringify([s.avviato, s.collegato, s.messaggio, s.ripresa.attiva, s.ripresa.errore, P.scansioni.length]);
    if (prima && JSON.parse(prima)[3] && !s.ripresa.attiva) { P = await chiedi(api()); prima = "";
      if (!s.ripresa.errore && guidata && new Set(P.scansioni.map((x) => x.rotazione)).size >= 4) { guidata = false; await chiedi("/api/scanner", "POST", { azione: "scollega" }); return creaRilievo(); }
      if (!s.ripresa.errore) return vai(`progetto/${P.id}/scansione`); }
    if (guidata && s.collegato && !s.ripresa.attiva && !s.ripresa.errore && !P.scansioni.length) { await riprendi(0, s); return; }  // appena lo scanner risponde si comincia
    if (chiave !== prima) { prima = chiave; disegnaScanner(riquadro, s); }
    const b = $(".barra i", riquadro); if (b && s.ripresa.attiva) { b.style.width = `${s.ripresa.quota * 100}%`; $("#quanti").textContent = `${(s.ripresa.punti / 1e6).toFixed(2).replace(".", ",")} milioni di punti`; }
    const l = $("#livello"); if (l) l.textContent = s.collegato ? `Inclinazione ${String(s.inclinazione ?? "–").replace(".", ",")}°` : "";
  });
  await aggiorna(); clearInterval(tempo); tempo = setInterval(aggiorna, 700);
}
let guidata = false, durataRipresa = 60;  // guidata: finite le quattro riprese il programma va avanti da solo
async function riprendi(g, s) { await chiedi(api("/riprendi"), "POST", { rotazione: g, secondi: s.prova ? durataRipresa / 8 : durataRipresa, attesa: 4 }); }
function disegnaScanner(dove, s) {
  const collega = (prova_) => occupato(async () => { guidata = true; await chiedi("/api/scanner", "POST", { prova: prova_ }); });
  const fatte = new Set(P.scansioni.map((x) => x.rotazione)), prossima = [0, 90, 180, 270].find((g) => !fatte.has(g)), numero = [0, 90, 180, 270].indexOf(prossima) + 1, r = s.ripresa;
  if (!s.avviato) return riempi(dove,
    el("ol", { class: "passi" }, ["Metti lo scanner al centro della stanza, coricato sul treppiede, con la cupola verso una parete.", "Accendi l'L2 e collegalo al computer con il cavo di rete.", "Chiudi la porta e il coperchio del WC, poi premi il pulsante."].map((t) => el("li", {}, t))),
    el("div", { class: "fila" }, el("button", { class: "primo grande", onclick: collega(null) }, prossima === undefined ? "Riaccendi lo scanner" : numero > 1 ? `Continua la scansione (${numero} di 4)` : "Avvia la scansione"), el("button", { class: "testo", onclick: collega(Math.floor(Math.random() * 60) + 100) }, "Prova senza scanner")));
  const parti = (g, rifatta) => occupato(async () => { guidata = !rifatta; await riprendi(g, s); });
  const durata = el("select", { "aria-label": "Durata", onchange: (e) => { durataRipresa = +e.target.value; } }, [[30, "30 secondi"], [60, "1 minuto (consigliato)"], [120, "2 minuti, più preciso"]].map(([v, t]) => el("option", { value: v, selected: v === durataRipresa }, t)));
  const ora = r.attiva ? el("div", { class: "ora" }, el("h2", {}, `Ripresa ${[0, 90, 180, 270].indexOf(r.rotazione) + 1} di 4`), el("p", {}, "Resta dietro lo scanner o fuori dalla stanza, e non toccarlo."), el("div", { class: "fila" }, el("div", { class: "barra", style: "flex:1" }, el("i", { style: "width:0" })), el("span", { id: "quanti", class: "tenue piccolo" })))
    : !s.collegato ? el("div", { class: "ora" }, el("h2", {}, "Cerco lo scanner…"), el("p", {}, s.messaggio || "Ci vuole qualche secondo."))
    : prossima === undefined ? el("div", { class: "ora" }, el("h2", {}, "Le quattro riprese sono complete"), el("p", {}, "Premi «Crea il rilievo», oppure rifai una ripresa qui sotto."))
    : numero === 1 ? el("div", { class: "ora" }, el("h2", {}, "Lo scanner è pronto"), el("button", { class: "primo grande", onclick: parti(prossima) }, "Fai partire la prima ripresa"))
    : el("div", { class: "ora" }, el("h2", {}, "Gira la testa dello scanner di 90° verso sinistra"), el("p", {}, "Il treppiede deve restare fermo dov'è."), el("button", { class: "primo grande", onclick: parti(prossima) }, `Fatto, continua (${numero} di 4)`));
  riempi(dove, ora,
    s.collegato && s.messaggio ? el("p", { class: "nota" }, s.messaggio) : null, r.errore ? el("p", { class: "nota errore" }, r.errore) : null,
    el("div", { class: "posizioni" }, [0, 90, 180, 270].map((g, i) => el("div", { class: "posizione", "data-stato": r.attiva && r.rotazione === g ? "ora" : fatte.has(g) ? "fatta" : "" , html: freccia(g) }, el("small", { class: "tenue" }, r.attiva && r.rotazione === g ? "In corso" : fatte.has(g) ? "Fatta" : `${i + 1} di 4`),
      fatte.has(g) && !r.attiva && s.collegato ? el("button", { class: "testo", onclick: parti(g, true) }, "Rifai") : null))),
    el("div", { class: "fila" }, r.attiva ? null : el("label", { class: "fila piccolo" }, "Durata di ogni ripresa", durata), el("span", { id: "livello", class: "tenue piccolo" }), el("button", { class: "fine testo", onclick: occupato(async () => { guidata = false; await chiedi("/api/scanner", "POST", { azione: "scollega" }); }) }, "Ferma lo scanner")));
}
async function creaRilievo() { await chiedi(api("/elabora"), "POST", {}); P = await chiedi(api()); await attesa(); }
async function attesa() {
  const barra = el("i", { style: "width:0" }), testo = el("p", { class: "tenue" }, "Inizio…");
  riempi(pagina, el("div", { class: "foglio" }, el("h1", {}, "Creo il rilievo"), el("div", { class: "scheda" }, el("div", { class: "barra" }, barra), el("div", { class: "spazio" }, testo))));
  clearInterval(tempo); const vedi = prova(async () => {
    P = await chiedi(api()); barra.style.width = `${P.lavoro.percento}%`; testo.textContent = P.lavoro.testo;
    if (!P.lavoro.attivo) { clearInterval(tempo); await vai(`progetto/${P.id}/${P.lavoro.errore ? "scansione" : "controlla"}`); }
  }); tempo = setInterval(vedi, 900); await vedi();
}

// --- 2. Controlla ----------------------------------------------------------------------------------------
async function controlla() {
  const sinistra = el("aside", { class: "lato" }), destra = el("aside", { class: "lato destro" }), scena = el("div", { class: "scena" }), disegno = el("div", { class: "disegno", hidden: true }), barra = el("div", { class: "strumenti" });
  const sug = el("div", { class: "suggerimento" }); riempi(pagina, el("div", { class: "lavoro" }, sinistra, el("section", { class: "centro" }, barra, scena, disegno), destra));
  const { Visore } = await import("/web/visore.js");
  if (!visore) { const casa = el("div", { style: "position:absolute;inset:0" }); try { visore = new Visore(casa, { alScegliere: (c) => scegli(c), alMisurare: (m) => avviso(`Distanza: ${m} mm`) }); } catch { scena.append(el("p", { class: "nota errore" }, "Questo browser non riesce a mostrare il 3D: aggiorna Chrome, Edge o Firefox. Piante e sezioni funzionano lo stesso.")); } if (visore) visore.casa = casa; }
  if (visore) { scena.append(visore.casa, sug); visore.info = visore.progetto === P.id ? visore.info : null; visore.progetto = P.id; }
  const nomi = { esterno: "Dall'alto", interno: "Dentro la stanza", alto: "Pianta 3D" }; let viste = [];
  const suggerimenti = { esterno: "Trascina per girare, rotella per avvicinarti, clic su un oggetto per modificarlo", interno: "Trascina per guardarti attorno, W A S D o frecce per camminare", alto: "Rotella per avvicinarti, clic su un oggetto per modificarlo" };
  const mostra = async (v) => { vista = v; const piano = v.startsWith("d"); scena.hidden = piano; scena.style.display = piano ? "none" : ""; disegno.hidden = !piano; disegno.style.display = piano ? "" : "none"; if (piano) await apriDisegno(disegno, +v.slice(1)); else { visore?.guarda(v); sug.textContent = suggerimenti[v]; } strumenti(); };
  const strumenti = () => {
    const tre = !vista.startsWith("d");
    riempi(barra, el("div", { class: "gruppo", role: "group", "aria-label": "Vista" }, Object.entries(nomi).map(([k, n]) => el("button", { "aria-pressed": String(vista === k), onclick: () => mostra(k) }, n))),
      el("select", { "aria-label": "Disegni 2D", onchange: (e) => e.target.value && prova(mostra)(e.target.value) }, el("option", { value: "" }, viste.length ? "Disegni 2D…" : "Preparo…"), viste.map((n, i) => el("option", { value: `d${i}`, selected: vista === `d${i}` }, n))),
      tre && visore ? el("button", { "aria-pressed": String(!!visore.metro), onclick: () => { visore.misuraDistanza(!visore.metro); if (visore.metro) avviso("Clicca due punti per misurare la distanza."); strumenti(); } }, "Misura") : null,
      tre && visore ? el("button", { "aria-pressed": String(confronto), title: "I punti dello scanner sopra il modello: verdi dove coincidono", onclick: prova(async () => { confronto = !confronto; strumenti(); await punti(); }) }, "Punti misurati") : null,
      tre && visore ? el("button", { class: "primo fine", onclick: () => foto(scena) }, "Rendering") : null,
      el("button", { class: tre ? "" : "fine", disabled: !R.annullabile, onclick: prova(async () => { await chiedi(api("/annulla"), "POST", {}); await ricarica(); }) }, "Annulla"));
  };
  const punti = async () => { if (!confronto) return visore.mostraPunti(null); const b = await (await fetch(api("/punti.bin"))).arrayBuffer(), n = b.byteLength / 16; visore.mostraPunti(new Float32Array(b, 0, n * 3), new Float32Array(b, n * 12, n)); };
  const caricaScena = async () => { if (!visore) return; const [i, b] = await Promise.all([chiedi(api("/scena.json")), fetch(api("/scena.bin")).then((r) => r.arrayBuffer())]); visore.carica(i, b); visore.evidenzia(scelto); if (confronto) await punti(); };
  const caricaViste = prova(async () => { viste = await chiedi(api("/viste")); strumenti(); if (vista.startsWith("d")) await apriDisegno(disegno, +vista.slice(1)); });
  ricarica = async () => { R = await chiedi(api("/rilievo")); disegnaElenco(sinistra); disegnaScheda(destra); strumenti(); await caricaScena(); caricaViste(); };
  scegli = (c) => { scelto = c; visore?.evidenzia(c); disegnaElenco(sinistra); disegnaScheda(destra); };
  if (vista.startsWith("d")) vista = "esterno"; if (!R.elementi.some((x) => x.codice === scelto)) scelto = null;
  disegnaElenco(sinistra); disegnaScheda(destra); strumenti(); await caricaScena(); await mostra(vista); caricaViste();
}
let ricarica = async () => {}, scegli = () => {};

function disegnaElenco(d) {
  const riga = (x) => el("li", {}, el("button", { "aria-current": x.codice === scelto, class: x.escluso ? "via" : "", onclick: () => scegli(x.codice) }, el("b", {}, x.codice), x.nome, el("small", {}, `${x.l}×${x.p}`)));
  const el_ = R.elementi.filter((x) => !x.serramento), ap = R.elementi.filter((x) => x.serramento);
  riempi(d, el("div", { class: "fila" }, el("h2", {}, "Trovato nella stanza")), R.avvisi.length ? el("details", {}, el("summary", { class: "nota" }, `${R.avvisi.length} ${R.avvisi.length === 1 ? "avviso" : "avvisi"} da leggere`), R.avvisi.map((a) => el("p", { class: "nota" }, a))) : null,
    el("p", { class: "tenue piccolo" }, `${String(R.area).replace(".", ",")} m², altezza ${R.altezza} mm`),
    el("ul", { class: "voci" }, el_.map(riga)), el("button", { class: "testo", onclick: () => apriCatalogo(async (m) => { const { codice } = await chiedi(api("/elementi"), "POST", { modello: m }); scelto = codice; await ricarica(); }) }, "+ Aggiungi dal catalogo"),
    el("h3", {}, "Porte, finestre"), el("ul", { class: "voci" }, ap.map(riga)),
    el("h3", {}, "Finiture della stanza"), ["pavimento", "pareti", "rivestimento", "soffitto"].map((k) => el("div", { class: "campi", style: "margin-bottom:7px" }, el("label", { style: "grid-column:1/-1" }, k[0].toUpperCase() + k.slice(1), el("select", { onchange: prova(async (e) => { await chiedi(api("/finiture"), "POST", { [k]: e.target.value }); await ricarica(); }) }, Object.entries(info.superfici[k]).map(([v, n]) => el("option", { value: v, selected: R.finiture[k] === v }, n)))))),
    el("div", { class: "campi" }, el("label", { for: "hr" }, "Altezza rivestimento", el("small", {}, "0 = solo pittura")), el("input", { id: "hr", type: "number", min: 0, step: 10, value: R.finiture.altezza_rivestimento, onchange: prova(async (e) => { await chiedi(api("/finiture"), "POST", { altezza_rivestimento: e.target.value || 0 }); await ricarica(); }) })));
}
function disegnaScheda(d) {
  const x = R.elementi.find((q) => q.codice === scelto);
  if (!x) return riempi(d, el("h2", {}, "Misure e materiali"), el("p", { class: "tenue" }, "Clicca un oggetto nel disegno 3D o nell'elenco per vederne le misure, correggerlo o cambiarne il materiale."), el("h3", {}, "Pareti"), el("table", {}, R.pareti.map((w) => el("tr", {}, el("td", {}, w.codice), el("td", { class: "n" }, `${w.lunghezza} mm`)))));
  const cambia = (dati) => prova(async () => { await chiedi(api(`/elementi/${x.codice}`), "PATCH", dati); await ricarica(); })();
  const campo = (k, nome) => { const sd = x.incertezza[k], nota = x.stimate.includes(k) ? "non vista dallo scanner: verifica" : x.nominali.includes(k) ? "misura di commercio" : sd ? `entro ± ${Math.max(1, Math.round(2 * sd))} mm` : ""; const i = el("input", { id: `c_${k}`, type: "number", step: 1, value: x[k], onchange: (e) => cambia({ [k]: e.target.value }) }); return [el("label", { for: `c_${k}` }, nome, nota ? el("small", {}, nota) : null), i]; };
  riempi(d, el("h2", {}, x.nome), el("p", { class: "tenue piccolo" }, `${x.codice}${x.parete ? `, parete ${x.parete}` : ""}${x.aggiunto ? ", aggiunto a mano" : ""}. Misure in millimetri.`),
    el("div", { class: "campi" }, campo("l", "Larghezza"), campo("p", x.serramento ? "Spessore" : "Sporgenza"), campo("z0", "Da terra, sotto"), campo("z1", "Da terra, sopra"), x.sinistra !== null ? campo("sinistra", "Distanza da sinistra") : [campo("x", "Posizione X"), campo("y", "Posizione Y"), campo("rotazione", "Rotazione, gradi")].flat()),
    Object.entries(x.scelte).length ? el("h3", {}, "Tipo") : null, Object.entries(x.scelte).map(([k, v]) => el("div", { class: "campi", style: "margin-bottom:6px" }, el("label", { style: "grid-column:1/-1" }, k[0].toUpperCase() + k.slice(1).replaceAll("_", " "), el("select", { onchange: (e) => cambia({ opzioni: { [k]: e.target.value } }) }, v.map((o) => el("option", { value: o, selected: String(x.opzioni[k] ?? v[0]) === String(o) }, String(o).replaceAll("_", " ").replace("true", "sì").replace("false", "no"))))))),
    x.finiture.length ? el("h3", {}, "Materiali") : null, x.finiture.map((f) => el("div", { style: "margin-bottom:9px" }, el("div", { class: "piccolo" }, f.parte.startsWith("personale") ? "Materiale" : f.parte[0].toUpperCase() + f.parte.slice(1).replaceAll("_", " ")), el("div", { class: "colori" }, f.scelte.map((m) => el("button", { title: info.materiali[m]?.nome || m, "aria-label": info.materiali[m]?.nome || m, "aria-pressed": String(m === f.attuale), style: `background:${info.materiali[m]?.colore}`, onclick: () => cambia({ finiture: { [f.parte]: m } }) }))))),
    el("div", { class: "spazio" }, el("button", { onclick: () => apriCatalogo((m) => cambia({ modello: m }), x) }, "Sostituisci con un altro modello"),
      el("div", { class: "fila", style: "margin-top:8px" }, el("button", { onclick: () => cambia({ escluso: !x.escluso }) }, x.escluso ? "Rimetti nei disegni" : "Togli dai disegni"), x.aggiunto ? el("button", { class: "rischio", onclick: prova(async () => { await chiedi(api(`/elementi/${x.codice}`), "DELETE"); scelto = null; await ricarica(); }) }, "Elimina") : null)));
}
async function apriDisegno(d, n) {
  const testo = await (await fetch(api(`/viste/${n}.svg`))).text(), foglio = el("div", { html: testo }); riempi(d, foglio); const svg = $("svg", foglio), vb = svg.viewBox.baseVal, w = d.clientWidth, h = d.clientHeight, k = Math.min(w / vb.width, h / vb.height) * 0.97;
  foglio.style.width = `${vb.width * k}px`; foglio.style.height = `${vb.height * k}px`; let z = 1, x = (w - vb.width * k) / 2, y = (h - vb.height * k) / 2, giu = null; const metti = () => (foglio.style.transform = `translate(${x}px,${y}px) scale(${z})`); metti();
  d.onwheel = (e) => { e.preventDefault(); const q = d.getBoundingClientRect(), f = Math.exp(-e.deltaY * 0.0015), nz = Math.min(20, Math.max(0.5, z * f)), px = e.clientX - q.left, py = e.clientY - q.top; x = px - ((px - x) * nz) / z; y = py - ((py - y) * nz) / z; z = nz; metti(); };
  d.onpointerdown = (e) => { giu = [e.clientX - x, e.clientY - y]; d.setPointerCapture(e.pointerId); }; d.onpointermove = (e) => { if (giu) { x = e.clientX - giu[0]; y = e.clientY - giu[1]; metti(); } }; d.onpointerup = () => (giu = null);
}
function foto(scena) {
  const barra = el("i", { style: "width:0" }), testo = el("span", { class: "piccolo", style: "white-space:nowrap" }, "Preparo la luce…"); $(".velo", scena)?.remove();
  const salva = el("button", { class: "primo", onclick: occupato(async () => { const b = await visore.immagine(), { percorso } = await chiedi(api("/immagini"), "POST", b); const a = el("a", { href: URL.createObjectURL(b), download: `${P.nome}.png` }); a.click(); avviso(`Salvata anche in ${percorso}`); }) }, "Salva PNG");
  const velo = el("div", { class: "velo" }, testo, el("div", { class: "barra" }, barra), salva, el("button", { onclick: () => visore.ferma() }, "Esci")); scena.append(velo);
  setTimeout(() => visore.fotorealistico({ campioni: 500, avanza: (n, tot) => { if (n < 0) return velo.remove(); barra.style.width = `${(100 * n) / tot}%`; testo.textContent = n >= tot ? "Pronta" : `${Math.round((100 * n) / tot)}% - migliora da sola`; } }), 60);
}
async function apriCatalogo(scegliModello, attuale) {
  catalogo = await chiedi("/api/catalogo"); const griglia = el("div"), cerca = el("input", { type: "search", placeholder: "Cerca: lavabo, radiatore, divano…", "aria-label": "Cerca nel catalogo", style: "flex:1", oninput: () => mostra() });
  const mostra = () => { const q = cerca.value.toLowerCase(), f = new Map(); for (const m of catalogo) if (!q || `${m.nome} ${m.famiglia}`.toLowerCase().includes(q)) { if (!f.has(m.famiglia)) f.set(m.famiglia, []); f.get(m.famiglia).push(m); }
    const prima = catalogo.find((m) => m.id === attuale?.modello)?.famiglia, ordine = [...f].sort((a, b) => (b[0] === prima) - (a[0] === prima) || (b[0] === "Personali") - (a[0] === "Personali"));
    griglia.replaceChildren(...(ordine.length ? ordine.map(([n, v]) => el("section", {}, el("h3", {}, n), el("div", { class: "catalogo" }, v.map((m) => el("button", { onclick: occupato(async () => { chiudiFinestra(); await scegliModello(m.id); }) }, el("img", { src: `/api/catalogo/${m.id}/miniatura`, alt: "", loading: "lazy" }), m.nome))))) : [el("p", { class: "tenue spazio" }, "Nessun modello con questo nome.")])); };
  apriFinestra("Catalogo", el("div", { class: "fila" }, cerca, el("button", { onclick: () => importaModello(scegliModello, attuale) }, "Importa un tuo modello")), griglia); mostra(); cerca.focus();
}
function importaModello(scegliModello, attuale) {
  const file = el("input", { type: "file", name: "file", required: true, accept: ".obj,.stl,.ply,.glb,.gltf,.off,.dxf,.dwg", "aria-label": "File 3D" });
  const sel = (n, v) => el("select", { name: n }, v.map(([a, b]) => el("option", { value: a }, b)));
  const f = el("form", { onsubmit: (e) => { e.preventDefault(); prova(async () => { const m = await chiedi("/api/catalogo", "POST", new FormData(f)); avviso(`«${m.nome}» aggiunto: ${m.l} × ${m.p} × ${m.h} mm`); chiudiFinestra(); await apriCatalogo(scegliModello, attuale); })(); } },
    el("p", { class: "tenue" }, "File 3D dei produttori o disegnati da te: OBJ, STL, PLY, GLB, DXF o DWG con superfici. Resta nel catalogo per tutti i rilievi."), file,
    el("div", { class: "campi spazio", style: "grid-template-columns:1fr 260px;max-width:560px" }, el("label", {}, "Nome"), el("input", { name: "nome", style: "text-align:left", placeholder: "Come il file" }), el("label", {}, "Unità del file"), sel("unita", [["", "Riconosci da sola"], ["mm", "Millimetri"], ["cm", "Centimetri"], ["m", "Metri"], ["pollici", "Pollici"]]), el("label", {}, "Asse verticale del file"), sel("su", [["", "Riconosci dal formato"], ["z", "Z"], ["y", "Y"]]), el("label", {}, "Gira, per avere il retro contro il muro"), sel("giro", [["0", "No"], ["90", "90°"], ["180", "180°"], ["270", "270°"]]), el("label", {}, "Altezza da terra, mm"), el("input", { name: "z0", type: "number", value: 0 }), el("label", {}, "Misure fisse: è un prodotto preciso"), el("input", { type: "checkbox", name: "fisso", value: "1", style: "width:20px;justify-self:end" })),
    el("div", { class: "fila spazio" }, el("button", { class: "primo" }, "Aggiungi al catalogo"), el("button", { type: "button", onclick: prova(() => apriCatalogo(scegliModello, attuale)) }, "Torna al catalogo")));
  $$(".campi select", f).forEach((s) => (s.style.gridColumn = "auto")); apriFinestra("Importa un modello", f);
}

// --- 3. Metro laser -------------------------------------------------------------------------------------------
async function laser() {
  const a = R.aggancio, corpo = el("tbody"), primi = R.misure.filter((m) => m.genere === "corda" || m.genere === "altezza"), altri = R.misure.filter((m) => !primi.includes(m));
  const riga = (m) => { const s = a?.scarti?.[m.codice], p = a?.prima?.[m.codice]; return el("tr", {}, el("td", {}, el("b", {}, m.codice)), el("td", {}, m.descrizione), el("td", { class: "n" }, `${m.valore}`), el("td", { class: "n" }, el("input", { type: "number", step: "0.1", "data-m": m.codice, value: m.letta ?? "", "aria-label": `Lettura ${m.codice}` })), el("td", { class: "n" }, p === undefined ? "" : `${p > 0 ? "+" : ""}${String(p).replace(".", ",")}`), el("td", {}, s === undefined ? "" : a.sospette.includes(m.codice) ? "Da rimisurare" : "Corretta")); };
  corpo.append(...primi.map(riga), el("tr", {}, el("td", { colspan: 6, class: "tenue" }, "Facoltative: pareti, porte e finestre")), ...altri.map(riga));
  riempi(pagina, el("div", { class: "foglio" }, el("h1", {}, "Verifica con il metro laser"),
    el("p", {}, "Bastano le prime tre misure. Scrivi quello che legge il metro: il programma capisce di quanto sbaglia lo scanner e corregge tutta la stanza, non solo quella misura."),
    a?.sospette?.length ? el("p", { class: "nota" }, `${a.sospette.join(", ")} non va d'accordo con le altre letture: rimisura, facendo attenzione al battiscopa e a tenere il metro in bolla.`) : a ? el("p", { class: "nota bene" }, `Stanza corretta sulle letture. Lo scanner sbagliava di ${String(Math.abs(a.comune)).replace(".", ",")} mm su ogni distanza.`) : null,
    el("div", { class: "scheda" }, el("table", {}, el("thead", {}, el("tr", {}, ["", "Dove misurare", "Disegno, mm", "Metro laser, mm", "Era diversa di", ""].map((t) => el("th", {}, t)))), corpo)),
    el("div", { class: "fila spazio" }, el("button", { class: "primo", onclick: occupato(async () => { const d = {}; for (const i of $$("input[data-m]", corpo)) if (i.value) d[i.dataset.m] = i.value; await chiedi(api("/laser"), "POST", d); avviso("Stanza corretta."); await vai(`progetto/${P.id}/laser`); }) }, "Correggi la stanza"), el("button", { onclick: () => passa("esporta") }, "Continua"))));
}

// --- 4. Esporta ---------------------------------------------------------------------------------------------------
async function esporta() {
  const scelte = [["dwg2d", "Pianta, sezioni e abaco quotati (DWG)", "Tutto in scala 1:1 in millimetri, con le misure da verificare", 1], ["dwg3d", "Modello 3D (DWG)", "Un blocco per ogni oggetto, un layer per materiale", 1], ["dxf", "Anche in DXF", "Per i programmi che non leggono i DWG", 0], ["csv", "Tabella delle misure (Excel)", "", 1], ["glb", "Modello 3D con materiali (GLB)", "Per SketchUp, Blender e visualizzatori", 0]];
  const d = P.disegno || {}, quote = el("input", { value: (d.quote || [1100]).join(", "), "aria-label": "Altezze di taglio" }), muri = el("input", { type: "number", value: d.muri || 120, "aria-label": "Spessore muri" }), esito = el("div");
  riempi(pagina, el("div", { class: "foglio" }, el("h1", {}, "Esporta i disegni"), el("div", { class: "due" },
    el("div", { class: "scheda" }, el("h2", {}, "Che cosa ti serve"), scelte.map(([k, n, s, si]) => el("label", { class: "fila", style: "align-items:flex-start;margin-bottom:10px;flex-wrap:nowrap" }, el("input", { type: "checkbox", value: k, checked: !!si, style: "margin-top:4px" }), el("span", {}, n, s ? el("small", { class: "tenue", style: "display:block" }, s) : null)))),
    el("div", { class: "scheda" }, el("h2", {}, "Impostazioni"), el("div", { class: "campi", style: "grid-template-columns:1fr 130px" }, el("label", {}, "Altezze di taglio delle piante, mm", el("small", {}, "Più valori separati da virgola")), quote, el("label", {}, "Spessore dei muri, mm", el("small", {}, "Lo scanner vede solo la faccia interna")), muri))),
    el("div", { class: "fila spazio" }, el("button", { class: "primo", onclick: occupato(async () => {
      await chiedi(api(), "PATCH", { disegno: { quote: quote.value.split(/[,; ]+/).filter(Boolean).map(Number).filter((x) => x > 0), muri: +muri.value || 120 } }); P = await chiedi(api());
      esito.replaceChildren(el("p", { class: "tenue spazio" }, "Preparo i file, ci vuole circa mezzo minuto…"));
      try { const f = await chiedi(api("/esporta"), "POST", { che: $$("input[type=checkbox]:checked").map((x) => x.value) }); esito.replaceChildren(el("div", { class: "scheda spazio" }, el("h2", {}, "File pronti"), f.filter((x) => x.nota).map((x) => el("p", { class: "nota" }, x.nota)), el("ul", { class: "elenco" }, f.filter((x) => x.file).map((x) => el("li", {}, el("span", {}, x.descrizione, el("small", { class: "tenue", style: "display:block" }, x.file)), el("span", { class: "tenue piccolo fine" }, peso(x.dimensione)), el("a", { href: api(`/disegni/${x.file}`), download: x.file }, "Scarica")))), el("p", { class: "tenue piccolo" }, `Sono già salvati in ${P.cartella}`))); } catch (e) { esito.replaceChildren(); throw e; }
    }) }, "Crea i file")), esito));
}

// --- Avvio -----------------------------------------------------------------------------------------------------------
$(".marchio").addEventListener("click", prova(() => vai("inizio")));
$$("#passi button").forEach((b) => b.addEventListener("click", () => passa(b.dataset.passo)));
finestra.addEventListener("click", (e) => { if (e.target === finestra) chiudiFinestra(); });
setInterval(() => fetch("/api/vivo").catch(() => {}), 4000);  // finché la finestra è aperta il programma resta acceso
addEventListener("pagehide", () => { fetch("/api/vivo?chiudo", { headers: { "X-Rilievo": "1" }, keepalive: true }).catch(() => {}); });
prova(async () => { info = await chiedi("/api/info"); try { await vai(location.hash.slice(1) || "inizio"); } catch { await vai("inizio"); } })();
