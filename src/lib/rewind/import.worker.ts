import { loadCountries } from "../world";
import { labelCountries } from "./countries";
import { readTimeline, TimelineImportError } from "./timeline";

self.onmessage = async ({ data }: MessageEvent<File>) => {
  try {
    let partial = false;
    // Fetch the same local boundary files for every import. If unavailable,
    // the trip preview still works without an international count.
    const boundaries = loadCountries().catch(() => null);
    const trips = await readTimeline(data, progress => self.postMessage({ progress }), () => { partial = true; });
    const countries = await boundaries;
    if (countries) labelCountries(trips, countries);
    self.postMessage({ trips, partial });
  } catch (error) {
    if (error instanceof TimelineImportError) {
      self.postMessage({ error: error.message });
    } else if (error instanceof RangeError || (error instanceof DOMException && error.name === "DataCloneError")) {
      self.postMessage({ error: "This Timeline is too large for the browser. Try a desktop browser or a monthly Takeout file." });
    } else {
      self.postMessage({ error: "Rewind stopped while processing the Timeline. Refresh and retry in a recent desktop browser." });
    }
  }
};
