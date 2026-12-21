# Local handwriting setup

Plotzilla can use the pretrained checkpoint and style samples from [sjvasquez/handwriting-synthesis](https://github.com/sjvasquez/handwriting-synthesis). No model files are bundled. Drafting text and the rest of Plotzilla work without Python.

## Install from Plotzilla (Windows x64)

Start Plotzilla with `run-plotzilla.bat` or `npm run dev`. Add text and click **Convert to handwriting**. If the bridge is not running, click **Install handwriting**. This downloads a checksum-verified portable Python 3.6 runtime, pinned Python packages, and a pinned upstream model checkout into `.handwriting/` in the project folder. Git and Windows `tar.exe` must be available. The first install can take several minutes; watch the Plotzilla terminal for progress.

When setup finishes, Plotzilla starts the local bridge and retries the conversion. After restarting Plotzilla, the same button can restart the already-installed bridge without downloading the model again. The bridge stops with the Plotzilla server. Remove `.handwriting/` while Plotzilla is stopped to remove the local install.

## Manual setup / other platforms

1. Get a checkout of the upstream repository with its `checkpoints` and `styles` directories. In an isolated Python environment, get its `from demo import Hand; Hand()` example working from the upstream directory. The upstream requirements pin **TensorFlow 1.6**, so a current Python environment will not work as-is. Use an environment compatible with that checkpoint (for example, Python 3.6 with compatible dependency versions), or an upstream-compatible port. Keep this legacy runtime local; don't deploy it as a network service.
2. In that same environment, from the Plotzilla directory run `python handwriting_bridge.py "C:\\path\\to\\handwriting-synthesis"`. Keep that terminal open. Wait for `Handwriting ready`.
3. Run Plotzilla as usual on `localhost`, add a text box, choose an alignment and a style (0–12), and select **Convert to handwriting**. Line breaks and blank lines come from the text box. The model supports up to 24 lines of 75 characters each and only its built-in alphabet. Use **Use drafting font** to switch back, or edit and reconvert.

The bridge binds only to `127.0.0.1:8787` and accepts Plotzilla requests from local browser origins. Text is sent to this local process, not to an online service. Line geometry is extracted from the model's SVG output; the SVG itself is not displayed or imported as artwork.
