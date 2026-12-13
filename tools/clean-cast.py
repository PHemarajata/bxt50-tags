# Light cleanup that keeps the artwork: drop loose specks and ghost pixels, round off blocky keyline corners.
import sys
from PIL import Image, ImageFilter
import numpy as np
from scipy import ndimage
def clean(src, dst, out_h):
    a = np.array(Image.open(src).convert('RGBA')).astype(float); al = a[..., 3]
    solid = al > 128
    lab, n = ndimage.label(solid)
    sz = ndimage.sum(np.ones_like(lab), lab, range(1, n + 1)); keep = [i + 1 for i, s in enumerate(sz) if s >= 0.03 * sz.max()]
    body = np.isin(lab, keep)
    sil = ndimage.binary_fill_holes(body)
    r = max(2, round(0.012 * max(al.shape)))
    yy, xx = np.ogrid[-r:r + 1, -r:r + 1]; disk = xx * xx + yy * yy <= r * r
    smooth = ndimage.binary_opening(sil, structure=disk)          # rounds square corners of the keyline
    smooth = ndimage.binary_closing(smooth, structure=disk) & sil  # never grow past the old outline
    m = np.array(Image.fromarray((smooth * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.8))).astype(float) / 255
    # inside the figure keep original alpha (real see-through gaps like between legs stay), outside fade by mask
    near = ndimage.binary_dilation(body, iterations=1)
    newa = np.where(near, al, 0) * m
    out = a.copy(); out[..., 3] = newa
    ys, xs = np.where(newa > 8); out = out[max(0, ys.min() - 2):ys.max() + 3, max(0, xs.min() - 2):xs.max() + 3]
    img = Image.fromarray(out.clip(0, 255).astype(np.uint8))
    if img.height > out_h: img = img.resize((round(img.width * out_h / img.height), out_h), Image.LANCZOS)
    img.save(dst, 'WEBP', quality=88, method=6)
if __name__ == '__main__':
    clean(sys.argv[1], sys.argv[2], int(sys.argv[3]))
