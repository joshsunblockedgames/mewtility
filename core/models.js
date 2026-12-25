// The keyboards mewtility knows, by the ID each one reports. All of them share one layout (layout.js) and
// one language (protocol.js) so far. A keyboard with another layout or language needs its own files, and
// the parts that import those two have to choose by model.
// native/src/models.rs is generated from this list by scripts/fixtures.mjs.
export const MODELS = [
  { id: '11000000000f', maker: 'AULA', name: 'HERO 68 MINI', supported: true },
  // Close relatives. They connect, because their keys and language are the same, but nobody has checked them.
  { id: '110000000003', maker: 'AULA', name: 'HERO 68 HE' },
  { id: '110000000014', maker: 'AULA', name: 'HERO 68 AIR' },
  { id: '110000000015', maker: 'AULA', name: 'WIN 68 HE Ultra' },
  { id: '11000000001a', maker: 'AULA', name: 'HERO 68 HE NEO' },
  { id: '120000000001', maker: 'AULA', name: 'HERO 68 HE wireless' },
  { id: '140000000003', maker: 'AULA', name: 'HERO 68 HE wireless' },
];
export const modelName = id => MODELS.find(m => m.id === id)?.name;
/** What the app and its documents list as supported. */
export const SUPPORTED = MODELS.filter(m => m.supported).map(m => `${m.maker} ${m.name}`);
