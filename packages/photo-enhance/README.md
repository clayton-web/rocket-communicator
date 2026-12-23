# Conventional photo enhancement

Reusable Node library for routine property-photo enhancement. It uses local image processing only: no model call and no paid service.

## Interface

- `enhancePhoto(bytes, options)` enhances one image and returns new bytes plus a report.
- `enhancePhotos(items, options)` runs the same function over a batch, up to 20 photos, and keeps per-item failures separate.
- `enhancePhotoFile(inputPath, outputPath, options)` writes a new file and refuses to overwrite the original.

Options include `outputAspect` (`original` or `W:H`), `fit` (`crop` by default, `pad` only when requested), `strength` from 0 to 1, and size limits.

## Behaviour

- Brightness, contrast, white balance from near-neutral pixels, and mild colour correction.
- Straightening and perspective correction run only when vertical lines agree and the correction stays inside a small bound. Otherwise the step is skipped.
- Aspect ratio changes use a centred crop, or padding only when `fit: 'pad'`. The image is never squeezed.
- Uniform downscale is used only to meet a byte or long-edge limit.
- JPEG, PNG, and WebP are decoded. HEIC is rejected by this library even though Rocket Core storage accepts HEIC uploads.

## Rocket Core

The photo-edit relay path calls this library only when `CORE_CONVENTIONAL_PHOTO_ENHANCE=true`. The flag defaults off, so current relay behaviour is unchanged.

## PM Dashboard

The Dashboard is a separate npm app and is not modified here. It can later depend on this package, or copy the built module, and call `enhancePhoto` / `enhancePhotos` instead of, or before, its OpenAI image edit. Its current enhancer remains the production path.
