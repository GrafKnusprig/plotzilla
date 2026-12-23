![Plotzilla](logo/plotzilla-splash.png)

# Run Plotzilla

Install Node.js 24 LTS, then launch Plotzilla from the project folder:

- **Windows:** Double-click [`run-plotzilla.bat`](run-plotzilla.bat) or run it from Command Prompt.
- **macOS:** Run `./run-plotzilla-mac.sh` in Terminal.

Both launchers install dependencies if needed and open Plotzilla in your browser. Press `Ctrl+C` in the launcher window to stop the server.

# External components

- **Handwriting:** The optional handwriting feature uses the pretrained model and style samples from [sjvasquez/handwriting-synthesis](https://github.com/sjvasquez/handwriting-synthesis). The model is not bundled or tracked as a Git submodule. Plotzilla offers an in-app installer on Windows x64; see the [handwriting setup guide](planning/handwriting.md) for manual setup on macOS and other platforms. Drafting text works without the model or Python.
- **Drafting font:** Plotzilla uses Dr. A. V. Hershey’s Futural stroke data from [hersheytextjs](https://github.com/techninja/hersheytextjs), bundled in [`src/hershey.ts`](src/hershey.ts).

# Supported filetypes

- **Import:** PNG (`.png`), JPEG (`.jpg`, `.jpeg`), WebP (`.webp`), BMP (`.bmp`), GIF (`.gif`), AVIF (`.avif`), SVG (`.svg`), DXF (`.dxf`, text or binary), STL (`.stl`, ASCII or binary), and Plotzilla projects (`.zip`, with a compatible `plotzilla.json`).
- **Export:** G-code (`.gcode`), SVG (`.svg`), and Plotzilla projects (`.zip`).

# Features

Version ranges show the first release with each feature and whether it is still supported.

## Machine settings

### Custom print area (v1.0.0 - latest)

- `Width (mm)` and `Height (mm)` set the bed dimensions.

### Plotter presets (v1.0.0 - latest)

- `Plotter profile` sets bed dimensions for Ender 3 Pro, Ender 3 Max Neo, Ender-3 V3 SE, Prusa MK4S, Prusa MINI+, or Bambu Lab A1.

### G-code flavors (v1.0.0 - latest)

- Under `Machine` → `G-code generation`, `G-code flavor` selects Marlin, Klipper, RepRapFirmware, Grbl, or LinuxCNC commands independently of the bed preset.

### Pen offsets and reach (v1.0.0 - latest)

- `Pen offset X (mm)` and `Pen offset Y (mm)` compensate for the pen's position relative to the hotend. Right is +X; down in the preview is −Y.
- Hatched areas are out of reach. Out-of-bounds paths block G-code export.

### Pen height, speed, and line thickness (v1.0.0 - latest)

- `Pen-up Z (mm)` and `Pen-down Z (mm)` set clearance and drawing height.
- `Draw (mm/s)`, `Travel (mm/s)`, and `Z speed (mm/s)` set movement speeds.
- `Line thickness (mm)` sets the pen's mark width for the preview and default fill spacing.

### Dynamic pen and dwells (v1.0.0 - latest)

- `Dynamic pen` eases into and out of each stroke.
- With `Dynamic pen` enabled, `Endpoint dwells` pauses before every pen lift. Set `Min dwell (ms)` and `Max dwell (ms)`; equal values give a fixed pause.

### Lift and lower while traveling (v1.0.0 - latest)

- `Lift while traveling` overlaps the pen lift with XY travel between strokes.
- `Lower while traveling` lowers the pen as it approaches the next stroke. Either can be enabled independently.

### Remember last setup (v1.0.0 - latest)

- The browser remembers only machine and G-code settings, including `Startup` options. Use a project ZIP to save artwork and its settings.

## Workspace

### About dialog (v1.1.0 - latest)

- Click `Plotzilla` or `Version` to see the splash image, full version number, homepage, and GitHub repository.

### Preview and navigation (v1.0.0 - latest)

- The dark workspace shows the bed, artwork bounds, and start point. Scroll to zoom; middle-drag or two-finger click and drag to pan.

### Select, move, resize, and rotate (v1.0.0 - latest)

- Click to select, drag to move, and click again to switch corner handles between resize and rotation. Hold `Ctrl` while rotating to snap to 15°.
- Drag from empty space to select artwork fully inside the selection box.
- `Shift`-click selects multiple items; `Ctrl+A` or `Cmd+A` selects all. `Delete` or `Backspace` removes the selection.
- `Ctrl+C` / `Ctrl+V` or `Cmd+C` / `Cmd+V` copies selected artwork within the app and pastes it at the pointer.
- Artwork moved or resized beyond the bed returns into view; oversized artwork is centered.
- Arrow keys move selected artwork to the next 1 mm increment, or 10 mm with `Shift`. `Ctrl` or `Cmd` with an arrow key rotates to the next 15° increment.
- `Center X (mm)`, `Center Y (mm)`, `Scale (%)`, and `Rotation (°)` allow exact placement. Text uses `Font size (mm)` instead of scale.

### Crop and align artwork (v1.0.0 - latest)

- `Alt`-drag a resize handle to crop without deleting the original. `Reset crop` restores the full artwork.
- Toolbar controls center artwork on the bed or align selected items along a shared axis.

### Sample rosette (v1.1.0 - latest)

- The workspace starts empty. `Add sample rosette` inserts the example as editable artwork.

### Draw shapes (v1.0.0 - latest)

- `Draw line` draws a straight stroke; hold `Ctrl` to snap to 45°.
- `Draw rectangle` draws an outline; hold `Shift` for a square.

### Usable bed dimensions (v1.1.0 - latest)

- The footer shows the full bed size followed by the usable dimensions after pen offsets, in parentheses.

### Plot-time estimate (v1.0.0 - latest)

- The footer updates the estimated time and stroke count. Time includes drawing, inter-stroke travel, Z moves, and endpoint dwells, but excludes initial travel, homing, custom commands, and manual pauses. It uses assumed acceleration and corner slowdown rather than firmware settings.

## 3D artwork

### 3D Object (v1.1.0 - latest)

- Import an STL and select it in the workspace to inspect it in the `3D Object` viewer. Drag or use arrow keys to rotate; Shift-drag, middle-drag, right-drag, or Shift-arrow keys pan. Scroll to zoom; `Reset view` restores the camera.
- The workspace shows the projected paths. Select the artwork to see its full or cropped camera frame and resize or crop it.
- The viewer and projection worker accept STL files up to 32 MiB, including binary files with over 600,000 triangles. All shaders use approximate depth rasterization, and complex views may exceed the projection limit. Project ZIPs preserve the STL and camera view.

### Grease pencil (v1.1.0 - latest)

- Select `Grease pencil` under `Shader` to project visible object edges into 2D plot paths that update as the camera moves. Hidden-edge removal is approximate.
- `Simplify` suppresses shallow interior mesh edges, trims overlapping portions of near-parallel strokes, and reconnects aligned stroke ends across small gaps before simplifying the remaining paths. It also uses `Line thickness (mm)` and artwork scale to remove strokes already covered by longer contours. The slider ranges from 0–5 mm at 100% artwork scale; 0 mm keeps the original projection.

### line art (v1.1.0 - latest)

- `line art` is the default for new STL imports. It bends strokes over the visible contours; when enabled, straight background strokes are clipped at the silhouette.
- `Line distance` sets the base spacing up to 10 mm on the plot, independent of artwork scale.
- `Noise` varies the gaps between lines and, above ×1 `Weight`, the number of passes per line.
- `Weight` sets the number of passes at zero noise; ×1 is a single pass, and extra passes are spaced half a pen width apart.
- `Strength` controls how far lines bend over the model; 0% keeps them straight.
- `Show background` is off by default. Turn it on to add horizontal strokes behind the model.
- `Show silhouette` adds a plot stroke along the model’s camera-view outline, including visible openings. It is on by default.

### Cross hatch (v1.1.0 - latest)

- `Cross hatch` draws up to four layers of angled strokes over the darker parts of the visible STL surface.
- `Light intensity` adjusts the camera-relative directional light; `Line spacing (mm)` sets the hatch spacing up to 10 mm on the plot, independent of artwork scale.
- `Layer 1` through `Layer 4` are on by default; at least one stays enabled. `Line angle (°)` rotates the hatch pattern, `Relative angle (°)` offsets layers 2–4, and each layer has its own `Brightness cutoff`.
- Below the layer controls, `Reset or rotate hatch angles` restores the preset for enabled layers; each subsequent press rotates the pattern by 15° until a layer or angle is changed. `Reset brightness cutoffs` restores all layer cutoffs without changing the angles.
- `Show silhouette` outlines the model and its visible openings and is on by default. `Show background` extends `Layer 1` behind the model when that layer is enabled, and is off by default.

### Dither (v1.1.0 - latest)

- `Dither` places marks on the visible STL surface based on camera-relative lighting.
- `Algorithm`: `Bayer dither` uses a repeating grid to shade the surface. `Floyd–Steinberg dither` spreads rounding error to neighboring cells to preserve tone.
- `Dither darkness`, `Density (%)`, and `Mark length (%)` match the image effect controls. Mark length defaults to 10%. At 100% density, grid cells are 70/120 mm wide on the plot, regardless of artwork scale.
- `Light intensity` adjusts the directional light. `Show silhouette` outlines the model and its visible openings and is on by default.

## Text and handwriting

### Drafting text (v1.0.0 - latest)

- `Add text` creates editable, fixed-width, single-stroke Hershey lettering with support for printable ASCII and manual line breaks.
- `Font size (mm)` sets the size. `Alignment` sets left, center, or right alignment.

### Word wrap (v1.0.0 - latest)

- `Wrap words` enables `Box width (mm)` and `Box height (mm)`. Resizing the box reflows the text without changing its font size. Overflow is shown before export.

### Local handwriting (v1.0.0 - latest)

- `Handwriting style` selects one of 13 styles; `Convert to handwriting` generates pen strokes and preserves line breaks. `Handwriting width (mm)` and `Handwriting height (mm)` resize the strokes without reflowing them. Choose `Use drafting font` to switch back; editing `Text` also clears the generated strokes. Convert again to apply a different style.
- Requires a local Python bridge. `Install handwriting` sets it up on Windows x64; see the [setup guide](planning/handwriting.md) for other platforms.

## Image effects

### Native resolution (v1.0.0 - latest)

- `Use native image resolution` skips downsampling for raster effects and SVG tracing on images up to 2 million pixels.

### Line art (v1.0.0 - latest)

- Fills dark bitmap areas with horizontal pen strokes.
- `Brightness cutoff`, `Pixelate`, and `Line spacing (mm)` control the result. Spacing starts at the machine line thickness, capped at 10 mm.

### Outline (v1.0.0 - latest)

- Traces the edges of dark regions as contour lines.
- `Brightness cutoff` and optional `Second threshold` control which tonal edges appear.

### Dither (v1.0.0 - latest)

- `Algorithm`: `Bayer dither` uses an ordered grid to reproduce light and dark tones. `Floyd–Steinberg dither` spreads brightness error to nearby cells for a less repetitive pattern.
- `Dither darkness`, `Density (%)`, and `Mark length (%)` control the marks. Mark length defaults to 10%. Density tops out at 200%; at 100%, grid cells are 70/120 mm wide on the plot, regardless of artwork size or image resolution.

### Cross hatch (v1.0.0 - latest)

- Draws layered lines at different angles to shade dark regions.
- `Line spacing (mm)`, `Dash length (mm)`, and `Dash gap (mm)` are fixed plot distances across all layers. Spacing tops out at 10 mm. `Dash gap (mm)` appears when dashes are enabled. `Layer 1` through `Layer 4` are on by default. Adjust their angles and brightness cutoffs; at least one layer stays enabled.
- Below the layer controls, `Reset or rotate hatch angles` restores the preset and rotates it on subsequent presses. `Reset brightness cutoffs` restores all layer cutoffs without changing the angles.

## SVG conversion and editing

### Outline trace (v1.0.0 - latest)

- `Convert to SVG` traces the edges of dark bitmap regions into closed vector outlines. Select `Outline` under `Trace mode` to return to this mode.

### Centerline trace (v1.0.0 - latest)

- `Centerline` thins dark regions into strokes through their middle instead of outlining both sides.
- `Clean up centerlines` enables `Cleanup intensity` to remove short branches and bridge small, aligned gaps.

### Dither trace (v1.0.0 - latest)

- `Dither` connects nearby Bayer dots into vector paths.
- `Darkness`, `Density (%)`, and `Merge distance (grid cells)` control the connections. Isolated dots are skipped.

### Faint-line recovery (v1.0.0 - latest)

- `Recover faint lines` adds `Faint-line threshold` to outline and centerline tracing. When it is higher than `Brightness threshold`, lighter pixels are kept only if they connect to darker ink.

### Path operations (v1.0.0 - latest)

- `Path smoothing` reduces jitter in imported SVGs and DXFs or traced SVGs while keeping sharp turns. Set it to 0% to restore the original paths.
- `Fill closed outlines` adds parallel pen strokes to Outline traces and imported SVGs or DXFs. Spacing follows line thickness, holes stay open, and regions already covered by outlines are skipped.
- `Zig Zag` connects fill strokes where possible without crossing outlines or holes.

### SVG download and bitmap restore (v1.0.0 - latest)

- `Download SVG` saves the traced paths; `Restore bitmap` returns to the original raster effects.

## Startup and export

### Starting point and pause (v1.0.0 - latest)

- Under `Machine` → `Startup`, `Starting point` uses the first stroke, a corner or center of the plot bounds, or `Pick on preview`. For the latter, pick a point or enter `Start X (mm)` and `Start Y (mm)`; use `Pick another point` to pick again.
- `Pause before start` pauses after the pen reaches the start point with the pen lifted. Resume support depends on the controller.

### Custom start and end G-code (v1.0.0 - latest)

- Under `Machine` → `Custom G-code`, `Custom start G-code` runs before plotting; `Custom end G-code` runs after the final lift. Verify custom commands on your machine.

### Travel path optimization (v1.0.0 - latest)

- Under `Machine` → `G-code generation`, `Optimize travel paths` can reorder and reverse strokes to shorten pen-up travel. It leaves the drawn geometry unchanged.

### G-code download (v1.0.0 - latest)

- `Download G-code` saves the validated job without connecting to a printer. Supported browsers open a Save As dialog.

### Plot SVG download (v1.1.0 - latest)

- `More download options` → `Download SVG` saves all workspace artwork as paths, cropped to the artwork bounds. Supported browsers open a Save As dialog.

### Plotzilla project ZIPs (v1.1.0 - latest)

- `More download options` → `Download Plotzilla Project` saves a ZIP with original uploads, generated artwork, layout, and settings in a versioned `plotzilla.json`. Shader, image effect, trace mode, and dither algorithm use stable IDs independent of their displayed names.
- Import the ZIP through `Import artwork` or drag and drop. A confirmation dialog asks before replacing the current workspace. Supported browsers offer Save As when exporting.
