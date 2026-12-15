// Funciones de comprobación de dominio
function isNorthgateDomain() {
    const host = window.location.hostname;
    const isLocalNg = (window.location.protocol === "file:" && 
        (document.title.includes("NORTHGATE") || window.location.href.includes("NORTHGATE") || window.location.href.includes("ng_matei")));
    return host === "nthp.northgateplc.es" || host.endsWith(".northgateplc.es") || isLocalNg;
}

function isOtherDomain() {
    const host = window.location.hostname;
    return host === "nextfleet.servicenext.eu" || 
           host.endsWith(".nextfleet.servicenext.eu") ||
           host === "nextfleet.services.eu" || 
           host.endsWith(".nextfleet.services.eu") ||
           host.includes("nextfleet") ||
           host === "localhost" || 
           host === "127.0.0.1" ||
           (window.location.protocol === "file:" && (document.title.includes("NEXT FLEET") || document.title.includes("NextFleet")));
}

function isAyvensDomain() {
    return ["online.ayvens.es", "online.sabadellrenting.com"].includes(window.location.hostname);
}

function isOutlookDomain() {
    const host = window.location.hostname;
    return host === "outlook.office.com" || 
           host === "outlook.live.com" || 
           host === "outlook.office365.com" || 
           host.endsWith(".outlook.office.com") || 
           host.endsWith(".outlook.live.com") || 
           host.endsWith(".outlook.office365.com") || 
           host.includes("outlook");
}

// Interruptor general de TMT (options.html): apagado, la extensión no hace nada en ninguna página
let tmtActivo = true;

// Inicialización al cargar la página
let buscarEnOpsActivo = true;

chrome.storage.sync.get({ tmtActivo: true, enableOutlookAutoNg: true, opsVerEnNextfleet: true, enableBuscarEnOps: true }, (cfg) => {
    tmtActivo = cfg.tmtActivo;
    buscarEnOpsActivo = cfg.enableBuscarEnOps;
    if (!tmtActivo) return;
    main(cfg);
    iniciarPuenteOps(cfg);
});

function main(cfg) {
    if (isNorthgateDomain()) {
        if (window.NGCPTBar) {
            window.NGCPTBar.init();
        }
    } else if (isOtherDomain()) {
        if (window.NextfleetBar) {
            window.NextfleetBar.init();
        }
    } else if (isOutlookDomain()) {
        if (window.OutlookAutoNG && cfg.enableOutlookAutoNg) {
            window.OutlookAutoNG.init();
        }
    }
}

// Función para insertar la fecha de hoy en formato DD/MM (XX/YY) en el cursor del elemento activo
function insertAutoDate() {
    const active = document.activeElement;
    if (!active) return;
    if (!(active.tagName === "INPUT" || active.tagName === "TEXTAREA")) return;
    if (typeof active.selectionStart !== "number") return;

    const now = new Date();
    const day = String(now.getDate()).padStart(2, '0');
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const dateStr = `${day}/${month}`;

    const selStart = active.selectionStart;
    const selEnd = active.selectionEnd;
    
    const newValue = 
        active.value.substring(0, selStart) +
        dateStr +
        active.value.substring(selEnd);

    if (active.setRangeText) {
        active.setRangeText(dateStr, selStart, selEnd, "end");
        active.dispatchEvent(new Event('input', { bubbles: true }));
        active.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
        active.value = newValue;
        const newPos = selStart + dateStr.length;
        active.selectionStart = active.selectionEnd = newPos;
        active.dispatchEvent(new Event('input', { bubbles: true }));
        active.dispatchEvent(new Event('change', { bubbles: true }));
    }
}

// Obtiene el texto seleccionado en la página (tanto texto plano como dentro de inputs/textareas)
function getSelectedText() {
    let text = "";
    const active = document.activeElement;
    if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")) {
        const start = active.selectionStart;
        const end = active.selectionEnd;
        if (typeof start === "number" && typeof end === "number") {
            text = active.value.substring(start, end);
        }
    }
    if (!text && window.getSelection) {
        text = window.getSelection().toString();
    }
    return text.trim();
}

// Ejecuta la apertura de una nueva orden de Northgate en base al texto seleccionado
function runAutoNg() {
    const selected = getSelectedText();
    if (!selected) return;

    const url = `https://nthp.northgateplc.es/pro/web/orden.html?id=${encodeURIComponent(selected)}`;
    chrome.runtime.sendMessage({ action: "openTab", url: url });
}
window.runAutoNg = runAutoNg;

// Delegador de mensajes del Background (comandos/atajos)
chrome.runtime.onMessage.addListener((msg) => {
    if (!tmtActivo) return;
    // 1. Comandos globales (disponibles en cualquier dominio)
    if (msg.action === "auto-date") {
        chrome.storage.sync.get("enableAutoDate", ({ enableAutoDate }) => {
            if (enableAutoDate !== false) { // Habilitado por defecto si es undefined
                insertAutoDate();
            }
        });
    } else if (msg.action === "auto-ng") {
        chrome.storage.sync.get("enableAutoNg", ({ enableAutoNg }) => {
            if (enableAutoNg !== false) { // Habilitado por defecto si es undefined
                runAutoNg();
            }
        });
    } else if (msg.action === "buscar-en-ops") {
        if (buscarEnOpsActivo && window.BuscadorOps) window.BuscadorOps.escanear();
    } else if (msg.action === "fixMatriculaCommand") {
        if (window.NGCPTBar && typeof window.NGCPTBar.fixMatricula === "function") {
            window.NGCPTBar.fixMatricula();
        }
    }

    // 2. Comandos específicos de barra por dominio
    if (isNorthgateDomain() && window.NGCPTBar) {
        if (msg.action === "toggleBarra") {
            window.NGCPTBar.toggle();
        }
    } else if (isAyvensDomain() && window.AyvensBar) {
        if (msg.action === "toggleBarra") {
            window.AyvensBar.toggle();
        }
    } else if (isOtherDomain() && window.NextfleetBar) {
        if (msg.action === "toggleBarra") {
            window.NextfleetBar.toggle();
        } else if (msg.action === "inspeccionarOR") {
            window.NextfleetBar.inspeccionarOR(msg.id);
        }
    }

    // 3. Puente de arrastre de archivos desde el explorador TMT
    if (msg.action === "tmtUpdateDraggingFiles") {
        window.postMessage({ type: "TMT_SET_DRAGGING_FILES", files: msg.files }, "*");
    }
});

// Puente con la web de Movidis Ops (misma pestaña): marca data-tmt, recibe peticiones de la web y le reenvía las de TMT
function iniciarPuenteOps(cfg) {
    if (!["ops.movidis.link", "localhost", "127.0.0.1"].includes(location.hostname)) return;

    if (cfg.opsVerEnNextfleet) {
        document.documentElement.dataset.tmt = "1";
        window.addEventListener("message", (e) => {
            if (e.source !== window || e.data?.type !== "TMT_INSPECCIONAR_NEXTFLEET") return;
            const id = String(e.data.id ?? "").trim();
            if (!/^\d{1,10}$/.test(id)) return;
            chrome.runtime.sendMessage({ action: "inspeccionarNextfleet", id }, (encontrada) => {
                if (!encontrada) alert("No hay ninguna pestaña de NextFleet abierta. Ábrela e inicia sesión primero.");
            });
        });
    }

    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        if (msg.action === "abrirOrdenOps") {
            window.postMessage({ type: "TMT_ABRIR_ORDEN", supabase_id: msg.supabase_id }, location.origin);
        } else if (msg.action === "consultarOps") {
            const peticion = crypto.randomUUID();
            const alResponder = (e) => {
                if (e.source !== window || e.data?.type !== "TMT_RESULTADO_ORDENES" || e.data.peticion !== peticion) return;
                window.removeEventListener("message", alResponder);
                clearTimeout(espera);
                sendResponse({ ordenes: e.data.ordenes || [], error: e.data.error });
            };
            const espera = setTimeout(() => {
                window.removeEventListener("message", alResponder);
                sendResponse({ sinOps: true });
            }, 4000);
            window.addEventListener("message", alResponder);
            window.postMessage({ type: "TMT_BUSCAR_ORDENES", peticion, matriculas: msg.matriculas, ids: msg.ids }, location.origin);
            return true;
        }
    });
}

// Respaldo proactivo al entrar arrastrando a la ventana
window.addEventListener("dragenter", () => {
    if (!tmtActivo) return;
    chrome.runtime.sendMessage({ action: "tmtGetDraggingFiles" }, (res) => {
        if (res && res.files) {
            window.postMessage({ type: "TMT_SET_DRAGGING_FILES", files: res.files }, "*");
        }
    });
}, true);
