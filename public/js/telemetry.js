// Telemetry (Sentry, project "pneuma"): errors, and where the time goes between the pastor saying something and the
// verse going up. Each AI check is one trace, starting when he finished saying the words:
//   listener (speech → text) · meaning search · AI request (→ the worker's trace, project "pneuma-worker") · on screen
// A verse that goes up from a reference he named is a short trace of its own ("verse shown").
// Nothing he says is sent: only timings, verse references, the engine and listener, and the church's id.
// The SDK is vendor/sentry/bundle.tracing.min.js (a plain script in index.html: window.Sentry).
const S = globalThis.Sentry;
const DSN = 'https://ec7c17d00329c0ba1ca44a7b8c34c598@o4512284250013696.ingest.de.sentry.io/4512591976988752';
const SKIPPED_KEEP = 0.1; // checks that never asked the AI (nothing looked like a verse): 1 in 10 is enough to see them
let on = false;

export function initTelemetry() {
  if (on || !S?.init) return;
  const prod = location.hostname === 'pneuma.twelvesixeight.com';
  S.init({
    dsn: DSN,
    environment: prod ? 'production' : 'development',
    sendDefaultPii: false,
    // page load timing only: the console's own fetches are traced by hand below (several checks run at once, so
    // automatic fetch spans would land under the wrong one)
    integrations: [S.browserTracingIntegration({ traceFetch: false, traceXHR: false })],
    tracesSampleRate: 1,
    tracePropagationTargets: [],
    // console messages can hold what he said (the transcript is logged while debugging): never sent
    beforeBreadcrumb: (b) => (b.category === 'console' ? null : b),
    beforeSend(event) {
      if (event.request?.url) event.request.url = event.request.url.split('#')[0]; // a sign-in link carries a token there
      return event;
    },
  });
  on = true;
  // which deploy this is (the worker knows: npm run deploy stamps it), so a change can be compared with the one before
  fetch('/api/status').then((r) => r.json()).then((s) => { if (s.release) { const o = S.getClient()?.getOptions(); if (o) o.release = `pneuma@${s.release}`; } }).catch(() => {});
}

/** church, listener, engine…: on every event from now on */
export function tagTelemetry(tags) {
  if (!on) return;
  for (const [k, v] of Object.entries(tags)) if (v != null && v !== '') S.setTag(k, String(v));
}
export function reportError(err, context) {
  if (on) S.withScope((scope) => { if (context) scope.setTag('where', context); S.captureException(err); });
}

const sec = (ms) => ms / 1000;
/** When he said it: the moment the text arrived, minus how far behind him the listener was. */
export const heardMark = (lagMs) => ({ at: Date.now(), lagMs: Number.isFinite(lagMs) ? lagMs : null });

/** A check of what he just said. Steps are kept on the laptop until we know it's worth sending (see SKIPPED_KEEP). */
export function newCheck(heard, attrs = {}, name = 'verse check') {
  return { name, heard, attrs, steps: [], root: null, keep: Math.random() < SKIPPED_KEEP, ended: false };
}
function open(check) {
  if (!on || check.root) return check.root;
  const said = check.heard.at - (check.heard.lagMs || 0);
  S.startNewTrace(() => {
    check.root = S.startInactiveSpan({ name: check.name, op: 'pneuma.check', parentSpan: null, forceTransaction: true, startTime: sec(said), attributes: check.attrs });
  });
  if (check.heard.lagMs != null) child(check, 'pneuma.listener', 'listener: speech → text', said, check.heard.at, { 'pneuma.lag_ms': check.heard.lagMs });
  for (const s of check.steps) child(check, ...s);
  check.steps = [];
  return check.root;
}
function child(check, op, name, start, end, attributes = {}) {
  const span = S.startInactiveSpan({ name, op, parentSpan: check.root, startTime: sec(start), attributes });
  span.end(sec(end));
}
/** a finished step of a check (times in ms, Date.now()) */
export function step(check, op, name, start, end, attributes) {
  if (!check || !on || check.ended) return;
  if (check.root) child(check, op, name, start, end, attributes);
  else check.steps.push([op, name, start, end, attributes]);
}
/** a step that calls the worker: the check is sent, and the request carries its trace so the worker's joins it */
export function request(check, name, attributes = {}) {
  if (!check || !on || check.ended || !open(check)) return { headers: {}, end() {} };
  const span = S.startInactiveSpan({ name, op: 'http.client', parentSpan: check.root, attributes });
  return {
    headers: { 'sentry-trace': S.spanToTraceHeader(span), baggage: S.spanToBaggageHeader(span) || '' },
    end(attrs = {}) { span.setAttributes(attrs); span.end(); },
  };
}
/** the check is over: what it found and whether it went up. Sent if it asked the AI, put a verse up, or was sampled. */
export function endCheck(check, attrs = {}) {
  if (!check || !on || check.ended) return;
  if (!check.root && !(check.keep || attrs['pneuma.shown'])) { check.ended = true; return; }
  open(check);
  check.ended = true;
  check.root.setAttributes(attrs);
  check.root.end();
}

/** a verse went up from a reference he named (no AI): how long from his words to the screen */
export function verseShown(heard, attrs) {
  if (!on || !heard) return;
  const check = newCheck(heard, attrs, 'verse shown');
  check.keep = true;
  endCheck(check, { 'pneuma.shown': true });
}
