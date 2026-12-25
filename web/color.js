import { rgb } from '../core/protocol.js';
export { rgb };
export const needHex = c => '#' + c.map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');
/** Light enough that dark lettering reads better. */
export const isLight = ([r, g, b]) => r * 0.3 + g * 0.59 + b * 0.11 > 150;
