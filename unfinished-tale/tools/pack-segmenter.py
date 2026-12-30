"""把 MediaPipe 的人像分割模型（selfie_segmenter.tflite，Apache-2.0）轉成 js/segment-model.js。
用法：python3 tools/pack-segmenter.py selfie_segmenter.tflite
模型來源：https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite"""
import base64, json, pathlib, sys
import numpy as np, tflite

m = tflite.Model.GetRootAsModel(open(sys.argv[1], 'rb').read(), 0); g = m.Subgraphs(0)
name = {v: k for k, v in vars(tflite.BuiltinOperator).items() if isinstance(v, int)}
alias, blob, consts, ops = {}, b'', {}, []
def opts(o, cls):
    q = cls(); t = o.BuiltinOptions(); q.Init(t.Bytes, t.Pos); return q
def const(i):
    global blob
    i = alias.get(i, i); t = g.Tensors(i); b = m.Buffers(t.Buffer())
    if i not in consts and b.DataLength():
        d = b.DataAsNumpy().tobytes()
        if t.Type() == tflite.TensorType.FLOAT32: d = np.frombuffer(d, '<f4').astype('<f2').tobytes()
        assert t.Type() in (tflite.TensorType.FLOAT16, tflite.TensorType.FLOAT32)
        consts[i] = [len(blob) // 2, [int(x) for x in t.ShapeAsNumpy()]]; blob += d
    return i
for k in range(g.OperatorsLength()):
    o = g.Operators(k); c = m.OperatorCodes(o.OpcodeIndex()); n = name[max(c.BuiltinCode(), c.DeprecatedBuiltinCode())]
    I, O = [int(x) for x in o.InputsAsNumpy()], int(o.OutputsAsNumpy()[0])
    if n == 'DEQUANTIZE': alias[O] = I[0]; continue
    if n == 'CONV_2D': q = opts(o, tflite.Conv2DOptions); assert q.StrideW() == q.StrideH() and (q.Padding() == 0 or g.Tensors(I[1]).ShapeAsNumpy()[1] == 1); ops.append(['conv', *map(const, I), O, q.StrideW(), q.FusedActivationFunction()])
    elif n == 'DEPTHWISE_CONV_2D': q = opts(o, tflite.DepthwiseConv2DOptions); assert q.Padding() == 0 and q.DepthMultiplier() == 1 and q.DilationWFactor() == 1; ops.append(['depth', *map(const, I), O, q.StrideW(), q.FusedActivationFunction()])
    elif n == 'CUSTOM': ops.append(['up2', *map(const, I), O])
    elif n == 'RESIZE_BILINEAR': q = opts(o, tflite.ResizeBilinearOptions); ops.append(['size', I[0], O, int(g.Tensors(O).ShapeAsNumpy()[1]), int(q.AlignCorners()), int(q.HalfPixelCenters())])
    elif n in ('ADD', 'MUL'): q = opts(o, tflite.AddOptions if n == 'ADD' else tflite.MulOptions); assert q.FusedActivationFunction() == 0; ops.append([n.lower(), *I, O])
    else: ops.append([{'RELU': 'relu', 'HARD_SWISH': 'swish', 'LOGISTIC': 'sigmoid', 'AVERAGE_POOL_2D': 'mean'}[n], I[0], O])
out = pathlib.Path(__file__).parent.parent / 'js/segment-model.js'
out.write_text('// 由 tools/pack-segmenter.py 產生。模型：MediaPipe Selfie Segmenter，Copyright Google，Apache License 2.0\n'
    f'export const input = {int(g.InputsAsNumpy()[0])};\nexport const ops = {json.dumps(ops, separators=(",", ":"))};\nexport const consts = {json.dumps(consts, separators=(",", ":"))};\n'
    f"export const data = '{base64.b64encode(blob).decode()}';\n")
print(len(ops), 'ops', len(blob), 'bytes', {str(o[1:]) for o in ops if o[0] == 'size'}, {o[-1] for o in ops if o[0] in ('conv', 'depth')})
