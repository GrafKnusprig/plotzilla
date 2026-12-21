# Plotzilla implementation plan

Scope: a local-first browser app that exports G-code files. No direct printer connections. See [features.md](features.md) for the feature list.

## 1. Working foundation

- React, TypeScript and Vite with a dark workspace, machine settings and SVG preview.
- Ender 3 Pro, Ender 3 Max Neo and Universal G-Code presets. A custom-dimensions toggle disables preset selection.
- One shared model of absolute toolpaths in millimeters for preview and export. Start with a built-in sample to test the pipeline without a file importer.
- Provide numeric placement, pen offsets, calibrated Z positions, and feed rates. Block export for invalid settings or out-of-bounds paths. Show reachable pen area from the physical hotend-to-pen offset, and compensate machine moves without shifting artwork. Provide editable start/end G-code; the default start lifts Z before homing and must be verified on each machine.

## 2. First file-to-plot workflow

- Implemented: multi-file raster import with thresholded scanlines, mouse/numeric placement, uniform scaling and rotation, and a combined toolpath bounds overlay.
- Implemented: corner and center anchors, preview-picked start positions, and an opt-in `M0` pause at pen-up height. Verify pause/resume behavior per profile and consider configurable firmware commands.
- Implemented: SVG path and basic shape import, including group transforms and curve flattening. SVG is read without mounting it; imports fit the geometry to 70 mm on the longest side. Text, references, clipping, and CSS styling are not rendered. Convert lettering and referenced artwork to paths before import.
- Add travel preview, saved machine settings, and export tests for each verified profile. Test and document calibration on hardware before advertising compatibility.

## 3. More inputs and plot styles

- Implemented: threshold scanlines, 4×4 Bayer ordered dithering, Floyd–Steinberg error diffusion, marching-squares luminance contours, and two-layer cross hatching. Effects are per image and generate the same paths used by preview and export.
- Keep these algorithms dependency-free. Revisit `imagetracerjs` for curve-based bitmap-to-SVG tracing or `@techstark/opencv-js` for denoising and more advanced edge/contour extraction if the simple models prove insufficient.
- Add DXF input and consider pen-width-based sampling and path ordering to improve actual plotting time and tone.
- Add STL, 3MF and NPY after defining supported variants (especially what NPY arrays represent). Use an interactive camera to produce a 2D plot from the selected 3D view and shading mode.

## 4. Export polish

- Start with browser download. Add a save picker where supported, keeping download as a fallback.
- A browser can save to a removable drive through the OS picker but cannot reliably unmount it. Keep safe eject in the OS, or evaluate desktop integration if in-app eject becomes a requirement.
