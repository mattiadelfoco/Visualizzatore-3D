import qrcode from 'qrcode-generator';
import { useMemo } from 'react';

/** Codice da inquadrare con la fotocamera del telefono. Sempre scuro su bianco: al contrario molti telefoni non lo leggono. */
export function CodiceQr({ testo, nome }: { testo: string; nome: string }) {
  const { n, d } = useMemo(() => {
    const q = qrcode(0, 'M');
    q.addData(testo);
    q.make();
    const n = q.getModuleCount();
    let d = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + 3} ${y + 3}h1v1h-1z`;
    return { n: n + 6, d };
  }, [testo]);
  return <svg className="qr" viewBox={`0 0 ${n} ${n}`} role="img" aria-label={nome} shapeRendering="crispEdges"><rect width={n} height={n} fill="#fff" /><path d={d} fill="#000" /></svg>;
}
