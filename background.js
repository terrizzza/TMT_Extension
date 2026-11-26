// Atajo de teclado
chrome.commands.onCommand.addListener((command) => {
    if (command === "toggle-barra") {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            if (!tabs[0]) return;
            chrome.tabs.sendMessage(tabs[0].id, { action: "toggleBarra" }).catch(() => {
                // Silenciar error si el script no está cargado
            });
        });
    }
});

// Explorador de archivos (pestaña propia de la extensión): si ya está abierto, se enfoca en vez de duplicarlo
async function abrirExplorador() {
    const url = chrome.runtime.getURL("explorador/index.html");
    const [existente] = await chrome.tabs.query({ url });
    if (existente) {
        await chrome.tabs.update(existente.id, { active: true });
        await chrome.windows.update(existente.windowId, { focused: true });
        chrome.tabs.sendMessage(existente.id, { action: "refreshExplorer" }).catch(() => {});
    } else {
        await chrome.tabs.create({ url });
    }
}

// Movidis Ops: trae al frente la pestaña de NextFleet ya abierta e inspecciona la OR (una pestaña nueva pediría login)
async function inspeccionarNextfleet(id) {
    const [existente] = await chrome.tabs.query({ url: "https://nextfleet.servicenext.eu/*" });
    if (!existente) return false;
    await chrome.tabs.update(existente.id, { active: true });
    await chrome.windows.update(existente.windowId, { focused: true });
    chrome.tabs.sendMessage(existente.id, { action: "inspeccionarOR", id }).catch(() => {});
    return true;
}

// Movidis Ops: la búsqueda y la apertura de órdenes las hace la propia pestaña de Ops (con la sesión del usuario)
async function buscarPestanaOps() {
    const pestanas = await chrome.tabs.query({ url: ["https://ops.movidis.link/*", "http://localhost/*"] });
    return pestanas.find(t => t.url.startsWith("https://ops.movidis.link/")) || pestanas.find(t => t.url.startsWith("http://localhost:5173/"));
}

// Caché compartida entre pestañas para no repetir consultas a Supabase: la misma matrícula/ID
// se pide como mucho una vez cada 5 minutos. En storage.session porque el service worker se
// apaga a los ~30 s de inactividad y una variable en memoria se perdería
const CACHE_OPS_MS = 5 * 60 * 1000;

async function consultarOps(matriculas, ids) {
    const clave = "ops:" + JSON.stringify([[...matriculas].sort(), [...ids].sort()]);
    const { [clave]: guardado } = await chrome.storage.session.get(clave);
    if (guardado && Date.now() - guardado.cuando < CACHE_OPS_MS) return guardado.respuesta;
    const ops = await buscarPestanaOps();
    if (!ops) return { sinOps: true };
    try {
        const respuesta = await chrome.tabs.sendMessage(ops.id, { action: "consultarOps", matriculas, ids });
        if (respuesta && !respuesta.sinOps && !respuesta.error) chrome.storage.session.set({ [clave]: { cuando: Date.now(), respuesta } });
        return respuesta;
    } catch {
        return { sinOps: true };
    }
}

async function abrirEnOps(supabaseId) {
    const ops = await buscarPestanaOps();
    if (!ops) return;
    await chrome.tabs.update(ops.id, { active: true });
    await chrome.windows.update(ops.windowId, { focused: true });
    chrome.tabs.sendMessage(ops.id, { action: "abrirOrdenOps", supabase_id: supabaseId }).catch(() => {});
}

// Matrículas en fotos: los modelos ONNX se ejecutan en un documento offscreen (los service workers no pueden con WebAssembly + DOM)
const fotosLeidas = new Map();
let creandoOffscreen = null;

async function asegurarOffscreen() {
    if (await chrome.offscreen.hasDocument()) return;
    creandoOffscreen ??= chrome.offscreen.createDocument({
        url: "ocr/offscreen.html",
        reasons: ["WORKERS"],
        justification: "Reconocer matrículas en fotos con modelos ONNX en WebAssembly"
    }).finally(() => { creandoOffscreen = null; });
    await creandoOffscreen;
}

async function leerMatriculasFoto(url) {
    if (fotosLeidas.has(url)) return fotosLeidas.get(url);
    try {
        await asegurarOffscreen();
        const resultado = await chrome.runtime.sendMessage({ destino: "offscreen", action: "leerMatriculasFoto", url });
        if (resultado && !resultado.error && !url.startsWith("data:")) fotosLeidas.set(url, resultado);
        return resultado || { error: "Sin respuesta del lector" };
    } catch (e) {
        return { error: String(e?.message || e) };
    }
}

// Al devolver el foco a la pestaña del explorador haciendo clic en ella, actualizar la lista de archivos
chrome.tabs.onActivated.addListener(async (activeInfo) => {
    try {
        const tab = await chrome.tabs.get(activeInfo.tabId);
        const url = chrome.runtime.getURL("explorador/index.html");
        if (tab.url && tab.url.startsWith(url)) {
            chrome.tabs.sendMessage(tab.id, { action: "refreshExplorer" }).catch(() => {});
        }
    } catch {}
});

chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.create({
        id: "abrir-explorador",
        title: "Abrir explorador de archivos",
        contexts: ["action"]
    });
    chrome.contextMenus.create({
        id: "vigilancia",
        title: "Modo vigilancia",
        contexts: ["action"]
    });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === "abrir-explorador") abrirExplorador();
    // Mismo mensaje que el atajo "buscar-en-ops" (modo vigilancia) para la pestaña donde se pulsó el icono
    if (info.menuItemId === "vigilancia" && tab?.id) chrome.tabs.sendMessage(tab.id, { action: "buscar-en-ops" }).catch(() => {});
});

// Escucha globalmente los atajos listados en manifest.json y evita errores si la pestaña no admite content scripts
chrome.commands.onCommand.addListener((command) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (!tabs[0]) return;
        chrome.tabs.sendMessage(tabs[0].id, { action: command })
            .catch(() => {
                // No pasa nada: la pestaña no admite content scripts o no está lista.
            });
    });
});

// Clic en el icono de la extensión
chrome.action.onClicked.addListener((tab) => {
    chrome.tabs.sendMessage(tab.id, { action: "toggleBarra" }).catch(() => {
        // Silenciar error si el script no está cargado
    });
});

let currentDraggingFiles = null;

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.action === "openOptions") {
        chrome.runtime.openOptionsPage();
    } else if (msg.action === "openExplorer") {
        abrirExplorador();
    } else if (msg.action === "openTab") {
        chrome.tabs.create({ url: msg.url });
    } else if (msg.action === "buscarEnOps") {
        consultarOps(msg.matriculas, msg.ids).then(sendResponse);
        return true;
    } else if (msg.action === "leerMatriculasFoto") {
        leerMatriculasFoto(msg.url).then(sendResponse);
        return true;
    } else if (msg.action === "abrirEnOps") {
        abrirEnOps(msg.supabase_id);
    } else if (msg.action === "inspeccionarNextfleet") {
        inspeccionarNextfleet(msg.id).then(sendResponse);
        return true;
    } else if (msg.action === "tmtSetDraggingFiles") {
        currentDraggingFiles = msg.files;
        chrome.tabs.query({}, (tabs) => {
            for (const t of tabs) {
                chrome.tabs.sendMessage(t.id, { action: "tmtUpdateDraggingFiles", files: msg.files }).catch(() => {});
            }
        });
    } else if (msg.action === "tmtClearDraggingFiles") {
        currentDraggingFiles = null;
        chrome.tabs.query({}, (tabs) => {
            for (const t of tabs) {
                chrome.tabs.sendMessage(t.id, { action: "tmtUpdateDraggingFiles", files: null }).catch(() => {});
            }
        });
    } else if (msg.action === "tmtGetDraggingFiles") {
        sendResponse({ files: currentDraggingFiles });
        return true;
    }
});

chrome.commands.onCommand.addListener(async (command) => { // Listener global del atajo corrector de matrículas.
    if (command !== "fix-matricula") return;

    // Ver si el usuario tiene activado el corrector
    const { enableMatShortcut } = await chrome.storage.sync.get("enableMatShortcut");
    if (enableMatShortcut === false) return;

    // Obtener pestaña activa
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (!tabs[0]) return;

        chrome.tabs.sendMessage(tabs[0].id, { action: "fixMatriculaCommand" }).catch(() => {
            // Silenciar error si el script no está cargado
        });
    });
});

