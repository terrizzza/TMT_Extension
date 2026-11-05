// TMT - NextFleet: Modo oscuro (reskin genérico gris-azulado)
// Reescribe los colores claros/neutros de las hojas de estilo de la web y,
// como respaldo, los de cada elemento (inline, hojas externas, valores por defecto).
window.NextfleetDark = (function () {
    const STYLE_ID = "tmt-dark-styles";
    const MARCA = "data-tmt-dark";
    const BORDES = ["border-top-color", "border-right-color", "border-bottom-color", "border-left-color", "outline-color"];
    const PROPS_INLINE = ["background-color", "color", ...BORDES];
    const COLOR_RE = /#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)|\b(?:white|black|whitesmoke|gainsboro|lightgr[ae]y|silver|ghostwhite|snow|ivory|aliceblue)\b/gi;
    const BLANCO = { r: 255, g: 255, b: 255, a: 1 };

    let activo = false;
    let colorBase = "#2b3442";
    let pal = null;
    let styleEl = null;
    let observer = null;
    let rafId = 0;
    let hojaTimer = 0;
    let ctx = null;
    const colaArbol = new Set();
    const colaSolo = new Set();
    const cache = new Map();
    const estadoInline = new WeakMap();

    // ---------- Utilidades de color ----------
    function parse(val) {
        if (!val) return null;
        val = String(val).trim();
        if (cache.has(val)) return cache.get(val);
        let res = null;
        const low = val.toLowerCase();
        if (low === "transparent") {
            res = { r: 0, g: 0, b: 0, a: 0 };
        } else if (!/var\(|currentcolor|inherit|initial|unset|revert|gradient|url\(/.test(low)) {
            if (!ctx) ctx = document.createElement("canvas").getContext("2d");
            ctx.fillStyle = "#010203";
            ctx.fillStyle = val;
            const o = ctx.fillStyle;
            if (o !== "#010203" || low === "#010203") {
                if (o[0] === "#") {
                    const n = parseInt(o.slice(1), 16);
                    res = { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
                } else {
                    const m = o.match(/[\d.]+/g);
                    if (m && m.length >= 3) res = { r: +m[0], g: +m[1], b: +m[2], a: m[3] !== undefined ? +m[3] : 1 };
                }
            }
        }
        cache.set(val, res);
        return res;
    }

    function toStr(c) {
        const r = Math.round(c.r), g = Math.round(c.g), b = Math.round(c.b);
        if (c.a < 1) return `rgba(${r}, ${g}, ${b}, ${+c.a.toFixed(3)})`;
        return "#" + [r, g, b].map(v => v.toString(16).padStart(2, "0")).join("");
    }
    function info(c) {
        const mx = Math.max(c.r, c.g, c.b), mn = Math.min(c.r, c.g, c.b);
        return { l: (mx + mn) / 510, ch: (mx - mn) / 255 };
    }
    function mezclar(a, b, t) {
        return { r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t, a: a.a };
    }
    const conAlfa = (c, a) => ({ r: c.r, g: c.g, b: c.b, a });

    function crearPaleta(hex) {
        const base = parse(hex) || parse("#2b3442");
        const oscuro = info(base).l < 0.5;
        return {
            base, oscuro,
            surface: mezclar(base, BLANCO, 0.06),   // tarjetas / blancos
            raised: mezclar(base, BLANCO, 0.12),    // grises medios
            claro: mezclar(base, BLANCO, 0.18),     // formularios y hover
            border: mezclar(base, BLANCO, 0.26),
            text: parse(oscuro ? "#e6eaf0" : "#1f2937"),
            muted: parse(oscuro ? "#a9b3c1" : "#4b5563"),
        };
    }

    // ---------- Reglas de conversión ----------
    function mapBg(c, hover) {
        if (!c || c.a === 0) return null;
        const { l, ch } = info(c);
        if (ch < 0.12) {
            if (l >= 0.6) {
                const t = hover ? pal.claro : l >= 0.97 ? pal.surface : l >= 0.85 ? pal.base : pal.raised;
                return conAlfa(t, c.a);
            }
            // Sombreados negros muy suaves (rayados, hover de tablas) -> aclarar en vez de oscurecer
            if (l < 0.25 && c.a <= 0.15) return conAlfa(BLANCO, Math.min(0.12, c.a * 1.5));
            return null;
        }
        // Pasteles (fondos de aviso, chips...) -> versión oscura con un toque de su tono
        if (l > 0.85) return conAlfa(mezclar(c, pal.surface, 0.8), c.a);
        return null;
    }
    function mapText(c) {
        if (!c || c.a === 0) return null;
        const { l, ch } = info(c);
        if (ch < 0.12) {
            if (l < 0.35) return conAlfa(pal.text, c.a);
            if (l < 0.6) return conAlfa(pal.muted, c.a);
            return null;
        }
        if (l < 0.3) return conAlfa(mezclar(c, BLANCO, 0.55), c.a);
        return null;
    }
    function mapBorder(c) {
        if (!c || c.a === 0) return null;
        const { l, ch } = info(c);
        if (ch < 0.12 && l >= 0.6) return conAlfa(pal.border, c.a);
        return null;
    }
    function mapVar(nombre, c) {
        const n = nombre.toLowerCase();
        if (/bg|background|surface|container|fill|backdrop/.test(n)) return mapBg(c, /hover|focus|active/.test(n));
        if (/border|outline|divider/.test(n)) return mapBorder(c);
        if (/text|fg|foreground|label|ink|on-|font|color$/.test(n)) return mapText(c);
        const { l, ch } = info(c);
        if (ch < 0.12) return l >= 0.6 ? mapBg(c, false) : mapText(c);
        return l > 0.85 ? mapBg(c, false) : null;
    }
    function mapGradiente(valor, hover) {
        let cambio = false;
        const nv = valor.replace(COLOR_RE, (tok) => {
            const m = mapBg(parse(tok), hover);
            if (m) { cambio = true; return toStr(m); }
            return tok;
        });
        return cambio ? nv : null;
    }

    // ---------- Hoja de estilos reescrita ----------
    function procesarRegla(r, out) {
        const sel = r.selectorText;
        if (!sel) return;
        const st = r.style;
        const hover = /:(hover|focus|active)/.test(sel);
        const d = [];
        // Se reemiten TODOS los colores declarados (también los que no cambian)
        // con !important para que el orden de la cascada original se mantenga.
        const bgv = st.getPropertyValue("background-color");
        if (bgv) {
            const c = parse(bgv);
            d.push(`background-color:${c ? toStr(mapBg(c, hover) || c) : bgv}!important`);
        } else {
            const bgs = st.getPropertyValue("background");
            if (bgs && /var\(/.test(bgs)) d.push(`background:${bgs}!important`);
        }
        const bgi = st.getPropertyValue("background-image");
        if (bgi && /gradient/i.test(bgi)) {
            const nv = mapGradiente(bgi, hover);
            if (nv) d.push(`background-image:${nv}!important`);
        }
        const cv = st.getPropertyValue("color");
        if (cv) {
            const c = parse(cv);
            d.push(`color:${c ? toStr(mapText(c) || c) : cv}!important`);
        }
        for (const p of BORDES) {
            const v = st.getPropertyValue(p);
            if (!v) continue;
            const c = parse(v);
            d.push(`${p}:${c ? toStr(mapBorder(c) || c) : v}!important`);
        }
        for (let i = 0; i < st.length; i++) {
            const p = st[i];
            if (!p.startsWith("--")) continue;
            const c = parse(st.getPropertyValue(p));
            const m = c && mapVar(p, c);
            if (m) d.push(`${p}:${toStr(m)}!important`);
        }
        if (d.length) out.push(`${sel}{${d.join(";")}}`);
    }

    function procesarReglas(lista, out) {
        for (const r of Array.from(lista)) {
            try {
                if (r instanceof CSSStyleRule) {
                    procesarRegla(r, out);
                } else if (r instanceof CSSMediaRule) {
                    const sub = [];
                    procesarReglas(r.cssRules, sub);
                    if (sub.length) out.push(`@media ${r.conditionText || r.media.mediaText}{${sub.join("")}}`);
                } else if (typeof CSSSupportsRule !== "undefined" && r instanceof CSSSupportsRule) {
                    const sub = [];
                    procesarReglas(r.cssRules, sub);
                    if (sub.length) out.push(`@supports ${r.conditionText}{${sub.join("")}}`);
                } else if (r instanceof CSSImportRule) {
                    if (r.styleSheet) procesarReglas(r.styleSheet.cssRules, out);
                } else if (r.cssRules && !(r instanceof CSSKeyframesRule)) {
                    procesarReglas(r.cssRules, out); // @layer, @container...
                }
            } catch (e) { /* regla inaccesible: se ignora */ }
        }
    }

    function cssFinal() {
        const P = (c) => toStr(c);
        const boost = ":not(#_tmt)";
        return `
:root{color-scheme:${pal.oscuro ? "dark" : "light"}}
html${boost},html${boost} body{background-color:${P(pal.base)}!important;color:${P(pal.text)}!important}
:is(input:not([type=checkbox],[type=radio],[type=color],[type=range],[type=button],[type=submit],[type=reset],[type=image],[type=file]),select,textarea,.mat-form-field-flex,.mat-mdc-text-field-wrapper,.mdc-text-field--filled,.mat-mdc-select-trigger)${boost}{background-color:${P(pal.claro)}!important;color:${P(pal.text)}!important;border-color:${P(pal.border)}!important}
:is(input,textarea)::placeholder{color:${P(pal.muted)}!important;opacity:1!important}
option{background-color:${P(pal.claro)}!important;color:${P(pal.text)}!important}
tbody tr:not(.tmt-fila-espera):hover>:is(td,th){background-color:${P(pal.claro)}!important}
`;
    }

    function construirHoja() {
        const out = [];
        for (const hoja of Array.from(document.styleSheets)) {
            if (hoja.ownerNode && hoja.ownerNode.id === STYLE_ID) continue;
            let reglas;
            try { reglas = hoja.cssRules; } catch (e) { continue; } // hoja de otro dominio: la cubre el respaldo por elemento
            if (!reglas) continue;
            const sub = [];
            procesarReglas(reglas, sub);
            if (!sub.length) continue;
            const media = hoja.media && hoja.media.mediaText;
            out.push(media && media !== "all" ? `@media ${media}{${sub.join("")}}` : sub.join(""));
        }
        out.push(cssFinal());
        return out.join("\n");
    }

    function aplicarHoja() {
        if (!activo) return;
        if (!styleEl) {
            styleEl = document.createElement("style");
            styleEl.id = STYLE_ID;
        }
        styleEl.textContent = construirHoja();
        const padre = document.head || document.documentElement;
        if (styleEl.parentNode !== padre || padre.lastElementChild !== styleEl) padre.appendChild(styleEl);
        encolar(document.documentElement, true);
    }
    function programarHoja() {
        clearTimeout(hojaTimer);
        hojaTimer = setTimeout(aplicarHoja, 150);
    }

    // ---------- Respaldo por elemento ----------
    function ponerInline(el, prop, valor) {
        let est = estadoInline.get(el);
        if (!est) {
            est = {};
            estadoInline.set(el, est);
            el.setAttribute(MARCA, "");
        }
        const s = el.style;
        const actual = s.getPropertyValue(prop);
        const prio = s.getPropertyPriority(prop);
        const e = est[prop];
        if (e && actual === e.puesto && prio === "important") return;
        if (!e || actual !== e.puesto) est[prop] = { orig: actual, origPrio: prio, puesto: null };
        s.setProperty(prop, valor, "important");
        est[prop].puesto = s.getPropertyValue(prop);
    }

    function procesarElemento(el) {
        if (!el || el.nodeType !== 1 || el.id === STYLE_ID || !el.style) return;
        const tag = el.tagName;
        if (tag === "STYLE" || tag === "SCRIPT" || tag === "LINK" || tag === "META" || tag === "IMG" || tag === "VIDEO" || tag === "CANVAS") return;
        const s = el.style;
        const est = estadoInline.get(el);

        if (el instanceof SVGElement) {
            const cs = getComputedStyle(el);
            const f = parse(cs.fill);
            const mf = f && el.getAttribute("fill") !== "none" && mapText(f);
            if (mf) ponerInline(el, "fill", toStr(mf));
            return;
        }

        // 1) Estilos inline de la página: convertir y fijar con !important
        //    (si no, perderían contra la hoja reescrita).
        if (s.length) {
            for (const p of PROPS_INLINE) {
                const v = s.getPropertyValue(p);
                if (!v) continue;
                if (est && est[p] && v === est[p].puesto && s.getPropertyPriority(p) === "important") continue;
                const c = parse(v);
                if (!c) {
                    if (s.getPropertyPriority(p) !== "important") ponerInline(el, p, v);
                    continue;
                }
                const m = p === "background-color" ? mapBg(c, false) : p === "color" ? mapText(c) : mapBorder(c);
                ponerInline(el, p, toStr(m || c));
            }
            const bgi = s.getPropertyValue("background-image");
            if (bgi && /gradient/i.test(bgi) && !(est && est["background-image"] && bgi === est["background-image"].puesto)) {
                const nv = mapGradiente(bgi, false);
                if (nv) ponerInline(el, "background-image", nv);
            }
        }

        // 2) Lo que siga claro (hojas de otros dominios, valores por defecto del navegador)
        const cs = getComputedStyle(el);
        const bg = parse(cs.backgroundColor);
        const mb = bg && bg.a > 0.2 && mapBg(bg, false);
        if (mb) ponerInline(el, "background-color", toStr(mb));
        const mc = mapText(parse(cs.color));
        if (mc) ponerInline(el, "color", toStr(mc));
    }

    function encolar(nodo, arbol) {
        (arbol ? colaArbol : colaSolo).add(nodo);
        if (!rafId) rafId = requestAnimationFrame(vaciarCola);
    }
    function vaciarCola() {
        rafId = 0;
        if (!activo) { colaArbol.clear(); colaSolo.clear(); return; }
        const arboles = Array.from(colaArbol);
        const solos = Array.from(colaSolo);
        colaArbol.clear();
        colaSolo.clear();
        for (const raiz of arboles) {
            if (!raiz.isConnected) continue;
            procesarElemento(raiz);
            const todos = raiz.getElementsByTagName("*");
            for (let i = 0; i < todos.length; i++) procesarElemento(todos[i]);
        }
        for (const el of solos) if (el.isConnected) procesarElemento(el);
    }

    function alMutar(muts) {
        let hojas = false;
        for (const m of muts) {
            if (m.type === "childList") {
                for (const n of m.addedNodes) {
                    if (n.nodeType !== 1 || n.id === STYLE_ID) continue;
                    if (n.tagName === "STYLE") hojas = true;
                    else if (n.tagName === "LINK" && /stylesheet/i.test(n.rel || "")) {
                        hojas = true;
                        n.addEventListener("load", programarHoja, { once: true });
                    } else encolar(n, true);
                }
                if (m.target.tagName === "STYLE" && m.target.id !== STYLE_ID) hojas = true;
            } else if (m.type === "attributes") {
                encolar(m.target, m.attributeName === "class");
            }
        }
        if (hojas) programarHoja();
    }

    // ---------- Activar / desactivar ----------
    function activar() {
        pal = crearPaleta(colorBase);
        aplicarHoja();
        if (!observer) observer = new MutationObserver(alMutar);
        observer.observe(document.documentElement, {
            childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style"]
        });
    }

    function desactivar() {
        if (observer) observer.disconnect();
        clearTimeout(hojaTimer);
        if (styleEl) styleEl.remove();
        document.querySelectorAll(`[${MARCA}]`).forEach((el) => {
            const est = estadoInline.get(el);
            if (est) {
                for (const p of Object.keys(est)) {
                    const e = est[p];
                    if (el.style.getPropertyValue(p) !== e.puesto) continue; // la web lo cambió después: se respeta
                    if (e.orig) el.style.setProperty(p, e.orig, e.origPrio);
                    else el.style.removeProperty(p);
                }
                estadoInline.delete(el);
            }
            el.removeAttribute(MARCA);
        });
    }

    function configurar(on, color) {
        if (activo) desactivar();
        activo = !!on;
        if (color) colorBase = color;
        if (activo) activar();
    }

    return { configurar };
})();
