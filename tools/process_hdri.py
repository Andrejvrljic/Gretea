"""Process Poly Haven HDRIs into game sky assets.
For each key: env 1k .hdr is copied; 4k .hdr is cropped to the upper hemisphere (plus a margin below the
horizon) and stored as an sRGB JPEG scaled by `scale`; sun direction/intensity are measured from the HDR."""
import numpy as np, json, sys, os, shutil
from PIL import Image

def read_hdr(path):
    with open(path, 'rb') as f:
        data = f.read()
    pos = 0
    while True:
        end = data.index(b'\n', pos); line = data[pos:end]; pos = end + 1
        if line.startswith(b'-Y') or line.startswith(b'+Y'):
            parts = line.split(); H = int(parts[1]); W = int(parts[3]); break
    img = np.zeros((H, W, 4), np.uint8)
    buf = np.frombuffer(data, np.uint8); p = pos
    for y in range(H):
        if buf[p] == 2 and buf[p+1] == 2 and (int(buf[p+2]) << 8 | int(buf[p+3])) == W:
            p += 4
            for c in range(4):
                x = 0; row = img[y, :, c]
                while x < W:
                    n = int(buf[p]); p += 1
                    if n > 128:
                        n -= 128; row[x:x+n] = buf[p]; p += 1
                    else:
                        row[x:x+n] = buf[p:p+n]; p += n
                    x += n
        else:
            img[y] = buf[p:p+W*4].reshape(W, 4); p += W*4
    e = img[..., 3].astype(np.int32)
    f = np.where(e > 0, np.ldexp(1.0, e - 136), 0.0).astype(np.float32)
    return img[..., :3].astype(np.float32) * f[..., None]

def lum(c): return 0.2126*c[...,0] + 0.7152*c[...,1] + 0.0722*c[...,2]

src, dst = sys.argv[1], sys.argv[2]
os.makedirs(dst, exist_ok=True)
keys = {'night':'kloppenheim_02_puresky','dawn':'qwantani_dawn_puresky','sunrise':'kloppenheim_06_puresky','morning':'citrus_orchard_puresky','noon':'kloofendal_48d_partly_cloudy_puresky','evening':'evening_road_01_puresky','dusk':'qwantani_dusk_2_puresky'}
meta = {}
for k, fn in keys.items():
    env = read_hdr(f'{src}/{fn}_1k.hdr'); H, W, _ = env.shape
    L = lum(env)
    # sun: brightest region (blurred argmax)
    from numpy.lib.stride_tricks import sliding_window_view
    y, x = np.unravel_index(np.argmax(L), L.shape)
    u = (x + 0.5) / W; v = (y + 0.5) / H
    # three.js equirect: dir = (-cos(phi)... ) we store u,v and convert in JS with the same mapping as the shader.
    # solid angle weighted irradiance contribution of the sun region (pixels > 50% of peak, within 6 deg)
    yy, xx = np.mgrid[0:H, 0:W]
    theta = (yy + 0.5) / H * np.pi            # 0 = up
    dA = (np.pi / H) * (2*np.pi / W) * np.sin(theta)
    peak = L[y, x]
    dist = np.minimum(np.abs(xx - x), W - np.abs(xx - x))
    region = (dist < W*0.02) & (np.abs(yy - y) < H*0.04)
    sunCol = (env[region] * dA[region][:, None]).sum(0)   # irradiance-ish (W/m2 units of the HDR)
    sky = env.copy(); sky[region] = np.median(env[(dist < W*0.06) & (np.abs(yy-y) < H*0.1) & ~region], axis=0) if region.sum() else sky[region]
    skyUpper = sky[:H//2]
    ambient = (skyUpper * dA[:H//2, :, None]).sum((0, 1)) / (2*np.pi)
    # horizon colour (average around elevation 0..5 deg)
    hz = env[int(H*0.47):int(H*0.5)].reshape(-1, 3).mean(0)
    # background JPEG from 4k
    big = read_hdr(f'{src}/{fn}_4k.hdr'); BH, BW, _ = big.shape
    crop = big[:int(BH*0.56)]            # 0..~100.8 deg from zenith
    p99 = np.percentile(lum(crop[:int(BH*0.5)]), 99.0)
    scale = 0.85 / max(p99, 1e-6)
    ld = np.clip(crop * scale, 0, 1)
    srgb = np.where(ld <= 0.0031308, ld*12.92, 1.055*np.power(ld, 1/2.4) - 0.055)
    im = Image.fromarray((srgb*255 + 0.5).astype(np.uint8))
    im.save(f'{dst}/sky_{k}.jpg', quality=88, optimize=True, progressive=True)
    shutil.copy(f'{src}/{fn}_1k.hdr', f'{dst}/env_{k}.hdr')
    meta[k] = dict(sunU=float(u), sunV=float(v), sunPeak=float(peak), sunIrr=[float(c) for c in sunCol],
                   ambient=[float(c) for c in ambient], horizon=[float(c) for c in hz], scale=float(scale), crop=0.56, source=fn)
    print(k, 'sun uv', round(u,3), round(v,3), 'elev', round(90 - v*180, 1), 'irr', np.round(sunCol, 3), 'amb', np.round(ambient, 3), 'scale', round(scale, 4))
    Image.fromarray((srgb[::8, ::8]*255).astype(np.uint8)).save(f'/tmp/claude-0/prev_{k}.jpg')
json.dump(meta, open(f'{dst}/sky.json', 'w'), indent=1)
