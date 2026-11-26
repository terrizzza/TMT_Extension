/**
 * buscador_ops.js
 *
 * Modo vigilancia (antes "Buscar en Ops"): oscurece la página e ilumina las matrículas (1234ABC / ABC1234, con espacio
 * o guion) e IDs de NextFleet (5 dígitos) que haya en todo el DOM. Al hacer clic en una,
 * se consulta en la pestaña de Movidis Ops abierta y aparece una mini ficha in situ con
 * los datos de la orden y accesos a NextFleet, Ops y Northgate.
 * Las fotos de la página se analizan en segundo plano (ocr/offscreen.js) y sus matrículas
 * se iluminan encima de la propia foto según van saliendo.
 */

window.BuscadorOps = (function () {
    "use strict";

    // Las matrículas actuales solo usan consonantes (sin vocales, Ñ ni Q)
    const CONSONANTES = "BCDFGHJKLMNPRSTVWXYZ";
    const RE_MATRICULA = new RegExp(
        `(?<![\\p{L}\\d])(?:(\\d{4})[ -]?([${CONSONANTES}]{3})|([${CONSONANTES}]{3})[ -]?(\\d{4}))(?![\\p{L}\\d])`,
        "giu"
    );
    // 5 dígitos sueltos: no pegados a letras/dígitos ni dentro de importes (12.345,67)
    const RE_ID = /(?<![\p{L}\d]|\d[.,])\d{5}(?![\p{L}\d]|[.,]\d)/gu;
    const MAX_FOCOS = 300;
    const MAX_FOTOS = 20;

    function coincidencias(texto) {
        const lista = [];
        for (const m of texto.matchAll(RE_MATRICULA)) {
            lista.push({ inicio: m.index, fin: m.index + m[0].length, tipo: "matricula", valor: ((m[1] || m[4]) + (m[2] || m[3])).toUpperCase() });
        }
        for (const m of texto.matchAll(RE_ID)) {
            lista.push({ inicio: m.index, fin: m.index + m[0].length, tipo: "id", valor: m[0] });
        }
        return lista;
    }

    function buscarEnTexto(texto) {
        const lista = coincidencias(texto);
        return {
            matriculas: [...new Set(lista.filter(c => c.tipo === "matricula").map(c => c.valor))],
            ids: [...new Set(lista.filter(c => c.tipo === "id").map(c => c.valor))]
        };
    }

    // Recorre todo el DOM (también texto oculto, shadow roots abiertos e iframes del mismo origen)
    // y devuelve un foco por coincidencia (un Range para texto o el propio campo para inputs)
    // y las fotos con tamaño suficiente para buscar matrículas en ellas
    function localizarFocos() {
        const focos = [];
        const fotos = [];
        const pendientes = [document.body];
        while (pendientes.length && focos.length < MAX_FOCOS) {
            const nodoRaiz = pendientes.pop();
            if (!nodoRaiz) continue;
            const recorrido = document.createTreeWalker(nodoRaiz, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
            for (let nodo = recorrido.currentNode; nodo && focos.length < MAX_FOCOS; nodo = recorrido.nextNode()) {
                if (nodo.nodeType === Node.TEXT_NODE) {
                    if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(nodo.parentNode?.nodeName)) continue;
                    for (const c of coincidencias(nodo.nodeValue)) {
                        const rango = nodo.ownerDocument.createRange();
                        rango.setStart(nodo, c.inicio);
                        rango.setEnd(nodo, c.fin);
                        focos.push({ ...c, rango });
                    }
                    continue;
                }
                if (nodo.id === "tmt-modo-foco") continue;
                if (nodo.shadowRoot) pendientes.push(nodo.shadowRoot);
                if ((nodo.tagName === "INPUT" && nodo.type !== "password") || nodo.tagName === "TEXTAREA") {
                    for (const c of coincidencias(nodo.value || "")) focos.push({ ...c, elemento: nodo });
                }
                if (nodo.tagName === "IFRAME") {
                    try { pendientes.push(nodo.contentDocument?.body); } catch { /* iframe de otro origen */ }
                }
                if (nodo.tagName === "IMG" && esFotoAnalizable(nodo)) fotos.push(nodo);
            }
        }
        // Primero las visibles en pantalla
        fotos.sort((a, b) => Number(enPantalla(b)) - Number(enPantalla(a)));
        return { focos, fotos: fotos.slice(0, MAX_FOTOS) };
    }

    function esFotoAnalizable(img) {
        const r = img.getBoundingClientRect();
        return img.complete && img.naturalWidth >= 160 && img.naturalHeight >= 100 && r.width >= 60 && r.height >= 40
            && /^(https?|blob|data):/.test(img.currentSrc || img.src);
    }

    function enPantalla(el) {
        const r = el.getBoundingClientRect();
        return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
    }

    // Caja de la matrícula (píxeles de la imagen original) en pantalla, teniendo en cuenta object-fit
    function rectanguloEnFoto(img, caja) {
        const r = img.getBoundingClientRect();
        const nw = img.naturalWidth, nh = img.naturalHeight;
        const ajuste = getComputedStyle(img).objectFit;
        let ex = r.width / nw, ey = r.height / nh;
        if (ajuste === "contain" || ajuste === "scale-down") ex = ey = Math.min(ex, ey, ajuste === "scale-down" ? 1 : Infinity);
        else if (ajuste === "cover") ex = ey = Math.max(ex, ey);
        else if (ajuste === "none") ex = ey = 1;
        const ox = r.left + (r.width - nw * ex) / 2, oy = r.top + (r.height - nh * ey) / 2;
        const x1 = Math.max(r.left, ox + caja.x1 * ex), y1 = Math.max(r.top, oy + caja.y1 * ey);
        const x2 = Math.min(r.right, ox + caja.x2 * ex), y2 = Math.min(r.bottom, oy + caja.y2 * ey);
        return { left: x1, top: y1, width: Math.max(0, x2 - x1), height: Math.max(0, y2 - y1) };
    }

    // Rectángulo en coordenadas de la ventana principal (los iframes suman su desplazamiento)
    function rectanguloDe(foco) {
        const r = foco.caja ? rectanguloEnFoto(foco.elemento, foco.caja) : (foco.rango || foco.elemento).getBoundingClientRect();
        let x = r.left, y = r.top;
        let vista = (foco.rango ? foco.rango.startContainer.ownerDocument : foco.elemento.ownerDocument).defaultView;
        while (vista && vista !== window && vista.frameElement) {
            const marco = vista.frameElement.getBoundingClientRect();
            x += marco.left;
            y += marco.top;
            vista = vista.parent;
        }
        return { x, y, ancho: r.width, alto: r.height };
    }

    function visible(rect, foco) {
        if (rect.ancho === 0 || rect.alto === 0) return false;
        if (rect.y + rect.alto < 0 || rect.y > innerHeight || rect.x + rect.ancho < 0 || rect.x > innerWidth) return false;
        const nodo = foco.rango ? foco.rango.startContainer.parentElement : foco.elemento;
        return !nodo?.checkVisibility || nodo.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    }

    // === Modo foco ===
    let host = null;
    let raiz = null;
    let focos = [];
    let ficha = null;
    let fotograma = 0;
    let fotosPendientes = 0;

    const ESTILOS = `
        :host { all: initial; }
        * { box-sizing: border-box; }
        .velo { position: fixed; inset: 0; pointer-events: none; animation: aparecer .25s ease-out both; }
        .velo svg { position: absolute; inset: 0; width: 100%; height: 100%; }
        .velo path { fill: rgba(8, 10, 18, .5); fill-rule: evenodd; }
        .halo { position: fixed; inset: 0; filter: blur(26px); opacity: .85; pointer-events: none; }
        .borde {
            position: fixed; inset: 0; padding: 6px; pointer-events: none;
            background: conic-gradient(from var(--tmt-angulo), #6e5bff, #c64bff, #ff4f9a, #ff8a3d, #ffd23f, #3fd8ff, #6e5bff);
            -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
            -webkit-mask-composite: xor;
            mask-composite: exclude;
            animation: girar 2.6s linear infinite;
        }
        .halo .borde { padding: 34px; }
        .foco {
            position: fixed; border-radius: 6px; cursor: pointer; pointer-events: auto;
            box-shadow: 0 0 0 2px #fff, 0 0 14px 4px rgba(110, 91, 255, .9), 0 0 26px 8px rgba(255, 79, 154, .55);
            animation: latir 1.4s ease-in-out infinite alternate;
        }
        .foco.de-foto::after {
            content: attr(data-texto); position: absolute; left: 50%; bottom: calc(100% + 6px); transform: translateX(-50%);
            padding: 2px 8px; border-radius: 6px; white-space: nowrap;
            background: rgba(18, 20, 30, .9); color: #fff; font: 700 12px ui-monospace, Menlo, monospace; letter-spacing: .05em;
        }
        .foco:hover, .foco.activo { box-shadow: 0 0 0 3px #ffd23f, 0 0 18px 6px rgba(255, 210, 63, .9); animation: none; }
        .foco:focus-visible { outline: 3px solid #fff; outline-offset: 3px; }
        .salir {
            position: fixed; top: 18px; right: 18px; width: 44px; height: 44px; border-radius: 50%;
            pointer-events: auto; cursor: pointer; border: none;
            background: rgba(18, 20, 30, .88); color: #fff; font: 400 28px/1 system-ui, sans-serif;
            box-shadow: 0 6px 22px rgba(0,0,0,.4); transition: transform .12s ease, background-color .12s ease;
        }
        .salir:hover { background: #dc2626; transform: scale(1.06); }
        .salir:focus-visible { outline: 3px solid #fff; outline-offset: 3px; }
        .pildora {
            position: fixed; left: 50%; bottom: 28px; transform: translateX(-50%);
            padding: 10px 18px; border-radius: 999px; pointer-events: none;
            background: rgba(18, 20, 30, .88); color: #fff;
            font: 600 14px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
            box-shadow: 0 8px 30px rgba(0,0,0,.35);
        }
        .ficha {
            position: fixed; width: 470px; max-width: calc(100vw - 16px); pointer-events: auto;
            background: #fff; color: #0f172a; border-radius: 14px;
            box-shadow: 0 16px 48px rgba(15, 23, 42, .35); border: 1px solid #e2e8f0;
            font: 14px/1.4 'Inter', system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
            max-height: 62vh; overflow-y: auto; animation: aparecer .18s ease-out both;
        }
        .estado { padding: 14px 16px; color: #475569; font-weight: 500; }
        .orden { padding: 12px 16px; border-bottom: 1px solid #f1f5f9; display: flex; flex-direction: column; gap: 8px; }
        .orden:last-child { border-bottom: none; }
        .fila { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
        .seccion-cerradas { padding: 6px 16px 4px; font-size: 11px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: #64748b; background: #f8fafc; border-top: 1px solid #e2e8f0; }

        .plate-badge { display: inline-flex; align-items: center; background: #fff; border: 1.5px solid #1e293b; border-radius: 6px; overflow: hidden; height: 28px; box-shadow: 0 1px 3px rgba(0,0,0,.08); font-weight: 800; }
        .plate-badge-eu { background: #003399; color: #fff; font-size: 10.5px; font-weight: 900; padding: 0 7px; height: 100%; display: flex; align-items: center; }
        .plate-badge-nf { background: #fff8f2; border-right: 1.5px solid #fed7aa; font-size: 11.5px; font-weight: 900; padding: 0 7px; height: 100%; display: flex; align-items: center; letter-spacing: -.01em; }
        .plate-badge-nf .nf-n { color: #1e293b; }
        .plate-badge-nf .nf-f { color: #ea580c; margin-left: .5px; }
        .plate-badge-aut { background: #475569; color: #fff; font-size: 10.5px; font-weight: 900; padding: 0 8px; height: 100%; display: flex; align-items: center; letter-spacing: .05em; border-right: 1.5px solid #64748b; }
        .plate-badge.grey { background: #f1f5f9; border-color: #475569; }
        .plate-badge.copiable { cursor: pointer; user-select: none; transition: background-color .15s ease, border-color .15s ease, box-shadow .15s ease, transform .15s ease; }
        .plate-badge.copiable:hover { background-color: #f8fafc; border-color: #0284c7; box-shadow: 0 2px 6px rgba(2,132,199,.16), 0 1px 2px rgba(0,0,0,.04); transform: translateY(-1px); }
        .plate-badge.copiable:active { transform: translateY(0); }
        .plate-badge.copiable:focus-visible { outline: 2px solid #0284c7; outline-offset: 1px; }
        .plate-badge.copiado { border-color: #16a34a; background-color: #f0fdf4; box-shadow: 0 0 0 1px #16a34a, 0 2px 6px rgba(22,163,74,.22); }
        .plate-badge.copiado .plate-badge-text { color: #15803d; font-family: 'Inter', system-ui, sans-serif; font-weight: 800; letter-spacing: .02em; text-align: center; text-transform: none; }
        .plate-badge.copiado .plate-badge-nf { background-color: #dcfce7; border-right-color: #86efac; }
        .plate-badge.copiado .plate-badge-eu, .plate-badge.copiado .plate-badge-aut { background-color: #15803d; }
        .plate-badge-text { padding: 0 10px; font-family: 'SF Mono', Monaco, Menlo, Consolas, monospace; font-size: 15px; color: #0f172a; letter-spacing: .06em; text-transform: uppercase; }

        .status-pill-modern { display: inline-flex; align-items: center; gap: 7px; padding: 5px 13px; border-radius: 9999px; font-size: 12.5px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; background: #f1f5f9; color: #334155; border: 1px solid #e2e8f0; }
        .status-pill-modern.en-curso { background: #ecfdf5; color: #065f46; border-color: #a7f3d0; }
        .status-pill-modern.terminada { background: #eff6ff; color: #1e40af; border-color: #bfdbfe; }
        .status-pill-modern.rechazada { background: #fef2f2; color: #991b1b; border-color: #fecaca; }
        .status-dot { width: 7px; height: 7px; border-radius: 50%; background: #94a3b8; }
        .en-curso .status-dot { background: #10b981; box-shadow: 0 0 0 2px rgba(16,185,129,.25); }
        .terminada .status-dot { background: #2563eb; }
        .rechazada .status-dot { background: #ef4444; }

        .tech-chip { display: inline-flex; align-items: center; gap: 6px; background: #f1f5f9; border: 1px solid #e2e8f0; border-radius: 9999px; padding: 4px 12px; font-size: 13px; font-weight: 600; color: #1e293b; }
        .tech-chip svg { width: 14px; height: 14px; color: #2563eb; flex-shrink: 0; }
        .meta { font-size: 12.5px; color: #64748b; font-weight: 500; }

        .btn-acceso-directo { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px; background: #f0f9ff; color: #0284c7; border: 1.5px solid #bae6fd; border-radius: 6px; font: 700 12px 'Inter', system-ui, sans-serif; cursor: pointer; box-shadow: 0 1px 2px rgba(0,0,0,.04); transition: all .15s cubic-bezier(.4,0,.2,1); white-space: nowrap; }
        .btn-acceso-directo:hover { background: #0284c7; color: #fff; border-color: #0284c7; box-shadow: 0 2px 6px rgba(2,132,199,.3); transform: translateY(-1px); }
        .btn-acceso-directo:disabled { opacity: .4; cursor: default; transform: none; background: #f0f9ff; color: #0284c7; border-color: #bae6fd; box-shadow: none; }
        .btn-acceso-directo img { width: 16px; height: 16px; border-radius: 3px; }

        .orden.cerrada { padding: 7px 16px; gap: 10px; flex-direction: row; align-items: center; justify-content: space-between; color: #fff; border-bottom-color: rgba(255,255,255,.12); }
        .orden.cerrada.terminada { background: #737373; }
        .orden.cerrada.rechazada { background: #193869; }
        .orden.cerrada .izquierda { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
        .orden.cerrada .meta { color: rgba(255,255,255,.88); }
        .orden.cerrada .meta b { color: #fff; font-weight: 700; }
        .orden.cerrada .status-pill-modern { background: rgba(255,255,255,.16); color: #fff; border-color: rgba(255,255,255,.35); }
        .orden.cerrada .status-dot { background: #fff; box-shadow: none; }
        .orden.cerrada .fila { flex-wrap: nowrap; gap: 5px; }
        .orden.cerrada .plate-badge { height: 21px; border-width: 1px; box-shadow: none; }
        .orden.cerrada .plate-badge-text { font-size: 11.5px; padding: 0 5px; letter-spacing: .03em; }
        .orden.cerrada .plate-badge-nf, .orden.cerrada .plate-badge-eu { font-size: 9px; padding: 0 5px; }
        .orden.cerrada .status-pill-modern { font-size: 10px; padding: 2px 8px; gap: 5px; }
        .orden.cerrada .status-dot { width: 5px; height: 5px; }
        .orden.cerrada .meta { font-size: 11px; }
        .orden.cerrada .btn-acceso-directo { height: 22px; width: 24px; padding: 0; justify-content: center; }
        .orden.cerrada .btn-acceso-directo img { width: 13px; height: 13px; }
        .orden.cerrada .btn-acceso-directo span { display: none; }
        .nota { font-size: 12px; color: #b45309; font-weight: 500; }
        @keyframes girar { to { --tmt-angulo: 360deg; } }
        @keyframes latir { from { opacity: .7; } to { opacity: 1; } }
        @keyframes aparecer { from { opacity: 0; } }
        @media (prefers-reduced-motion: reduce) { .borde, .foco { animation: none; } }
    `;

    function activar() {
        if (host) return salir();
        if (!document.getElementById("tmt-velo-propiedad")) {
            // @property no funciona dentro de shadow DOM: se registra en la página
            const estilo = document.createElement("style");
            estilo.id = "tmt-velo-propiedad";
            estilo.textContent = "@property --tmt-angulo { syntax: '<angle>'; inherits: true; initial-value: 0deg; }";
            document.documentElement.appendChild(estilo);
        }
        host = document.createElement("div");
        host.id = "tmt-modo-foco";
        host.style.cssText = "position:fixed;inset:0;z-index:2147483647;pointer-events:none;";
        raiz = host.attachShadow({ mode: "open" });
        raiz.innerHTML = `<style>${ESTILOS}</style>
            <div class="velo"><svg><path></path></svg></div>
            <div class="halo"><div class="borde"></div></div>
            <div class="borde"></div>
            <div class="focos"></div>
            <div class="pildora" role="status" aria-live="polite"></div>
            <button class="salir" type="button" aria-label="Salir del modo vigilancia" title="Salir (Esc)">×</button>`;
        raiz.querySelector(".salir").addEventListener("click", salir);
        document.documentElement.appendChild(host);

        const encontrado = localizarFocos();
        focos = encontrado.focos;
        fotosPendientes = 0;

        EVENTOS_BLOQUEADOS.forEach((tipo) => window.addEventListener(tipo, bloquearInteraccion, true));
        window.addEventListener("scroll", programarDibujo, true);
        window.addEventListener("resize", programarDibujo);
        dibujar();

        const sesion = host;
        chrome.storage.sync.get({ enableFotosOps: true }, ({ enableFotosOps }) => {
            if (host !== sesion) return;
            if (enableFotosOps) analizarFotos(encontrado.fotos, sesion);
            actualizarPildora();
        });
    }

    function actualizarPildora() {
        if (!raiz) return;
        const unicas = new Set(focos.map(f => f.valor)).size;
        const partes = ["Modo vigilancia"];
        if (unicas) partes.push(`${unicas} ${unicas === 1 ? "coincidencia" : "coincidencias"} · haz clic en una`);
        if (fotosPendientes) partes.push(`analizando ${fotosPendientes} ${fotosPendientes === 1 ? "foto" : "fotos"}…`);
        if (partes.length === 1) partes.push("No hay matrículas ni IDs de NextFleet en esta página");
        partes.push("× para salir");
        raiz.querySelector(".pildora").textContent = partes.join(" · ");
        if (!unicas && !fotosPendientes) setTimeout(() => { if (raiz && !focos.length && !fotosPendientes && !ficha) salir(); }, 2200);
    }

    // Cada foto se manda al lector de matrículas de la extensión; sus resultados se añaden como focos según llegan
    function analizarFotos(fotos, sesion) {
        fotosPendientes = fotos.length;
        for (const img of fotos) {
            urlLegible(img.currentSrc || img.src)
                .then((url) => new Promise((r) => chrome.runtime.sendMessage({ action: "leerMatriculasFoto", url }, (res) => r(chrome.runtime.lastError ? null : res))))
                .catch(() => null)
                .then((res) => {
                    if (host !== sesion) return;
                    fotosPendientes--;
                    for (const m of res?.matriculas || []) {
                        // La caja llega en píxeles de la imagen descargada; se reescala por si la mostrada tiene otra resolución
                        const ex = img.naturalWidth / (res.original?.ancho || img.naturalWidth);
                        const ey = img.naturalHeight / (res.original?.alto || img.naturalHeight);
                        const caja = { x1: m.caja.x1 * ex, y1: m.caja.y1 * ey, x2: m.caja.x2 * ex, y2: m.caja.y2 * ey };
                        focos.push({ tipo: "matricula", valor: m.matricula, elemento: img, caja, deFoto: true });
                    }
                    actualizarPildora();
                    dibujar();
                });
        }
    }

    // Las blob: solo existen dentro de la página: se convierten a data: para que la extensión pueda leerlas
    async function urlLegible(url) {
        if (!url.startsWith("blob:")) return url;
        const blob = await (await fetch(url)).blob();
        return await new Promise((r, f) => {
            const lector = new FileReader();
            lector.onload = () => r(lector.result);
            lector.onerror = f;
            lector.readAsDataURL(blob);
        });
    }

    function salir() {
        EVENTOS_BLOQUEADOS.forEach((tipo) => window.removeEventListener(tipo, bloquearInteraccion, true));
        window.removeEventListener("scroll", programarDibujo, true);
        window.removeEventListener("resize", programarDibujo);
        cancelAnimationFrame(fotograma);
        host?.remove();
        host = raiz = ficha = null;
        focos = [];
        fotosPendientes = 0;
    }

    function programarDibujo() {
        cancelAnimationFrame(fotograma);
        fotograma = requestAnimationFrame(dibujar);
    }

    // Recalcula los huecos del velo y los focos clicables (tras scroll, resize o cambios del DOM)
    function dibujar() {
        if (!raiz) return;
        const margen = 4;
        let huecos = "";
        const capa = raiz.querySelector(".focos");
        const activo = ficha?.foco;
        capa.replaceChildren();
        for (const foco of focos) {
            const r = rectanguloDe(foco);
            if (!visible(r, foco)) continue;
            const x = r.x - margen, y = r.y - margen, an = r.ancho + margen * 2, al = r.alto + margen * 2;
            huecos += `M${x + 6},${y}h${an - 12}a6,6 0 0 1 6,6v${al - 12}a6,6 0 0 1 -6,6h${-(an - 12)}a6,6 0 0 1 -6,-6v${-(al - 12)}a6,6 0 0 1 6,-6z`;
            const boton = document.createElement("div");
            boton.className = "foco" + (foco === activo ? " activo" : "") + (foco.deFoto ? " de-foto" : "");
            if (foco.deFoto) boton.dataset.texto = foco.valor;
            boton.setAttribute("role", "button");
            boton.tabIndex = 0;
            boton.title = foco.tipo === "id" ? `Ver OR ${foco.valor} en Ops` : `Ver matrícula ${foco.valor} en Ops${foco.deFoto ? " (leída de la foto)" : ""}`;
            boton.style.cssText = `left:${x}px;top:${y}px;width:${an}px;height:${al}px;`;
            boton.addEventListener("click", () => abrirFicha(foco));
            boton.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") abrirFicha(foco); });
            capa.appendChild(boton);
        }
        raiz.querySelector(".velo path").setAttribute("d", `M0,0H${innerWidth}V${innerHeight}H0Z${huecos}`);
        if (ficha) colocarFicha();
    }

    // Mientras dura el modo foco: sin clics ni teclas sobre la página (el scroll sigue funcionando).
    // Solo se sale con la × (o Esc): un clic en la zona oscura no cierra
    const EVENTOS_BLOQUEADOS = ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "contextmenu", "keydown", "keypress", "keyup"];
    const TECLAS_SCROLL = ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"];

    function bloquearInteraccion(e) {
        if (e.composedPath().includes(host)) {
            if (e.type === "keydown" && e.key === "Escape") salir();
            return;
        }
        if (e.type === "keydown" && e.key === "Escape") return salir();
        if (e.type.startsWith("key") && TECLAS_SCROLL.includes(e.key)) return;
        e.stopPropagation();
        e.preventDefault();
    }

    // === Mini ficha in situ ===
    function abrirFicha(foco) {
        raiz.querySelector(".ficha")?.remove();
        const div = document.createElement("div");
        div.className = "ficha";
        div.setAttribute("role", "dialog");
        div.setAttribute("aria-label", `Orden ${foco.valor}`);
        raiz.appendChild(div);
        ficha = { foco, div };
        dibujar();
        consultar(foco, div);
    }

    function colocarFicha() {
        const r = rectanguloDe(ficha.foco);
        const alto = ficha.div.offsetHeight || 160;
        const x = Math.min(Math.max(8, r.x), innerWidth - ficha.div.offsetWidth - 8);
        const abajo = r.y + r.alto + 10;
        const y = abajo + alto > innerHeight - 8 ? Math.max(8, r.y - alto - 10) : abajo;
        ficha.div.style.left = `${x}px`;
        ficha.div.style.top = `${y}px`;
    }

    function estadoFicha(div, texto) {
        const e = document.createElement("div");
        e.className = "estado";
        e.textContent = texto;
        div.replaceChildren(e);
        if (ficha?.div === div) colocarFicha();
    }

    // La caché vive en el service worker (compartida entre pestañas, 5 min): aquí solo se pide
    function consultar(foco, div) {
        estadoFicha(div, `Buscando ${foco.valor} en Ops…`);
        const peticion = foco.tipo === "id" ? { matriculas: [], ids: [foco.valor] } : { matriculas: [foco.valor], ids: [] };
        chrome.runtime.sendMessage({ action: "buscarEnOps", ...peticion }, (res) => {
            if (ficha?.div !== div) return;
            if (chrome.runtime.lastError || !res) return estadoFicha(div, "No se pudo contactar con Ops.");
            if (res.sinOps) return estadoFicha(div, "Abre Movidis Ops en una pestaña e inicia sesión.");
            if (res.error) return estadoFicha(div, `Ops devolvió un error: ${res.error}`);
            pintarFicha(div, res.ordenes, foco);
        });
    }

    const esCerrada = (estado) => /TERMINAD|RECHAZAD|ANULAD/.test(estado);
    const claseEstado = (estado) => estado.includes("CURSO") ? "en-curso" : estado.includes("TERMINAD") ? "terminada" : /RECHAZAD|ANULAD/.test(estado) ? "rechazada" : "";

    function el(etiqueta, clase, texto) {
        const e = document.createElement(etiqueta);
        if (clase) e.className = clase;
        if (texto !== undefined) e.textContent = texto;
        return e;
    }

    function placa(tipo, texto) {
        const p = el("span", "plate-badge" + (tipo === "aut" ? " grey" : ""));
        if (tipo === "nf") {
            const nf = el("span", "plate-badge-nf");
            nf.append(el("span", "nf-n", "N"), el("span", "nf-f", "F"));
            p.appendChild(nf);
        } else {
            p.appendChild(el("span", tipo === "aut" ? "plate-badge-aut" : "plate-badge-eu", tipo === "aut" ? "AUT" : "E"));
        }
        const valor = el("span", "plate-badge-text", texto || "---");
        p.appendChild(valor);
        if (texto && texto !== "---") {
            p.classList.add("copiable");
            p.setAttribute("role", "button");
            p.tabIndex = 0;
            p.title = `Clic para copiar ${texto}`;
            const copiar = () => {
                copiarTexto(texto);
                valor.style.minWidth = `${valor.offsetWidth}px`;
                valor.textContent = "✓ Copiado";
                p.classList.add("copiado");
                clearTimeout(p._restaurar);
                p._restaurar = setTimeout(() => {
                    valor.textContent = texto;
                    p.classList.remove("copiado");
                }, 1500);
            };
            p.addEventListener("click", copiar);
            p.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); copiar(); } });
        }
        return p;
    }

    function copiarTexto(texto) {
        navigator.clipboard?.writeText(texto).catch(() => copiarConAreaTemporal(texto)) ?? copiarConAreaTemporal(texto);
    }

    function copiarConAreaTemporal(texto) {
        const area = document.createElement("textarea");
        area.value = texto;
        area.style.cssText = "position:fixed;left:-9999px;top:0;";
        document.body.appendChild(area);
        area.select();
        document.execCommand("copy");
        area.remove();
    }

    function pildoraEstado(estado) {
        const p = el("span", `status-pill-modern ${claseEstado(estado)}`);
        p.append(el("span", "status-dot"), el("span", "", estado || "PENDIENTE"));
        return p;
    }

    function boton(texto, icono, habilitado, accion) {
        const b = el("button", "btn-acceso-directo");
        b.type = "button";
        b.title = habilitado ? `Ver en ${texto}` : `Sin datos para abrir en ${texto}`;
        b.disabled = !habilitado;
        const img = el("img");
        img.src = chrome.runtime.getURL(icono);
        img.alt = "";
        b.append(img, el("span", "", texto));
        if (habilitado) b.addEventListener("click", accion);
        return b;
    }

    function botonesOrden(o, nota) {
        const fila = el("div", "fila");
        fila.append(
            boton("NextFleet", "iconos/nextfleet.png", /^\d+$/.test(o.id), () => {
                chrome.runtime.sendMessage({ action: "inspeccionarNextfleet", id: o.id }, (encontrada) => {
                    if (encontrada) return salir();
                    nota.textContent = "No hay ninguna pestaña de NextFleet abierta.";
                });
            }),
            boton("Ops", "iconos/movidis.png", true, () => {
                chrome.runtime.sendMessage({ action: "abrirEnOps", supabase_id: o.supabase_id });
                salir();
            }),
            boton("Northgate", "iconos/northgate.png", /^\d+$/.test(o.autorizacion), () => {
                chrome.runtime.sendMessage({ action: "openTab", url: `https://nthp.northgateplc.es/pro/web/orden.html?id=${encodeURIComponent(o.autorizacion)}` });
                salir();
            })
        );
        return fila;
    }

    const ICONO_LLAVE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>';

    function ordenAbierta(o) {
        const fila = el("div", "orden");
        const nota = el("div", "nota");
        const placas = el("div", "fila");
        placas.append(placa("nf", o.id), placa("e", o.matricula), pildoraEstado(o.estado));
        const info = el("div", "fila");
        const tecnico = el("span", "tech-chip");
        tecnico.innerHTML = ICONO_LLAVE;
        tecnico.appendChild(el("span", "", o.tecnico || "Sin asignar"));
        info.appendChild(tecnico);
        if (o.autorizacion) info.appendChild(placa("aut", o.autorizacion));
        info.appendChild(el("span", "meta", [o.flota, o.fecha].filter(Boolean).join(" · ")));
        fila.append(placas, info, botonesOrden(o, nota), nota);
        return fila;
    }

    // Mismos colores que las filas cerradas de la tabla de Ops (--estado-terminado-bg / --estado-rechazada-bg)
    function ordenCerrada(o) {
        const fila = el("div", `orden cerrada ${claseEstado(o.estado) || "terminada"}`);
        const izquierda = el("div", "izquierda");
        const placas = el("div", "fila");
        placas.append(placa("nf", o.id), placa("e", o.matricula), pildoraEstado(o.estado));
        const meta = el("span", "meta");
        meta.append(el("b", "", o.tecnico || "Sin técnico"), ` · ${[o.flota, o.fecha].filter(Boolean).join(" · ")}`);
        izquierda.append(placas, meta);
        fila.append(izquierda, botonesOrden(o, el("span")));
        return fila;
    }

    function pintarFicha(div, ordenes, foco) {
        if (!ordenes.length) return estadoFicha(div, `${foco.valor} no está en Ops.`);
        div.replaceChildren();
        const abiertas = ordenes.filter(o => !esCerrada(o.estado));
        const cerradas = ordenes.filter(o => esCerrada(o.estado));
        abiertas.forEach(o => div.appendChild(ordenAbierta(o)));
        if (cerradas.length) {
            div.appendChild(el("div", "seccion-cerradas", `Cerradas (${cerradas.length})`));
            cerradas.forEach(o => div.appendChild(ordenCerrada(o)));
        }
        if (ficha?.div === div) colocarFicha();
    }

    return { escanear: activar, buscarEnTexto };
})();
