// Ejecutar con: node pruebas/test_buscador_ops.js
const assert = require("assert");
const texto = `Hola, el coche 1234 bcd está listo. Otro: 5678-FGH y 9012XYZ.
Al revés: BCD 4321, fgh-8765 y KLM0001. Orden 43956 y la 41500.
Trampas: tel 612345678, CP 28.001, importe 12.345,67€, 1234 ABC (vocal), 12345ABC, AEIO1234, 1234QQQ.`;
global.window = {};
require("../buscador_ops.js");
const { matriculas, ids } = window.BuscadorOps.buscarEnTexto(texto);
assert.deepStrictEqual(matriculas.sort(), ["0001KLM", "1234BCD", "4321BCD", "5678FGH", "8765FGH", "9012XYZ"].sort());
assert.deepStrictEqual(ids.sort(), ["41500", "43956"]);
console.log("OK", matriculas, ids);
