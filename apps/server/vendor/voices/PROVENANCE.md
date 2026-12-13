# The voice models (vendored)

They work out who speaks when in a conversation (roadmap step 16, 13 December 2026), on the server's processor through
`onnxruntime-node`, in `src/media/diarize.ts`. They say that two stretches of talk are the same voice; they know nobody,
and no voice is kept: only the times, and the names people type.

## segmentation.onnx

- **What:** pyannote segmentation-3.0 ("Powerset multi-class cross entropy loss for neural speaker diarization",
  Plaquet and Bredin, 2023): ten seconds of sound in, which of up to three voices talk in each 17 ms out.
- **Source:** `onnx/model.onnx` from https://huggingface.co/onnx-community/pyannote-segmentation-3.0, revision
  `733a93b6`, downloaded 13 December 2026, unchanged. SHA-256
  `057ee564753071c0b09b5b611648b50ac188d50846bff5f01e9f7bbf1591ea25`. Original:
  https://huggingface.co/pyannote/segmentation-3.0.
- **Licence:** MIT, Copyright (c) 2023 CNRS (`LICENSE-segmentation`).
- **Input and output:** `input_values` float32 [1, 1, 160000] at 16 kHz; `logits` [1, 589, 7] (nobody, each of three
  voices, each pair of them).

## embedding.onnx

- **What:** WeSpeaker's ResNet34-LM, trained on VoxCeleb: a stretch of one voice in, 256 numbers out that are close
  together for the same voice.
- **Source:** `voxceleb_resnet34_LM.onnx` from https://huggingface.co/Wespeaker/wespeaker-voxceleb-resnet34-LM, revision
  `f0c48c29`, downloaded 13 December 2026, unchanged. SHA-256
  `7bb2f06e9df17cdf1ef14ee8a15ab08ed28e8d0ef5054ee135741560df2ec068`. Original project:
  https://github.com/wenet-e2e/wespeaker.
- **Licence:** Creative Commons Attribution 4.0 International (https://creativecommons.org/licenses/by/4.0/), which
  allows commercial use with this credit: "WeSpeaker voxceleb_resnet34_LM by the WeSpeaker authors (Wang et al.,
  'Wespeaker: A Research and Production oriented Speaker Embedding Learning Toolkit', 2023), CC BY 4.0, unchanged."
- **Input and output:** `feats` float32 [1, T, 80] (log mel filterbank, 25 ms windows every 10 ms, the mean taken out);
  `embs` [1, 256].

To update: download the newer files, put their hashes here and in `src/media/diarize.ts` (a test checks them), and run
`conversation.test.ts`.
