// The code a mini app developer pastes into a DEV build to stream events to App Hub.
// Plain ES5 so it runs in any React Native or WebView bundle without a build step.
// It hides secrets before sending, batches (at most one request every few seconds: the backend is rate limited)
// and stops by itself when the session ends.

export interface ClientOptions {
  ingestUrl: string
  appId?: string
  env?: string
}

const TEMPLATE = String.raw`/* App Hub debug: chỉ dán vào bản DEV, không đưa lên production. Phiên: __CODE__ */
(function (g) {
  if (g.HubDebug) return;
  var URL_ = '__URL__';
  var INFO = { appId: '__APPID__', appVersion: '', env: '__ENV__' };
  var FLUSH_MS = 3000, MAX_QUEUE = 500;
  var SECRET = /^(authorization|atoken|jwt|otp|otpcode|otp_code|pin|pass|password|passport|phash|shash|authcode|auth_code|secret|signature|m-signature|cookie|sessionkey|session_key|sessionid|momo-session-key-tracking|agent_id|agentid|wbsign|wbti|wbmtd|wbmky|wbcode|phone|phonenumber|phone_number|msisdn|user|userid|user_id|username|email|secureid|modelid|deviceid|checksum|publickey|cardnumber|idcard)$|(token|hash)$/i;
  var PHONE = /(^|[^\w.])((?:\+?84|0)[35789]\d{8})(?![\w.])/g;
  var queue = [], timer = null, sending = false, failures = 0, stopped = false;
  var realFetch = g.fetch;

  function mask(v, depth) {
    if (depth > 8) return '[…]';
    if (typeof v === 'string') { v = v.replace(PHONE, '$1•••'); return v.length > 4000 ? v.slice(0, 4000) + '…' : v; }
    if (!v || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.slice(0, 200).map(function (x) { return mask(x, depth + 1); });
    var out = {};
    for (var k in v) {
      if (!Object.prototype.hasOwnProperty.call(v, k)) continue;
      var x = v[k];
      out[k] = SECRET.test(k) && x !== null && x !== '' && typeof x !== 'object' && typeof x !== 'boolean' ? '•••' : mask(x, depth + 1);
    }
    return out;
  }
  function parse(body) {
    if (typeof body !== 'string') return body === undefined ? undefined : '[' + Object.prototype.toString.call(body).slice(8, -1) + ']';
    try { return JSON.parse(body); } catch (e) { return body.length > 20000 ? body.slice(0, 20000) + '…' : body; }
  }
  function short(url) { return String(url || '').replace(/^https?:\/\/[^/]+/, '').split('?')[0] || String(url); }

  function push(type, name, o) {
    if (stopped) return;
    o = o || {};
    var data;
    try { data = mask(o.data, 0); } catch (e) { data = String(e); }
    queue.push({ type: type, name: String(name).slice(0, 300), at: o.at || Date.now(), status: o.status == null ? null : String(o.status), durationMs: o.durationMs, data: data });
    if (queue.length > MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE);
    if (queue.length >= 50) flush(); else if (!timer) timer = setTimeout(flush, FLUSH_MS);
  }
  function stop() { stopped = true; queue = []; if (timer) clearTimeout(timer); timer = null; }
  function flush() {
    if (timer) clearTimeout(timer);
    timer = null;
    if (sending || stopped || !queue.length || !realFetch) return;
    var batch = queue.splice(0, 100);
    sending = true;
    realFetch(URL_, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ events: batch }) })
      .then(function (r) {
        sending = false; failures = 0;
        if (r.status === 404 || r.status === 429) stop(); // session ended, expired or full
        else if (queue.length && !timer) timer = setTimeout(flush, FLUSH_MS);
      }, function () {
        sending = false;
        if (++failures > 5) return stop();
        queue = batch.concat(queue);
        if (!timer) timer = setTimeout(flush, FLUSH_MS * failures);
      });
  }

  // API calls
  if (realFetch) {
    g.fetch = function (input, init) {
      var url = typeof input === 'string' ? input : input && input.url;
      if (!url || String(url).indexOf('/debug/ingest/') >= 0) return realFetch.apply(this, arguments);
      var method = (init && init.method) || (input && input.method) || 'GET';
      var start = Date.now();
      var request = { method: method, url: String(url), body: parse(init && init.body) };
      return realFetch.apply(this, arguments).then(function (res) {
        var ms = Date.now() - start;
        var done = function (text) { push('api', method + ' ' + short(url), { at: start, status: res.status, durationMs: ms, data: { request: request, response: { status: res.status, body: parse(text) } } }); };
        try { res.clone().text().then(done, function () { done(undefined); }); } catch (e) { done(undefined); }
        return res;
      }, function (err) {
        push('api', method + ' ' + short(url), { at: start, status: 'network error', durationMs: Date.now() - start, data: { request: request, error: String(err) } });
        throw err;
      });
    };
  }

  // console.*
  var c = g.console;
  if (c) ['log', 'info', 'warn', 'error'].forEach(function (level) {
    var orig = c[level];
    if (typeof orig !== 'function') return;
    c[level] = function () {
      var args = Array.prototype.slice.call(arguments);
      try {
        var text = args.map(function (a) { return typeof a === 'string' ? a : (a instanceof Error ? a.message : JSON.stringify(a)); }).join(' ');
        push(level === 'error' ? 'error' : 'log', text.slice(0, 200), { status: level, data: { level: level, args: args.map(function (a) { return a instanceof Error ? { name: a.name, message: a.message, stack: a.stack } : a; }) } });
      } catch (e) { /* never break the app */ }
      return orig.apply(c, arguments);
    };
  });

  // Uncaught errors (React Native ErrorUtils, or window.onerror in a WebView)
  var EU = g.ErrorUtils;
  if (EU && EU.getGlobalHandler) {
    var prev = EU.getGlobalHandler();
    EU.setGlobalHandler(function (err, fatal) {
      push('error', (err && err.message) || String(err), { status: fatal ? 'fatal' : 'error', data: { name: err && err.name, message: err && err.message, stack: err && err.stack, fatal: !!fatal } });
      flush();
      if (prev) prev(err, fatal);
    });
  } else if (g.addEventListener) {
    g.addEventListener('error', function (e) { push('error', e.message, { status: 'error', data: { message: e.message, source: e.filename, line: e.lineno, stack: e.error && e.error.stack } }); });
  }

  try {
    var RN = require('react-native');
    INFO.platform = RN.Platform.OS;
    INFO.osVersion = RN.Platform.Version;
    var k = RN.Platform.constants || {};
    INFO.device = [k.Brand || k.Manufacturer, k.Model || k.model].filter(Boolean).join(' ') || undefined;
  } catch (e) { /* not React Native */ }

  g.HubDebug = {
    /** HubDebug.start({ appId, appName, appVersion, env }) sends device and app info again. */
    start: function (info) { for (var k in info) INFO[k] = info[k]; push('hello', INFO.appId || 'mini app', { data: INFO }); flush(); },
    nav: function (from, to, params) { push('nav', (from || '?') + ' → ' + to, { data: { from: from, to: to, params: params } }); },
    bridge: function (method, args, result, durationMs) { push('bridge', method, { durationMs: durationMs, status: result && result.error ? 'error' : 'ok', data: { method: method, args: args, result: result } }); },
    render: function (name, data, durationMs) { push('render', name, { durationMs: durationMs, data: data }); },
    track: function (event, props) { push('track', event, { status: 'sent', data: { event: event, props: props } }); },
    log: function (name, data) { push('log', name, { data: data }); },
    error: function (err, data) { push('error', (err && err.message) || String(err), { status: 'error', data: { message: err && err.message, stack: err && err.stack, extra: data } }); },
    flush: flush,
    stop: stop
  };
  g.HubDebug.start({});
})(typeof globalThis !== 'undefined' ? globalThis : this);
`

/** The snippet for one session, ready to paste. */
export function clientSource({ ingestUrl, appId = '', env = 'dev' }: ClientOptions): string {
  const code = decodeURIComponent(ingestUrl.split('/').pop() ?? '')
  const safe = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
  return TEMPLATE.replace('__URL__', safe(ingestUrl)).replace('__APPID__', safe(appId)).replace('__ENV__', safe(env)).replace('__CODE__', code.replace(/\*\//g, ''))
}
