// Mette un PNG da 512 punti dentro un file .ico, in più misure (Windows accetta PNG nelle icone da Vista in poi).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const [da, a] = process.argv.slice(2), t = mkdtempSync(join(tmpdir(), 'ico-')), misure = [16, 24, 32, 48, 64, 256];
execFileSync('python3', ['-I', '-c', `import sys\nfrom PIL import Image\ni=Image.open(sys.argv[1]).convert('RGBA')\nfor m in ${JSON.stringify(misure)}: i.resize((m,m),Image.LANCZOS).save(sys.argv[2]+'/'+str(m)+'.png')`, da, t]);
const png = misure.map((m) => readFileSync(join(t, `${m}.png`)));
const testa = Buffer.alloc(6 + 16 * png.length);
testa.writeUInt16LE(1, 2); testa.writeUInt16LE(png.length, 4);
let dove = testa.length;
png.forEach((p, i) => {
  const o = 6 + 16 * i, m = misure[i] % 256;
  testa.writeUInt8(m, o); testa.writeUInt8(m, o + 1); testa.writeUInt16LE(1, o + 4); testa.writeUInt16LE(32, o + 6); testa.writeUInt32LE(p.length, o + 8); testa.writeUInt32LE(dove, o + 12);
  dove += p.length;
});
writeFileSync(a, Buffer.concat([testa, ...png]));
