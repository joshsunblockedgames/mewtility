// Per-key colours of the nine Wootility presets, measured key by key from the
// Wooting 80HE demo at wootility.io (v5.4.3) and mapped onto the 68-key layout.
// Order matches KEYS in layout.js.
const T = {
  'Rainbow': 'ff00bf*2 7f00ff 0000ff*2 00ffff 00ff7f*2 00ff00*2 dfff00*2 ffc300 ff7f00*2 ff00bf*2 7f00ff 0000ff*2 00ffff 00ff7f*2 00ff00*2 dfff00*2 ffc300*2 ff7f00 ff00bf*2 7f00ff 0000ff*2 00ffff 00ff7f*2 00ff00*2 dfff00*2 ffc300 ff3b00 ff00bf*2 7f00ff 0000ff*2 00ffff 00ff7f*2 00ff00*2 dfff00*2 ff7f00 ff3b00 ff00bf*3 00ffff 00ff00 dfff00*2 ffc300*2 ff7f00',
  'Seawave': '0000ff*5 0077ff*4 00e3ff*4 00ff8f*2 0000ff*5 0077ff*4 00e3ff*4 00ff8f*2 0000ff*5 0077ff*4 00e3ff*3 00ff8f*2 0000ff*4 0077ff*4 00e3ff*3 00ff8f*3 0000ff*3 0077ff 00e3ff*3 00ff8f*3',
  'Inferno': 'ff0000*5 ff4300*4 ff7700*4 ffaf00*2 ff0000*5 ff4300*4 ff7700*4 ffaf00*2 ff0000*5 ff4300*4 ff7700*3 ffaf00*2 ff0000*4 ff4300*4 ff7700*3 ffaf00*3 ff0000*3 ff4300 ff7700*3 ffaf00*3',
  'Miami FPS': '9f00ff ff00b7*12 9f00ff*3 00fff7 ffe700 00fff7*10 9f00ff*3 ffe700*3 00fff7*8 9f00ff*3 00fff7*10 9f00ff ffe700 9f00ff*3 00fff7*3 9f00ff*2 ffe700*3',
  'Summer Breeze': 'e7ff00 00ff87*14 ffcb00 00ff87 e7ff00 00ff87*12 ffcb00 e7ff00*3 00ff87*8 ffcb00 00ff87 ffcb00 00ff87*11 e7ff00 00ff87 ffcb00*3 e7ff00 ffcb00*3 e7ff00*3',
  'Alternator': 'fffa00 00ffef*12 fffa00 00ffef fffa00 00ffef*14 fffa00 00ffef*11 fffa00 00ffef fffa00 00ffef*10 fffa00 00ffef*2 fffa00*7 00ffef*3',
  'Clay': '004eff fe00ff*10 004eff*2 fe00ff*2 004eff ff0091*10 004eff*2 fe00ff*2 004eff ff0091*9 004eff*3 fe00ff 004eff ff0091*7 004eff*4 ff0091 fe00ff 004eff*7 ff0091*3',
  'Lekker': 'ffc700 f5fffc*12 2ae5a5*3 f5fffc*12 2ae5a5*3 f5fffc*11 2ae5a5*3 f5fffc*10 ffc700*2 2ae5a5*4 f5fffc 2ae5a5*3 ffc700*3',
  'Sunset': 'ffe300 ffd909 ffd20f ffcb14 ffc51a ffbe20 ffb726 ffb02c ffa932 ffa338 ff9c3e fb9347 f08558 d86a7a cc5d8b ffdd06 ffd60b ffcf11 ffc817 ffc11d ffbb23 ffb429 ffad2f ffa635 ff9f3b ff9941 f68d4f ea7f60 d26482 c75793 ffd908 ffd30e ffcc14 ffc51a ffbe20 ffb726 ffb12c ffaa32 ffa338 ff9c3d fc9446 f08657 cd5e8a c04f9c ffd60b ffc917 ffc21d ffbb23 ffb429 ffad2e ffa734 ffa03a ff9940 f78e4e eb805f c75792 bc4aa2 bb49a4 ffd30e ffcc14 ffc61a ffaa31 f18756 da6c78 e57a67 c25199 b644aa aa36bb',
};
const expand = s => s.split(' ').flatMap(t => {
  const [c, n] = t.split('*');
  return Array(+(n || 1)).fill('#' + c);
});
export const PRESETS = Object.fromEntries(Object.entries(T).map(([n, s]) => [n, expand(s)]));
