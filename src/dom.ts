export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
export type Kid = Node | string | null | false | undefined;
/** Crea un elemento; il testo passa sempre come nodo di testo, mai come HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, at: Record<string, any> = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, x] of Object.entries(at)) {
    if (x === undefined || x === false || x === null) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), x); else if (k === 'svg') e.innerHTML = x; else if (k === 'c') e.style.setProperty('--c', x); else if (k in e && k !== 'list' && typeof x !== 'string') (e as any)[k] = x; else e.setAttribute(k, x === true ? '' : String(x));
  }
  e.append(...kids.filter((x): x is Node | string => !!x));
  return e;
}
