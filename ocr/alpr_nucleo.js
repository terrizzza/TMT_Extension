/**
 * alpr_nucleo.js
 *
 * Reconocimiento de matrículas en imágenes (sin dependencias del navegador):
 *  1) Detector YOLOv9 end2end (open-image-models, yolo-v9-t-640): localiza matrículas.
 *     El de 384 no detecta matrículas muy cercanas (fotos de primer plano); el de 640 sí.
 *  2) OCR global (fast-plate-ocr, cct-xs-v2-global, incluye España): lee cada recorte.
 * Las imágenes llegan como { ancho, alto, datos: RGBA Uint8ClampedArray }.
 * Mismo preprocesado que las librerías originales en Python (letterbox gris 114, RGB 0-1;
 * OCR en RGB 128x64 estirado, uint8 NHWC). El OCR europeo (mobile-vit-v2) no carga en
 * onnxruntime-web 1.31 (error de inferencia de formas), por eso se usa el global.
 */

(function (global) {
    "use strict";

    const LADO_DETECTOR = 640;
    const UMBRAL_DETECTOR = 0.4;
    const OCR = { ancho: 128, alto: 64, huecos: 10, alfabeto: "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_", relleno: "_" };
    const CONSONANTES = "BCDFGHJKLMNPRSTVWXYZ";
    const RE_ACTUAL = new RegExp(`^(\\d{4})([${CONSONANTES}]{3})$`);
    const RE_REVERSO = new RegExp(`^([${CONSONANTES}]{3})(\\d{4})$`);

    // Muestreo bilineal de un canal en (x, y) sobre RGBA
    function bilineal(img, x, y, canal) {
        const x0 = Math.max(0, Math.min(img.ancho - 1, Math.floor(x)));
        const y0 = Math.max(0, Math.min(img.alto - 1, Math.floor(y)));
        const x1 = Math.min(img.ancho - 1, x0 + 1);
        const y1 = Math.min(img.alto - 1, y0 + 1);
        const fx = Math.max(0, Math.min(1, x - x0));
        const fy = Math.max(0, Math.min(1, y - y0));
        const d = img.datos;
        const p = (xx, yy) => d[(yy * img.ancho + xx) * 4 + canal];
        return (p(x0, y0) * (1 - fx) + p(x1, y0) * fx) * (1 - fy) + (p(x0, y1) * (1 - fx) + p(x1, y1) * fx) * fy;
    }

    // Letterbox centrado a LADO x LADO (relleno 114), tensor float32 NCHW RGB en [0,1]
    function letterbox(img, lado = LADO_DETECTOR) {
        const r = Math.min(lado / img.alto, lado / img.ancho);
        const anchoNuevo = Math.round(img.ancho * r);
        const altoNuevo = Math.round(img.alto * r);
        const dw = (lado - anchoNuevo) / 2;
        const dh = (lado - altoNuevo) / 2;
        const izquierda = Math.round(dw - 0.1);
        const arriba = Math.round(dh - 0.1);
        const tensor = new Float32Array(3 * lado * lado).fill(114 / 255);
        const plano = lado * lado;
        for (let y = 0; y < altoNuevo; y++) {
            const sy = (y + 0.5) / r - 0.5;
            for (let x = 0; x < anchoNuevo; x++) {
                const sx = (x + 0.5) / r - 0.5;
                const i = (y + arriba) * lado + (x + izquierda);
                tensor[i] = bilineal(img, sx, sy, 0) / 255;
                tensor[plano + i] = bilineal(img, sx, sy, 1) / 255;
                tensor[2 * plano + i] = bilineal(img, sx, sy, 2) / 255;
            }
        }
        return { tensor, r, dw: izquierda, dh: arriba };
    }

    // Recorte de la caja estirado a 128x64 (uint8, NHWC RGB)
    function recorte(img, caja) {
        const x1 = Math.max(0, caja.x1), y1 = Math.max(0, caja.y1);
        const x2 = Math.min(img.ancho, caja.x2), y2 = Math.min(img.alto, caja.y2);
        const escX = (x2 - x1) / OCR.ancho, escY = (y2 - y1) / OCR.alto;
        const salida = new Uint8Array(OCR.ancho * OCR.alto * 3);
        for (let y = 0; y < OCR.alto; y++) {
            const sy = y1 + (y + 0.5) * escY - 0.5;
            for (let x = 0; x < OCR.ancho; x++) {
                const sx = x1 + (x + 0.5) * escX - 0.5;
                const i = (y * OCR.ancho + x) * 3;
                for (let c = 0; c < 3; c++) salida[i + c] = Math.round(bilineal(img, sx, sy, c));
            }
        }
        return salida;
    }

    function decodificar(probabilidades) {
        const n = OCR.alfabeto.length;
        let texto = "", confianza = 1;
        for (let h = 0; h < OCR.huecos; h++) {
            let mejor = 0;
            for (let c = 1; c < n; c++) if (probabilidades[h * n + c] > probabilidades[h * n + mejor]) mejor = c;
            const caracter = OCR.alfabeto[mejor];
            if (caracter !== OCR.relleno) confianza = Math.min(confianza, probabilidades[h * n + mejor]);
            texto += caracter;
        }
        return { texto: texto.replace(/_+$/, "").replace(/_/g, ""), confianza };
    }

    // Matrícula española actual (1234BCD) o con letras delante (BCD1234), normalizada a 1234BCD
    function normalizarMatricula(texto) {
        let m = texto.match(RE_ACTUAL);
        if (m) return m[1] + m[2];
        m = texto.match(RE_REVERSO);
        return m ? m[2] + m[1] : null;
    }

    async function reconocer(ort, sesionDetector, sesionOcr, img) {
        const { tensor, r, dw, dh } = letterbox(img);
        const entrada = new ort.Tensor("float32", tensor, [1, 3, LADO_DETECTOR, LADO_DETECTOR]);
        let filas;
        try {
            const salida = await sesionDetector.run({ [sesionDetector.inputNames[0]]: entrada });
            filas = salida[sesionDetector.outputNames[0]];
        } catch {
            return [];
        }
        const columnas = filas.dims[filas.dims.length - 1];
        const datos = filas.data;
        const resultados = [];
        for (let i = 0; i + columnas <= datos.length; i += columnas) {
            const puntuacion = datos[i + 6];
            if (puntuacion < UMBRAL_DETECTOR) continue;
            const caja = {
                x1: Math.trunc((datos[i + 1] - dw) / r), y1: Math.trunc((datos[i + 2] - dh) / r),
                x2: Math.trunc((datos[i + 3] - dw) / r), y2: Math.trunc((datos[i + 4] - dh) / r)
            };
            if (caja.x2 - caja.x1 < 8 || caja.y2 - caja.y1 < 4) continue;
            const pixeles = recorte(img, caja);
            const salidaOcr = await sesionOcr.run({ [sesionOcr.inputNames[0]]: new ort.Tensor("uint8", pixeles, [1, OCR.alto, OCR.ancho, 3]) });
            const probabilidades = (salidaOcr.plate || salidaOcr[sesionOcr.outputNames[0]]).data;
            const { texto, confianza } = decodificar(probabilidades);
            resultados.push({ texto, matricula: normalizarMatricula(texto), confianza, puntuacion, caja });
        }
        return resultados;
    }

    global.AlprNucleo = { reconocer, normalizarMatricula, letterbox, recorte, decodificar, LADO_DETECTOR };
})(typeof globalThis !== "undefined" ? globalThis : this);
