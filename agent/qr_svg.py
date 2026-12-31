#!/usr/bin/env python3
"""
纯 Python 3 标准库 QR Code 生成器（Byte 模式 · ECC Level L · Version 1–10，最多支持 271 UTF-8 字节）
零外部依赖，导出 encode_qr_matrix / render_qr_svg / render_qr_ascii。
"""

from __future__ import annotations

# (data_codewords, ec_codewords_per_block, num_blocks_g1, data_cw_g1, num_blocks_g2, data_cw_g2, alignment_centers)
_VERSION_SPECS: dict[int, tuple[int, int, int, int, int, int, tuple[int, ...]]] = {
    1: (19, 7, 1, 19, 0, 0, ()),
    2: (34, 10, 1, 34, 0, 0, (6, 18)),
    3: (55, 15, 1, 55, 0, 0, (6, 22)),
    4: (80, 20, 1, 80, 0, 0, (6, 26)),
    5: (108, 26, 1, 108, 0, 0, (6, 30)),
    6: (136, 18, 2, 68, 0, 0, (6, 34)),
    7: (156, 20, 2, 78, 0, 0, (6, 22, 38)),
    8: (194, 24, 2, 97, 0, 0, (6, 24, 42)),
    9: (232, 30, 2, 116, 0, 0, (6, 26, 46)),
    10: (274, 18, 2, 68, 2, 69, (6, 28, 50)),
}

# GF(256) with primitive polynomial 0x11d
_GF_EXP = [0] * 512
_GF_LOG = [0] * 256
_x = 1
for _i in range(255):
    _GF_EXP[_i] = _x
    _GF_LOG[_x] = _i
    _x <<= 1
    if _x & 0x100:
        _x ^= 0x11D
for _i in range(255, 512):
    _GF_EXP[_i] = _GF_EXP[_i - 255]


def _gf_mul(a: int, b: int) -> int:
    if a == 0 or b == 0:
        return 0
    return _GF_EXP[_GF_LOG[a] + _GF_LOG[b]]


def _rs_generator(degree: int) -> list[int]:
    poly = [1]
    for i in range(degree):
        root = _GF_EXP[i]
        nxt = [0] * (len(poly) + 1)
        for j, coef in enumerate(poly):
            nxt[j] ^= coef
            nxt[j + 1] ^= _gf_mul(coef, root)
        poly = nxt
    return poly


def _rs_remainder(data: list[int], ec_len: int) -> list[int]:
    gen = _rs_generator(ec_len)
    rem = [0] * ec_len
    for byte in data:
        factor = byte ^ rem[0]
        rem = rem[1:] + [0]
        if factor != 0:
            for j in range(ec_len):
                rem[j] ^= _gf_mul(gen[j + 1], factor)
    return rem


def _select_version(byte_len: int) -> int:
    for v in range(1, 11):
        data_cw = _VERSION_SPECS[v][0]
        count_bits = 8 if v <= 9 else 16
        max_bytes = (data_cw * 8 - 4 - count_bits) // 8
        if byte_len <= max_bytes:
            return v
    raise ValueError(f"QR 内容过长（{byte_len} 字节，上限 271 字节）")


def _build_codewords(payload: bytes, version: int) -> list[int]:
    data_cw, ec_len, g1_cnt, g1_cw, g2_cnt, g2_cw, _ = _VERSION_SPECS[version]
    count_bits = 8 if version <= 9 else 16
    bits: list[int] = []

    def push(val: int, width: int) -> None:
        for i in range(width - 1, -1, -1):
            bits.append((val >> i) & 1)

    push(0b0100, 4)  # Byte mode indicator
    push(len(payload), count_bits)
    for b in payload:
        push(b, 8)

    max_bits = data_cw * 8
    term = min(4, max_bits - len(bits))
    bits.extend([0] * term)
    while len(bits) % 8 != 0:
        bits.append(0)

    data: list[int] = []
    for i in range(0, len(bits), 8):
        val = 0
        for j in range(8):
            val = (val << 1) | bits[i + j]
        data.append(val)

    pad_cycle = (0xEC, 0x11)
    p_idx = 0
    while len(data) < data_cw:
        data.append(pad_cycle[p_idx & 1])
        p_idx += 1

    # Split into blocks and compute RS ECC
    blocks: list[list[int]] = []
    ecs: list[list[int]] = []
    pos = 0
    for _ in range(g1_cnt):
        blk = data[pos : pos + g1_cw]
        pos += g1_cw
        blocks.append(blk)
        ecs.append(_rs_remainder(blk, ec_len))
    for _ in range(g2_cnt):
        blk = data[pos : pos + g2_cw]
        pos += g2_cw
        blocks.append(blk)
        ecs.append(_rs_remainder(blk, ec_len))

    # Interleave data then ECC
    out: list[int] = []
    max_data_blk = max(len(b) for b in blocks)
    for i in range(max_data_blk):
        for blk in blocks:
            if i < len(blk):
                out.append(blk[i])
    for i in range(ec_len):
        for ec in ecs:
            out.append(ec[i])
    return out


def _draw_finder(mat: list[list[int]], func: list[list[bool]], r0: int, c0: int) -> None:
    size = len(mat)
    for dr in range(-1, 8):
        for dc in range(-1, 8):
            r, c = r0 + dr, c0 + dc
            if not (0 <= r < size and 0 <= c < size):
                continue
            if 0 <= dr <= 6 and 0 <= dc <= 6:
                is_dark = dr in (0, 6) or dc in (0, 6) or (2 <= dr <= 4 and 2 <= dc <= 4)
                mat[r][c] = 1 if is_dark else 0
            else:
                mat[r][c] = 0
            func[r][c] = True


def _draw_alignment(mat: list[list[int]], func: list[list[bool]], cr: int, cc: int) -> None:
    for dr in range(-2, 3):
        for dc in range(-2, 3):
            r, c = cr + dr, cc + dc
            is_dark = max(abs(dr), abs(dc)) in (0, 2)
            mat[r][c] = 1 if is_dark else 0
            func[r][c] = True


def _reserve_format_and_version(func: list[list[bool]], version: int) -> None:
    size = len(func)
    for i in range(9):
        func[8][i] = True
        func[i][8] = True
    for i in range(8):
        func[8][size - 1 - i] = True
        func[size - 1 - i][8] = True
    func[size - 8][8] = True  # dark module
    if version >= 7:
        for i in range(6):
            for j in range(3):
                func[i][size - 11 + j] = True
                func[size - 11 + j][i] = True


def _bch_format_bits(ecc_bits: int, mask_id: int) -> int:
    data = (ecc_bits << 3) | mask_id
    rem = data << 10
    for i in range(14, 9, -1):
        if (rem >> i) & 1:
            rem ^= 0x537 << (i - 10)
    return ((data << 10) | rem) ^ 0x5412


def _bch_version_bits(version: int) -> int:
    rem = version << 12
    for i in range(17, 11, -1):
        if (rem >> i) & 1:
            rem ^= 0x1F25 << (i - 12)
    return (version << 12) | rem


def _apply_format_and_version(mat: list[list[int]], version: int, mask_id: int) -> None:
    size = len(mat)
    # ECC Level L format indicator is 01
    fmt = _bch_format_bits(0b01, mask_id)
    for i in range(6):
        mat[8][i] = (fmt >> (14 - i)) & 1
    mat[8][7] = (fmt >> 8) & 1
    mat[8][8] = (fmt >> 7) & 1
    mat[7][8] = (fmt >> 6) & 1
    for i in range(6):
        mat[5 - i][8] = (fmt >> i) & 1

    for i in range(8):
        mat[8][size - 1 - i] = (fmt >> i) & 1
    for i in range(7):
        mat[size - 1 - i][8] = (fmt >> (14 - i)) & 1
    mat[size - 8][8] = 1  # dark module

    if version >= 7:
        ver_bits = _bch_version_bits(version)
        for i in range(18):
            bit = (ver_bits >> i) & 1
            a = size - 11 + (i % 3)
            b = i // 3
            mat[b][a] = bit
            mat[a][b] = bit


def _mask_bit(mask_id: int, r: int, c: int) -> bool:
    if mask_id == 0:
        return (r + c) % 2 == 0
    if mask_id == 1:
        return r % 2 == 0
    if mask_id == 2:
        return c % 3 == 0
    if mask_id == 3:
        return (r + c) % 3 == 0
    if mask_id == 4:
        return ((r // 2) + (c // 3)) % 2 == 0
    if mask_id == 5:
        return ((r * c) % 2 + (r * c) % 3) == 0
    if mask_id == 6:
        return ((r * c) % 2 + (r * c) % 3) % 2 == 0
    return ((r + c) % 2 + (r * c) % 3) % 2 == 0


def _penalty(mat: list[list[int]]) -> int:
    size = len(mat)
    score = 0
    # Rule 1: runs of 5+
    for r in range(size):
        run = 1
        for c in range(1, size):
            if mat[r][c] == mat[r][c - 1]:
                run += 1
            else:
                if run >= 5:
                    score += run - 2
                run = 1
        if run >= 5:
            score += run - 2
    for c in range(size):
        run = 1
        for r in range(1, size):
            if mat[r][c] == mat[r - 1][c]:
                run += 1
            else:
                if run >= 5:
                    score += run - 2
                run = 1
        if run >= 5:
            score += run - 2
    # Rule 2: 2x2 blocks
    for r in range(size - 1):
        for c in range(size - 1):
            v = mat[r][c]
            if v == mat[r][c + 1] == mat[r + 1][c] == mat[r + 1][c + 1]:
                score += 3
    # Rule 4: dark ratio balance
    dark = sum(sum(row) for row in mat)
    total = size * size
    pct = dark * 100 / total
    score += int(abs(pct - 50) // 5) * 10
    return score


def encode_qr_matrix(text: str) -> list[list[bool]]:
    payload = text.encode("utf-8")
    version = _select_version(len(payload))
    size = 17 + 4 * version
    align_centers = _VERSION_SPECS[version][6]

    base = [[0] * size for _ in range(size)]
    func = [[False] * size for _ in range(size)]

    _draw_finder(base, func, 0, 0)
    _draw_finder(base, func, 0, size - 7)
    _draw_finder(base, func, size - 7, 0)

    for cr in align_centers:
        for cc in align_centers:
            if func[cr][cc]:
                continue
            _draw_alignment(base, func, cr, cc)

    # Timing patterns
    for i in range(8, size - 8):
        val = 1 if i % 2 == 0 else 0
        if not func[6][i]:
            base[6][i] = val
            func[6][i] = True
        if not func[i][6]:
            base[i][6] = val
            func[i][6] = True

    _reserve_format_and_version(func, version)

    # Place data bits in zigzag columns
    codewords = _build_codewords(payload, version)
    data_bits: list[int] = []
    for cw in codewords:
        for i in range(7, -1, -1):
            data_bits.append((cw >> i) & 1)

    bit_idx = 0
    upward = True
    c = size - 1
    while c > 0:
        if c == 6:
            c -= 1
        rows = range(size - 1, -1, -1) if upward else range(size)
        for r in rows:
            for dc in (0, -1):
                cc = c + dc
                if not func[r][cc]:
                    if bit_idx < len(data_bits):
                        base[r][cc] = data_bits[bit_idx]
                        bit_idx += 1
        upward = not upward
        c -= 2

    best_mat: list[list[int]] | None = None
    best_score = 10**9
    for mask_id in range(8):
        cand = [row[:] for row in base]
        for r in range(size):
            for cc in range(size):
                if not func[r][cc] and _mask_bit(mask_id, r, cc):
                    cand[r][cc] ^= 1
        _apply_format_and_version(cand, version, mask_id)
        sc = _penalty(cand)
        if sc < best_score:
            best_score = sc
            best_mat = cand

    assert best_mat is not None
    return [[bool(cell) for cell in row] for row in best_mat]


def render_qr_svg(text: str, box_size: int = 6, border: int = 2) -> str:
    mat = encode_qr_matrix(text)
    n = len(mat)
    total = (n + border * 2) * box_size
    rects: list[str] = []
    for r, row in enumerate(mat):
        for c, cell in enumerate(row):
            if cell:
                x = (c + border) * box_size
                y = (r + border) * box_size
                rects.append(f'<rect x="{x}" y="{y}" width="{box_size}" height="{box_size}"/>')
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {total} {total}" '
        f'width="{total}" height="{total}" shape-rendering="crispEdges">'
        f'<rect width="{total}" height="{total}" fill="#ffffff"/>'
        f'<g fill="#18181b">{"".join(rects)}</g>'
        f'</svg>'
    )


def render_qr_ascii(text: str, border: int = 1) -> str:
    mat = encode_qr_matrix(text)
    n = len(mat)
    pad = [[False] * (n + border * 2) for _ in range(border)]
    full = pad + [[False] * border + row + [False] * border for row in mat] + pad
    lines: list[str] = []
    for r in range(0, len(full), 2):
        row_a = full[r]
        row_b = full[r + 1] if r + 1 < len(full) else [False] * len(row_a)
        chars: list[str] = []
        for a, b in zip(row_a, row_b):
            if a and b:
                chars.append("█")
            elif a and not b:
                chars.append("▀")
            elif not a and b:
                chars.append("▄")
            else:
                chars.append(" ")
        lines.append("".join(chars))
    return "\n".join(lines)
