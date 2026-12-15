// Reorganización de NextFleet: se inyecta al empezar (sin parpadeo) y se quita si está desactivado en Opciones.
(() => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = chrome.runtime.getURL("nextfleet_tema.css");
    document.documentElement.appendChild(link);

    // Con la reorganización, el menú lateral va siempre plegado: si NextFleet lo despliega, se pulsa su botón (oculto por CSS)
    let activo = true, ultimoClic = 0;
    const plegarMenu = () => {
        // Pausa entre clics: el observador salta varias veces antes de que NextFleet repinte, y un segundo clic lo reabriría
        if (activo && document.querySelector(".menuApp ul.menu_opcion") && Date.now() - ultimoClic > 800) {
            ultimoClic = Date.now();
            document.querySelector("#headerApp .header_item1 .material-symbols-outlined")?.click();
        }
    };

    // Operaciones: botón Nuevo arriba (pulsa el original, oculto por CSS) y buscador de la tabla renombrado
    const nodo = (html) => { const t = document.createElement("template"); t.innerHTML = html; return t.content.firstElementChild; };
    const montarExtras = () => {
        const resumen = document.querySelector(".botonResumenOperaciones");
        const buscador = resumen && document.querySelector(".barraHerramientasTabla .contenedor-buscador input");
        if (!activo) {
            document.querySelectorAll(".tmt-nuevo, .tmt-opciones, .tmt-opciones-menu").forEach((el) => el.remove());
            if (buscador?.dataset.tmtPlaceholder) buscador.placeholder = buscador.dataset.tmtPlaceholder;
            return;
        }
        if (resumen && !resumen.previousElementSibling?.classList.contains("tmt-nuevo")) {
            const nuevo = nodo('<button type="button" class="tmt-nuevo btn conBorde sinSombra coloresBotonNuevo"><span class="material-symbols-outlined">add_circle</span>Nuevo</button>');
            nuevo.addEventListener("click", () => document.querySelector(".contenedor-tabla .coloresBotonNuevo")?.click());
            resumen.before(nuevo);
        }
        document.querySelectorAll(".table tbody td > .titulo-Pagina.input-group:has(> .botonAccion)").forEach((grupo) => {
            if (grupo.nextElementSibling?.classList.contains("tmt-opciones")) return;
            const boton = nodo('<button type="button" class="tmt-opciones" aria-haspopup="menu">Opciones<span class="material-symbols-outlined">expand_more</span></button>');
            boton.addEventListener("click", (e) => { e.stopPropagation(); abrirOpciones(boton, grupo); });
            boton.addEventListener("dblclick", (e) => e.stopPropagation());
            grupo.after(boton);
        });
        if (buscador && buscador.placeholder !== "Filtrar en las listadas") {
            buscador.dataset.tmtPlaceholder = buscador.placeholder;
            buscador.placeholder = "Filtrar en las listadas";
        }
    };

    // Menú "Opciones" de cada fila: lista las acciones de NextFleet (ocultas por CSS) y pulsa la original
    const cerrarOpciones = () => document.querySelector(".tmt-opciones-menu")?.remove();
    const abrirOpciones = (boton, grupo) => {
        const yaAbierto = document.querySelector(".tmt-opciones-menu")?.tmtBoton === boton;
        cerrarOpciones();
        if (yaAbierto) return;
        const menu = nodo('<div class="tmt-opciones-menu" role="menu"></div>');
        menu.tmtBoton = boton;
        grupo.querySelectorAll(".botonAccion").forEach((accion) => {
            const item = nodo('<button type="button" role="menuitem"><span class="material-symbols-outlined"></span><span></span></button>');
            item.firstChild.textContent = accion.textContent.trim();
            item.lastChild.textContent = accion.title || accion.textContent.trim();
            item.disabled = accion.classList.contains("botonAccionDesactivado");
            if (accion.textContent.trim() === "delete") item.classList.add("tmt-peligro");
            item.addEventListener("click", (e) => { e.stopPropagation(); cerrarOpciones(); accion.click(); });
            menu.appendChild(item);
        });
        document.body.appendChild(menu);
        const r = boton.getBoundingClientRect();
        const arriba = r.bottom + menu.offsetHeight > innerHeight - 8;
        menu.style.top = `${arriba ? r.top - menu.offsetHeight - 4 : r.bottom + 4}px`;
        menu.style.left = `${Math.max(8, r.right - menu.offsetWidth)}px`;
        menu.querySelector("button:not(:disabled)")?.focus();
    };
    document.addEventListener("click", (e) => { if (!e.target.closest?.(".tmt-opciones-menu")) cerrarOpciones(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") cerrarOpciones(); });
    addEventListener("scroll", cerrarOpciones, true);
    addEventListener("resize", cerrarOpciones);

    new MutationObserver(() => { plegarMenu(); montarExtras(); }).observe(document.documentElement, { childList: true, subtree: true });

    const aplicar = (on) => { activo = on; link.disabled = !on; plegarMenu(); montarExtras(); };
    chrome.storage.sync.get({ nfTema: true, tmtActivo: true }, (res) => aplicar(res.nfTema && res.tmtActivo));
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "sync" || (!changes.nfTema && !changes.tmtActivo)) return;
        chrome.storage.sync.get({ nfTema: true, tmtActivo: true }, (res) => aplicar(res.nfTema && res.tmtActivo));
    });
})();
