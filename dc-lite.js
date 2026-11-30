/* dc-lite: motor mínimo para ejecutar las pantallas de Quick Edits fuera del lienzo de diseño.
   Soporta {{ ruta }}, <sc-if>, <sc-for>, eventos onX="{{ fn }}" y una clase Component con setState. */
(function () {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const EVT = { onclick: 'click', ondoubleclick: 'dblclick', onpointerdown: 'pointerdown', onpointermove: 'pointermove', onpointerup: 'pointerup', onpointercancel: 'pointercancel', onpointerleave: 'pointerleave', onchange: 'change', oninput: 'input', ondragover: 'dragover', ondrop: 'drop' };
  const HOLE = /\{\{\s*([\w$.]+)\s*\}\}/g;
  const ONLY = /^\s*\{\{\s*([\w$.]+)\s*\}\}\s*$/;

  function lookup(scope, path) {
    if (path === 'true') return true;
    if (path === 'false') return false;
    const parts = path.split('.');
    let v = scope;
    for (const p of parts) { if (v == null) return undefined; v = v[p]; }
    return v;
  }
  function interp(str, scope) {
    return str.replace(HOLE, (_, p) => { const v = lookup(scope, p); return v == null ? '' : String(v); });
  }

  class DCLogic {
    constructor(props) { this.props = props || {}; this.state = {}; }
    setState(o) {
      const upd = typeof o === 'function' ? o(this.state, this.props) : o;
      Object.assign(this.state, upd);
      if (this.__app) this.__app.schedule();
    }
    forceUpdate() { if (this.__app) this.__app.schedule(); }
  }
  window.DCLogic = DCLogic;

  function build(node, scope, out, svg) {
    if (node.nodeType === 3) {
      const t = node.nodeValue;
      if (t.indexOf('{{') >= 0) out.push(interp(t, scope)); else out.push(t);
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = node.localName;
    if (tag === 'sc-if') {
      const m = ONLY.exec(node.getAttribute('value') || '');
      const v = m ? lookup(scope, m[1]) : false;
      if (v) for (const c of node.childNodes) build(c, scope, out, svg);
      return;
    }
    if (tag === 'sc-for') {
      const m = ONLY.exec(node.getAttribute('list') || '');
      const list = (m ? lookup(scope, m[1]) : null) || [];
      const as = node.getAttribute('as') || 'item';
      list.forEach((item, i) => {
        const sc = Object.create(scope); sc[as] = item; sc.$index = i;
        for (const c of node.childNodes) build(c, sc, out, svg);
      });
      return;
    }
    const isSvg = svg || tag === 'svg';
    const v = { tag: tag, svg: isSvg, attrs: {}, props: {}, events: {}, children: [] };
    for (const a of node.attributes) {
      const name = a.name, val = a.value;
      if (name.startsWith('hint-')) continue;
      if (EVT[name]) { const m = ONLY.exec(val); if (m) v.events[EVT[name]] = lookup(scope, m[1]); continue; }
      const m = ONLY.exec(val);
      let out2 = m ? lookup(scope, m[1]) : (val.indexOf('{{') >= 0 ? interp(val, scope) : val);
      if (name === 'disabled' || name === 'checked') { v.props[name] = !!out2 && out2 !== 'false'; continue; }
      if (name === 'value' && tag === 'input') { v.props.value = out2 == null ? '' : String(out2); continue; }
      if (out2 === false || out2 == null) continue;
      v.attrs[name] = out2 === true ? 'true' : String(out2);
    }
    for (const c of node.childNodes) build(c, scope, v.children, isSvg && tag !== 'foreignObject');
    out.push(v);
  }

  function create(v) {
    if (typeof v === 'string') return document.createTextNode(v);
    const el = v.svg ? document.createElementNS(SVG_NS, v.tag) : document.createElement(v.tag);
    el.__h = {};
    for (const k in v.attrs) el.setAttribute(k, v.attrs[k]);
    for (const k in v.props) el[k] = v.props[k];
    for (const k in v.events) { el.__h[k] = v.events[k]; el.addEventListener(k, (e) => { const f = el.__h[k]; if (typeof f === 'function') f(e); }); }
    for (const c of v.children) el.appendChild(create(c));
    v.el = el;
    return el;
  }

  function patch(parent, oldList, newList) {
    const kids = parent.childNodes;
    for (let i = 0; i < newList.length; i++) {
      const nv = newList[i], ov = oldList[i], cur = kids[i];
      if (!cur || ov === undefined) { parent.appendChild(create(nv)); continue; }
      if (typeof nv === 'string' || typeof ov === 'string') {
        if (typeof nv === 'string' && typeof ov === 'string' && cur.nodeType === 3) { if (cur.nodeValue !== nv) cur.nodeValue = nv; }
        else parent.replaceChild(create(nv), cur);
        continue;
      }
      if (nv.tag !== ov.tag || nv.svg !== ov.svg || cur.nodeType !== 1) { parent.replaceChild(create(nv), cur); continue; }
      const el = cur; nv.el = el;
      for (const k in ov.attrs) if (!(k in nv.attrs)) el.removeAttribute(k);
      for (const k in nv.attrs) if (ov.attrs[k] !== nv.attrs[k]) el.setAttribute(k, nv.attrs[k]);
      for (const k in nv.props) if (el[k] !== nv.props[k]) el[k] = nv.props[k];
      for (const k in ov.props) if (!(k in nv.props)) { if (k === 'disabled' || k === 'checked') el[k] = false; }
      el.__h = el.__h || {};
      for (const k in nv.events) {
        if (!(k in el.__h)) el.addEventListener(k, (e) => { const f = el.__h[k]; if (typeof f === 'function') f(e); });
        el.__h[k] = nv.events[k];
      }
      for (const k in el.__h) if (!(k in nv.events)) el.__h[k] = null;
      patch(el, ov.children, nv.children);
    }
    while (kids.length > newList.length) parent.removeChild(parent.lastChild);
  }

  class App {
    constructor(root, tpl, Comp, props, prevState, prevQe) {
      this.root = root; this.tpl = tpl; this.v = [];
      this.c = new Comp(props || {});
      if (prevState) this.c.state = prevState;
      if (prevQe) this.c._qe = prevQe;
      this.c.__app = this;
      this.pending = false;
      this.last = Object.assign({}, this.c.state);
      this.render();
      if (this.c.componentDidMount && !prevState) this.c.componentDidMount();
    }
    schedule() {
      if (this.pending) return;
      this.pending = true;
      Promise.resolve().then(() => { this.pending = false; this.render(); });
    }
    render() {
      const vals = this.c.renderVals();
      const out = [];
      for (const n of this.tpl.childNodes) build(n, vals, out, false);
      patch(this.root, this.v, out);
      this.v = out;
      const prev = this.last; this.last = Object.assign({}, this.c.state);
      if (this.c.componentDidUpdate) this.c.componentDidUpdate(this.c.props, prev);
    }
    destroy() { if (this.c.componentWillUnmount) this.c.componentWillUnmount(); this.c.__app = null; }
  }

  window.DCLite = {
    mount(root, source, props, prevState, prevQe) {
      const doc = new DOMParser().parseFromString(source, 'text/html');
      const x = doc.querySelector('x-dc');
      const helmet = x.querySelector('helmet');
      if (helmet) {
        for (const n of Array.from(helmet.children)) {
          const key = n.outerHTML;
          if (!document.head.querySelector('[data-dcl="' + btoa(unescape(encodeURIComponent(key))).slice(0, 40) + '"]')) {
            const c = document.importNode(n, true); c.setAttribute('data-dcl', btoa(unescape(encodeURIComponent(key))).slice(0, 40)); document.head.appendChild(c);
          }
        }
        helmet.remove();
      }
      const script = doc.querySelector('script[data-dc-script]');
      const Comp = new Function('DCLogic', 'return (' + script.textContent + ')')(DCLogic);
      let defaults = {};
      try { const dp = JSON.parse(script.getAttribute('data-props') || '{}'); for (const k in dp) if (k[0] !== '$' && dp[k] && 'default' in dp[k]) defaults[k] = dp[k].default; } catch (e) {}
      // la plantilla se queda en el documento inerte del parser (así sus imágenes no se descargan)
      return new App(root, x, Comp, Object.assign(defaults, props || {}), prevState, prevQe);
    }
  };
})();
