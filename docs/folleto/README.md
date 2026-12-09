# Folleto comercial

El folleto que se le manda a un cliente potencial. Dos hojas A4, en dos versiones:
con la propuesta económica y sin ella.

## Los archivos

| | |
|---|---|
| `folleto.html` | **El único lugar donde se edita el texto.** Lleva la captura de pantalla embebida. |
| `generar-pdf.mjs` | Arma los dos PDF a partir de ese archivo. |
| `Sistema-para-casas-de-cambio.pdf` | Con precios. |
| `Sistema-para-casas-de-cambio-sin-precios.pdf` | Sin la sección de propuesta económica. |

**No hay dos copias del texto.** La versión sin precios sale de la misma fuente, sacándole
la sección: mantener dos archivos termina siempre igual, se corrige una frase en uno y el
otro sigue diciendo lo viejo, y nadie se entera hasta que los dos están en manos de dos
personas distintas.

## Regenerar los PDF

Desde la raíz del repositorio:

```
node docs/folleto/generar-pdf.mjs
```

Necesita Playwright con Chromium. Si no está:

```
npm i -D playwright && npx playwright install chromium
```

El script deja también los `.html` intermedios al lado de los PDF. No se versionan: son
el paso intermedio, no la fuente.

## Dos hojas, y hay que mirarlas

Todo el CSS de impresión —tamaños, interlineados, dónde corta cada hoja— está calibrado
para que cada versión entre en **dos hojas exactas**. Es frágil a propósito: una hoja de
más se nota, y una hoja a medio llenar también.

Por eso, cada vez que se toca el texto, **mirar los PDF antes de mandarlos**. Agregar un
par de renglones alcanza para que se vaya a tres hojas, y el aire de la versión sin precios
está calibrado aparte, porque sin la sección de precios la última hoja queda corta.

Al agregar la cartera de cheques (1/12/2026) hubo que acortar dos frases del texto viejo
—la de cotizaciones de referencia y la lista larga de salidas del rechazo— para que el
grupo nuevo entrara sin pasarse de hoja.
