/**
 * One-off test for the issue-#1 fix: simulates a WAF-blocked network by
 * making every plain httpGet fail (as Cloudflare TLS fingerprinting does on
 * some networks). The live check must NEVER answer a confident
 * {isLive:false} in that situation — it either detects the live model via
 * the headless-browser fallback or reports the degraded contract
 * (unknown + lastKnownLive) so the host retries instead of going offline.
 */
const plugin = require('../plugins/stripchat/dist/index.js').default;

const logger = {
  debug: () => {},
  info: (m) => console.log('[info]', m),
  warn: (m) => console.log('[warn]', m),
  error: (m) => console.log('[err]', m),
};
const ctx = {
  manifest: plugin.manifest,
  logger,
  dataDir: '.',
  manifestDir: '.',
  settings: { get: () => undefined, set: () => {}, getAll: () => ({}) },
};

(async () => {
  await plugin.initialize(ctx);

  // Break plain HTTP the way a WAF TLS-fingerprint block does.
  const http = require('node:http');
  const https = require('node:https');
  const realHttpsGet = https.get.bind(https);
  const realHttpGet = http.get.bind(http);
  https.get = () => {
    throw new Error('SIMULATED WAF BLOCK (TLS fingerprint rejected)');
  };
  http.get = () => {
    throw new Error('SIMULATED WAF BLOCK');
  };

  const s = await plugin.capabilities.liveDetection.getLiveStatus('stripchat:Lusty_Rose01');
  console.log('degraded getLiveStatus:', JSON.stringify(s).substring(0, 140));

  https.get = realHttpsGet;
  http.get = realHttpGet;

  const s2 = await plugin.capabilities.liveDetection.getLiveStatus('stripchat:Lusty_Rose01');
  console.log('recovered getLiveStatus:', JSON.stringify(s2).substring(0, 120));
  const okRecover = s2.isLive === true;

  // acceptable degraded outcomes: browser fallback detected (isLive:true) or
  // the unknown contract — but never a silent, confident "offline".
  const okDegraded =
    (s.isLive === true && (s.unknown === undefined || s.unknown === false)) ||
    (s.isLive === false && s.unknown === true);
  console.log(okDegraded && okRecover ? 'PASS' : 'FAIL');
  process.exit(okDegraded && okRecover ? 0 : 1);
})().catch((e) => {
  console.error('error:', e);
  process.exit(1);
});
