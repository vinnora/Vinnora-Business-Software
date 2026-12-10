/**
 * Website tracking and live chat. Add to every page of the company website (the exact line is on
 * Settings → Sales):
 *
 *   <script src="https://<this site>/api/track/<token>" async></script>
 *
 * A live chat channel (Live Chat → Channels) has its own line, with ?channel=<id> after the token:
 * its button, colours, greeting, pages and chatbot.
 *
 * GET returns the script; the script POSTs page views, the visitor's email when they submit a form
 * with one (or call window.vinnoraIdentify(email)), and chat messages. Text bodies avoid CORS
 * preflights. Visitors are counted by a random id kept in their browser, nothing else.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { RecordError } from '@/lib/data/records';
import { openInboundToken } from '@/lib/finance/capture/inbound';
import { adminContext, str } from '@/lib/finance/system';
import { chatAllowed, chatMessage, chatToken, clientIp, geoOf, identifyVisitor, recordVisit } from '@/lib/sales/tracking';
import { takePending } from '@/lib/marketing/visitors';

/** Messages from the team waiting for this visitor, with the chat they belong to. */
async function waiting(orgId: string, vid: string) {
  const w = await takePending(orgId, vid);
  return w ? { chat: { token: chatToken(w.id), messages: w.messages.map((m) => ({ text: m.text, by: m.by })) } } : {};
}

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
const WINDOW_MS = 10 * 60_000;
const MAX_PER_WINDOW = 120;
const hits = new Map<string, number[]>();

function tooMany(key: string) {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  list.push(now);
  hits.set(key, list);
  if (hits.size > 20000) hits.clear();
  return list.length > MAX_PER_WINDOW;
}

async function context(ctx: RouteContext<'/api/track/[token]'>) {
  const token = (await ctx.params).token;
  const orgId = openInboundToken(token, 'track');
  const admin = orgId ? await adminContext(orgId) : null;
  return admin ? { admin, token } : null;
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

export async function GET(req: NextRequest, ctx: RouteContext<'/api/track/[token]'>) {
  const c = await context(ctx);
  const s = c?.admin.org.settings?.sales;
  // A live chat channel (Live Chat → Channels) is switched on by itself; else the workspace's chat.
  const { channelConfig } = await import('@/lib/service/livechat');
  const ch = c && req.nextUrl.searchParams.get('channel') ? await channelConfig(c.admin.org.id, req.nextUrl.searchParams.get('channel') ?? '', c.admin.org.name) : null;
  if (!c || (!s?.tracking?.enabled && !s?.chat?.enabled && !ch)) return new NextResponse('/* tracking is off */', { status: 200, headers: { ...CORS, 'Content-Type': 'application/javascript' } });
  const geo = await geoOf(req, Boolean(s?.tracking?.geoLookup));
  // Pages are checked in the browser; the country here.
  const allowed = chatAllowed({ countries: s?.chat?.countries }, geo.country, 'x');
  const chat = !allowed
    ? null
    : ch
      ? { greeting: ch.greeting || s?.chat?.greeting || 'Hi! How can we help you?', pages: ch.pages.length ? ch.pages : (s?.chat?.pages ?? []), title: ch.title, button: ch.button, colour: ch.colour, channel: ch.id }
      : s?.chat?.enabled
        ? { greeting: s.chat.greeting || 'Hi! How can we help you?', pages: s.chat.pages ?? [], title: c.admin.org.name, button: 'Chat with us', colour: '#c2410c', channel: '' }
        : null;
  const config = { endpoint: `${req.nextUrl.origin}/api/track/${c.token}`, track: Boolean(s?.tracking?.enabled), chat, title: c.admin.org.name };
  return new NextResponse(SCRIPT.replace('__CONFIG__', JSON.stringify(config).replace(/</g, '\\u003c')), {
    headers: { ...CORS, 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'private, max-age=300' },
  });
}

export async function POST(req: NextRequest, ctx: RouteContext<'/api/track/[token]'>) {
  const c = await context(ctx);
  if (!c) return NextResponse.json({ error: 'Not found' }, { status: 404, headers: CORS });
  if (tooMany(clientIp(req) || 'unknown')) return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: CORS });
  let body: Record<string, unknown>;
  try {
    body = JSON.parse((await req.text()).slice(0, 20000)) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400, headers: CORS });
  }
  const s = c.admin.org.settings?.sales;
  const vid = str(body.vid);
  try {
    if (body.type === 'view' && s?.tracking?.enabled) {
      await recordVisit(c.admin, vid, { url: str(body.url), title: str(body.title), referrer: str(body.referrer) }, await geoOf(req, Boolean(s.tracking.geoLookup)));
      return NextResponse.json({ ok: true, ...(await waiting(c.admin.org.id, vid)) }, { headers: CORS });
    }
    // The chat box checking in while open: messages from the team.
    // A message to an active channel counts as chat being on.
    const channelOn = str(body.channel) ? Boolean(await (await import('@/lib/service/livechat')).channelConfig(c.admin.org.id, str(body.channel), c.admin.org.name)) : false;
    if (body.type === 'poll' && (s?.tracking?.enabled || s?.chat?.enabled || channelOn)) return NextResponse.json({ ok: true, ...(await waiting(c.admin.org.id, vid)) }, { headers: CORS });
    if (body.type === 'identify' && s?.tracking?.enabled) {
      return NextResponse.json({ ok: true, matched: Boolean(await identifyVisitor(c.admin, vid, str(body.email).toLowerCase())) }, { headers: CORS });
    }
    if (body.type === 'chat' && (s?.chat?.enabled || channelOn) && str(body.message)) {
      const r = await chatMessage(c.admin, { token: str(body.token) || undefined, vid, message: str(body.message), name: str(body.name) || undefined, pageUrl: str(body.url), channel: str(body.channel) || undefined }, await geoOf(req, Boolean(s?.tracking?.geoLookup)));
      return NextResponse.json({ ok: true, ...r }, { headers: CORS });
    }
  } catch (e) {
    if (!(e instanceof RecordError)) throw e;
    return NextResponse.json({ ok: false }, { headers: CORS });
  }
  return NextResponse.json({ ok: false, ignored: true }, { headers: CORS });
}

/** The script put on the website. Plain ES2017, no dependencies. */
const SCRIPT = `(function () {
  var C = __CONFIG__;
  var K = (C.chat && C.chat.colour) || '#c2410c';
  if (window.__vinnoraTrack) return;
  window.__vinnoraTrack = true;
  var vid;
  try {
    vid = localStorage.getItem('vn_vid');
    if (!vid) { vid = Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem('vn_vid', vid); }
  } catch (e) { vid = 'anon' + Math.random().toString(36).slice(2, 10); }
  function send(body) {
    body.vid = vid;
    return fetch(C.endpoint, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body), keepalive: true, mode: 'cors' })
      .then(function (r) { return r.json(); }).catch(function () { return {}; });
  }
  window.vinnoraIdentify = function (email) { if (email) send({ type: 'identify', email: String(email) }); };
  if (C.track) {
    send({ type: 'view', url: location.href, title: document.title, referrer: document.referrer }).then(incoming);
    document.addEventListener('submit', function (ev) {
      var f = ev.target; if (!f || !f.querySelector) return;
      var e = f.querySelector('input[type=email], input[name*=email i]');
      if (e && e.value) window.vinnoraIdentify(e.value);
    }, true);
  }
  var root = null, open, box, log, form, input, token = null, greeted = false, timer = null;
  var TK = 'vn_chat' + ((C.chat && C.chat.channel) ? '_' + C.chat.channel : '');
  try { token = sessionStorage.getItem(TK); } catch (e) {}
  function add(text, who, by) { var d = document.createElement('div'); d.className = 'vn-msg ' + (who === 'me' ? 'vn-me' : 'vn-bot'); if (by) { var b = document.createElement('b'); b.textContent = by + ': '; d.appendChild(b); } d.appendChild(document.createTextNode(text)); log.appendChild(d); log.scrollTop = log.scrollHeight; }
  function keep(r) { if (r && r.token) { token = r.token; try { sessionStorage.setItem(TK, token); } catch (e) {} } }
  function show() { box.style.display = 'flex'; open.style.display = 'none'; if (!timer) timer = setInterval(function () { send({ type: 'poll' }).then(incoming); }, 15000); }
  function incoming(r) {
    if (!r || !r.chat || !r.chat.messages || !r.chat.messages.length) return;
    mount(C.title); keep(r.chat); show(); greeted = true;
    r.chat.messages.forEach(function (m) { add(m.text, 'bot', m.by); });
  }
  function opts(list) {
    if (!list || !list.length) return;
    var w = document.createElement('div'); w.className = 'vn-opts';
    list.forEach(function (o) { var b = document.createElement('button'); b.type = 'button'; b.textContent = o; b.onclick = function () { w.remove(); say(o); }; w.appendChild(b); });
    log.appendChild(w); log.scrollTop = log.scrollHeight;
  }
  function say(m) {
    add(m, 'me');
    send({ type: 'chat', token: token, message: m, url: location.href, channel: C.chat && C.chat.channel }).then(function (r) {
      keep(r);
      if (r && r.messages) r.messages.forEach(function (x) { add(x.text, 'bot', x.by); });
      if (r && r.reply) add(r.reply, 'bot');
      else if (!r || !r.ok) add('Sorry, the message could not be sent. Please try again.', 'bot');
      if (r && r.options) opts(r.options);
    });
  }
  function mount(title) {
    if (root) return;
    var css = '#vn-chat{position:fixed;right:20px;bottom:20px;z-index:2147483000;font:14px/1.4 system-ui,sans-serif}' +
      '#vn-chat button.vn-open{border:0;border-radius:999px;padding:12px 18px;background:' + K + ';color:#fff;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.2)}' +
      '#vn-chat .vn-box{display:none;width:320px;max-width:calc(100vw - 40px);height:420px;background:#fff;border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.25);flex-direction:column;overflow:hidden}' +
      '#vn-chat .vn-head{background:' + K + ';color:#fff;padding:10px 14px;font-weight:600;display:flex;justify-content:space-between}' +
      '#vn-chat .vn-head button{background:none;border:0;color:#fff;font-size:18px;cursor:pointer}' +
      '#vn-chat .vn-log{flex:1;overflow:auto;padding:10px;background:#fafafa}' +
      '#vn-chat .vn-msg{margin:6px 0;padding:8px 10px;border-radius:10px;max-width:85%;white-space:pre-wrap;word-wrap:break-word}' +
      '#vn-chat .vn-bot{background:#fff;border:1px solid #eee}#vn-chat .vn-me{background:#ffedd5;margin-left:auto}' +
      '#vn-chat form{display:flex;border-top:1px solid #eee}#vn-chat input{flex:1;border:0;padding:12px;font:inherit;outline:none}' +
      '#vn-chat form button{border:0;background:#fff;color:' + K + ';font-weight:600;padding:0 14px;cursor:pointer}' +
      '#vn-chat .vn-opts{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0}#vn-chat .vn-opts button{border:1px solid ' + K + ';color:' + K + ';background:#fff;border-radius:999px;padding:4px 10px;font:inherit;cursor:pointer}';
    var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    root = document.createElement('div'); root.id = 'vn-chat';
    root.innerHTML = '<button class="vn-open" type="button">Chat with us</button><div class="vn-box" role="dialog" aria-label="Chat"><div class="vn-head"><span></span><button type="button" aria-label="Close">&times;</button></div><div class="vn-log" aria-live="polite"></div><form><input maxlength="2000" placeholder="Type a message…" aria-label="Message"><button>Send</button></form></div>';
    document.body.appendChild(root);
    open = root.querySelector('.vn-open'); box = root.querySelector('.vn-box'); log = root.querySelector('.vn-log'); form = root.querySelector('form'); input = root.querySelector('input');
    root.querySelector('.vn-head span').textContent = title;
    open.onclick = function () { show(); if (!greeted && C.chat) { add(C.chat.greeting, 'bot'); greeted = true; } input.focus(); };
    root.querySelector('.vn-head button').onclick = function () { box.style.display = 'none'; open.style.display = ''; if (timer) { clearInterval(timer); timer = null; } };
    form.onsubmit = function (ev) { ev.preventDefault(); var m = input.value.trim(); if (!m) return; input.value = ''; say(m); };
    if (C.chat && C.chat.button) open.textContent = C.chat.button;
  }
  if (!C.chat) return;
  if (C.chat.pages.length && !C.chat.pages.some(function (p) { return location.href.toLowerCase().indexOf(p.toLowerCase()) >= 0; })) return;
  mount(C.chat.title);
})();`;
