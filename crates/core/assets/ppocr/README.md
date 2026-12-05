# PP-OCRv6 models

`det.onnx` and `rec.onnx` are PaddlePaddle's PP-OCRv6 small text detection and recognition models, exported to ONNX
(https://huggingface.co/PaddlePaddle/PP-OCRv6_small_det_onnx, https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx),
licensed under Apache-2.0. `dict.txt` is the recognizer's character dictionary from its `inference.yml`, one entry per line
(entry order is the model's class order; the model adds a CTC blank in front and a space at the end).
