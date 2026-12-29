# Evaluation note

Measured on this Cloud Agent VM with Node 22 and sharp 0.34.5. Property photographs used for the run are artifacts only and are not stored in this repository.

## Runtime

Each photo finished in about 0.6–2.4 seconds. A sequential batch of the eight evaluation photos finished in 9.2 seconds. Cost is local CPU only.

sharp 0.34.5 plus the Linux x64 libvips binary is about 17 MB on disk, well inside the 250 MB Vercel function size limit. Current Vercel Node functions default to 300 seconds, so a Core turn of up to 10 photos fits the time limit on the measured hardware. This was not deployed or timed inside a live Vercel function.

## Results

Default processing kept each source aspect ratio. Feature matching found equal horizontal and vertical scale on every sample (anisotropy at most 0.008). Original files were unchanged.

Straightening was skipped on every real sample because vertical edges disagreed. That is the conservative rule: skip rather than rotate on unreliable lines. A synthetic 3.5 degree tilt is corrected in tests.

Perspective correction ran only on the investigation living-room photo, where the side-line difference was 1.2 degrees. Larger disagreements were skipped.

Tone changes were mild. The investigation photo received a 1.06 exposure lift and a small white-balance shift. It stayed warmer and less bright than the earlier research-bot result, and it kept the original 3000×2250 frame and proportions. The research-bot 2396×1797 file remains the distorted comparison.

Requesting 4:3 on a portrait photo crops a large part of the frame. The default path keeps the original ratio.

## Readiness

The library and the flagged Core hook are ready for review. They are not ready for operational activation. `CORE_CONVENTIONAL_PHOTO_ENHANCE` stays off, the Dashboard enhancer is unchanged, and no production setting was changed.
