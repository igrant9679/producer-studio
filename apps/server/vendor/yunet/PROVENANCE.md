# YuNet (vendored model)

- **What:** YuNet, a small face detector ("YuNet: A Tiny Millisecond-level Face Detector", Wu et al., 2023): a picture
  in, the boxes of the faces in it and five points on each out. It finds faces; it recognises nobody.
- **Source:** `face_detection_yunet_2023mar.onnx` from https://huggingface.co/opencv/face_detection_yunet, revision
  `3cc26e7f`, downloaded 13 December 2026, unchanged. SHA-256
  `8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4`. Original project:
  https://github.com/opencv/opencv_zoo (models/face_detection_yunet).
- **Licence:** MIT (`LICENSE`, the project's own).
- **Input and output:** `input` float32 [1, 3, 640, 640], blue, green, red, 0..255; `cls`, `obj`, `bbox` and `kps` at
  strides 8, 16 and 32.
- **Where it runs:** on the server's processor through `onnxruntime-node`, in `src/media/faces.ts`, to find where the
  people in a conversation sit and whose mouth moves with which voice (roadmap step 16, 13 December 2026).

To update: download the newer file, put its hash here and in `src/media/faces.ts` (a test checks it), and run
`conversation.test.ts`.
