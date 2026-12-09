# MODNet (vendored model)

- **What:** MODNet, "Trimap-Free Portrait Matting in Real Time" (Ke et al.), the photographic portrait matting model,
  exported to ONNX at full precision (float32). It takes a picture of a person and gives how much of each pixel is the
  person (0 to 1).
- **Source:** `onnx/model.onnx` from https://huggingface.co/Xenova/modnet (the transformers.js export of the official
  weights), downloaded 9 December 2026. SHA-256
  `07c308cf0fc7e6e8b2065a12ed7fc07e1de8febb7dc7839d7b7f15dd66584df9` (the same as Hugging Face's published hash; the
  file is unchanged). Original project and weights: https://github.com/ZHKKKe/MODNet.
- **Licence:** Apache License 2.0 (the model card's, and the original project's `LICENSE`, copied here unchanged).
- **Input and output:** `input` float32 [1, 3, H, W], RGB scaled to -1..1, H and W multiples of 32; `output` float32
  [1, 1, H, W], 0..1.
- **Where it runs:** on the server's processor through `onnxruntime-node` (already a dependency for the Kokoro voice),
  in `src/media/matting.ts`, for "Remove background" when the owner has not set `BG_REMOVAL_CMD` ("Cut-outs, websites,
  physics and maths", part 6d, 9 December 2026). It is made for one person filling a good part of the picture, as in a
  talking-head recording; a small figure in a wide shot is often missed, and hair and fast hands are the weak spots.

The float32 file is used because, on the processor, it measured faster than the 8-bit quantized export
(`model_quantized.onnx`: 1.2 s a frame against 0.6 s at 672x384 on a 4-core laptop) and looked the same or better.
To update: download the new file, check its hash against Hugging Face's, replace `modnet.onnx`, update the hash here
and in `src/test/matting.test.ts`, and run that test.
