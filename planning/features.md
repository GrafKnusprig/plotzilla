# Plotzilla

Universal plotter g-code generation.

## Features

- Variety of supported plotters
  - Start-set
    - Ender 3 Pro
    - Ender 3 Max Neo
    - Universal G-Code
  - Custom dimensions via checkbox, disables plotter selection
- Positional features
  - Set z-axis pen off paper and pen on paper offset
  - Set pen x and y offset
  - Set custom start position
    - This can be set like in traditional cnc or laser software
      - either at one of the 4 corners of the plot or in the middle
      - or at a custom point set via the preview
      - if a custom startpoint is set, the gecode contains a pause command. so the pen positions itself in the off paper position over the start point and pauses. on a 3d printer one can then press continue and the plot starts.
- Data types
  - it should be able to load most image formats like png, jpeg, webp and mode
  - it should be able to load path data like svg, dxf and more
  - it should be able to load 3D data like stl, 3mf or npy
    - 3D data can be rotated and positioned in the preview window and different shading options can be chosen
    - the plotter than plots what is shown in the preview. so one can plot one view of a 3D object
- UI
  - preview window that shows the size of the plot area and where images and objects for plotting can be placed
  - different plotting styles like edge, line drawing, line shading, dithering and more
  - the preview should always exactly show what the plotter will plot, with all styles and effects applied
- Export
  - orca slicer style export
    - generate gcode
    - export to disk
    - export to removable drive with unmount option after export
