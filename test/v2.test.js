// quick checks on the live V2 code (full parity with the research repo was checked Dec 20, 2026:
// identical features on 12,535 training games, and the upcoming-game path matched the historical path exactly)
const assert = require('assert');
const V2 = require('../scripts/v2.js');
const FLOG = require('../scripts/forecast-log.js');
const M = V2.MODEL;
assert.strictEqual(M.blend_market_weight, 0.8);
assert.strictEqual(M.features.length, 15);
const atMean = Object.fromEntries(M.features.map((k, j) => [k, M.mu[j + 1]]));
assert(Math.abs(V2.pV2(atMean) - 1 / (1 + Math.exp(-M.weights[0]))) < 1e-12);
assert(Math.abs(FLOG.v2Blend(0.5, 0.5) - 0.5) < 1e-12);
assert(Math.abs(FLOG.v2Blend(0.7, 0.6) - V2.blendV2(0.7, 0.6)) < 1e-12);
assert(V2.blendV2(0.9, 0.6) < 0.9 && V2.blendV2(0.9, 0.6) > 0.85);
console.log('v2 tests passed');
