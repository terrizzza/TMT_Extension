/**
 * offscreen.js
 *
 * Documento oculto de la extensión que ejecuta los modelos ONNX (WebAssembly) para leer
 * matrículas en fotos. El service worker le pasa la URL de cada imagen; aquí se descarga
 * (con los permisos de la extensión, sin CORS), se reconoce y se devuelven las matrículas
 * españolas con su caja en píxeles de la imagen original.
 */

(function () {
    "use strict";

    // Fotos enormes se reducen antes de procesar: el detector trabaja a 640 px y así el recorte para el OCR sigue siendo nítido
    const LADO_MAXIMO = 1600;

    ort.env.wasm.wasmPaths = chrome.runtime.getURL("vendor/ort/");
    // Multihilo solo con aislamiento de origen (cross_origin_* en manifest.json); si no, un hilo
    ort.env.wasm.numThreads = crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;

    let sesiones = null;
    let cola = Promise.resolve();

    function cargarSesiones() {
        sesiones ??= Promise.all([
            ort.InferenceSession.create(chrome.runtime.getURL("modelos/detector_matriculas.onnx")),
            ort.InferenceSession.create(chrome.runtime.getURL("modelos/ocr_matriculas.onnx"))
        ]);
        return sesiones;
    }

    async function leerImagen(url) {
        const respuesta = await fetch(url, { credentials: "include" });
        if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
        const mapa = await createImageBitmap(await respuesta.blob());
        const escala = Math.min(1, LADO_MAXIMO / Math.max(mapa.width, mapa.height));
        const ancho = Math.round(mapa.width * escala), alto = Math.round(mapa.height * escala);
        const lienzo = new OffscreenCanvas(ancho, alto);
        const ctx = lienzo.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(mapa, 0, 0, ancho, alto);
        const original = { ancho: mapa.width, alto: mapa.height };
        mapa.close();
        return { img: { ancho, alto, datos: ctx.getImageData(0, 0, ancho, alto).data }, escala, original };
    }

    async function procesar(url) {
        const [detector, ocr] = await cargarSesiones();
        const { img, escala, original } = await leerImagen(url);
        const resultados = await AlprNucleo.reconocer(ort, detector, ocr, img);
        return {
            original,
            matriculas: resultados
                .filter(r => r.matricula && r.confianza >= 0.5)
                .map(r => ({
                    matricula: r.matricula,
                    confianza: r.confianza,
                    caja: { x1: r.caja.x1 / escala, y1: r.caja.y1 / escala, x2: r.caja.x2 / escala, y2: r.caja.y2 / escala }
                }))
        };
    }

    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        if (msg.destino !== "offscreen" || msg.action !== "leerMatriculasFoto") return;
        // Las fotos se procesan de una en una para no saturar el único hilo
        cola = cola.then(() => procesar(msg.url).then(sendResponse, (e) => sendResponse({ error: String(e?.message || e) })));
        return true;
    });
})();
