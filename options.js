document.addEventListener("DOMContentLoaded", () => {
    document.getElementById("openExplorer").addEventListener("click", () => {
        chrome.runtime.sendMessage({ action: "openExplorer" });
    });

    //
    // === INTERRUPTOR GENERAL ===
    //
    const interruptor = document.getElementById("interruptorGeneral");
    function pintarInterruptor(activo) {
        interruptor.classList.toggle("apagado", !activo);
        document.getElementById("interruptorTexto").textContent = activo ? "Apagar funcionalidad completa" : "Encender TMT";
        document.getElementById("estadoGeneral").innerHTML = activo ? "TMT está <b>encendida</b>." : "TMT está <b>apagada</b>: no actúa en ninguna página.";
        document.getElementById("secciones").classList.toggle("desactivadas", !activo);
    }
    chrome.storage.sync.get({ tmtActivo: true }, ({ tmtActivo }) => pintarInterruptor(tmtActivo));
    interruptor.addEventListener("click", () => {
        chrome.storage.sync.get({ tmtActivo: true }, ({ tmtActivo }) => {
            chrome.storage.sync.set({ tmtActivo: !tmtActivo });
            pintarInterruptor(!tmtActivo);
        });
    });

    //
    // === INTERRUPTORES POR FUNCIÓN (activados por defecto salvo data-defecto="false") ===
    //
    document.querySelectorAll("input[data-ajuste]").forEach((input) => {
        const clave = input.dataset.ajuste;
        chrome.storage.sync.get({ [clave]: input.dataset.defecto !== "false" }, (res) => { input.checked = res[clave]; });
        input.addEventListener("change", () => chrome.storage.sync.set({ [clave]: input.checked }));
    });

    //
    // === ATAJOS: se leen de Chrome, que es quien los guarda ===
    //
    const pintarAtajos = () => chrome.commands.getAll((comandos) => {
        document.querySelectorAll(".atajo[data-comando]").forEach((el) => {
            const atajo = comandos.find(c => c.name === el.dataset.comando)?.shortcut;
            el.replaceChildren();
            if (!atajo) {
                const vacio = document.createElement("span");
                vacio.className = "sin-asignar";
                vacio.textContent = "(sin atajo asignado)";
                el.appendChild(vacio);
                return;
            }
            (atajo.includes("+") ? atajo.split("+") : [...atajo.match(/^[⌃⌥⇧⌘]*/)[0], atajo.replace(/^[⌃⌥⇧⌘]*/, "")]).forEach((tecla, i) => {
                if (i) el.append("+");
                const kbd = document.createElement("kbd");
                kbd.textContent = tecla;
                el.appendChild(kbd);
            });
        });
    });
    pintarAtajos();
    document.addEventListener("visibilitychange", () => { if (!document.hidden) pintarAtajos(); });

    document.querySelectorAll("[data-cambiar-atajos]").forEach((boton) => boton.addEventListener("click", () => {
        chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
    }));

    //
    // === POSICIÓN DE BARRA ===
    //
    chrome.storage.sync.get("barraPos", ({ barraPos }) => {
        document.getElementById("barraPos").value = barraPos || "right";
    });

    document.getElementById("barraPos").addEventListener("change", (e) => {
        chrome.storage.sync.set({ barraPos: e.target.value });
    });
});
