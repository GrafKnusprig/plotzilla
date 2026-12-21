import { preparePlot } from './plot.ts';

self.onmessage = ({ data }: MessageEvent<Parameters<typeof preparePlot>>) => {
  try {
    const { seconds, gcode } = preparePlot(...data);
    self.postMessage({ seconds, gcode });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : 'Unable to prepare plot.' });
  }
};
