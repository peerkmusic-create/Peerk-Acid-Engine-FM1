# Peerk Acid Engine · FM-1

[**Abrir Acid Engine e instalar el firmware**](https://peerkmusic-create.github.io/Peerk-Acid-Engine-FM1/)

Instrumento web autónomo con el motor de Peerk Acid Engine 0.4.9 y editor USB para M-VAVE FM-1 con Acid Solo 0.3.0.

## Tocar en el navegador

Abre la página con Chrome o Edge de escritorio y pulsa **Play**. La síntesis se ejecuta en tu ordenador. No hace falta una FM-1 para tocar, programar ni exportar. Para uso local, descarga el proyecto, descomprímelo y ejecuta `python3 -m http.server 8000` en la carpeta que contiene `index.html`. Abre [localhost](http://localhost:8000).

- **Preset / Memory** reúne 31 patrones Acid y 75 clips MIDI del VST. Usa **Fijar sonido** y **Fijar patrón** con los presets Acid.
- **Synth, Dist, Mod, Echo, Reverb y Evolve** dan acceso al motor y a las escenas A/B. Arrastra los mandos verticalmente, usa Mayús para afinar y doble clic para recuperar el valor de fábrica. **Más** muestra los 122 parámetros.
- **Entrada MIDI** permite tocar el instrumento desde un dispositivo que emita notas. Los CC 74, 71, 1 y 7 ajustan filtro, resonancia, intensidad y salida. Con el secuenciador parado también puedes tocar con A W S E D F T G Y H U J K. Espacio inicia o detiene la reproducción.
- **Acid** admite 16 bancos de 64 pasos. Pulsa una celda para poner o borrar una nota. Ajusta acento, slide, puerta, repeticiones y probabilidad. Usa **Generar** y **Mutate** con el transporte detenido.
- **MIDI In** abre archivos. También puedes arrastrarlos al instrumento. Haz doble clic en el piano roll para crear o eliminar notas. Selecciona una nota para editar el inicio y la duración en ticks, la velocidad, el canal y el tono. **Exit MIDI** vuelve al patrón Acid anterior.
- **MIDI Out** conserva los bytes del MIDI original hasta que se edita. Después exporta los eventos de nota a una sola pista con el BPM de la sesión. La síntesis es monofónica. La exportación del patrón Acid convierte las notas y el ritmo, sin automatizaciones de síntesis ni decisiones aleatorias.
- **WAV** renderiza un ciclo desde el motor web a 44,1 kHz y 16 bits estéreo. **Save** y **Load** conservan la sesión del banco activo en un archivo `.acid.json`. Guarda antes de cerrar.

## Conexión en ambos sentidos

Con la FM-1 encendida, usa un cable USB de datos y abre la web mediante HTTPS o localhost. Autoriza Web MIDI con SysEx. Pulsa **Conectar FM-1** y selecciona la entrada y la salida de la misma unidad. El editor verifica la identidad `FM-1_731000300` y lee la máquina. La sesión web se conserva.

1. En **Editar FM-1**, los mandos de la web modifican la unidad. La web vuelve a leer los cambios de parámetros, patrón y transporte que notifica el panel físico.
2. **Escuchar en web** activa una segunda instancia del motor del VST a partir de esos datos. Es una reproducción local del patrón. Las salidas pueden tener distinto timbre y desfase. No se envía audio por SysEx. El firmware 0.3.0 procesa su teclado internamente. La reproducción de cada tecla en el ordenador depende de que se reciban mensajes Note On y Note Off.
3. **Editar web** vuelve a la sesión autónoma. **FM-1 → Web** y **Web → FM-1** copian el sonido, el patrón, los bloqueos y las escenas A/B al banco de destino activo. Selecciónalo antes de copiar. Se pide confirmación y se comprueba la lectura posterior. Descarga la copia del último destino si necesitas recuperarlo.
4. Si el clip MIDI supera 64 pasos, el envío usa el bloque que incluye la página visible. La conversión redondea las notas a semicorcheas y reduce los acordes a una voz. **Convertir** permite revisar el resultado en local. Conserva el MIDI original para no perder sus demás datos.
5. Pulsa **SAVE** en la FM-1 para conservar la sesión al apagar. Si falla la comunicación, usa **Volver a leer** antes de continuar.

## Instalador online

**Prueba de protocolo por simulación. Queda pendiente comprobar la escritura en una unidad física.** La instalación sustituye el firmware. Haz una copia de seguridad antes de continuar. Usa una sola FM-1, alimentación estable y cable de datos. Cierra las demás aplicaciones MIDI y desconecta el enlace del editor. No cierres la pestaña ni retires el cable durante la actualización.

En **Instalar firmware**, pulsa **Identificar FM-1**. El instalador comprueba el archivo integrado, el modelo y la identidad antes de habilitar la confirmación. Usa el protocolo clásico, espera al cargador de actualización y comprueba la versión completa después del reinicio. Si la unidad está en modo de actualización, el instalador intenta reanudar la fase de escritura. No instala sobre FM1 Open.

[Descargar Acid Solo 0.3.0](firmware/Peerk_Acid_Solo_FM1_0.3.0.fwsc) · SHA-256 `0ae41bbdc2869402bd413e2ed742ef7d073a3fe73874a8ea24f268009ae067ed`.

## Fuentes y pruebas

El motor WebAssembly se compila con Zig 0.14.1 a partir de Engine.h, Effects.h y Scales.h del VST 0.4.9. El adaptador web utiliza el estado, los patrones y el protocolo de Acid Solo. El navegador no carga la DLL de Windows. El paquete del firmware se conserva sin cambios.

```sh
sh src/build-engine.sh
python3 src/build.py
node tests/engine.cjs
node tests/worklet.cjs
node tests/integration.cjs
python3 -B tests/classic.py
```

El binario WebAssembly ya está incluido. Para cambios de interfaz basta con el segundo comando. Pruebas ejecutadas con Node 24 y Python 3.12. Cubren audio, importación de MIDI, ida y vuelta por SysEx simulado y respuestas del instalador frente al actualizador de referencia.

- [Fuentes correspondientes de Acid Solo y componentes del SDK](source/Acid_Solo_0.3.0_Fuentes_FM1.zip)
- [Motor del instrumento](src/vst/) · [Editor y protocolo](src/ui/) · [Catálogo y créditos](firmware/Catalogo_de_canciones.txt)
- Motor web e interfaz derivados de Peerk Acid Engine bajo AGPL-3.0. Firmware bajo GPL-3.0-only. El actualizador Python y su adaptación del protocolo clásico conservan MPL-2.0 y sus avisos. Barlow Condensed bajo SIL OFL. Los demás componentes conservan sus licencias originales.
