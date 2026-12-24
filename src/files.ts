export interface OutFile { name: string; data: string | Uint8Array<ArrayBuffer> }
const bytes = (d: OutFile['data']) => (typeof d === 'string' ? new TextEncoder().encode(d) : d);

const crcT = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
export const crc32 = (b: Uint8Array) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = crcT[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/** Archivio ZIP compresso (deflate). */
export async function zip(files: OutFile[]): Promise<Blob> {
  const parts: BlobPart[] = [], dir: BlobPart[] = [];
  let off = 0, dirSize = 0;
  const now = new Date(), time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const f of files) {
    const raw = bytes(f.data), name = new TextEncoder().encode(f.name), crc = crc32(raw);
    const z = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    const head = (central: boolean) => {
      const d = new DataView(new ArrayBuffer(central ? 46 : 30));
      let o = 0; const w2 = (n: number) => { d.setUint16(o, n, true); o += 2; }, w4 = (n: number) => { d.setUint32(o, n, true); o += 4; };
      w4(central ? 0x02014b50 : 0x04034b50); if (central) w2(20);
      w2(20); w2(0x0800); w2(8); w2(time); w2(date); w4(crc); w4(z.length); w4(raw.length); w2(name.length); w2(0);
      if (central) { w2(0); w2(0); w2(0); w4(0); w4(off); }
      return d.buffer as ArrayBuffer;
    };
    parts.push(head(false), name, z); dir.push(head(true), name);
    dirSize += 46 + name.length; off += 30 + name.length + z.length;
  }
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, dirSize, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...dir, e.buffer as ArrayBuffer], { type: 'application/zip' });
}

type Downloads = { save(r: { filename: string; data: Blob }): Promise<unknown> };
const claude = (globalThis as any).claude as { use?(n: string): Promise<unknown> } | undefined;
/** Dentro una pagina ospitata i download diretti sono bloccati: si passa dal servizio della pagina, con un unico ZIP. */
export const hosted = !!claude?.use;
/** Un servizio della pagina che ospita il programma, oppure null se non c'è. */
export const useClaude = (n: string): Promise<unknown> => (hosted ? claude!.use!(n).catch(() => null) : Promise.resolve(null));
const service = hosted ? (useClaude('downloads') as Promise<Downloads | null>) : null;

const direct = (name: string, data: Blob) => { const a = document.createElement('a'), u = URL.createObjectURL(data); a.href = u; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); };

/** Salva i file e restituisce i nomi effettivamente proposti, oppure null se l'utente ha rifiutato. */
export async function saveFiles(base: string, files: OutFile[]): Promise<string[] | null> {
  if (service) {
    const s = await service;
    if (!s) throw new Error('Da questa pagina non è possibile salvare file. Apri il programma dal file Visualizzatore3D.html.');
    try { await s.save({ filename: base + '.zip', data: await zip(files) }); return [base + '.zip']; } catch (e: any) {
      if (e?.code === 'declined') return null;
      if (e?.code === 'rate_limited') throw new Error('C\'è già una richiesta di salvataggio aperta. Aspetta qualche secondo e riprova.');
      throw new Error('Il salvataggio non è riuscito. Riprova, oppure usa il file Visualizzatore3D.html sul computer.');
    }
  }
  // sui telefoni il browser tiene solo il primo di più download: si fa un archivio
  if (files.length > 1 && matchMedia('(pointer:coarse)').matches) { direct(base + '.zip', await zip(files)); return [base + '.zip']; }
  for (const f of files) { direct(f.name, new Blob([bytes(f.data)], { type: 'application/octet-stream' })); await new Promise((r) => setTimeout(r, 250)); }
  return files.map((f) => f.name);
}

export const fileBase = (n: string) => n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 60) || 'pezzo';
