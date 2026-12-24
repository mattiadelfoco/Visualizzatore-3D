export interface V { x: number; y: number }
/** Vertice di polilinea: `b` è il bulge (tan di un quarto dell'angolo) del tratto che PARTE da questo vertice. */
export interface PV extends V { b?: number }

type Shape =
  | { id: number; t: 'line'; a: V; b: V }
  | { id: number; t: 'poly'; pts: PV[]; closed: boolean }
  | { id: number; t: 'circle'; c: V; r: number }
  | { id: number; t: 'arc'; c: V; r: number; a0: number; a1: number }
  | { id: number; t: 'ellipse'; c: V; rx: number; ry: number; rot: number; a0?: number; a1?: number }
  | { id: number; t: 'text'; p: V; h: number; rot: number; s: string; mir?: boolean }
  | { id: number; t: 'dim'; a: V; b: V; off: number; axis?: 'h' | 'v' }
  | { id: number; t: 'rdim'; c: V; r: number; ang: number; dia: boolean };
/** Un oggetto del disegno; `lay` è il suo livello. Un'ellisse con a0 e a1 è un arco di ellisse (angoli parametrici, antiorario). */
export type Entity = Shape & { lay?: number };

/** Entità senza id: quello che i comandi producono prima di inserirla nel disegno. */
export type NewEntity = Entity extends infer E ? (E extends Entity ? Omit<E, 'id'> : never) : never;

/** Livello del disegno. Quello con id 0 esiste sempre. Un livello spento non si vede e i suoi volumi non entrano nel pezzo. */
export interface Layer { id: number; name: string; color: string; on: boolean; lock: boolean }

export interface Edge { type: 'none' | 'chamfer' | 'round'; size: number; where: 'top' | 'bottom' | 'both' }

export interface Feature {
  id: number;
  ent: number;
  kind: 'extrude' | 'sphere' | 'dome' | 'revolve';
  op: 'add' | 'cut';
  /** Quota di partenza in mm. */
  z: number;
  h: number;
  /** Solo per i fori: attraversa tutto il pezzo. */
  through: boolean;
  /** Scala della sommità in percentuale: 100 = pareti dritte, 0 = punta. */
  top: number;
  twist: number;
  edge: Edge;
  axis?: [V, V];
  /** Vista su cui è disegnato il contorno. Assente = dall'alto; 'front': x e quota, spessore lungo Y; 'side': y e quota, spessore lungo X. */
  plane?: Plane;
  name?: string;
}
export type Plane = 'front' | 'side';

export interface PrintSettings {
  printer: string;
  bedX: number; bedY: number; bedZ: number;
  originCenter: boolean;
  nozzle: number;
  filamentD: number;
  lineW: number;
  material: string;
  tempNozzle: number; tempBed: number; fan: number;
  density: number; priceKg: number; flow: number;
  layerH: number; firstLayerH: number;
  walls: number; topLayers: number; bottomLayers: number;
  infill: number; pattern: 'grid' | 'lines' | 'triangles';
  adhesion: 'skirt' | 'brim' | 'none'; brimW: number;
  supports: boolean; supportAngle: number;
  speedPrint: number; speedOuter: number; speedFirst: number; speedTravel: number;
  accel: number; minLayerTime: number;
  retract: number; retractSpeed: number; zhop: number;
  center: boolean;
  /** Colore del filamento, solo per l'aspetto a schermo. */
  color: string;
  startCode: string; endCode: string;
}

export interface Doc {
  name: string;
  nextId: number;
  ents: Entity[];
  feats: Feature[];
  layers: Layer[];
  /** Livello attivo: riceve gli oggetti nuovi. */
  cur: number;
  print: PrintSettings;
}
