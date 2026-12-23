import type { Doc, Layer, PrintSettings } from './types.ts';

const START = `G21 ; millimetri
G90 ; coordinate assolute
M82 ; estrusore assoluto durante l'avvio
M140 S{bed} ; scalda il piatto
M104 S{nozzle} ; scalda l'ugello
M190 S{bed} ; attende il piatto
M109 S{nozzle} ; attende l'ugello
G28 ; azzera gli assi`;

const PRIME = `
G92 E0
G1 Z2.0 F3000
G1 X{px1} Y{py1} Z0.28 F5000 ; linea di spurgo
G1 X{px1} Y{py2} Z0.28 F1500 E{e1}
G1 X{px2} Y{py2} Z0.28 F5000
G1 X{px2} Y{py1} Z0.28 F1500 E{e2}
G92 E0
G1 Z2.0 F3000`;

const END = `G91 ; coordinate relative
G1 E-2 F2700
G1 Z5 F3000 ; solleva l'ugello
G90 ; coordinate assolute
G1 X{parkx} Y{parky} F6000 ; porta avanti il pezzo
M106 S0
M104 S0
M140 S0
M84 ; spegne i motori`;

type Machine = Pick<PrintSettings, 'bedX' | 'bedY' | 'bedZ' | 'originCenter' | 'nozzle' | 'filamentD' | 'retract' | 'retractSpeed' | 'accel' | 'startCode' | 'endCode'>;
const fdm = (x: number, y: number, z: number, more: Partial<Machine> = {}): Machine => ({
  bedX: x, bedY: y, bedZ: z, originCenter: false, nozzle: 0.4, filamentD: 1.75, retract: 5, retractSpeed: 45, accel: 500, startCode: START + PRIME, endCode: END, ...more,
});

export const PRINTERS: Record<string, { name: string; m: Machine }> = {
  generic: { name: 'Generica 220 × 220 (Marlin)', m: fdm(220, 220, 250) },
  ender3: { name: 'Creality Ender 3 / Ender 3 Pro', m: fdm(220, 220, 250) },
  ender3v2: { name: 'Creality Ender 3 V2 / S1', m: fdm(220, 220, 250, { retract: 3 }) },
  cr10: { name: 'Creality CR-10', m: fdm(300, 300, 400) },
  mk3: {
    name: 'Prusa i3 MK3S', m: fdm(250, 210, 210, {
      retract: 0.8, retractSpeed: 35, accel: 1000,
      startCode: START.replace('G28 ; azzera gli assi', 'G28 W ; azzera gli assi\nG80 ; livellamento del piatto') + `
G1 Z0.2 F720
G1 Y-3 F1000 ; si sposta fuori dall'area di stampa
G92 E0
G1 X60 E9 F1000 ; linea di spurgo
G1 X100 E12.5 F1000
G92 E0
G1 Z2.0 F3000`,
    }),
  },
  mini: { name: 'Prusa MINI', m: fdm(180, 180, 180, { retract: 3.2, retractSpeed: 70, accel: 1000, startCode: START + '\nG29 ; livellamento del piatto' + PRIME }) },
  kobra: { name: 'Anycubic Kobra', m: fdm(220, 220, 250, { retract: 2.5, startCode: START + '\nG29 ; livellamento del piatto' + PRIME }) },
};

export const MATERIALS: Record<string, { name: string; m: Pick<PrintSettings, 'tempNozzle' | 'tempBed' | 'fan' | 'density' | 'priceKg' | 'minLayerTime'> }> = {
  pla: { name: 'PLA', m: { tempNozzle: 205, tempBed: 60, fan: 100, density: 1.24, priceKg: 22, minLayerTime: 8 } },
  petg: { name: 'PETG', m: { tempNozzle: 235, tempBed: 80, fan: 50, density: 1.27, priceKg: 24, minLayerTime: 10 } },
  tpu: { name: 'TPU (flessibile)', m: { tempNozzle: 225, tempBed: 50, fan: 60, density: 1.21, priceKg: 32, minLayerTime: 10 } },
  abs: { name: 'ABS', m: { tempNozzle: 245, tempBed: 100, fan: 0, density: 1.04, priceKg: 22, minLayerTime: 10 } },
};

export const QUALITY: Record<string, { name: string; layerH: number; firstLayerH: number }> = {
  fine: { name: 'Fine, 0,12 mm', layerH: 0.12, firstLayerH: 0.2 },
  std: { name: 'Normale, 0,20 mm', layerH: 0.2, firstLayerH: 0.24 },
  draft: { name: 'Veloce, 0,28 mm', layerH: 0.28, firstLayerH: 0.28 },
};

export const defaultPrint = (): PrintSettings => ({
  printer: 'generic', ...PRINTERS.generic.m, lineW: 0.45, material: 'pla', ...MATERIALS.pla.m, flow: 100,
  layerH: 0.2, firstLayerH: 0.24, walls: 3, topLayers: 5, bottomLayers: 4, infill: 20, pattern: 'grid',
  adhesion: 'skirt', brimW: 5, supports: false, supportAngle: 50,
  speedPrint: 50, speedOuter: 30, speedFirst: 20, speedTravel: 130, zhop: 0, center: true, color: '#f2b705',
});

export const baseLayer = (): Layer => ({ id: 0, name: 'Disegno', color: '#14181f', on: true, lock: false });
export const newDoc = (): Doc => ({ name: 'Pezzo senza nome', nextId: 1, ents: [], feats: [], layers: [baseLayer()], cur: 0, print: defaultPrint() });
