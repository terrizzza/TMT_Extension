// Barra de AYVENS / Sabadell Renting: desglose de M/O (O) y Materiales (M, T) de la tabla dtgDesgloses (todas las páginas).
window.AyvensBar = (function () {
    const ID = "tmt-barra-ayvens";
    // Colores de marca Ayvens: azul marino y turquesa
    const MARINO = "#0F3549", TURQUESA = "#7DC9C9", TURQUESA_CLARO = "#A3DCDC";
    let totales = null;

    // "1.234,56" / "-4,21" → céntimos (enteros para no arrastrar errores de coma flotante)
    function aCentimos(texto) {
        const n = parseFloat(texto.replace(/[\s€.]/g, "").replace(",", "."));
        return isNaN(n) ? 0 : Math.round(n * 100);
    }

    function formato(cent) {
        return (cent / 100).toFixed(2).replace(".", ",");
    }

    function paginaActual() {
        const nums = document.querySelectorAll("#dtgDesgloses .rgInfoPart strong");
        return nums.length >= 2 ? { pag: +nums[0].textContent, de: +nums[1].textContent } : { pag: 1, de: 1 };
    }

    function leerFilas() {
        return [...document.querySelectorAll("#dtgDesgloses tr.rgRow, #dtgDesgloses tr.rgAltRow")]
            .map(tr => ({ motivo: tr.cells[0].textContent.trim(), importe: tr.cells[1].textContent.trim() }));
    }

    // El cambio de página lo hace ng_main_bridge.js (MAIN world, tiene acceso a $find de Telerik)
    async function irAPagina(n) {
        if (paginaActual().pag === n) return;
        window.dispatchEvent(new CustomEvent("tmt-ayvens-pagina", { detail: n }));
        for (let i = 0; i < 100; i++) {
            await new Promise(r => setTimeout(r, 100));
            if (paginaActual().pag === n) return;
        }
        throw new Error(`No se pudo cargar la página ${n} del desglose.`);
    }

    async function calcular() {
        if (!document.getElementById("dtgDesgloses")) return alert("TMT: no hay tabla de desgloses en esta página.");
        const btn = document.getElementById("ay_calc");
        btn.textContent = "CALCULANDO...";
        const inicio = paginaActual();
        let mo = 0, mat = 0;
        const raras = [];
        try {
            for (let p = 1; p <= inicio.de; p++) {
                await irAPagina(p);
                for (const f of leerFilas()) {
                    const letra = (f.motivo.match(/^([A-Za-z]+)\s*:/) || [])[1];
                    if (letra === "O") mo += aCentimos(f.importe);
                    else if (letra === "M" || letra === "T") mat += aCentimos(f.importe);
                    else raras.push(`${f.motivo} (${f.importe})`);
                }
            }
            await irAPagina(inicio.pag);
        } catch (e) {
            btn.textContent = "CALCULAR IMPORTES";
            return alert("TMT: " + e.message);
        }
        totales = { mo, mat, total: mo + mat };
        pintar();
        btn.textContent = "CALCULAR IMPORTES";
        if (raras.length) alert("TMT: líneas con letra desconocida (no sumadas):\n\n" + raras.join("\n"));
    }

    function boton(texto, onClick, extra = {}) {
        const b = document.createElement("button");
        b.textContent = texto;
        Object.assign(b.style, {
            flex: "1", width: "100%", padding: "10px 6px", textAlign: "center", background: TURQUESA, color: MARINO,
            fontWeight: "bold", border: `1px solid ${TURQUESA}`, borderRadius: "4px", cursor: "pointer", fontSize: "14px",
            boxSizing: "border-box", whiteSpace: "nowrap"
        }, extra);
        b.addEventListener("mouseover", () => b.style.background = TURQUESA_CLARO);
        b.addEventListener("mouseout", () => b.style.background = TURQUESA);
        b.addEventListener("click", onClick);
        return b;
    }

    function copiar(clave, etiqueta, btn) {
        if (!totales) return;
        navigator.clipboard.writeText(formato(totales[clave]));
        btn.textContent = "¡Copiado!";
        setTimeout(() => btn.textContent = `${etiqueta} ${formato(totales[clave])}`, 1200);
    }

    function pintar() {
        document.getElementById("ay_mat").textContent = `MAT. ${formato(totales.mat)}`;
        document.getElementById("ay_mo").textContent = `M/O ${formato(totales.mo)}`;
        const t = document.getElementById("ay_total");
        t.textContent = `TOTAL ${formato(totales.total)}`;
        t.style.display = "block";
    }

    function crear() {
        const barra = document.createElement("div");
        barra.id = ID;
        Object.assign(barra.style, {
            position: "fixed", top: "0", right: "0", width: "280px", height: "100vh", backgroundColor: MARINO,
            color: "white", display: "flex", flexDirection: "column", padding: "12px", gap: "10px", zIndex: "999999999",
            borderLeft: `3px solid ${TURQUESA}`, boxShadow: "-2px 0px 5px rgba(0,0,0,0.4)", boxSizing: "border-box"
        });

        const fila = document.createElement("div");
        Object.assign(fila.style, { display: "flex", gap: "8px" });
        const bMat = boton("Materiales", () => copiar("mat", "MAT.", bMat));
        bMat.id = "ay_mat";
        const bMo = boton("M/O", () => copiar("mo", "M/O", bMo));
        bMo.id = "ay_mo";
        fila.append(bMat, bMo);

        const bTotal = boton("TOTAL", () => copiar("total", "TOTAL", bTotal), { display: "none", flex: "none" });
        bTotal.id = "ay_total";
        const bCalc = boton("CALCULAR IMPORTES", calcular, { flex: "none" });
        bCalc.id = "ay_calc";

        barra.append(boton("OCULTAR", toggle, { flex: "none" }), fila, bTotal, bCalc);
        document.documentElement.appendChild(barra);
    }

    function toggle() {
        const barra = document.getElementById(ID);
        if (!barra) return crear();
        barra.style.display = barra.style.display === "none" ? "flex" : "none";
    }

    return { toggle };
})();
