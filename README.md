![Plotzilla](logo/plotzilla-splash.png)

## Run Plotzilla

Install Node.js 24 LTS, then launch Plotzilla from the project folder:

- **Windows:** Double-click [`run-plotzilla.bat`](run-plotzilla.bat) or run it from Command Prompt.
- **macOS:** Run `./run-plotzilla-mac.sh` in Terminal.

Both launchers install dependencies if needed and open Plotzilla in your browser. Press `Ctrl+C` in the launcher window to stop the server.

## External components

- **Handwriting:** The optional handwriting feature uses the pretrained model and style samples from [sjvasquez/handwriting-synthesis](https://github.com/sjvasquez/handwriting-synthesis). The model is not bundled or tracked as a Git submodule. Plotzilla offers an in-app installer on Windows x64; see the [handwriting setup guide](planning/handwriting.md) for manual setup on macOS and other platforms. Drafting text works without the model or Python.
- **Drafting font:** Plotzilla uses Dr. A. V. Hershey’s Futural stroke data from [hersheytextjs](https://github.com/techninja/hersheytextjs), bundled in [`src/hershey.ts`](src/hershey.ts).
