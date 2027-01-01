"""GPU augmentation that imitates a phone looking at sleeved cards."""
import torch, torch.nn.functional as F, math
def U(n, a, b, d): return torch.rand(n, 1, 1, 1, device=d) * (b - a) + a
def homography(src, dst):
    B = src.shape[0]; A = torch.zeros(B, 8, 8, device=src.device); b = dst.reshape(B, 8, 1)
    x, y = src[..., 0], src[..., 1]; u, v = dst[..., 0], dst[..., 1]; o = torch.ones_like(x)
    A[:, 0::2, 0] = x; A[:, 0::2, 1] = y; A[:, 0::2, 2] = o; A[:, 0::2, 6] = -u * x; A[:, 0::2, 7] = -u * y
    A[:, 1::2, 3] = x; A[:, 1::2, 4] = y; A[:, 1::2, 5] = o; A[:, 1::2, 6] = -v * x; A[:, 1::2, 7] = -v * y
    h = torch.linalg.solve(A, b).squeeze(-1)
    return torch.cat([h, torch.ones(B, 1, device=src.device)], 1).view(B, 3, 3)
def warp(x, size, jit):
    B, d = x.shape[0], x.device; H, W = size
    c = torch.tensor([[-1., -1], [1, -1], [1, 1], [-1, 1]], device=d).expand(B, 4, 2)
    s = torch.rand(B, 1, 1, device=d) * jit
    M = homography(c, c + torch.randn(B, 4, 2, device=d).clamp(-2, 2) * s)
    gy, gx = torch.meshgrid(torch.linspace(-1, 1, H, device=d), torch.linspace(-1, 1, W, device=d), indexing='ij')
    p = torch.stack([gx, gy, torch.ones_like(gx)], -1).view(1, -1, 3) @ M.transpose(1, 2)
    return F.grid_sample(x, (p[..., :2] / p[..., 2:]).view(B, H, W, 2), padding_mode='border', align_corners=False)
def blob(B, H, W, d, lo, hi, asp=3.):
    gy, gx = torch.meshgrid(torch.linspace(-1, 1, H, device=d), torch.linspace(-.72, .72, W, device=d), indexing='ij')
    cx, cy, a = U(B, -.8, .8, d)[:, 0], U(B, -1.1, 1.1, d)[:, 0], U(B, 0, math.pi, d)[:, 0]
    s, r = U(B, lo, hi, d)[:, 0], U(B, 1, asp, d)[:, 0]
    X, Y = gx - cx, gy - cy; u, v = X * a.cos() + Y * a.sin(), -X * a.sin() + Y * a.cos()
    return ((u / (s * r)) ** 2 + (v / s) ** 2)[:, None]
def degrade(x, size=(224, 160), hard=1., low=42):
    """x: float RGB 0..1, B3HW"""
    B, d = x.shape[0], x.device; H, W = size
    x = warp(x, size, .055 * hard)
    m = lambda p: (torch.rand(B, 1, 1, 1, device=d) < p).float()
    # resolution loss: cards are only 70-250 px wide in a live frame
    k = int(torch.randint(low, W + 1, (1,)))
    lo = F.interpolate(x, (int(k * 1.4), k), mode='bilinear', antialias=True, align_corners=False)
    x = torch.lerp(x, F.interpolate(lo, size, mode='bilinear', align_corners=False), m(.75))
    # motion / focus blur
    n = 7; t = torch.linspace(-1, 1, n, device=d); a = U(B, 0, math.pi, d); L = U(B, 0, 5 * hard, d)
    gy, gx = torch.meshgrid(torch.arange(n, device=d) - 3., torch.arange(n, device=d) - 3., indexing='ij')
    ux, uy = gx * a.cos() + gy * a.sin(), -gx * a.sin() + gy * a.cos()
    s2 = U(B, .3, 1.3 * hard, d)
    ker = torch.exp(-(ux / (s2 + L / 2.5)) ** 2 / 2 - (uy / s2) ** 2 / 2); ker = ker / ker.sum((2, 3), keepdim=True)
    bl = F.conv2d(F.pad(x, (3,) * 4, mode='replicate').transpose(0, 1).repeat(1, 1, 1, 1).reshape(3 , B, H + 6, W + 6), ker, groups=B).transpose(0, 1)
    x = torch.lerp(x, bl, m(.7))
    # colour, exposure
    x = x.clamp(1e-3, 1) ** U(B, .6, 1.6, d) * (1 + (torch.rand(B, 3, 1, 1, device=d) - .5) * .4) * U(B, .5, 1.3, d)
    g = x.mean(1, keepdim=True); x = g + (x - g) * U(B, .35, 1.35, d)
    # sleeve haze, glare, holo rainbow
    x = x + (U(B, .3, .95, d) - x) * U(B, 0, .55 * hard, d) * m(.6)
    for p, lo_, hi_ in ((.5, .1, .5), (.35, .03, .15)):
        x = x + torch.exp(-blob(B, H, W, d, lo_, hi_, 6)) * U(B, .2, .95, d) * m(p)
    ph = blob(B, H, W, d, .3, 1.) * 3
    rb = torch.cat([torch.sin(ph + i * 2.1) for i in range(3)], 1) * .5 + .5
    x = x + (rb - x) * U(B, 0, .35, d) * m(.35)
    # fingers / price labels / edges covering part of the card
    oc = (blob(B, H, W, d, .08, .3, 3) < 1).float() * m(.4)
    col = torch.where(torch.rand(B, 1, 1, 1, device=d) < .6, torch.tensor([.8, .58, .47], device=d).view(1, 3, 1, 1) * U(B, .4, 1.2, d), torch.rand(B, 3, 1, 1, device=d))
    x = x * (1 - oc) + col * oc
    # price stickers and labels, anywhere including over the art
    gy, gx = torch.meshgrid(torch.linspace(-1.4, 1.4, H, device=d), torch.linspace(-1, 1, W, device=d), indexing='ij')
    a = U(B, -.35, .35, d)[:, 0]; X, Y = gx - U(B, -.6, .6, d)[:, 0], gy - U(B, -1.1, 1.1, d)[:, 0]; u, v = (X * a.cos() + Y * a.sin())[:, None], (-X * a.sin() + Y * a.cos())[:, None]
    w, h = U(B, .2, .62, d), U(B, .1, .3, d); lb = ((u / w).abs() ** 6 + (v / h).abs() ** 6 < 1).float() * m(.38)
    c0 = torch.where(torch.rand(B, 1, 1, 1, device=d) < .5, U(B, 0, .25, d), U(B, .6, 1, d)).expand(B, 3, 1, 1); c0 = torch.where(torch.rand(B, 1, 1, 1, device=d) < .3, torch.rand(B, 3, 1, 1, device=d), c0)
    ink = ((u / w).abs() < .8) & ((v / h).abs() < .5) & (torch.sin(u * U(B, 25, 60, d) + U(B, 0, 6, d)) > .1)
    x = x * (1 - lb) + torch.where(ink, 1 - c0.round(), c0) * lb
    return (x + torch.randn_like(x) * U(B, 0, .05, d)).clamp(0, 1)
